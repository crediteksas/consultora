(function(root){
'use strict';
const int=n=>Number.isSafeInteger(n)&&n>=0;
const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const money=c=>new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(c/100);
const percentage=n=>{const f=new Intl.NumberFormat('es-CO',{style:'percent',maximumFractionDigits:1}),shown=f.format(n);if(n<1&&shown===f.format(1))return '<100 %';if(n>0&&shown===f.format(0))return '<0,1 %';return shown;};
const displayDay=x=>new Intl.DateTimeFormat('es-CO',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(x+'T00:00:00Z'));
function validate(report){
 if(!report||report.coverage!=='not_verified'||report.originIdentity!=='reported_name_unverified'||!Array.isArray(report.results)||!day(report.asOf))throw Error('Información incompleta.');
 const names=new Set();return report.results.map(g=>{
  if(typeof g.reportedStore!=='string'||!g.reportedStore.trim()||names.has(g.reportedStore)||!int(g.active)||!int(g.overdue)||g.overdue>g.active||!int(g.unknown)||!int(g.conflicts)||!int(g.cancelled)||!int(g.estimatedArrearsCents)||!int(g.financedCents)||typeof g.financedComplete!=='boolean'||!Array.isArray(g.overdueCustomers)||g.overdueCustomers.length!==g.overdue||!Array.isArray(g.months)||(g.active>0&&(!day(g.oldestCutoff)||g.oldestCutoff>report.asOf)))throw Error('Información incompleta.');
  names.add(g.reportedStore);
  for(const c of g.overdueCustomers)if(typeof c.credit!=='string'||!c.credit.trim()||(c.customer!==null&&(typeof c.customer!=='string'||!c.customer.trim()))||!int(c.installments)||c.installments<1||!int(c.feeCents)||c.feeCents<1||!day(c.cutoff)||c.cutoff>report.asOf)throw Error('Detalle incompleto.');
  return {...g,ratio:g.active?g.overdue/g.active:null};
 }).sort((a,b)=>(b.ratio??-1)-(a.ratio??-1)||b.overdue-a.overdue||a.reportedStore.localeCompare(b.reportedStore,'es'));
}
function mount(host,report,{onManageCredit,canManageCredit=()=>true,provisional}={}){
 const rows=validate(report),make=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};
 // Solo identifica nombres visualmente parecidos; no los fusiona ni cambia tiendas.
 const nameKey=s=>s.normalize('NFKC').replace(/\p{Cf}/gu,'').replace(/\s+/gu,' ').trim().toLocaleLowerCase('es'),nameCounts=new Map();
 for(const r of rows){const key=nameKey(r.reportedStore);nameCounts.set(key,(nameCounts.get(key)||0)+1);}const similarNames=rows.some(r=>nameCounts.get(nameKey(r.reportedStore))>1);
 const costs=new Map();if(provisional!==undefined){if(provisional?.asOf!==report.asOf||provisional.originIdentity!=='reported_name_unverified'||provisional.transactionIdentity!=='not_verified'||!Array.isArray(provisional.groups)||!int(provisional.pendingRecords)||!int(provisional.pendingPesos)||!Number.isSafeInteger(provisional.pendingPesos*100))throw Error('Costos incompletos.');for(const g of provisional.groups){if(typeof g.reportedStore!=='string'||costs.has(g.reportedStore)||g.dedupVerified!==false||!int(g.installmentPesos)||!int(g.cancellationPesos)||!int(g.records)||!Number.isSafeInteger((g.installmentPesos+g.cancellationPesos)*100))throw Error('Costos incompletos.');costs.set(g.reportedStore,g);}}
 const heading=make('div','exec-heading');heading.append(make('div','',null));heading.firstChild.append(make('p','exec-eyebrow','CARTERA · KREDIYA'),make('h2','','Ranking de tiendas'),make('p','exec-subtitle','De mayor a menor proporción de créditos con atraso.'));
 const badge=make('div','exec-cutoff');badge.append(make('span','','Consulta al'),make('strong','',displayDay(report.asOf)));heading.append(badge);host.replaceChildren(heading);
 const note=make('p','exec-coverage','Cortes disponibles · Nombres según los archivos · Cobertura por verificar'+(similarNames?' · Hay nombres similares que deben revisarse; no se han unido.':'')+(report.currentConflicts?.length?` · Cortes por revisar: ${report.currentConflicts.join(', ')}. La calidad puede cambiar al revisarlos y algunas tiendas podrían faltar.`:'')+(report.excludedObservations?` · ${report.excludedObservations} registros actuales excluidos por contradicción`: '')+(report.unresolvedHistoricalCredits?` · ${report.unresolvedHistoricalCredits} créditos históricos contradictorios por revisar`: '')+(provisional?' · Gastos históricos sin conciliar; pueden repetirse':'')+(provisional?.pendingRecords?` · ${provisional.pendingRecords} registros sin origen confirmado (${money(provisional.pendingPesos*100)})`:''));note.setAttribute('role','status');host.append(note);
 if(Array.isArray(report.cuts)&&report.cuts.length){
  const periods=report.cuts.map(c=>{if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(c?.cohort||'')||!day(c.cutoff))throw Error('Información incompleta.');return {month:c.cohort,cutoff:c.cutoff};}).sort((a,b)=>a.month.localeCompare(b.month));
  const details=make('details','exec-periods'),summary=make('summary','',`Meses incluidos (${periods.length})`);details.append(summary);
  for(const c of periods)details.append(make('p','',`${c.month} · corte ${displayDay(c.cutoff)}`));
  const num=m=>Number(m.slice(0,4))*12+Number(m.slice(5,7))-1,first=num(periods[0].month),last=num(periods.at(-1).month),present=new Set(periods.map(c=>num(c.month))),gaps=[];
  if(last-first<=2400){for(let i=first;i<=last;i++)if(!present.has(i))gaps.push(`${String(Math.floor(i/12)).padStart(4,'0')}-${String(i%12+1).padStart(2,'0')}`);if(gaps.length)details.append(make('p','','Meses sin corte entre los incluidos: '+gaps.join(', ')));}
  details.append(make('p','','No se ha verificado si faltan meses antes o después de los incluidos.'));host.append(details);
 }
 const wrap=make('div','exec-table-wrap'),table=make('table','exec-table'),head=make('thead'),tr=make('tr');
 for(const x of ['#','Tienda o aliado','Firmados en corte','Anulados','Financiado','Con atraso','Valor de cuotas atrasadas (estimado)','Al día','Calidad',...(provisional?['Gastos históricos por revisar']:[]),''])tr.append(make('th','',x));head.append(tr);table.append(head);const body=make('tbody');
 const dialog=make('dialog','exec-dialog');dialog.setAttribute('aria-labelledby','exec-dialog-title');host.append(dialog);
 let previousFocus=null,restoreFocus=true;
 function showStoreHistory(g){
  previousFocus=document.activeElement;restoreFocus=true;dialog.replaceChildren();
  const top=make('div','exec-dialog-head'),title=make('h3','','Calidad histórica · '+g.reportedStore);
  title.id='exec-dialog-title';
  const close=make('button','exec-close','Cerrar');close.type='button';close.onclick=()=>dialog.close();
  top.append(title,close);dialog.append(top);
  const table=make('table'),headers=table.createTHead().insertRow();
  for(const text of ['Fecha del corte','Mes de venta','Firmados','Anulados','Con atraso','% de créditos con atraso','Mora por valor estimada']){
   const th=make('th','',text);th.scope='col';headers.append(th);
  }
  const body=table.createTBody();
  for(const observation of g.storeHistory){
   const row=body.insertRow();
   for(const value of [observation.cutoff,observation.cohort,observation.active,observation.cancelled,observation.overdue,
    observation.active?(observation.overdue/observation.active).toLocaleString('es-CO',{style:'percent',maximumFractionDigits:2}):'Sin base',
    observation.amountsComplete&&observation.cycledCents?(observation.arrearsCents/observation.cycledCents).toLocaleString('es-CO',{style:'percent',maximumFractionDigits:2}):'Sin base monetaria'])
    row.insertCell().textContent=String(value);
  }
  dialog.append(table);dialog.showModal();
 }
 function showCancellationHistory(g){
  previousFocus=document.activeElement;restoreFocus=true;dialog.replaceChildren();
  const top=make('div','exec-dialog-head'),title=make('h3','','Historial de anulaciones · '+g.reportedStore);
  title.id='exec-dialog-title';
  const close=make('button','exec-close','Cerrar');close.type='button';close.onclick=()=>dialog.close();
  top.append(title,close);dialog.append(top,make('p','','Estados informados por KrediYA en cada corte. La fecha corresponde al corte del archivo.'));
  for(const entry of g.cancellationHistory){
   const item=make('article','exec-client-info'),list=make('ul');
   item.append(make('h4','','Crédito '+entry.credit+' · cohorte '+entry.cohort));
   for(const observation of entry.observations){
    const status=observation.status==='cancelled_approved'?'Anulado':'Firmado';
    list.append(make('li','',displayDay(observation.cutoff)+' · '+status+' · '+observation.store));
   }
   item.append(list);
   if(entry.observations.length===1)item.append(make('p','','Hay un solo corte disponible para este crédito.'));
   if(entry.needsReview)item.append(make('p','','Estados u orígenes por revisar.'));
   dialog.append(item);
  }
  dialog.showModal();
 }
 function showCustomers(g){
  previousFocus=document.activeElement;restoreFocus=true;dialog.replaceChildren();const top=make('div','exec-dialog-head'),title=make('div');const over=make('p','exec-eyebrow','CLIENTES CON ATRASO');const h=make('h3','','');h.id='exec-dialog-title';h.textContent=g.reportedStore;title.append(over,h,make('p','exec-subtitle',`${g.overdue} clientes · corte más antiguo ${g.oldestCutoff?displayDay(g.oldestCutoff):'por verificar'}`));const close=make('button','exec-close','Cerrar');close.type='button';close.onclick=()=>dialog.close();top.append(title,close);dialog.append(top);
  const list=make('div','exec-client-list');
  for(const c of g.overdueCustomers){const item=make('article','exec-client');const info=make('div','exec-client-info');info.append(make('strong','',c.customer||'Cliente por identificar'),make('span','',`Crédito ${c.credit} · venta ${c.cohort}`));const amounts=make('div','exec-client-amount');amounts.append(make('strong','',`${c.installments} ${c.installments===1?'cuota atrasada':'cuotas atrasadas'}`),make('span','',`${money(c.feeCents)} por cuota · corte ${displayDay(c.cutoff)}`));item.append(info,amounts);if(typeof onManageCredit==='function'&&canManageCredit(c)){const button=make('button','exec-manage','Gestionar');button.type='button';button.onclick=()=>{restoreFocus=false;dialog.close();onManageCredit({...c,reportedStore:g.reportedStore});};item.append(button);}list.append(item);}
  if(!g.overdueCustomers.length)list.append(make('p','exec-empty','No hay clientes con atraso en los cortes incluidos.'));
  dialog.append(list);dialog.showModal();
 }
 dialog.addEventListener('close',()=>{if(restoreFocus&&previousFocus?.isConnected)previousFocus.focus();});
 rows.forEach((g,i)=>{
  const row=make('tr');row.append(make('td','exec-order',String(i+1).padStart(2,'0')));const name=make('td','exec-store');name.append(make('strong','',g.reportedStore));if(g.oldestCutoff)name.append(make('small','',`Corte: ${displayDay(g.oldestCutoff)}`));row.append(name);
  const nameUncertain=nameCounts.get(nameKey(g.reportedStore))>1;const incomplete=Boolean(report.currentConflicts?.length)||g.unknown||g.conflicts||nameUncertain;const unavailable=g.active===0&&g.conflicts>0;const overdue=make('td','',unavailable?'—':`${g.overdue} / ${g.active}`);if(g.unknown)overdue.append(make('small','',`${g.unknown} sin estado actual`));row.append(make('td','',unavailable?'—':String(g.active)),make('td','',unavailable?'—':String(g.cancelled)),make('td','',g.financedComplete?money(g.financedCents):'Sin dato completo'),overdue,make('td','',g.active?money(g.estimatedArrearsCents):'—'),make('td','',incomplete||g.ratio===null?'—':percentage(1-g.ratio)));
  const stale=g.oldestCutoff&&(Date.parse(report.asOf)-Date.parse(g.oldestCutoff))/86400000>7;const label=incomplete?'Datos incompletos':g.ratio===null?'Sin datos':stale?'Corte antiguo':g.active<5?(g.overdue?'Alerta · muestra pequeña':'Muestra pequeña'):g.ratio>=0.5?'Alerta alta':g.overdue?'En seguimiento':'Al día';const cls=incomplete||g.ratio===null||stale?'neutral':g.ratio>=0.5?'high':g.overdue?'medium':g.active<5?'neutral':'good';const quality=make('td');quality.append(make('span','exec-quality '+cls,label));if(nameUncertain)quality.append(make('small','','Nombre similar por revisar'));if(incomplete&&g.overdue)quality.append(make('small','','Hay atrasos en los cortes disponibles'));if(g.conflicts)quality.append(make('small','','Datos contradictorios entre cortes'));row.append(quality);
  if(provisional){const p=costs.get(g.reportedStore),cost=make('td','exec-cost');cost.textContent=p?money((p.installmentPesos+p.cancellationPesos)*100):'Sin verificar';cost.title='Suma de registros sin conciliar; puede contener duplicados y no representa pérdida neta.';row.append(cost);}
  const action=make('td');const button=make('button','exec-open',unavailable?'Corte por revisar':'Ver clientes');button.type='button';button.disabled=unavailable;button.onclick=()=>showCustomers(g);action.append(button);
  if(g.storeHistory?.length){
   const history=make('button','exec-open','Calidad histórica');history.type='button';history.onclick=()=>showStoreHistory(g);action.append(history);
  }
  if(g.cancellationHistory?.length){
   const history=make('button','exec-open','Historial de anulaciones');
   history.type='button';history.onclick=()=>showCancellationHistory(g);action.append(history);
  }
  row.append(action);body.append(row);
 });
 if(!rows.length){const r=make('tr'),c=make('td','exec-empty','No hay cortes completos para mostrar.');c.colSpan=provisional?11:10;r.append(c);body.append(r);}table.append(body);wrap.append(table);host.append(wrap);
 return {close(){if(dialog.open)dialog.close();host.replaceChildren();}};
}
const api={validate,mount};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.KoraExecutiveRanking=api;
})(typeof window!=='undefined'?window:globalThis);
