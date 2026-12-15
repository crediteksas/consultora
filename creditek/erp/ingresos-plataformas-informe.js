(function(root){'use strict';
const D=root.KoraIngresosPlataformas;
const money=value=>new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:0,maximumFractionDigits:0}).format(value/100);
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
  '<div class="cards">'+(b?card('Abonos del extracto',b.total,b.rows.length):'')+
  (platforms?card('Recibido de plataformas',r.total,r.details.length):'')+
  (meico?card('Meico',r.meicoTotal,r.meico.length):'')+(b?card('Por identificar',b.unknown,b.pending.length):'')+'</div>'+
  (b?'<p>El total incluye los subtotales y '+esc(money(b.returned))+' en reversos y pagos devueltos. El Excel conserva los centavos.</p>'+
   showTable('Por origen o aplicación',display(data.origenes),true)+
   (b.pending.length?showTable('Abonos por identificar',display(data.sinOrigen)):'')+
   showTable('Libro por mes',display(data.mensual))+showTable('Libro completo',display(data.libro)):'')+
  (platforms?showTable('Recibido por plataforma',display(data.resumen),!b)+
   showTable('Recibido por mes',display(data.meses),!b)+
   showTable('Detalle de plataformas',display(data.detalle)):'')+
  (meico?showTable('Meico por mes',display(data.mesesMeico),!b)+showTable('Abonos de Meico',display(data.meico)):'');
}
root.KoraIngresosInforme={rows,render};
})(window);
