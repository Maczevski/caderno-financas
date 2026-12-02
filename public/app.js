'use strict';
const $ = id => document.getElementById(id);
const make = (tag, value) => {
  const el = document.createElement(tag);
  if (value !== undefined) el.textContent = value;
  return el;
};
const money = cents => new Intl.NumberFormat('pt-BR', {style:'currency',currency:'BRL'}).format(cents/100);
const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const palette = ['#e9dff2','#fae4ef','#deebf8','#dcf0e4','#dff0f1','#fce8d9','#e4e6fc','#faf0d8','#eee9df'];
const icons = ['🍞','🏡','🚗','🎟️','🩺','📚','🛍️','🧾','📦'];
let accounts = ['Conta corrente','Cartão de crédito'];
const {groups, normal, categoryMatches} = window.financeCategories;
const form = $('entry-form');
const fields = form.elements;
let records = [];
let page = 'overview';
let editing = null;
let recognition;
let financialBusy = false;
$('month').value = today().slice(0,7);

async function api(path, options = {}) {
  const method = options.method || 'GET';
  const response = await fetch('/api'+path,{
    method,
    credentials:'same-origin',
    headers:options.data === undefined ? {} : {'Content-Type':'application/json'},
    body:options.data === undefined ? undefined : JSON.stringify(options.data)
  });
  if (response.status === 401) {
    location.replace('/login');
    throw new Error('Sua sessão expirou.');
  }
  if (response.status === 204) return;
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Não foi possível concluir.');
  return result;
}

async function refresh() {
  [records,accounts] = await Promise.all([api('/entries'),api('/accounts')]);
  accountOptions();
  render();
}

