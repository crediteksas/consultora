(function(root){
'use strict';
// Validates source observations without consulting or changing liquidations.
// A cancelled credit retains its reported installments but has no active arrears.
const quality=typeof module!=='undefined'&&module.exports?require('./cobra-krediya-domain.js'):root.CobraQuality;
const fold=x=>String(x??'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ');
function review(matrix,{cohort,cutoff}={}){
 if(!Array.isArray(matrix)||matrix.length<2||!Array.isArray(matrix[0])||!/^\d{4}-(0[1-9]|1[0-2])$/.test(cohort||''))throw Error('Archivo o mes inválido');
 const header=matrix[0].map(x=>String(x??'').trim().normalize('NFC'));
 for(const key of quality.REQUIRED)if(header.filter(x=>x===key).length!==1)throw Error('Faltan columnas o están repetidas');
 const statusIdx=header.indexOf('Estado del contrato'),applicationIdx=header.indexOf('Estado de la solicitud');
 const contractIdx=header.indexOf('# Crédito'),dateIdx=header.indexOf('Fecha');
 const copied=[matrix[0].slice()],statusByCredit=new Map();
 for(let index=1;index<matrix.length;index++){
  const row=matrix[index];if(!Array.isArray(row))throw Error('Fila inválida');
  if(!row.some(x=>String(x??'').trim()!=='')){copied.push(row.slice());continue;}
  const status=fold(row[statusIdx]),application=fold(row[applicationIdx]);
  const rawCredit=String(row[contractIdx]??'').trim(),credit=rawCredit.toLowerCase(),created=quality.date(row[dateIdx]);
  if(!/^[A-Za-z0-9_-]{3,80}$/.test(rawCredit)||!['firmado','anulado'].includes(status)||application!=='aprobado'||!created||created.slice(0,7)!==cohort||statusByCredit.has(credit))throw Error(`Estado, mes o identidad inválidos en fila ${index+1}`);
  statusByCredit.set(credit,status);
  // A private copy is used ONLY to apply all existing field/date/count validations to
  // cancelled rows; the original file remains untouched and the true status is restored.
  const validationRow=row.slice();if(status==='anulado')validationRow[statusIdx]='firmado';copied.push(validationRow);
 }
 const checked=quality.parse(copied,cutoff);
 if(checked.errors.length)throw Error('El corte contiene errores: '+checked.errors.join(' | '));
 if(checked.rows.length!==statusByCredit.size)throw Error('El corte quedó incompleto');
 const observations=checked.rows.map(row=>{
  const status=statusByCredit.get(String(row.contract).trim().toLowerCase());
  if(!status)throw Error('No se pudo verificar el estado de un crédito.');
  const cancelled=status==='anulado';
  return {...row,contractStatus:cancelled?'anulado':'firmado',reportedOverdue:row.overdue,
   reportedArrearsCents:row.arrearsCents,state:cancelled?'cancelled':row.overdue?'overdue':'current',
   portfolioOverdue:cancelled?0:row.overdue,portfolioArrearsCents:cancelled?0:row.arrearsCents};
 });
 return {cohort,cutoff,observations,warnings:checked.warnings,
  totals:{rows:observations.length,cancelled:observations.filter(r=>r.state==='cancelled').length,
   active:observations.filter(r=>r.state!=='cancelled').length,
   overdue:observations.filter(r=>r.state==='overdue').length,
   portfolioArrearsCents:observations.reduce((s,r)=>s+r.portfolioArrearsCents,0)}};
}
const api={review};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.KoraKrediyaIndependentReview=api;
})(typeof window!=='undefined'?window:globalThis);
