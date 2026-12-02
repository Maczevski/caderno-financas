'use strict';
const $ = id => document.getElementById(id);
const screens = {
  '/login':['login','Entrar no Caderno','Acesse sua conta para acompanhar suas finanças.','Entrar'],
  '/cadastro':['register','Criar conta','Use uma senha com pelo menos 12 caracteres.','Criar conta'],
  '/recuperar-senha':['forgot','Recuperar senha','Informe o e-mail da sua conta para receber o link.','Enviar link'],
  '/redefinir-senha':['reset','Redefinir senha','Escolha uma nova senha com pelo menos 12 caracteres.','Salvar nova senha']
};
const [screen,title,subtitle,label] = screens[location.pathname.replace(/\/$/,'')] || screens['/login'];
const form = $('auth-form');
const submit = $('auth-submit');
const status = $('auth-status');
const email = form.elements.email;
const password = form.elements.password;
const resetToken = screen==='reset' ? location.hash.slice(1) : '';
if (screen==='reset' && location.hash) history.replaceState(null,'',location.pathname);
$('auth-title').textContent = title;
$('auth-subtitle').textContent = subtitle;
submit.textContent = label;
$('login-link').hidden = screen==='login';
$('register-link').hidden = screen!=='login';
$('forgot-link').hidden = screen!=='login';
$('email-label').hidden = email.disabled = screen==='reset';
$('password-label').hidden = password.disabled = screen==='forgot';
if (screen==='register' || screen==='reset') {
  password.autocomplete = 'new-password';
  password.minLength = 12;
}
if (screen==='reset' && !/^[A-Za-z0-9_-]{43}$/.test(resetToken)) {
  submit.disabled = true;
  status.textContent = 'Abra o link de recuperação recebido por e-mail.';
  $('forgot-link').hidden = false;
}

form.onsubmit = async event=>{
  event.preventDefault();
  status.textContent = '';
  submit.disabled = true;
  let completed = false;
  try {
    const data = Object.fromEntries(new FormData(form));
    if (screen==='reset') data.token = resetToken;
    const result = await fetch('/api/auth/'+screen,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
    });
    const body = await result.json();
    if (!result.ok) throw new Error(body.error || 'Não foi possível concluir.');
    if (screen==='login') {
      completed = true;
      location.replace('/');
    } else {
      status.textContent = body.message;
      password.value = '';
      if (screen==='reset') completed = true;
    }
  } catch (error) {
    status.textContent = error.message || 'Não foi possível concluir. Tente novamente.';
  } finally {
    submit.disabled = completed;
  }
};
