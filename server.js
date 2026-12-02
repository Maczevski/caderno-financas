'use strict';
const nodemailer = require('nodemailer');
const {createPool,settings} = require('./config');
const {createApp} = require('./app');

async function main() {
  const config = settings();
  const db = createPool();
  try {
    await db.execute('SELECT id FROM users LIMIT 0');
    await db.execute('SELECT id FROM entries LIMIT 0');
    await db.execute('SELECT token_hash FROM sessions LIMIT 0');
    await db.execute('SELECT token_hash FROM password_resets LIMIT 0');
    await db.execute('SELECT period FROM rate_limits LIMIT 0');
  } catch (error) {
    await db.end();
    throw error;
  }
  const mail = config.smtp ? nodemailer.createTransport(config.smtp) : null;
  const sendRecovery = mail ? (to,link)=>mail.sendMail({
    from:config.smtpFrom,to,subject:'Redefinição de senha do Caderno',
    text:'Para redefinir a senha do Caderno, abra o link em até 30 minutos.\n\n'+link+'\n\nSe você não solicitou a redefinição, ignore este e-mail.'
  }) : null;
  const app = createApp({db,config,sendRecovery});
  const server = app.listen(Number(process.env.PORT || 3000),'0.0.0.0',()=>{
    console.log('Caderno escutando na porta '+server.address().port+'.');
  });
  server.requestTimeout = 30000;

  const cleanup = setInterval(async()=>{
    try {
      await db.execute('DELETE FROM sessions WHERE expires_at<=UTC_TIMESTAMP()');
      await db.execute('DELETE FROM password_resets WHERE expires_at<=UTC_TIMESTAMP()');
      await db.execute('DELETE FROM rate_limits WHERE period<?',[Math.floor(Date.now()/900000)-96]);
    } catch (error) { console.error('Falha na limpeza:',error.code || error.name); }
  },3600000).unref();

  for (const signal of ['SIGINT','SIGTERM']) {
    process.once(signal,()=>{
      clearInterval(cleanup);
      server.close(async()=>{mail?.close(); await db.end();});
    });
  }
}
main().catch(error=>{console.error('Falha ao iniciar o Caderno:',error.code || error.message);process.exitCode=1;});
