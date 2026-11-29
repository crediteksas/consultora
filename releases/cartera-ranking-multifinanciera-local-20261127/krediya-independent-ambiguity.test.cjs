'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {rank}=require('../../creditek/erp/krediya-independent-ranking.js');
const row=(credit,store,overdue=0)=>({credit,store,status:'signed_approved',customer:'Ficticio',reported_overdue:overdue,fee_cents:100000,financed_cents:1000000});
const cut=(cohort,cutoff,rows)=>({cohort,cutoff,rowCount:rows.length,rows});
test('marca cada origen afectado por el mismo crédito en distintas cohortes',()=>{
 const result=rank([cut('2026-09','2026-11-27',[row('same001','ALFA'),row('other01','ALFA')]),cut('2026-10','2026-11-27',[row('same001','BETA')])],{asOf:'2026-11-28'});
 const alpha=result.results.find(x=>x.reportedStore==='ALFA'),beta=result.results.find(x=>x.reportedStore==='BETA');
 assert.equal(result.excludedAmbiguous,2);assert.equal(alpha.active,1);assert.equal(alpha.conflicts,1);assert.equal(beta.active,0);assert.equal(beta.conflicts,1);
});
test('marca como incompletos los orígenes contradictorios de un crédito ausente',()=>{
 const result=rank([cut('2026-09','2026-11-20',[row('same001','ALFA')]),cut('2026-09','2026-11-23',[row('same001','BETA')]),cut('2026-09','2026-11-27',[row('other01','GAMA')])],{asOf:'2026-11-28'});
 assert.equal(result.excludedAmbiguous,1);for(const name of ['ALFA','BETA']){const group=result.results.find(x=>x.reportedStore===name);assert.equal(group.conflicts,1);assert.equal(group.active,0);assert.equal(group.unknown,0);}
});
test('rechaza versiones repetidas aunque no sean las más recientes y estén desordenadas',()=>{
 const cuts=[cut('2026-09','2026-11-10',[row('same001','ALFA')]),cut('2026-09','2026-11-20',[row('same001','ALFA')]),cut('2026-09','2026-11-10',[row('same001','ALFA')])];
 assert.throws(()=>rank(cuts,{asOf:'2026-11-28'}),/Versiones simultáneas/);
});
test('excluye un crédito que desapareció de una cohorte y aparece en otra',()=>{
 const result=rank([cut('2026-09','2026-11-20',[row('same001','ALFA')]),cut('2026-09','2026-11-27',[row('other01','ALFA')]),cut('2026-10','2026-11-27',[row('same001','BETA',1)])],{asOf:'2026-11-28'});
 assert.equal(result.excludedAmbiguous,1);assert.equal(result.results.find(x=>x.reportedStore==='ALFA').conflicts,1);const beta=result.results.find(x=>x.reportedStore==='BETA');assert.equal(beta.conflicts,1);assert.equal(beta.active,0);assert.equal(beta.overdue,0);
});
test('excluye un crédito cuyo origen cambia entre versiones',()=>{
 const result=rank([cut('2026-09','2026-11-20',[row('same001','ALFA')]),cut('2026-09','2026-11-27',[row('same001','BETA',1)])],{asOf:'2026-11-28'});
 assert.equal(result.excludedAmbiguous,1);for(const name of ['ALFA','BETA']){const g=result.results.find(x=>x.reportedStore===name);assert.equal(g.conflicts,1);assert.equal(g.active,0);assert.equal(g.overdue,0);}
});
test('acepta nombres Unicode dentro del límite de caracteres de la base',()=>{
 const emoji='😀'.repeat(100),record={...row('abc123',emoji,1),customer:'😀'.repeat(150)};
 const result=rank([cut('2026-09','2026-11-27',[record])],{asOf:'2026-11-28'});
 assert.equal(result.results[0].reportedStore,emoji);assert.equal(result.results[0].overdue,1);
});
test('rechaza identificadores no ASCII antes de convertirlos a minúsculas',()=>{
 assert.throws(()=>rank([cut('2026-09','2026-11-27',[row('ab\u212A','ALFA')])],{asOf:'2026-11-28'}),/Observación inválida/);
});
test('marca como contradictorio un crédito histórico ausente en dos cohortes',()=>{
 const cuts=[cut('2026-09','2026-11-20',[row('same001','ALFA')]),cut('2026-09','2026-11-27',[row('other01','ALFA')]),cut('2026-10','2026-11-20',[row('same001','BETA')]),cut('2026-10','2026-11-27',[row('other02','BETA')])];
 const r=rank(cuts,{asOf:'2026-11-28'});for(const name of ['ALFA','BETA']){const g=r.results.find(x=>x.reportedStore===name);assert.equal(g.conflicts,1);assert.equal(g.unknown,0);}
});
test('considera el último estado histórico si un crédito desaparece tras anularse',()=>{
 const cancelled={...row('same001','ALFA',2),status:'cancelled_approved'};
 const r=rank([cut('2026-09','2026-11-20',[row('same001','ALFA')]),cut('2026-09','2026-11-23',[cancelled]),cut('2026-09','2026-11-27',[row('other01','ALFA')])],{asOf:'2026-11-28'});
 assert.equal(r.results[0].unknown,0);assert.equal(r.results[0].active,1);
});
test('una anulación histórica con origen distinto o reactivación se envía a revisión',()=>{
 const cancelled={...row('same001','ALFA',2),status:'cancelled_approved'};
 const r=rank([cut('2026-09','2026-11-20',[cancelled]),cut('2026-09','2026-11-27',[row('same001','BETA',1)])],{asOf:'2026-11-28'});
 for(const name of ['ALFA','BETA']){const g=r.results.find(x=>x.reportedStore===name);assert.equal(g.conflicts,1);assert.equal(g.active,0);}
});
test('anulaciones conservan cuotas reportadas pero no suman cartera ni mora',()=>{
 const cancelled={...row('same001','ALFA',2),status:'cancelled_approved'},r=rank([cut('2026-09','2026-11-27',[cancelled])],{asOf:'2026-11-28'}).results[0];
 assert.equal(r.cancelled,1);assert.equal(r.active,0);assert.equal(r.overdue,0);assert.equal(r.estimatedArrearsCents,0);assert.equal(r.financedCents,0);
});
test('reactivación histórica ausente del corte reciente se marca para revisión',()=>{
 const cancelled={...row('same001','ALFA',2),status:'cancelled_approved'},cuts=[cut('2026-09','2026-11-20',[row('same001','ALFA')]),cut('2026-09','2026-11-23',[cancelled]),cut('2026-09','2026-11-25',[row('same001','ALFA',1)]),cut('2026-09','2026-11-27',[row('other01','ALFA')])];
 const group=rank(cuts,{asOf:'2026-11-28'}).results.find(x=>x.reportedStore==='ALFA');assert.equal(group.active,1);assert.equal(group.unknown,0);assert.equal(group.conflicts,1);
});
test('detecta una reactivación seguida de otra anulación en el corte vigente',()=>{
 const cancelled={...row('same001','ALFA',2),status:'cancelled_approved'},cuts=[cut('2026-09','2026-11-20',[cancelled]),cut('2026-09','2026-11-23',[row('same001','ALFA',1)]),cut('2026-09','2026-11-27',[cancelled])];
 const group=rank(cuts,{asOf:'2026-11-28'}).results.find(x=>x.reportedStore==='ALFA');assert.equal(group.cancelled,0);assert.equal(group.conflicts,1);assert.equal(group.financedComplete,false);
});
test('los orígenes con créditos ausentes o contradictorios no declaran total financiado completo',()=>{
 const cuts=[cut('2026-09','2026-11-20',[row('same001','ALFA'),row('other01','ALFA')]),cut('2026-09','2026-11-27',[row('other01','ALFA')])];
 const group=rank(cuts,{asOf:'2026-11-28'}).results.find(x=>x.reportedStore==='ALFA');assert.equal(group.unknown,1);assert.equal(group.financedComplete,false);
});
test('separa registros actuales excluidos de créditos históricos en conflicto',()=>{
 const cuts=[cut('2026-09','2026-11-20',[row('gone001','ALFA')]),cut('2026-09','2026-11-23',[row('gone001','BETA')]),cut('2026-09','2026-11-27',[row('same001','ALFA'),row('other01','ALFA')]),cut('2026-10','2026-11-27',[row('same001','ALFA')])];
 const r=rank(cuts,{asOf:'2026-11-28'});
 assert.equal(r.excludedObservations,2);assert.equal(r.unresolvedHistoricalCredits,1);assert.equal(r.conflictingCredits,2);
 assert.equal(r.results.reduce((n,g)=>n+g.active+g.cancelled,0)+r.excludedObservations,r.cuts.reduce((n,c)=>n+c.rowCount,0));
});
test('rechaza metadatos que no son texto y normaliza el identificador para gestionar',()=>{
 const base=cut('2026-09','2026-11-27',[row(' AbC123 ','ALFA',1)]);
 assert.equal(rank([base],{asOf:'2026-11-28'}).results[0].overdueCustomers[0].credit,'abc123');
 for(const bad of [{...base,sourceKind:{token:'x'}},{...base,cutId:{id:'x'}},{...base,rows:[{...base.rows[0],operation_id:{id:'x'}}]}])assert.throws(()=>rank([bad],{asOf:'2026-11-28'}),/inválid/);
});

test('conserva el estado anterior y la anulación aunque el crédito salga del corte siguiente',()=>{
 const signed=row('hist001','ALFA',2);
 const cancelled={...signed,status:'cancelled_approved'};
 const result=rank([
  cut('2026-09','2026-11-10',[signed]),
  cut('2026-09','2026-11-17',[cancelled]),
  cut('2026-09','2026-11-24',[row('other01','ALFA')])
 ],{asOf:'2026-11-29'});
 const alpha=result.results.find(group=>group.reportedStore==='ALFA');
 assert.deepEqual(alpha.cancellationHistory,[{
  credit:'hist001',cohort:'2026-09',needsReview:false,
  observations:[
   {credit:'hist001',store:'ALFA',status:'signed_approved',cutoff:'2026-11-10'},
   {credit:'hist001',store:'ALFA',status:'cancelled_approved',cutoff:'2026-11-17'}
  ]
 }]);
 assert.equal(alpha.active,1);
 assert.equal(alpha.overdue,0);
 assert.equal(alpha.estimatedArrearsCents,0);
});
