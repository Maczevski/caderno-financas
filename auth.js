'use strict';
const {createHash, randomBytes, scrypt, timingSafeEqual} = require('node:crypto');
const {promisify} = require('node:util');

const derive = promisify(scrypt);
const hashOptions = {N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024};
const lifetime = 7 * 24 * 60 * 60 * 1000;
const digest = value => createHash('sha256').update(value).digest();
const token = () => randomBytes(32).toString('base64url');
const validToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const passwordOk = value => typeof value === 'string' && value.length >= 12 && Buffer.byteLength(value) <= 256;
const emailFrom = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const emailOk = email => email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(email);
const dummyHash = 'scrypt$' + '0'.repeat(32) + '$' + '0'.repeat(128);

async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const result = await derive(password, salt, 64, hashOptions);
  return 'scrypt$' + salt + '$' + result.toString('hex');
}

async function passwordMatches(password, stored) {
  const [, salt, expected] = stored.split('$');
  const [, , computed] = (await hashPassword(password, salt)).split('$');
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(computed, 'hex'));
}

async function transaction(db, action) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await action(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

function addAuth(app, db, config, sendRecovery) {
  const cookieName = config.secure ? '__Host-caderno' : 'caderno_dev';
  const cookie = {httpOnly:true, secure:config.secure, sameSite:'lax', path:'/'};

  async function identify(req, res, next) {
    const raw = (req.get('cookie') || '').split(';').map(part=>part.trim())
      .find(part=>part.startsWith(cookieName+'='))?.slice(cookieName.length+1);
    if (validToken(raw)) {
      const hash = digest(raw);
      const [rows] = await db.execute(
        'SELECT u.id, u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP()',
        [hash]
      );
      if (rows.length) {
        req.user = rows[0];
        req.sessionHash = hash;
      }
    }
    next();
  }

  function requireUser(req, res, next) {
    if (!req.user) return res.status(401).json({error:'Entre na sua conta para continuar.'});
    next();
  }

  async function issueSession(res, userId, passwordHash) {
    const raw = token();
    // A troca de senha revoga sessões antigas e impede a emissão com o hash anterior.
    const [result] = await db.execute(
      'INSERT INTO sessions (token_hash,user_id,expires_at) SELECT ?,id,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 7 DAY) FROM users WHERE id=? AND password_hash=?',
      [digest(raw), userId, passwordHash]
    );
    if (result.affectedRows) res.cookie(cookieName, raw, {...cookie,maxAge:lifetime});
    return result.affectedRows > 0;
  }

  async function withinLimit(scope, key, max) {
    const hash = digest(scope + ':' + key);
    const period = Math.floor(Date.now() / 900000);
    await db.execute('INSERT INTO rate_limits (scope,period) VALUES (?,?) ON DUPLICATE KEY UPDATE hits=LEAST(hits+1,1000000)', [hash,period]);
    const [[row]] = await db.execute('SELECT hits FROM rate_limits WHERE scope=? AND period=?', [hash,period]);
    return row.hits <= max;
  }

  function throttle(scope, ipLimit, emailLimit) {
    return async (req,res,next)=>{
      if (!await withinLimit(scope+':ip',req.ip,ipLimit) ||
          (emailLimit && emailOk(emailFrom(req.body?.email)) &&
           !await withinLimit(scope+':email',emailFrom(req.body.email),emailLimit))) {
        return res.status(429).json({error:'Muitas tentativas. Aguarde alguns minutos e tente novamente.'});
      }
      next();
    };
  }

  app.use('/api/auth',identify);

  app.post('/api/auth/register', throttle('register',30,5), async (req,res)=>{
    const email = emailFrom(req.body?.email);
    const password = req.body?.password;
    if (!emailOk(email) || !passwordOk(password)) {
      return res.status(400).json({error:'Informe um e-mail válido e use uma senha de pelo menos 12 caracteres e até 256 bytes.'});
    }
    const hash = await hashPassword(password);
    try {
      await db.execute('INSERT INTO users (email,password_hash) VALUES (?,?)', [email,hash]);
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
    }
    res.status(201).json({message:'Se o endereço estiver disponível, a conta foi criada. Você já pode tentar entrar.'});
  });

  app.post('/api/auth/login', throttle('login',100,12), async (req,res)=>{
    const email = emailFrom(req.body?.email);
    const password = req.body?.password;
    if (!emailOk(email) || !passwordOk(password)) return res.status(401).json({error:'E-mail ou senha inválidos.'});
    const [[user]] = await db.execute('SELECT id,password_hash FROM users WHERE email=?',[email]);
    if (!await passwordMatches(password, user?.password_hash || dummyHash) || !user) {
      return res.status(401).json({error:'E-mail ou senha inválidos.'});
    }
    if (!await issueSession(res,user.id,user.password_hash)) return res.status(401).json({error:'E-mail ou senha inválidos.'});
    if (req.sessionHash) await db.execute('DELETE FROM sessions WHERE token_hash=? AND user_id=?',[req.sessionHash,req.user.id]);
    res.json({ok:true});
  });

  app.post('/api/auth/logout', requireUser, async (req,res)=>{
    await db.execute('DELETE FROM sessions WHERE token_hash=? AND user_id=?',[req.sessionHash,req.user.id]);
    res.clearCookie(cookieName,cookie).status(204).end();
  });

  async function recover(email) {
    const raw = token();
    const issued = await transaction(db, async conn=>{
      const [[user]] = await conn.execute('SELECT id FROM users WHERE email=? FOR UPDATE',[email]);
      if (!user) return false;
      await conn.execute('DELETE FROM password_resets WHERE user_id=?',[user.id]);
      await conn.execute('INSERT INTO password_resets (token_hash,user_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 30 MINUTE))',[digest(raw),user.id]);
      return true;
    });
    if (issued) await sendRecovery(email,config.origin+'/redefinir-senha#'+raw);
  }

  app.post('/api/auth/forgot', throttle('forgot',40,4), (req,res)=>{
    const email = emailFrom(req.body?.email);
    if (!sendRecovery) return res.status(503).json({error:'Recuperação por e-mail indisponível.'});
    if (emailOk(email)) recover(email).catch(error=>console.error('Falha na recuperação:',error.code || 'SMTP'));
    res.status(202).json({message:'Se a conta existir, você receberá um link de recuperação por e-mail.'});
  });

  app.post('/api/auth/reset', throttle('reset',30), async (req,res)=>{
    const {token:raw,password} = req.body || {};
    if (!validToken(raw) || !passwordOk(password)) {
      return res.status(400).json({error:'Informe um link válido e uma senha de pelo menos 12 caracteres e até 256 bytes.'});
    }
    const hash = digest(raw);
    const [[reset]] = await db.execute('SELECT user_id FROM password_resets WHERE token_hash=? AND expires_at>UTC_TIMESTAMP()', [hash]);
    if (!reset) return res.status(400).json({error:'Link inválido ou expirado.'});

    const replacement = await hashPassword(password);
    const changed = await transaction(db, async conn=>{
      await conn.execute('SELECT id FROM users WHERE id=? FOR UPDATE',[reset.user_id]);
      const [result] = await conn.execute('DELETE FROM password_resets WHERE token_hash=? AND user_id=? AND expires_at>UTC_TIMESTAMP()',[hash,reset.user_id]);
      if (result.affectedRows !== 1) return false;
      await conn.execute('UPDATE users SET password_hash=? WHERE id=?',[replacement,reset.user_id]);
      await conn.execute('DELETE FROM sessions WHERE user_id=?',[reset.user_id]);
      return true;
    });
    if (!changed) return res.status(400).json({error:'Link inválido ou expirado.'});
    res.json({message:'Senha atualizada. Entre com sua nova senha.'});
  });

  return {identify, requireUser, throttle};
}
module.exports = {addAuth};
