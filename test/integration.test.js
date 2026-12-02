'use strict';
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {once} = require('node:events');
const {test} = require('node:test');
const {createPool} = require('../config');
const {createApp} = require('../app');
const {today} = require('../finance');

test('MySQL, autenticação, recuperação e isolamento de lançamentos e chat',async()=>{
  assert.match(process.env.DB_NAME || '', /_test$/, 'Use um banco dedicado cujo nome termine em _test.');
  const db = createPool();
  const origin = 'https://caderno.example.test';
  const config = {origin,production:true,secure:true,proxy:false};
  const mail = [];
  const app = createApp({db,config,sendRecovery:async(to,link)=>mail.push({to,link})});
  let server;
  let root;
  const start = async()=>{
    server = app.listen(0,'127.0.0.1');
    await once(server,'listening');
    root = 'http://127.0.0.1:'+server.address().port;
  };
  const stop = async()=>{
    if (!server?.listening) return;
    await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  };
  const call = async(path,{method='GET',data,cookie,expected=200,requestOrigin=origin}={})=>{
    const headers = {Origin:requestOrigin};
    if (data !== undefined) headers['Content-Type']='application/json';
    if (cookie) headers.Cookie=cookie;
    const response = await fetch(root+path,{method,headers,body:JSON.stringify(data),redirect:'manual'});
    const raw = await response.text();
    assert.equal(response.status,expected,method+' '+path+' '+raw);
    return {headers:response.headers,body:response.headers.get('content-type')?.includes('application/json')?JSON.parse(raw):raw};
  };
  const nonce = randomUUID().slice(0,8);
  const joao = 'joao-'+nonce+'@example.test';
  const maria = 'maria-'+nonce+'@example.test';
  const password = 'senha de teste '+nonce;
  const change = (path,method,data,cookie,expected)=>call(path,{method,data,cookie,expected});
  const login = email=>change('/api/auth/login','POST',{email,password},undefined,200);
  const date = today();
  const expense = {description:'Almoço',type:'expense',category:'Alimentação',account:'Cartão de crédito',date,amount:3500};
  try {
    await start();
    assert.equal((await call('/',{expected:302})).headers.get('location'),'/login');
    await call('/assets/index.html',{expected:404});
    for (const path of ['/api/me','/api/entries','/api/entries/'+randomUUID()]) await call(path,{expected:401});
    await change('/api/entries','POST',expense,undefined,401);
    await change('/api/chat','POST',{question:'Saldo?'},undefined,401);
    await change('/api/auth/logout','POST',{},undefined,401);
    await call('/api/auth/register',{method:'POST',data:{email:joao,password},requestOrigin:'https://outro.example.test',expected:403});
    await change('/api/auth/register','POST',{email:joao,password},undefined,201);
    await change('/api/auth/register','POST',{email:maria,password},undefined,201);
    await change('/api/auth/register','POST',{email:joao,password:'outra senha de teste'},undefined,201);
    await change('/api/auth/login','POST',{email:joao,password:'senha inválida de teste'},undefined,401);
    const signed = await login(joao);
    const secureCookie = signed.headers.get('set-cookie');
    for (const attr of ['__Host-caderno=','HttpOnly','Secure','SameSite=Lax','Path=/']) assert.ok(secureCookie.includes(attr),attr);
    assert.ok(!secureCookie.includes('Domain='));
    const j = secureCookie.split(';')[0];
    const m = (await login(maria)).headers.get('set-cookie').split(';')[0];
    assert.notEqual(j,m);
    assert.equal((await call('/api/me',{cookie:j})).body.email,joao);
    assert.equal((await call('/api/me',{cookie:m})).body.email,maria);
    assert.match((await call('/',{cookie:j})).body,/Minhas finanças/);
    const [[jUser]] = await db.execute('SELECT id,password_hash FROM users WHERE email=?',[joao]);
    const [[mUser]] = await db.execute('SELECT id,password_hash FROM users WHERE email=?',[maria]);
    assert.match(jUser.password_hash,/^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
    assert.notEqual(jUser.password_hash,mUser.password_hash);

    await change('/api/accounts','POST',{name:'Sicredi'},j,201);
    await change('/api/accounts','POST',{name:'Sicredi'},j,409);
    assert.ok((await call('/api/accounts',{cookie:j})).body.includes('Sicredi'));
    assert.ok(!(await call('/api/accounts',{cookie:m})).body.includes('Sicredi'));
    await change('/api/entries','POST',{...expense,account:'Sicredi'},m,400);
    const custom = await change('/api/entries','POST',{...expense,account:'Sicredi'},j,201);
    assert.equal((await call('/api/entries/'+custom.body.id,{cookie:j})).body.account,'Sicredi');
    await change('/api/entries/'+custom.body.id,'DELETE',undefined,j,204);
    const {body:{id:je}} = await change('/api/entries','POST',{...expense,user_id:mUser.id},j,201);
    const {body:{id:me}} = await change('/api/entries','POST',{...expense,description:'Mercado',amount:12075},m,201);
    const income = {...expense,description:'Salário',type:'income',category:'Salário',account:'Conta corrente',amount:100000};
    await change('/api/entries','POST',income,j,201);
    await change('/api/entries','POST',{...expense,date:'2026-02-31'},j,400);
    await change('/api/entries','POST',{...expense,amount:0},j,400);
    const [[stored]] = await db.execute('SELECT user_id FROM entries WHERE id=?',[je]);
    assert.equal(stored.user_id,jUser.id);
    await call('/api/entries/'+me,{cookie:j,expected:404});
    await call('/api/entries/'+je,{cookie:m,expected:404});
    await change('/api/entries/'+me,'PUT',expense,j,404);
    await change('/api/entries/'+me,'DELETE',undefined,j,404);
    await change('/api/entries/'+je,'PUT',expense,m,404);
    await change('/api/entries/'+je,'DELETE',undefined,m,404);
    await call('/api/entries/'+me,{method:'DELETE',cookie:m,requestOrigin:'https://outro.example.test',expected:403});
    assert.equal((await call('/api/entries/'+me,{cookie:m})).body.amount,12075);
    assert.equal((await call('/api/entries',{cookie:j})).body.length,2);
    assert.equal((await call('/api/entries',{cookie:m})).body.length,1);
    await change('/api/entries/'+je,'PUT',{...expense,amount:3750,user_id:mUser.id},j,204);
    await change('/api/entries/'+je,'PUT',{...expense,amount:3750},j,204);

    const question = 'Quanto já gastei de alimentação nesse mês?';
    const jChat = (await change('/api/chat','POST',{question,user_id:mUser.id},j,200)).body.text;
    const mChat = (await change('/api/chat','POST',{question,user_id:jUser.id},m,200)).body.text;
    assert.match(jChat,/37,50/);
    assert.doesNotMatch(jChat,/120,75/);
    assert.match(mChat,/120,75/);
    assert.doesNotMatch(mChat,/37,50/);
    assert.match((await change('/api/chat','POST',{question:'Qual é meu saldo?'},j,200)).body.text,/962,50/);

    let modelRequest;
    const originalFetch = globalThis.fetch;
    config.aiKey = 'mock';
    config.aiModel = 'mock';
    globalThis.fetch = (url,options)=>{
      if (url !== 'https://api.openai.com/v1/chat/completions') return originalFetch(url,options);
      modelRequest = JSON.parse(options.body);
      return Promise.resolve(Response.json({choices:[{message:{content:'Gastos com alimentação neste mês'}}]}));
    };
    try {
      const result = (await change('/api/chat','POST',{question:'Quanto foi para comer?'},j,200)).body;
      assert.equal(result.mode,'ia');
      assert.match(result.text,/37,50/);
      assert.equal(modelRequest.messages.at(-1).content,'Quanto foi para comer?');
      assert.doesNotMatch(JSON.stringify(modelRequest),/Mercado|12075|3750|example\.test/);
    } finally {
      globalThis.fetch = originalFetch;
      delete config.aiKey;
    }

    await stop();
    await start();
    assert.equal((await call('/api/entries/'+je,{cookie:j})).body.amount,3750);
    await change('/api/auth/logout','POST',{},j,204);
    await call('/api/me',{cookie:j,expected:401});
    const j2 = (await login(joao)).headers.get('set-cookie').split(';')[0];
    await change('/api/auth/forgot','POST',{email:'inexistente-'+nonce+'@example.test'},undefined,202);
    await change('/api/auth/forgot','POST',{email:joao},undefined,202);
    for (let i=0;i<30 && !mail.length;i++) await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(mail.length,1);
    assert.equal(mail[0].to,joao);
    const link = new URL(mail[0].link);
    assert.equal(link.origin,origin);
    assert.equal(link.pathname,'/redefinir-senha');
    const reset = {token:link.hash.slice(1),password:'nova senha para teste '+nonce};
    await change('/api/auth/reset','POST',reset,undefined,200);
    await change('/api/auth/reset','POST',reset,undefined,400);
    await call('/api/me',{cookie:j2,expected:401});
    await call('/api/me',{cookie:m});
    await change('/api/auth/login','POST',{email:joao,password},undefined,401);
    const j3 = (await change('/api/auth/login','POST',{email:joao,password:reset.password},undefined,200)).headers.get('set-cookie').split(';')[0];
    await change('/api/demo','POST',{},j3,204);
    await change('/api/demo','POST',{},m,204);
    await change('/api/demo','DELETE',undefined,j3,204);
    assert.equal((await call('/api/entries',{cookie:j3})).body.length,2);
    assert.equal((await call('/api/entries',{cookie:m})).body.length,9);
    await change('/api/entries/'+je,'DELETE',undefined,j3,204);
    await call('/api/entries/'+je,{cookie:j3,expected:404});
  } finally {
    await stop();
    await db.execute('DELETE FROM users WHERE email IN (?,?)',[joao,maria]);
    await db.end();
  }
});
