'use strict';
const $=s=>document.querySelector(s);
const R=v=>(+v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const D=s=>s?s.split('-').reverse().join('/'):'';
const today=()=>{const d=new Date();return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10)};
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const cl=v=>v<0?'bad':'';
const BOX={giro:'Capital de giro',sal:'Salário pessoal',cresc:'Crescimento da empresa',res:'Reserva de segurança',conf:'Fundo da confeitaria'};
const CATS=['Aluguel','Água','Energia','Alimentação','Internet e telefone','Transporte','Saúde','Dívidas','Outras despesas'];
let S,tab='inicio',sub='caixas',rep={from:today().slice(0,8)+'01',to:today()};

/* ---------- Banco local (IndexedDB) ---------- */
const idb=()=>new Promise((ok,no)=>{const r=indexedDB.open('meucaixa',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
async function load(){const d=await idb();return new Promise(ok=>{const q=d.transaction('kv').objectStore('kv').get('db');q.onsuccess=()=>ok(q.result)})}
async function save(){const d=await idb();return new Promise((ok,no)=>{const t=d.transaction('kv','readwrite');t.objectStore('kv').put(S,'db');t.oncomplete=ok;t.onerror=()=>no(t.error)})}
const def=()=>({days:[],debts:[],personal:[],products:[],moves:[],cfg:{pct:{giro:50,sal:20,cresc:10,res:10,conf:10},debtPct:10,goal:5000,pin:'',lastBackup:null},goals:{res:5000,debt:0,cap:5000,conf:50000}});

/* ---------- Cálculos ---------- */
const dayRev=d=>d.items.reduce((a,i)=>a+i.sold*i.price-i.disc,0);
const dayProd=d=>d.ing+d.emb+d.gas;
const dayOp=d=>d.transp+d.outras;
const dayProfit=d=>dayRev(d)-dayProd(d)-dayOp(d);
const inP=(date,a,b)=>date>=a&&date<=b;
const paid=x=>x.pays.reduce((a,p)=>a+p.val,0);
const owed=x=>x.status==='quitada'?0:Math.max(0,x.cur-paid(x));
const effSt=x=>x.status==='quitada'?'quitada':x.status==='negociada'?'negociada':(x.due&&x.due<today()?'atrasada':'em dia');
function boxes(){
  const c=S.cfg,b={giro:0,sal:0,cresc:0,res:0,conf:0,div:0};
  for(const d of S.days){const p=dayProfit(d);if(p<=0)continue;const hold=p*c.debtPct/100;b.div+=hold;const x=p-hold;for(const k in c.pct)b[k]+=x*c.pct[k]/100}
  for(const m of S.moves){if(m.from)b[m.from]-=m.val;if(m.to)b[m.to]+=m.val}   // transferência: nunca é receita
  for(const p of S.personal)b.sal-=p.val;
  for(const x of S.debts)for(const p of x.pays)b.div-=p.val;
  return b;
}
function sumP(a,b){
  const ds=S.days.filter(d=>inP(d.date,a,b));
  const r={rev:0,prod:0,op:0,profit:0,ret:0,inv:0};
  ds.forEach(d=>{r.rev+=dayRev(d);r.prod+=dayProd(d);r.op+=dayOp(d)});r.profit=r.rev-r.prod-r.op;
  S.moves.filter(m=>inP(m.date,a,b)).forEach(m=>{if(!m.to&&m.from==='sal')r.ret+=m.val;if(m.from==='giro'&&m.to==='cresc'||m.to==='cresc'&&!m.from)r.inv+=m.val});
  S.personal.filter(p=>inP(p.date,a,b)).forEach(p=>r.ret+=p.val);
  r.pers=S.personal.filter(p=>inP(p.date,a,b)).reduce((s,p)=>s+p.val,0);
  r.days=ds;return r;
}
function remainingWork(){const n=new Date(),end=new Date(n.getFullYear(),n.getMonth()+1,0).getDate();let c=0;for(let d=n.getDate();d<=end;d++)if(new Date(n.getFullYear(),n.getMonth(),d).getDay()!==0)c++;return c}
const prodCost=p=>p.ings.reduce((a,i)=>a+i.cost,0);
const unitCost=p=>p.yield?prodCost(p)/p.yield:0;

/* ---------- UI helpers ---------- */
function modal(title,fields,cb,del){
  const m=document.createElement('div');m.className='mod';
  m.innerHTML=`<form><h3>${title}</h3>${fields.map(f=>`<label>${f[1]}${f[2]==='sel'?`<select name="${f[0]}">${f[4].map(o=>`<option value="${o[0]}" ${o[0]==f[3]?'selected':''}>${o[1]}</option>`).join('')}</select>`:f[2]==='area'?`<textarea name="${f[0]}" rows="5">${esc(f[3])}</textarea>`:`<input name="${f[0]}" type="${f[2]}" value="${esc(f[3])}" ${f[2]==='number'?'step="0.01" inputmode="decimal"':''}>`}</label>`).join('')}<div class="row"><button type="button" class="g">Cancelar</button><button>Salvar</button></div>${del?'<button type="button" class="x">Excluir</button>':''}</form>`;
  document.body.appendChild(m);const f=m.querySelector('form');
  m.querySelector('.g').onclick=()=>m.remove();
  if(del)m.querySelector('.x').onclick=async()=>{if(confirm('Excluir definitivamente? Esta ação não pode ser desfeita.')){del();await save();m.remove();render()}};
  f.onsubmit=async e=>{e.preventDefault();const o={};fields.forEach(x=>{const v=f.elements[x[0]].value;o[x[0]]=x[2]==='number'?(+v||0):v});if(cb(o)===false)return;await save();m.remove();render()};
}
function bars(rows){ // rows:[{l,a,b}] a=faturamento b=lucro
  const mx=Math.max(1,...rows.map(r=>Math.max(r.a,r.b)));const w=300/rows.length;
  return `<svg viewBox="0 0 300 120" style="width:100%">${rows.map((r,i)=>`<rect x="${i*w+2}" y="${100-r.a/mx*95}" width="${w/2-2}" height="${r.a/mx*95}" fill="var(--ac)"/><rect x="${i*w+w/2}" y="${100-Math.max(0,r.b)/mx*95}" width="${w/2-2}" height="${Math.max(0,r.b)/mx*95}" fill="var(--ok)"/><text x="${i*w+w/2}" y="114" font-size="7" text-anchor="middle" fill="var(--mut)">${r.l}</text>`).join('')}</svg><div class="k"><b style="color:var(--ac)">■</b> Faturamento <b style="color:var(--ok)">■</b> Lucro</div>`;
}
const last=n=>{const o=[];for(let i=n-1;i>=0;i--){const d=new Date();d.setDate(d.getDate()-i);o.push(new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10))}return o};
const card=(k,v,c='')=>`<div class="card"><div class="k">${k}</div><div class="v ${c}">${v}</div></div>`;

/* ---------- Telas ---------- */
function inicio(){
  const t=today(),m=t.slice(0,8)+'01',mo=sumP(m,t),dy=sumP(t,t),b=boxes();
  const debt=S.debts.reduce((a,x)=>a+owed(x),0),over=S.debts.filter(x=>effSt(x)==='atrasada').reduce((a,x)=>a+owed(x),0);
  const sal=S.moves.filter(x=>x.from==='sal'&&!x.to&&inP(x.date,m,t)).reduce((a,x)=>a+x.val,0)+mo.pers;
  const total=b.giro+b.sal+b.cresc+b.res+b.conf+b.div;
  const rows=last(14).map(d=>{const s=sumP(d,d);return{l:d.slice(8),a:s.rev,b:s.profit}});
  const mg=S.cfg.goal,miss=Math.max(0,mg-mo.rev),rd=remainingWork();
  return `<h1>Meu Caixa</h1>${backupWarn()}
  <div class="card hero"><div class="k">Saldo disponível (todas as caixas)</div><div class="v ${cl(total)}">${R(total)}</div></div>
  <div class="grid">${card('Faturamento hoje',R(dy.rev))}${card('Faturamento do mês',R(mo.rev))}${card('Custos de produção',R(mo.prod))}${card('Despesas operacionais',R(mo.op))}${card('Lucro líquido estimado',R(mo.profit),cl(mo.profit))}${card('Salário retirado (mês)',R(sal))}${card('Capital de giro',R(b.giro),cl(b.giro))}${card('Dinheiro acumulado',R(b.cresc+b.res+b.conf))}${card('Total das dívidas',R(debt),debt?'bad':'')}${card('Contas atrasadas',R(over),over?'bad':'')}${card('Reserva de emergência',R(b.res))}${card('Fundo da confeitaria',R(b.conf))}</div>
  <h2>Meta do mês: ${R(mg)}</h2><div class="card"><div class="bar"><i style="width:${Math.min(100,mo.rev/mg*100||0)}%"></i></div>
  <p>${(mo.rev/mg*100||0).toFixed(1)}% atingido · ${mo.rev>=mg?'<b class="ok">meta batida</b>':`faltam <b>${R(miss)}</b>`}<br>${mo.rev<mg&&rd?`Vender <b>${R(miss/rd)}</b> por dia nos ${rd} dias de trabalho que restam (exceto domingos).`:''}</p></div>
  <h2>Últimos 14 dias</h2><div class="card">${bars(rows)}</div>`;
}
function backupWarn(){const l=S.cfg.lastBackup;const days=l?Math.floor((Date.now()-l)/864e5):null;
  return days===null||days>=7?`<div class="warn">${days===null?'Você ainda não fez backup.':`Último backup há ${days} dias.`} Seus dados ficam só neste aparelho: se perder o celular ou limpar os dados do Safari, eles somem. <a href="#" data-a="goConf">Fazer backup</a></div>`:''}

function lancar(){
  const ds=[...S.days].sort((a,b)=>b.date.localeCompare(a.date));
  return `<h1>Fechamento do dia</h1><button class="big" data-a="newDay">+ Novo fechamento</button>
  ${ds.length?ds.map(d=>`<div class="card li" data-a="editDay" data-id="${d.id}" style="display:flex"><div><b>${D(d.date)}</b><div class="k">${d.items.map(i=>esc(i.name)).join(', ')}</div></div><div style="text-align:right"><div>${R(dayRev(d))}</div><div class="${cl(dayProfit(d))}" style="font-size:13px">lucro ${R(dayProfit(d))}</div></div></div>`).join(''):'<p class="k">Nenhum fechamento ainda. Toque em “Novo fechamento” para registrar as vendas do dia.</p>'}`;
}
function dayForm(d){
  const isNew=!d;d=d||{id:uid(),date:today(),items:[{name:'',prod:0,sold:0,price:0,disc:0}],ing:0,emb:0,gas:0,transp:0,outras:0};
  const m=document.createElement('div');m.className='mod';
  const item=i=>`<div class="it"><input list="pl" placeholder="Produto (ex.: Bolo no pote)" data-f="name" value="${esc(i.name)}"><div class="row"><label>Produzido<input type="number" inputmode="decimal" data-f="prod" value="${i.prod}"></label><label>Vendido<input type="number" inputmode="decimal" data-f="sold" value="${i.sold}"></label></div><div class="row"><label>Preço unit.<input type="number" step="0.01" inputmode="decimal" data-f="price" value="${i.price}"></label><label>Descontos R$<input type="number" step="0.01" inputmode="decimal" data-f="disc" value="${i.disc}"></label></div><button type="button" class="g s" data-rm>Remover produto</button></div>`;
  const cf=(k,l)=>`<label>${l}<input type="number" step="0.01" inputmode="decimal" name="${k}" value="${d[k]}"></label>`;
  m.innerHTML=`<form class="box"><h3>${isNew?'Novo':'Editar'} fechamento</h3><label>Data<input type="date" name="date" value="${d.date}"></label><datalist id="pl">${S.products.map(p=>`<option>${esc(p.name)}`).join('')}</datalist><div id="its">${d.items.map(item).join('')}</div><button type="button" class="g big" id="add">+ Outro produto</button>${cf('ing','Custo dos ingredientes R$')}${cf('emb','Custo das embalagens R$')}${cf('gas','Gás e energia de produção R$')}${cf('transp','Transporte e combustível R$')}${cf('outras','Outras despesas R$')}<div class="card"><div class="k">Faturamento</div><div class="v" id="r1"></div><div class="k">Lucro calculado</div><div class="v" id="r2"></div></div><div class="row"><button type="button" class="g" id="cn">Cancelar</button><button>Salvar</button></div>${isNew?'':'<button type="button" class="x" id="dl">Excluir fechamento</button>'}</form>`;
  document.body.appendChild(m);const f=m.querySelector('form');
  const read=()=>{const o={id:d.id,date:f.date.value,items:[],ing:+f.ing.value||0,emb:+f.emb.value||0,gas:+f.gas.value||0,transp:+f.transp.value||0,outras:+f.outras.value||0};
    f.querySelectorAll('.it').forEach(e=>{const g=k=>e.querySelector(`[data-f=${k}]`).value;o.items.push({name:g('name'),prod:+g('prod')||0,sold:+g('sold')||0,price:+g('price')||0,disc:+g('disc')||0})});return o};
  const calc=()=>{const o=read();f.querySelector('#r1').textContent=R(dayRev(o));const p=dayProfit(o);const e=f.querySelector('#r2');e.textContent=R(p);e.className='v '+(p<0?'bad':'ok')};
  f.oninput=e=>{if(e.target.dataset.f==='name'){const p=S.products.find(x=>x.name===e.target.value);if(p){const pr=e.target.parentNode.querySelector('[data-f=price]');if(!+pr.value)pr.value=p.price}}calc()};
  f.onclick=e=>{if(e.target.hasAttribute('data-rm')&&f.querySelectorAll('.it').length>1){e.target.closest('.it').remove();calc()}};
  f.querySelector('#add').onclick=()=>{f.querySelector('#its').insertAdjacentHTML('beforeend',item({name:'',prod:0,sold:0,price:0,disc:0}))};
  f.querySelector('#cn').onclick=()=>m.remove();
  if(!isNew)f.querySelector('#dl').onclick=async()=>{if(confirm('Excluir este fechamento? Esta ação não pode ser desfeita.')){S.days=S.days.filter(x=>x.id!==d.id);await save();m.remove();render()}};
  f.onsubmit=async e=>{e.preventDefault();const o=read();if(!o.date)return alert('Informe a data.');const i=S.days.findIndex(x=>x.id===d.id);i<0?S.days.push(o):S.days[i]=o;await save();m.remove();render()};
  calc();
}

function financeiro(){
  const chips=[['caixas','Caixas'],['dividas','Dívidas'],['pessoal','Pessoal'],['produtos','Produtos']].map(c=>`<button class="${sub===c[0]?'on':''}" data-a="sub" data-id="${c[0]}">${c[1]}</button>`).join('');
  return `<h1>Financeiro</h1><div class="chips">${chips}</div>`+({caixas,dividas,pessoal,produtos}[sub])();
}
function caixas(){
  const b=boxes(),mv=[...S.moves].sort((a,c)=>c.date.localeCompare(a.date)).slice(0,15);
  return `<div class="grid">${Object.keys(BOX).map(k=>card(BOX[k],R(b[k]),cl(b[k]))).join('')}</div>
  ${card('Reservado para dívidas (separado antes da divisão)',R(b.div),cl(b.div))}
  <div class="row"><button data-a="move">Transferir</button><button class="g" data-a="wd">Retirar dinheiro</button></div>
  <p class="k">Só o lucro (faturamento − custos − despesas) é dividido. Antes, ${S.cfg.debtPct}% vai para a reserva de dívidas. Transferências e retiradas nunca contam como receita.</p>
  <h2>Movimentações</h2><div class="card">${mv.length?mv.map(m=>`<div class="li" data-a="editMove" data-id="${m.id}"><span>${D(m.date)} · ${m.from?BOX[m.from]:'Externo'} → ${m.to?BOX[m.to]:'Retirada'}</span><b>${R(m.val)}</b></div>`).join(''):'<span class="k">Nenhuma movimentação.</span>'}</div>`;
}
function dividas(){
  const t=today(),act=S.debts.filter(x=>effSt(x)!=='quitada'),tot=act.reduce((a,x)=>a+owed(x),0);
  const over=act.filter(x=>effSt(x)==='atrasada'),ov=over.reduce((a,x)=>a+owed(x),0);
  const soon=act.filter(x=>x.due>=t&&x.due<=new Date(Date.now()+7*864e5).toISOString().slice(0,10));
  const month=act.reduce((a,x)=>a+(x.parcVal||owed(x)/Math.max(1,x.parc||1)),0),b=boxes();
  const hist=S.debts.flatMap(x=>x.pays.map(p=>({...p,n:x.name}))).sort((a,c)=>c.date.localeCompare(a.date)).slice(0,10);
  return `<div class="grid">${card('Total das dívidas',R(tot),tot?'bad':'')}${card('Total vencido',R(ov),ov?'bad':'')}${card('Pagar por semana',R(month/4.33))}${card('Reservar por mês',R(month))}</div>
  <button class="big" data-a="newDebt">+ Cadastrar dívida</button>
  <h2>Planejamento</h2><div class="card"><p>Capital de giro protegido: <b>${R(b.giro)}</b> (não use para pagar dívidas).<br>Reserva para dívidas disponível: <b class="${cl(b.div)}">${R(b.div)}</b>.<br>${ov?(b.div>=ov?`Ela cobre os ${R(ov)} vencidos.`:`Faltam <b>${R(ov-Math.max(0,b.div))}</b> para quitar o vencido. Aumente o % de dívidas em Configurações ou negocie parcelas.`):'Nenhuma conta vencida.'}${S.debts.length&&!S.cfg.debtPct?'<br><b class="bad">Atenção: o % reservado para dívidas está em 0.</b>':''}</p>${over.length?'<div class="k">Ordem sugerida: menor valor vencido primeiro.</div>'+[...over].sort((a,c)=>owed(a)-owed(c)).map(x=>`<div class="li"><span>${esc(x.name)}</span><b>${R(owed(x))}</b></div>`).join(''):''}</div>
  ${soon.length?`<h2>Vencem em 7 dias</h2><div class="card">${soon.map(x=>`<div class="li"><span>${esc(x.name)} · ${D(x.due)}</span><b>${R(x.parcVal||owed(x))}</b></div>`).join('')}</div>`:''}
  <h2>Contas</h2>${S.debts.map(x=>`<div class="card" data-a="debt" data-id="${x.id}"><div class="li" style="border:0"><b>${esc(x.name)}</b><b>${R(owed(x))}</b></div><div class="k">${effSt(x)} · vence ${D(x.due)} · ${x.parc||1}x de ${R(x.parcVal)}</div></div>`).join('')||'<p class="k">Nenhuma dívida cadastrada.</p>'}
  <h2>Histórico de pagamentos</h2><div class="card">${hist.map(p=>`<div class="li"><span>${D(p.date)} · ${esc(p.n)}</span><b>${R(p.val)}</b></div>`).join('')||'<span class="k">Sem pagamentos.</span>'}</div>`;
}
function pessoal(){
  const m=today().slice(0,7),l=S.personal.filter(p=>p.date.startsWith(m)),tot=l.reduce((a,p)=>a+p.val,0);
  const by=CATS.map(c=>[c,l.filter(p=>p.cat===c).reduce((a,p)=>a+p.val,0)]).filter(x=>x[1]);
  return `<p class="k">Despesas pessoais saem da caixa Salário pessoal e nunca entram no lucro da empresa.</p><button class="big" data-a="newPers">+ Despesa pessoal</button>
  <div class="card"><div class="k">Total no mês</div><div class="v">${R(tot)}</div>${by.map(x=>`<div class="li"><span>${x[0]}</span><b>${R(x[1])}</b></div>`).join('')}</div>
  <h2>Lançamentos</h2><div class="card">${[...S.personal].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,30).map(p=>`<div class="li" data-a="editPers" data-id="${p.id}"><span>${D(p.date)} · ${p.cat}${p.desc?' · '+esc(p.desc):''}</span><b>${R(p.val)}</b></div>`).join('')||'<span class="k">Nada ainda.</span>'}</div>`;
}
function produtos(){
  const ps=[...S.products].sort((a,b)=>(b.price-unitCost(b))-(a.price-unitCost(a)));
  return `<button class="big" data-a="newProd">+ Cadastrar produto</button>${ps.map(p=>{const u=unitCost(p),l=p.price-u;return `<div class="card" data-a="editProd" data-id="${p.id}"><b>${esc(p.name)}</b><div class="k">Receita ${R(prodCost(p))} · rende ${p.yield} · custo/un ${R(u)}</div><div>Venda ${R(p.price)} · lucro/un <b class="${cl(l)}">${R(l)}</b> · margem <b>${p.price?(l/p.price*100).toFixed(0):0}%</b></div></div>`}).join('')||'<p class="k">Cadastre seus produtos para ver qual rende mais. A lista é ordenada pelo maior lucro por unidade.</p>'}`;
}

function relatorios(){
  const r=sumP(rep.from,rep.to),days=[...r.days].sort((a,b)=>a.date.localeCompare(b.date));
  const rows=days.slice(-14).map(d=>({l:d.date.slice(8),a:dayRev(d),b:dayProfit(d)}));
  return `<h1>Relatórios</h1><div class="chips"><button data-a="per" data-id="d">Hoje</button><button data-a="per" data-id="w">7 dias</button><button data-a="per" data-id="m">Mês</button><button data-a="per" data-id="y">Ano</button></div>
  <div class="row"><label>De<input type="date" id="rf" value="${rep.from}"></label><label>Até<input type="date" id="rt" value="${rep.to}"></label></div>
  <div class="grid">${card('Faturamento',R(r.rev))}${card('Custos de produção',R(r.prod))}${card('Despesas operacionais',R(r.op))}${card('Lucro',R(r.profit),cl(r.profit))}${card('Retiradas e despesas pessoais',R(r.ret))}${card('Investimentos (→ crescimento)',R(r.inv))}</div>
  ${rows.length?`<h2>Evolução</h2><div class="card">${bars(rows)}</div>`:''}
  <div class="card" style="overflow:auto"><table><tr><th>Dia</th><th>Fatur.</th><th>Custos</th><th>Lucro</th></tr>${days.map(d=>`<tr><td>${D(d.date)}</td><td>${R(dayRev(d))}</td><td>${R(dayProd(d)+dayOp(d))}</td><td>${R(dayProfit(d))}</td></tr>`).join('')}</table></div>
  <div class="row"><button data-a="csv">Exportar CSV</button><button class="g" data-a="print">Salvar PDF</button></div>`;
}

function config(){
  const c=S.cfg,p=c.pct,g=S.goals,l=c.lastBackup?new Date(c.lastBackup).toLocaleString('pt-BR'):'nunca';
  return `<h1>Configurações</h1>
  <div class="card"><b>Divisão do lucro</b><div class="k">Soma das 5 caixas deve ser 100%.</div><button class="big g" data-a="pct">${Object.keys(BOX).map(k=>`${BOX[k].split(' ')[0]} ${p[k]}%`).join(' · ')}<br>Dívidas retidas antes: ${c.debtPct}%</button></div>
  <div class="card"><b>Metas</b><button class="big g" data-a="goals">Faturamento ${R(c.goal)}/mês · Reserva ${R(g.res)} · Dívidas ${R(g.debt)} · Capital ${R(g.cap)} · Confeitaria ${R(g.conf)}</button><div class="row"><button class="g s" data-a="setg" data-id="5000">R$ 5.000</button><button class="g s" data-a="setg" data-id="7500">R$ 7.500</button><button class="g s" data-a="setg" data-id="10000">R$ 10.000</button></div></div>
  <div class="card"><b>Metas de acumulação</b>${[['res','Reserva de emergência','res'],['cap','Capital da empresa','giro'],['conf','Fundo da confeitaria','conf']].map(x=>{const v=boxes()[x[2]];return `<div class="k" style="margin-top:8px">${x[1]}: ${R(v)} de ${R(g[x[0]])}</div><div class="bar"><i style="width:${Math.max(0,Math.min(100,v/g[x[0]]*100||0))}%"></i></div>`}).join('')}</div>
  <div class="card"><b>Backup</b><div class="k">Último backup: ${l}. Dados ficam só neste aparelho; se perder o celular ou limpar os dados do Safari, eles somem sem backup. Salve o arquivo no iCloud Drive.</div><div class="row"><button data-a="exp">Exportar backup</button><button class="g" data-a="imp">Restaurar</button></div><input type="file" id="fi" accept=".json" hidden></div>
  <div class="card"><b>Bloqueio</b><button class="big g" data-a="pin">${c.pin?'Alterar / remover PIN':'Criar PIN'}</button><div class="k">O PIN impede que alguém abra o app no seu celular, mas não criptografa os dados.</div></div>`;
}

function render(){
  $('#nav').innerHTML=[['inicio','Início'],['lancar','Lançar'],['fin','Financeiro'],['rel','Relatórios'],['conf','Config.']].map(t=>`<button class="${tab===t[0]?'on':''}" data-a="tab" data-id="${t[0]}">${t[1]}</button>`).join('');
  $('#app').innerHTML={inicio,lancar,fin:financeiro,rel:relatorios,conf:config}[tab]();
}

/* ---------- Ações ---------- */
const opts=Object.keys(BOX).map(k=>[k,BOX[k]]);
async function exportBackup(){const blob=new Blob([JSON.stringify({app:'meucaixa',v:1,at:new Date().toISOString(),data:S})],{type:'application/json'});const f=new File([blob],`meucaixa-backup-${today()}.json`,{type:'application/json'});
  S.cfg.lastBackup=Date.now();await save();
  if(navigator.canShare&&navigator.canShare({files:[f]})){try{await navigator.share({files:[f]});return render()}catch(e){if(e.name==='AbortError')return}}
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=f.name;a.click();render();
}
function csv(){const r=sumP(rep.from,rep.to),L=[['Data','Produtos','Faturamento','Producao','Operacionais','Lucro']];
  r.days.sort((a,b)=>a.date.localeCompare(b.date)).forEach(d=>L.push([D(d.date),d.items.map(i=>i.name).join(' + '),dayRev(d),dayProd(d),dayOp(d),dayProfit(d)].map(x=>typeof x==='number'?x.toFixed(2).replace('.',','):`"${x}"`)));
  const blob=new Blob(['\ufeff'+L.map(x=>x.join(';')).join('\n')],{type:'text/csv'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`relatorio-${rep.from}_${rep.to}.csv`;a.click();
}
async function sha(s){const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('meucaixa'+s));return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')}
const find=(arr,id)=>arr.find(x=>x.id===id);
const act={
  tab:id=>{tab=id;render();scrollTo(0,0)},sub:id=>{sub=id;render()},goConf:()=>{tab='conf';render()},
  newDay:()=>dayForm(),editDay:id=>dayForm(find(S.days,id)),
  move:()=>modal('Transferir entre caixas',[['date','Data','date',today()],['from','De','sel','giro',opts],['to','Para','sel','sal',opts],['val','Valor R$','number','']],o=>{if(o.val<=0||o.from===o.to)return alert('Informe um valor e caixas diferentes.')||false;S.moves.push({id:uid(),...o})}),
  wd:()=>modal('Retirar dinheiro',[['date','Data','date',today()],['from','De','sel','sal',opts],['val','Valor R$','number',''],['note','Observação','text','']],o=>{if(o.val<=0)return false;S.moves.push({id:uid(),...o})}),
  editMove:id=>{const m=find(S.moves,id);modal('Editar valor',[['date','Data','date',m.date],['val','Valor R$','number',m.val]],o=>Object.assign(m,o),()=>S.moves=S.moves.filter(x=>x.id!==id))},
  newDebt:()=>debtForm(),debt:id=>debtForm(find(S.debts,id)),
  newPers:()=>modal('Despesa pessoal',[['date','Data','date',today()],['cat','Categoria','sel',CATS[0],CATS.map(c=>[c,c])],['val','Valor R$','number',''],['desc','Descrição','text','']],o=>{if(o.val<=0)return false;S.personal.push({id:uid(),...o})}),
  editPers:id=>{const p=find(S.personal,id);modal('Editar despesa',[['date','Data','date',p.date],['cat','Categoria','sel',p.cat,CATS.map(c=>[c,c])],['val','Valor R$','number',p.val],['desc','Descrição','text',p.desc]],o=>Object.assign(p,o),()=>S.personal=S.personal.filter(x=>x.id!==id))},
  newProd:()=>prodForm(),editProd:id=>prodForm(find(S.products,id)),
  per:id=>{const t=today(),d=new Date();if(id==='d')rep={from:t,to:t};if(id==='w'){d.setDate(d.getDate()-6);rep={from:new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10),to:t}}if(id==='m')rep={from:t.slice(0,8)+'01',to:t};if(id==='y')rep={from:t.slice(0,4)+'-01-01',to:t};render()},
  csv,print:()=>window.print(),exp:exportBackup,imp:()=>$('#fi').click(),
  pct:()=>modal('Divisão do lucro (%)',[...Object.keys(BOX).map(k=>[k,BOX[k],'number',S.cfg.pct[k]]),['debtPct','Reter para dívidas antes (%)','number',S.cfg.debtPct]],o=>{const s=Object.keys(BOX).reduce((a,k)=>a+o[k],0);if(Math.abs(s-100)>.01||o.debtPct<0||o.debtPct>50)return alert(`As cinco caixas somam ${s}%. Precisam somar 100%. Retenção de dívidas: de 0 a 50%.`)||false;Object.keys(BOX).forEach(k=>S.cfg.pct[k]=o[k]);S.cfg.debtPct=o.debtPct}),
  goals:()=>modal('Metas',[['goal','Faturamento mensal R$','number',S.cfg.goal],['res','Reserva de emergência R$','number',S.goals.res],['debt','Quitação das dívidas R$','number',S.goals.debt],['cap','Capital da empresa R$','number',S.goals.cap],['conf','Fundo da confeitaria R$','number',S.goals.conf]],o=>{S.cfg.goal=o.goal||1;Object.assign(S.goals,{res:o.res,debt:o.debt,cap:o.cap,conf:o.conf})}),
  setg:async id=>{S.cfg.goal=+id;await save();render()},
  pin:()=>modal('PIN de bloqueio',[['pin','Novo PIN (4+ dígitos; vazio remove)','password','']],o=>{if(o.pin&&String(o.pin).length<4)return alert('Use ao menos 4 dígitos.')||false;sha(String(o.pin)).then(h=>{S.cfg.pin=o.pin?h:'';save().then(render)});return false}),
};
function debtForm(x){
  const n=!x;x=x||{id:uid(),name:'',orig:0,cur:0,due:today(),parc:1,parcVal:0,juros:0,status:'em dia',pays:[]};
  modal(n?'Nova dívida':'Editar dívida',[['name','Credor / conta','text',x.name],['orig','Valor original R$','number',x.orig],['cur','Valor atualizado R$ (com juros e multa)','number',x.cur],['due','Vencimento','date',x.due],['parc','Parcelas','number',x.parc],['parcVal','Valor da parcela R$','number',x.parcVal],['juros','Juros e multas R$','number',x.juros],['status','Status','sel',x.status,[['em dia','Em dia'],['atrasada','Atrasada'],['negociada','Negociada'],['quitada','Quitada']]],...(n?[]:[['pay','Registrar pagamento R$ (hoje)','number','']])],o=>{
    if(!o.name)return alert('Informe o credor.')||false;const pay=o.pay;delete o.pay;if(!o.cur)o.cur=o.orig;Object.assign(x,o);
    if(pay>0){x.pays.push({date:today(),val:pay});if(owed(x)<=0)x.status='quitada'}
    if(n)S.debts.push(x)},n?null:()=>S.debts=S.debts.filter(d=>d.id!==x.id));
}
function prodForm(p){
  const n=!p;p=p||{id:uid(),name:'',ings:[],yield:1,price:0};
  modal(n?'Novo produto':'Editar produto',[['name','Nome','text',p.name],['ings','Ingredientes (uma linha: nome; custo usado R$)','area',p.ings.map(i=>`${i.n}; ${String(i.cost).replace('.',',')}`).join('\n')],['yield','Rendimento (unidades)','number',p.yield],['price','Preço de venda R$','number',p.price]],o=>{
    if(!o.name||o.yield<=0)return alert('Informe nome e rendimento.')||false;
    o.ings=o.ings.split('\n').map(l=>l.split(';')).filter(a=>a[0].trim()).map(a=>({n:a[0].trim(),cost:parseFloat((a[1]||'0').replace(/\./g,'').replace(',','.'))||0}));
    Object.assign(p,o);if(n)S.products.push(p)},n?null:()=>S.products=S.products.filter(d=>d.id!==p.id));
}
document.addEventListener('click',e=>{const t=e.target.closest('[data-a]');if(!t)return;e.preventDefault();const f=act[t.dataset.a];f&&f(t.dataset.id)});
document.addEventListener('change',async e=>{
  if(e.target.id==='rf'||e.target.id==='rt'){rep={from:$('#rf').value||rep.from,to:$('#rt').value||rep.to};render()}
  if(e.target.id==='fi'){const f=e.target.files[0];if(!f)return;try{const j=JSON.parse(await f.text());if(j.app!=='meucaixa'||!j.data)throw 0;
    if(!confirm('Restaurar este backup vai SUBSTITUIR todos os dados atuais. Continuar?'))return;
    if(confirm('Quer baixar um backup dos dados atuais antes? (recomendado)'))await exportBackup();
    S=Object.assign(def(),j.data);await save();render();alert('Backup restaurado.')}catch(_){alert('Arquivo inválido. Use um backup gerado pelo Meu Caixa.')}}
});

/* ---------- Início ---------- */
async function unlock(){
  if(!S.cfg.pin)return;const L=$('#lock');L.hidden=false;
  L.innerHTML='<h1>Meu Caixa</h1><input id="pi" type="password" inputmode="numeric" placeholder="PIN"><button id="pb">Entrar</button>';
  const go=async()=>{if(await sha($('#pi').value)===S.cfg.pin){L.hidden=true;L.innerHTML=''}else{$('#pi').value='';$('#pi').placeholder='PIN incorreto'}};
  $('#pb').onclick=go;$('#pi').onkeydown=e=>e.key==='Enter'&&go();
}
(async()=>{
  try{S=Object.assign(def(),await load()||{})}catch(e){S=def();alert('Não foi possível abrir o banco local. Os dados não serão salvos nesta sessão (modo privado do Safari?).')}
  if(navigator.storage&&navigator.storage.persist)navigator.storage.persist();
  if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
  render();unlock();
})();
