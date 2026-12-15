(function(root){'use strict';
const D=root.KoraIngresosPlataformas;
const money=value=>new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:0,maximumFractionDigits:0}).format(value/100);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function rows(r){
 const keys=r.byPlatform.map(p=>p.platform);
 return {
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
 const meicoVisible=!r.selected||r.selected==='meico',soloMeico=r.selected==='meico';
 const meicoCard=meicoVisible?`<article><small>Meico (separado de plataformas)</small><strong>${esc(money(r.meicoTotal))}</strong><small>${r.meico.length} abonos</small></article>`:'';
 return `<p>Cuenta ${esc(account)} · Del ${esc(r.from)} al ${esc(r.to)}, por fecha bancaria. Histórico informativo: no modifica saldos, caja, cartera ni liquidaciones.</p>
 <div class="cards">${soloMeico?'':`<article><small>Recibido de plataformas</small><strong>${esc(money(r.total))}</strong><small>${r.details.length} abonos distintos</small></article><article><small>Remitentes por identificar</small><strong>${r.unclassified.length}</strong><small>No sumados al total de plataformas</small></article>`}${meicoCard}</div>
 <p>${r.missingMonths.length?'Faltan extractos: '+esc(r.missingMonths.join(', '))+'. El total es parcial.':'Extractos disponibles para los meses consultados.'} Los importes son abonos recibidos identificados, no utilidad ni saldo disponible. Pantalla en pesos enteros; Excel conserva los centavos.</p>`
 +(soloMeico?'':showTable('Recibido por plataforma',display(data.resumen),true)
 +showTable('Recibido por mes',display(data.meses),true)
 +showTable('Detalle y evidencia de abonos',display(data.detalle))
 +showTable('Remitentes por identificar',display(data.pendientes)))
 +(meicoVisible?showTable('Meico por mes',display(data.mesesMeico),true)+showTable('Abonos de Meico',display(data.meico)):'');
}
root.KoraIngresosInforme={rows,render};
})(window);
