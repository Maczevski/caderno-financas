'use strict';
const express = require('express');
const helmet = require('helmet');
const {randomUUID} = require('node:crypto');
const path = require('node:path');
const {addAuth} = require('./auth');
const {groups} = require('./public/finance');
const {answerWithOptionalModel, today} = require('./finance');

const files = path.join(__dirname,'public');
const fields = 'id,description,type,amount,category,account,entry_date AS date,example';
const validId = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const serialize = row => ({...row,amount:Number(row.amount),example:Boolean(row.example)});
const defaultAccounts = ['Conta corrente','Cartão de crédito'];
const validAccount = name => typeof name === 'string' && name.trim().length > 0 &&
  name === name.trim() && name.length <= 64 && !/[\u0000-\u001f\u007f]/.test(name);
const demo = [
  ['Salário mensal','income','Salário','Conta corrente',520000],
  ['Projeto editorial','income','Freelance','Conta corrente',85000],
  ['Aluguel','expense','Moradia','Conta corrente',175000],
  ['Supermercado','expense','Alimentação','Cartão de crédito',24890],
  ['Almoço','expense','Alimentação','Cartão de crédito',3890],
  ['Combustível','expense','Transporte','Cartão de crédito',16000],
  ['Cinema','expense','Lazer','Cartão de crédito',5800],
  ['Internet','expense','Contas','Conta corrente',10990]
];

function parseEntry(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const {description,type,category,amount,account,date} = body;
  if (typeof description !== 'string' || !description.trim() || description.trim().length > 100 ||
      !['income','expense'].includes(type) || !groups[type].some(([name])=>name===category) ||
      !validAccount(account) ||
      !Number.isSafeInteger(amount) || amount < 1 || amount > 99999999999 ||
      typeof date !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(date+'T00:00:00Z');
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0,10)!==date) return null;
  return [description.trim(),type,amount,category,account,date];
}

function createApp({db,config,sendRecovery}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy',config.proxy);
  app.use(helmet({
    referrerPolicy:{policy:'same-origin'},
    strictTransportSecurity: config.production ? {maxAge:31536000} : false,
    contentSecurityPolicy:{directives:{
      defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'"],
      objectSrc:["'none'"],frameAncestors:["'none'"],baseUri:["'none'"],formAction:["'self'"],
      upgradeInsecureRequests:config.production ? [] : null
    }}
  }));
  for (const name of ['style.css','finance.js','app.js','auth.js']) {
    app.get('/assets/'+name,(_req,res)=>res.sendFile(path.join(files,name)));
  }

  // Só a origem configurada pode alterar estado com cookies de sessão.
  app.use('/api',(req,res,next)=>{
    res.set('Cache-Control','no-store');
    if (!['GET','HEAD'].includes(req.method) && req.get('origin') !== config.origin) {
      return res.status(403).json({error:'Origem da solicitação inválida.'});
    }
    if (!['GET','HEAD','DELETE'].includes(req.method) && !req.is('application/json')) {
      return res.status(415).json({error:'Use application/json.'});
    }
    next();
  },express.json({limit:'16kb'}));

  // As rotas financeiras obtêm o ID da sessão, nunca do corpo ou da URL.
  const auth = addAuth(app,db,config,sendRecovery);
  // Identificação deve preceder também as rotas de autenticação.
  return mountRoutes(app,db,config,auth);
}