async function refreshAfterSave(message) {
  try {
    await refresh();
    $('notice').textContent = message;
  } catch {
    $('notice').textContent = message+' Recarregue a página para atualizar a lista.';
  }
}
const sum = rows => rows.reduce((total,row)=>total+row.amount,0);
const net = rows => rows.reduce((total,row)=>total+(row.type==='income'?row.amount:-row.amount),0);
function accountOptions(selected = fields.account.value) {
  for (const select of [$('scope'),$('account-filter'),fields.account]) {
    const previous = select===fields.account ? selected : select.value;
    select.replaceChildren(...accounts.map(name=>new Option(name,name)));
    if (select!==fields.account) select.prepend(new Option('Todas as contas',''));
    if (select!==$('account-filter')) select.add(new Option('＋ Nova conta…','\n'));
    select.value = accounts.includes(previous) ? previous : select===fields.account ? accounts[0] : '';
    select.dataset.previous = select.value;
  }
}
function chart(rows) {
  const root = $('expense-chart');
  const data = groups.expense.map(([name],i)=>({name,i,value:sum(rows.filter(row=>row.category===name))}))
    .filter(item=>item.value).sort((a,b)=>b.value-a.value);
  root.replaceChildren(...data.map(({name,i,value})=>{
    const row = make('div');
    row.className = 'category';
    const bar = make('span');
    bar.className = 'fill';
    bar.style.width = (value/data[0].value*100)+'%';
    bar.style.backgroundColor = palette[i];
    row.append(bar,make('span',icons[i]+'　'+name),make('strong',money(value)));
    return row;
  }));
  if (!data.length) root.append(make('p','Nenhuma despesa neste mês.'));
}
function render() {
  const month = $('month').value || today().slice(0,7);
  const date = new Date(month+'-01T12:00:00Z');
  $('month-label').textContent = date.toLocaleDateString('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'});
  const monthly = records.filter(row=>row.date.startsWith(month) && (!$('scope').value || row.account===$('scope').value));
  const incoming = monthly.filter(row=>row.type==='income');
  const outgoing = monthly.filter(row=>row.type==='expense');
  $('balance').textContent = money(net(monthly));
  $('income').textContent = '+ '+money(sum(incoming));
  $('expense').textContent = money(sum(outgoing));
  chart(outgoing);
  const account = $('account-filter').value;
  const type = $('type-filter').value;
  const visible = records.filter(row=>(!account||row.account===account)&&(!type||row.type===type)).sort((a,b)=>b.date.localeCompare(a.date));
  $('transactions').replaceChildren(...visible.map(item=>{
    const button = make('button');
    button.className = 'transaction';
    button.onclick = ()=>openEditor(item);
    const details = make('span',item.description);
    details.append(make('small',[item.account,item.category,item.date.split('-').reverse().join('/')].join(' · ')));
    button.append(details,make('strong',(item.type==='expense'?'− ':'+ ')+money(item.amount)));
    return button;
  }));
  $('empty').hidden = visible.length>0;
  $('demo').hidden = records.length>0;
  $('clear-demo').hidden = !records.some(row=>row.example);
}
function navigate(target) {
  page = target;
  for (const id of ['overview','entries','assistant']) $(id).hidden = id!==page;
  window.scrollTo(0,0);
  document.querySelectorAll('[data-page]').forEach(button=>{
    if (button.dataset.page===page) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  render();
}
function categories(selected) {
  fields.category.replaceChildren(...groups[fields.type.value].map(([name])=>make('option',name)));
  if (selected && Array.from(fields.category.options).some(option=>option.value===selected)) fields.category.value = selected;
}
function openEditor(item) {
  if (financialBusy) return false;
  editing = item?.id ?? null;
  form.reset();
  $('delete').hidden = !editing;
  $('form-status').textContent = '';
  $('voice-status').hidden = true;
  fields.type.value = item?.type ?? 'expense';
  categories(item?.category ?? 'Outras saídas');
  fields.date.value = item?.date ?? today();
  fields.description.value = item?.description ?? '';
  fields.amount.value = item ? (item.amount/100).toFixed(2).replace('.',',') : '';
  fields.account.value = item?.account || $('scope').value || accounts[0];
  fields.account.dataset.previous = fields.account.value;
  updatePrompt();
  $('editor').showModal();
  return true;
}
function parseAmount(raw) {
  const value = raw.trim().replace(/^R\$\s*/i,'');
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$|^\d+\.\d{1,2}$/.test(value)) return 0;
  const normalized = value.includes(',') || /\.\d{3}$/.test(value) ? value.replace(/\./g,'').replace(',','.') : value;
  const cents = Math.round(Number(normalized)*100);
  return Number.isSafeInteger(cents)&&cents<=99999999999?cents:0;
}
async function changeEntries(button, onError, action) {
  if (financialBusy) return;
  financialBusy = true;
  button.disabled = true;
  try { await action(); }
  catch (error) { onError.textContent = error.message || 'Não foi possível concluir.'; }
  finally { button.disabled = false; financialBusy = false; }
}

form.onsubmit = event=>{
  event.preventDefault();
  const amount = parseAmount(fields.amount.value);
  if (!amount || !fields.description.value.trim()) {
    $('form-status').textContent = 'Preencha a descrição e um valor maior que zero.';
    return;
  }
  const entry = {amount};
  for (const key of ['description','type','category','account','date']) entry[key] = fields[key].value.trim();
  const id = editing;
  changeEntries(event.submitter || form.querySelector('button.primary'),$('form-status'),async()=>{
    await api(id?'/entries/'+id:'/entries',{method:id?'PUT':'POST',data:entry});
    if (page==='overview') $('month').value = entry.date.slice(0,7);
    $('editor').close();
    await refreshAfterSave('Lançamento salvo.');
  });
};
$('delete').onclick = ()=>{
  if (financialBusy || !confirm('Excluir este lançamento?')) return;
  const id = editing;
  changeEntries($('delete'),$('form-status'),async()=>{
    await api('/entries/'+id,{method:'DELETE'});
    $('editor').close();
    await refreshAfterSave('Lançamento excluído.');
  });
};
function voiceEntry(transcript) {
  const normalized = normal(transcript);
  const type = /\b(recebi|ganhei|entrada|entrou)\b/.test(normalized)?'income':'expense';
  fields.type.value = type;
  categories(categoryMatches(normalized,type)[0] ?? groups[type].at(-1)[0]);
  fields.account.value = /\b(cartao|credito)\b/.test(normalized)?'Cartão de crédito':'Conta corrente';
  updatePrompt();
  fields.account.dataset.previous = fields.account.value;
  const spokenCents = normalized.match(/(\d+(?:[.,]\d+)?)\s*reais\s*(?:e\s*)?(\d{1,2})\s*centavos/);
  const raw = normalized.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/)?.[1];
  fields.amount.value = spokenCents ? spokenCents[1]+','+spokenCents[2].padStart(2,'0') : raw ?? '';
  fields.description.value = transcript.slice(0,100);
  if (/\bontem\b/.test(normalized)) {
    const date = new Date(today()+'T12:00:00Z');
    date.setUTCDate(date.getUTCDate()-1);
    fields.date.value = date.toISOString().slice(0,10);
  }
  $('voice-status').textContent = 'Confira os campos preenchidos pela voz antes de salvar.';
}
$('voice').onclick = ()=>{
  if (!openEditor()) return;
  const status = $('voice-status');
  status.hidden = false;
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech) { status.textContent = 'Reconhecimento de voz indisponível neste navegador. Preencha os campos manualmente.'; return; }
  const session = new Speech();
  recognition = session;
  session.lang = 'pt-BR';
  session.onresult = event=>{ if (recognition===session && $('editor').open) voiceEntry(event.results[0][0].transcript); };
  session.onerror = ()=>{ if (recognition===session) status.textContent = 'Não foi possível captar a voz. Confira a permissão do microfone ou preencha os campos manualmente.'; };
  session.onnomatch = ()=>{ status.textContent = 'A fala não foi reconhecida. Preencha os campos manualmente.'; };
  try { session.start(); status.textContent = 'Ouvindo… Experimente dizer “Gastei 35 reais no almoço no cartão”.'; }
  catch { status.textContent = 'Não foi possível iniciar o microfone.'; }
};
$('editor').addEventListener('close',()=>{ recognition?.abort(); recognition = undefined; });
async function sendQuestion(question) {
  if (!question.trim() || $('question').disabled) return;
  const mine = make('p',question);
  mine.className = 'bubble mine';
  const response = make('p','Calculando…');
  response.className = 'bubble';
  const messages = $('messages');
  messages.append(mine,response);
  messages.scrollTop = messages.scrollHeight;
  const input = $('question');
  const send = $('chat-form').querySelector('button');
  input.value = '';
  input.disabled = send.disabled = true;
  try {
    const result = await api('/chat',{method:'POST',data:{question}});
    response.textContent = result.text;
    if (result.mode === 'local' && $('chat-mode').dataset.ai === 'true') {
      $('chat-mode').textContent = 'A última resposta usou o modo local.';
    } else if (result.mode === 'ia') {
      $('chat-mode').textContent = 'IA para interpretar perguntas · cálculos feitos pelo Caderno';
    }
  } catch (error) {
    response.textContent = error.message || 'Não foi possível calcular agora.';
  } finally {
    input.disabled = send.disabled = false;
    messages.scrollTop = messages.scrollHeight;
    if (page === 'assistant') input.focus();
  }
}
$('chat-form').onsubmit = event=>{event.preventDefault();sendQuestion($('question').value);};
document.querySelectorAll('.suggestions button').forEach(button=>button.onclick=()=>sendQuestion(button.textContent));
document.querySelectorAll('[data-page]').forEach(button=>button.onclick=()=>navigate(button.dataset.page));
for (const id of ['month','account-filter','type-filter']) $(id).onchange = render;
function updatePrompt() {
  fields.description.placeholder = fields.type.value==='income'?'O que você recebeu?':'Em que você gastou?';
}
fields.type.onchange = ()=>{
  categories(groups[fields.type.value].at(-1)[0]);
  updatePrompt();
};
for (const [id,step] of [['prev',-1],['next',1]]) {
  $(id).onclick = ()=>{
    const date = new Date(($('month').value || today().slice(0,7))+'-01T12:00:00Z');
    date.setUTCMonth(date.getUTCMonth()+step);
    $('month').value = date.toISOString().slice(0,7);
    render();
  };
}
let accountTarget;
for (const select of [$('scope'),fields.account]) {
  select.onchange = ()=>{
    if (select.selectedIndex!==select.options.length-1) {
      select.dataset.previous = select.value;
      render();
      return;
    }
    select.value = select.dataset.previous ?? (select===fields.account ? accounts[0] : '');
    accountTarget = select;
    $('account-form').reset();
    $('account-status').textContent = '';
    $('account-dialog').showModal();
  };
}
$('cancel-account').onclick = ()=>$('account-dialog').close();
$('account-form').onsubmit = event=>{
  event.preventDefault();
  const name = $('account-form').elements.namedItem('name').value.trim();
  changeEntries(event.submitter,$('account-status'),async()=>{
    await api('/accounts',{method:'POST',data:{name}});
    accounts.push(name);
    accountOptions();
    accountTarget.value = name;
    accountTarget.dataset.previous = name;
    $('account-dialog').close();
    render();
  });
};
$('new').onclick = ()=>openEditor();
$('close').onclick = ()=>$('editor').close();
$('demo').onclick = ()=>changeEntries($('demo'),$('notice'),async()=>{
  await api('/demo',{method:'POST',data:{}});
  $('month').value = today().slice(0,7);
  await refreshAfterSave('Lançamentos de exemplo adicionados.');
});
$('clear-demo').onclick = ()=>changeEntries($('clear-demo'),$('notice'),async()=>{
  await api('/demo',{method:'DELETE'});
  await refreshAfterSave('Lançamentos de exemplo removidos.');
});
$('logout').onclick = async ()=>{
  try {
    await api('/auth/logout',{method:'POST',data:{}});
    location.replace('/login');
  } catch (error) {
    $('notice').textContent = error.message || 'Não foi possível sair. Tente novamente.';
  }
};

window.addEventListener('pageshow',event=>{if (event.persisted) location.reload();});
accountOptions();
render();
Promise.all([api('/me'),refresh()]).then(([me])=>{
  $('user-email').textContent = me.email;
  $('chat-mode').dataset.ai = String(me.aiConfigured);
  $('chat-mode').textContent = me.aiConfigured
    ? 'IA para interpretar perguntas · cálculos feitos pelo Caderno'
    : 'Modo local · perguntas sobre mês, categoria e meio de pagamento';
}).catch(error=>{ $('notice').textContent = error.message || 'Não foi possível carregar seus dados.'; });
