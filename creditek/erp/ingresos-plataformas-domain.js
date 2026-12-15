(function(root){
'use strict';
const names={payjoy:'PayJoy',alo:'Aló Credit',krediya:'KrediYA',addi:'Addi'};
function cents(value){
 const m=/^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
 if(!m)throw Error('Importe inválido');
 const n=Number(m[2])*100+Number((m[3]||'').padEnd(2,'0'));
 if(!Number.isSafeInteger(n))throw Error('Importe fuera de rango');
 return m[1]?-n:n;
}
function day(value){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw Error('Fecha inválida');
 return value;
}
function platform(description){
 return ({'PAGO DE PROV PAYJOY COLOMBIA':'payjoy','PAGO DE PROV ALO CREDIT SAS':'alo','PAGO INTERBANC KREDIYA SAS':'krediya','PAGO DE PROV ADELANTE SOLUCI':'addi'})[description]||null;
}
function build(data,from,to,selected=''){
 day(from);day(to);if(Number(to.slice(0,4))-Number(from.slice(0,4))>10)throw Error('Consulta hasta diez años por vez');if(from>to)throw Error('Período invertido');
 if(selected&&selected!=='meico'&&!names[selected])throw Error('Plataforma inválida');
 const seen=new Map(),details=[],meico=[],unclassified=[];let duplicates=0;
 for(const r of data.bank){
  day(r.date);
  if(!r.key||!r.source||!r.page)throw Error('Falta procedencia del extracto');
  const value=cents(r.amount),signature=JSON.stringify([r.date,r.description,value,r.balance]);
  if(seen.has(r.key)){if(seen.get(r.key)!==signature)throw Error('Conflicto en una línea del extracto');duplicates++;continue;}
  seen.set(r.key,signature);
  if(r.date<from||r.date>to||value<=0)continue;
  if(r.description==='PAGO DE PROV MEICO S.A.'){
   if(!selected||selected==='meico')meico.push({...r,cents:value});
   continue;
  }
  if(selected==='meico')continue;
  const p=platform(r.description);
  if(!p){if(/PAGO (DE PROV|INTERBANC)/.test(r.description))unclassified.push({...r,cents:value});continue;}
  if(!selected||selected===p)details.push({...r,platform:p,cents:value});
 }
 details.sort((a,b)=>a.date.localeCompare(b.date)||a.key.localeCompare(b.key));
 const months=[],byPlatform=Object.keys(names).filter(p=>!selected||p===selected).map(p=>({platform:p,total:0,count:0}));
 let month=from.slice(0,7);
 while(month<=to.slice(0,7)){
  const rows=details.filter(r=>r.date.startsWith(month)),values=Object.fromEntries(Object.keys(names).map(p=>[p,rows.filter(r=>r.platform===p).reduce((s,r)=>s+r.cents,0)]));
  months.push({month,covered:data.coveredMonths.includes(month),values,total:rows.reduce((s,r)=>s+r.cents,0),count:rows.length});
  if(month===to.slice(0,7))break;
  const [y,m]=month.split('-').map(Number);month=m===12?String(y+1).padStart(4,'0')+'-01':String(y).padStart(4,'0')+'-'+String(m+1).padStart(2,'0');
 }
 for(const row of details){const s=byPlatform.find(p=>p.platform===row.platform);s.total+=row.cents;s.count++;}
 // Manual confirmations are reference evidence only. Never add them to statement receipts.
 const manual=data.manual.filter(r=>r.state==='activo'&&(!selected||r.platform===selected)&&
  (!r.bankDate||(day(r.bankDate)>=from&&r.bankDate<=to))).map(r=>({...r,cents:cents(r.amount),
  candidates:details.filter(b=>b.platform===r.platform&&b.cents===cents(r.amount)).map(b=>b.key)}));
 const total=details.reduce((s,r)=>s+r.cents,0);
 if(!Number.isSafeInteger(total))throw Error('Total fuera de rango');
 meico.sort((a,b)=>a.date.localeCompare(b.date)||a.key.localeCompare(b.key));
 const meicoTotal=meico.reduce((sum,x)=>sum+x.cents,0);
 if(!Number.isSafeInteger(meicoTotal))throw Error('Total fuera de rango');
 return {meico,meicoTotal,from,to,selected,total,details,months,byPlatform,manual,unclassified,duplicates,missingMonths:months.filter(m=>!m.covered).map(m=>m.month)};
}
function archive(documents,manual=[]){
 const seen=new Set(),bank=[],coveredMonths=[];
 for(const d of documents){
  day(d.mes);if(!d.mes.endsWith('-01'))throw Error('Mes documental inválido');
  const key=d.cuenta_referencia+':'+d.mes;
  if(seen.has(key))throw Error('Extracto duplicado para la cuenta y mes');seen.add(key);
  if(!d.cuenta_referencia||!d.archivo||!(/^[a-f0-9]{64}$/.test(d.archivo_sha256))||!(/^[a-f0-9]{64}$/.test(d.contenido_sha256)))throw Error('Extracto sin evidencia completa');
  if(!Array.isArray(d.abonos)||d.abonos.length!==d.cantidad)throw Error('Extracto incompleto');
  const rowKeys=new Set();
  for(const row of d.abonos){
   day(row.date);
   if(!row.date.startsWith(d.mes.slice(0,7))||row.source!==d.archivo||!Number.isInteger(row.page)||row.page<1||!row.key||rowKeys.has(row.key)||cents(row.amount)<=0)throw Error('Abono documental inválido');
   rowKeys.add(row.key);bank.push({...row,key:d.cuenta_referencia+':'+d.mes+':'+row.key});
  }
  coveredMonths.push(d.mes.slice(0,7));
 }
 // Coverage is safe only for one selected bank account, never union partial accounts.
 if(new Set(documents.map(d=>d.cuenta_referencia)).size>1)throw Error('Consulta una cuenta bancaria a la vez');
 return {bank,coveredMonths,manual:manual.map(r=>({id:r.id,platform:r.plataforma,amount:r.importe,bankDate:r.fecha,state:r.estado}))};
}
const api={build,cents,platform,names,archive};if(typeof module!=='undefined')module.exports=api;else root.KoraIngresosPlataformas=api;
})(typeof window==='undefined'?globalThis:window);