function mountRoutes(app,db,config,{identify,requireUser,throttle}) {
  const router = express.Router();
  router.use(identify,requireUser);
  const missing = res => res.status(404).json({error:'Lançamento não encontrado.'});
  const invalid = res => res.status(400).json({error:'Confira os campos do lançamento.'});
  async function list(userId) {
    const [rows] = await db.execute('SELECT '+fields+' FROM entries WHERE user_id=? ORDER BY entry_date DESC,id DESC',[userId]);
    return rows.map(serialize);
  }
  async function accountExists(userId,name) {
    if (defaultAccounts.includes(name)) return true;
    const [rows] = await db.execute('SELECT name FROM accounts WHERE user_id=? AND name=?',[userId,name]);
    return rows.some(row=>row.name===name);
  }
  router.get('/accounts',async(req,res)=>{
    const [rows] = await db.execute('SELECT name FROM accounts WHERE user_id=? ORDER BY name',[req.user.id]);
    res.json([...defaultAccounts,...rows.map(row=>row.name)]);
  });
  router.post('/accounts',async(req,res)=>{
    const name = req.body?.name;
    if (!validAccount(name)) return res.status(400).json({error:'Informe um nome de até 64 caracteres.'});
    const duplicate = ()=>res.status(409).json({error:'Você já tem uma conta com esse nome.'});
    if (defaultAccounts.some(value=>value.localeCompare(name,'pt-BR',{sensitivity:'base'})===0)) return duplicate();
    try {
      await db.execute('INSERT INTO accounts (user_id,name) VALUES (?,?)',[req.user.id,name]);
    } catch (error) {
      if (error.code==='ER_DUP_ENTRY') return duplicate();
      throw error;
    }
    res.status(201).json({name});
  });
  router.get('/me',(req,res)=>res.json({email:req.user.email,aiConfigured:Boolean(config.aiKey)}));
  router.get('/entries',async(req,res)=>res.json(await list(req.user.id)));
  router.get('/entries/:id',async(req,res)=>{
    if (!validId(req.params.id)) return missing(res);
    const [[row]] = await db.execute('SELECT '+fields+' FROM entries WHERE user_id=? AND id=?',[req.user.id,req.params.id]);
    if (!row) return missing(res);
    res.json(serialize(row));
  });
  router.post('/entries',async(req,res)=>{
    const entry = parseEntry(req.body);
    if (!entry || !await accountExists(req.user.id,req.body.account)) return invalid(res);
    const id = randomUUID();
    await db.execute('INSERT INTO entries (user_id,id,description,type,amount,category,account,entry_date) VALUES (?,?,?,?,?,?,?,?)',[req.user.id,id,...entry]);
    res.status(201).json({id});
  });
  router.put('/entries/:id',async(req,res)=>{
    if (!validId(req.params.id)) return missing(res);
    const entry = parseEntry(req.body);
    if (!entry || !await accountExists(req.user.id,req.body.account)) return invalid(res);
    const [result] = await db.execute('UPDATE entries SET description=?,type=?,amount=?,category=?,account=?,entry_date=? WHERE user_id=? AND id=?',[...entry,req.user.id,req.params.id]);
    if (!result.affectedRows) return missing(res);
    res.status(204).end();
  });
  router.delete('/entries/:id',async(req,res)=>{
    if (!validId(req.params.id)) return missing(res);
    const [result] = await db.execute('DELETE FROM entries WHERE user_id=? AND id=?',[req.user.id,req.params.id]);
    if (!result.affectedRows) return missing(res);
    res.status(204).end();
  });
  router.post('/demo',async(req,res)=>{
    const date = today();
    const values = demo.map(([description,type,category,account,amount],index)=>
      [req.user.id,'00000000-0000-4000-8000-00000000000'+(index+1),description,type,amount,category,account,date,1]);
    await db.execute('INSERT INTO entries (user_id,id,description,type,amount,category,account,entry_date,example) VALUES '+
      values.map(()=>'(?,?,?,?,?,?,?,?,?)').join(',')+' ON DUPLICATE KEY UPDATE id=id',values.flat());
    res.status(204).end();
  });
  router.delete('/demo',async(req,res)=>{
    await db.execute('DELETE FROM entries WHERE user_id=? AND example=1',[req.user.id]);
    res.status(204).end();
  });
  router.post('/chat',throttle('chat',250),async(req,res)=>{
    const {question} = req.body || {};
    if (typeof question !== 'string' || !question.trim() || question.length > 500) {
      return res.status(400).json({error:'Escreva uma pergunta de até 500 caracteres.'});
    }
    const rows = await list(req.user.id);
    res.json(await answerWithOptionalModel(question.trim(),rows,config));
  });
  app.use('/api',router);
  app.use('/api',(_req,res)=>res.status(404).json({error:'Rota não encontrada.'}));

  app.get(['/login','/cadastro','/recuperar-senha','/redefinir-senha'],(_req,res)=>{
    res.set('Cache-Control','no-store').sendFile(path.join(files,'auth.html'));
  });
  app.get('/',identify,(req,res)=>{
    res.set('Cache-Control','no-store');
    if (!req.user) return res.redirect('/login');
    res.sendFile(path.join(files,'index.html'));
  });
  app.use((_req,res)=>res.sendStatus(404));
  app.use((error,_req,res,_next)=>{
    if (res.headersSent) return _next(error);
    if (error.type==='entity.parse.failed') return res.status(400).json({error:'JSON inválido.'});
    if (error.type==='entity.too.large') return res.status(413).json({error:'Solicitação muito grande.'});
    console.error('Erro interno:',error.code || error.name);
    res.status(500).json({error:'O serviço encontrou um erro. Tente novamente.'});
  });
  return app;
}

module.exports = {createApp};
