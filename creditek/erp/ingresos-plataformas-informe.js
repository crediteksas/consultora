(function(root){'use strict';
const D=root.KoraIngresosPlataformas;
const currency=new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:2,maximumFractionDigits:2});
const money=value=>currency.format(value/100);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function bookRows(book){
 const detail=x=>({'Fecha bancaria':x.date,'Origen o aplicación':x.origin,'Importe COP':x.cents/100,
  Concepto:x.kind,'Texto del banco':x.description,Extracto:x.source,Página:x.page,Línea:x.line||x.key,
  Respaldo:x.verifiedBy||''});
 const pesos=v=>v==null?null:v/100;
 return {
  origenes:book.sources.map(x=>({'Origen o aplicación':x.origin,Abonos:x.count,'Total COP':pesos(x.total)})),
  mensual:book.monthly.map(m=>({Mes:m.month,Cobertura:m.covered?'Con extracto':'Sin extracto',
   Abonos:m.count??null,'Total COP':pesos(m.total),'Plataformas COP':pesos(m.platforms),'Meico COP':pesos(m.meico),
   'Cartera B2B COP':pesos(m.b2b),'Otros COP':pesos(m.other),'Intereses COP':pesos(m.interest),
   'Reversos y devoluciones COP':pesos(m.returned),'Por identificar COP':pesos(m.pending)})),
  libro:book.rows.map(detail),sinOrigen:book.pending.map(x=>({...detail(x),'Origen confirmado':'',Observación:''}))
 };
}
function rows(r){
 const keys=r.byPlatform.map(p=>p.platform);
 return {
  ...(r.book?bookRows(r.book):{}),
  meico:r.meico.map(x=>({'Fecha bancaria':x.date,'Importe COP':x.cents/100,Extracto:x.source,Página:x.page,Línea:x.key})),
  mesesMeico:r.months.map(m=>{
   const abonos=r.meico.filter(x=>x.date.startsWith(m.month));
   return {Mes:m.month,Cobertura:m.covered?'Extracto disponible':'Sin extracto',Abonos:m.covered?abonos.length:null,'Meico COP':m.covered?abonos.reduce((s,x)=>s+x.cents,0)/100:null};
  }),
  resumen:r.byPlatform.map(p=>({Plataforma:D.names[p.platform],'Total recibido COP':p.total/100,Abonos:p.count})),
  meses:r.months.map(m=>Object.assign({Mes:m.month,Cobertura:m.covered?'Extracto disponible':'Sin extracto'},Object.fromEntries(keys.map(k=>[D.names[k]+' COP',m.covered?m.values[k]/100:null])),{'Total COP':m.covered?m.total/100:null})),
  detalle:r.details.map(x=>({'Fecha bancaria':x.date,Plataforma:D.names[x.platform],'Importe COP':x.cents/100,Extracto:x.source,Página:x.page,Línea:x.key})),
  pendientes:r.unclassified.map(x=>({'Fecha bancaria':x.date,Descripción:x.description,'Importe COP':x.cents/100,Extracto:x.source,Página:x.page,Línea:x.key}))
 };
}
function render(r,showTable,account){
 const data=rows(r),display=rs=>rs.map(x=>Object.fromEntries(Object.entries(x).map(([k,v])=>[k,k.endsWith(' COP')&&typeof v==='number'?money(Math.round(v*100)):v??'Sin extracto'])));

 const title='<p>Del '+esc(r.from)+' al '+esc(r.to)+' · '+esc(account)+'</p>';
 const note=r.missingMonths.length?'Faltan extractos: '+esc(r.missingMonths.join(', '))+'. ':'';
 if(r.months.every(x=>!x.covered))return title+'<p role="status">'+note+'Sin cobertura para el período.</p>';
 const card=(name,value,n)=>'<article><small>'+name+'</small><strong>'+esc(money(value))+'</strong><small>'+n+(n===1?' abono':' abonos')+'</small></article>';
 const meico=!r.selected||r.selected==='meico',platforms=r.selected!=='meico';
 const b=r.book;
 return title+(note?'<p role="status">'+note+'El total es parcial.</p>':'')+
  '<div class="cards'+(b?' total-bank':'')+'">'+(b?card('Abonos del extracto',b.total,b.rows.length):'')+
  (platforms?card('Recibido de plataformas',r.total,r.details.length):'')+
  (meico?card('Meico',r.meicoTotal,r.meico.length):'')+(b?card('Por identificar',b.unknown,b.pending.length):'')+'</div>'+
  (b?'<p>El total incluye los subtotales y '+esc(money(b.returned))+' en reversos y pagos devueltos.</p>'+
   showTable('Libro completo',display(data.libro))+
   showTable('Libro por mes',display(data.mensual))+
   showTable('Por origen o aplicación',display(data.origenes))+
   (b.pending.length?showTable('Abonos por identificar',display(data.sinOrigen)):''):'')+
  (platforms?showTable('Recibido por plataforma',display(data.resumen),!b)+
   showTable('Recibido por mes',display(data.meses),!b)+
   showTable('Detalle de plataformas',display(data.detalle)):'')+
  (meico?showTable('Meico por mes',display(data.mesesMeico),!b)+showTable('Abonos de Meico',display(data.meico)):'');
}
// Solo el informe del banco pagina sobre los datos de la consulta en memoria.
function mount(container, report, account){
 const pageSize=30, tables=[];
 function table(title, entries, open=false){
  if(!entries.length)return '<p>'+esc(title)+' · Sin registros.</p>';
  const index=tables.push(entries)-1;
  return `<details data-income-table="${index}"${open?' open':''}>
   <summary>${esc(title)} · ${entries.length} registros</summary>
   ${entries.length>pageSize?`<div class="income-pages">
    <button type="button" class="btn" data-prev>Anterior</button>
    <label>Página <select class="btn" aria-label="Página de ${esc(title)}"></select></label>
    <button type="button" class="btn" data-next>Siguiente</button>
    <output aria-live="polite"></output>
   </div>`:''}
   <div class="scroll"><table aria-label="${esc(title)}"><thead></thead><tbody></tbody></table></div>
  </details>`;
 }
 container.innerHTML='<h2>Abonos según extractos</h2>'+render(report,table,account);
 for(const section of container.querySelectorAll('[data-income-table]')){
  const entries=tables[section.dataset.incomeTable];
  const columns=Object.keys(entries[0]);
  const find=selector=>section.querySelector(selector);
  const select=find('select'), count=Math.ceil(entries.length/pageSize);
  find('thead').innerHTML='<tr>'+columns.map(c=>'<th scope="col">'+esc(c)+'</th>').join('')+'</tr>';
  function draw(page){
   const start=(page-1)*pageSize, visible=entries.slice(start,start+pageSize);
   find('tbody').innerHTML=visible.map(row=>'<tr>'+columns.map(c=>
    '<td>'+esc(row[c]??'Sin dato')+'</td>').join('')+'</tr>').join('');
   find('.scroll').scrollTop=0;
   if(!select)return;
   select.value=String(page);
   find('[data-prev]').disabled=page===1;
   find('[data-next]').disabled=page===count;
   find('output').textContent=`${start+1}–${start+visible.length} de ${entries.length}`;
  }
  if(select){
   for(let n=1;n<=count;n++)select.add(new Option(String(n),String(n)));
   select.onchange=()=>draw(Number(select.value));
   find('[data-prev]').onclick=()=>draw(Number(select.value)-1);
   find('[data-next]').onclick=()=>draw(Number(select.value)+1);
  }
  draw(1);
 }
}
root.KoraIngresosInforme={rows,render,mount,money};
})(window);
