(function(root){
'use strict';
// Group by the exact name reported by the financial institution. An imported
// file does not prove provider provenance or a complete portfolio.
const validDay=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(Date.parse(x+'T00:00:00Z')).toISOString().slice(0,10)===x;
function rank(cuts,{asOf}={}){
 if(!Array.isArray(cuts)||!validDay(asOf))throw Error('Cortes o fecha inválidos');
 const latest=new Map(),eligible=[],versions=new Set();
 for(const cut of cuts){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(cut?.cohort||'')||!validDay(cut?.cutoff)||cut.cutoff<cut.cohort+'-01'||!Array.isArray(cut?.rows)||!Number.isSafeInteger(cut?.rowCount)||cut.rowCount!==cut.rows.length||cut.rowCount<1||cut.rowCount>10000)throw Error('Corte incompleto o inválido');
  if((cut.cutId!=null&&(typeof cut.cutId!=='string'||!cut.cutId.trim()||cut.cutId.length>128))||(cut.sourceKind!=null&&(typeof cut.sourceKind!=='string'||!cut.sourceKind.trim()||cut.sourceKind.length>40)))throw Error('Metadatos de corte inválidos');
  if(cut.cutoff>asOf)continue;const version=cut.cohort+'|'+cut.cutoff;
  if(versions.has(version))throw Error('Versiones simultáneas requieren revisión');
  versions.add(version);eligible.push(cut);const old=latest.get(cut.cohort);
  if(!old||cut.cutoff>old.cutoff)latest.set(cut.cohort,cut);
 }
 const occurrences=new Map(),past=[];
 for(const cut of eligible){
  const local=new Set();for(const r of cut.rows){
   const rawCredit=typeof r?.credit==='string'?r.credit.trim():'',credit=rawCredit.toLowerCase(),store=typeof r?.store==='string'?r.store.trim():'';
   if(!/^[A-Za-z0-9_-]{3,80}$/.test(rawCredit)||!store||[...store].length>160||!['signed_approved','cancelled_approved'].includes(r.status)||!Number.isSafeInteger(r.reported_overdue)||r.reported_overdue<0||!Number.isSafeInteger(r.fee_cents)||r.fee_cents<=0||!Number.isSafeInteger(r.reported_overdue*r.fee_cents)||(r.customer!=null&&(typeof r.customer!=='string'||!r.customer.trim()||[...r.customer].length>240))||(r.financed_cents!=null&&(!Number.isSafeInteger(r.financed_cents)||r.financed_cents<=0)))throw Error('Observación inválida');
   if(r.operation_id!=null&&(typeof r.operation_id!=='string'||!r.operation_id.trim()||r.operation_id.length>128))throw Error('Observación inválida');
   if(local.has(credit))throw Error('Crédito duplicado en el corte');local.add(credit);
   if(cut===latest.get(cut.cohort)){const list=occurrences.get(credit)||[];list.push({r,cut,store,credit});occurrences.set(credit,list);}else past.push({credit,store,cut,status:r.status});
  }
 }
 const groups=new Map();let excludedAmbiguous=0,excludedObservations=0,unresolvedHistoricalCredits=0;
 const group=store=>{let g=groups.get(store);if(!g){g={reportedStore:store,active:0,overdue:0,unknown:0,conflicts:0,cancelled:0,estimatedArrearsCents:0,financedCents:0,financedComplete:true,overdueCustomers:[],cancellationHistory:[],months:new Set(),oldestCutoff:null};groups.set(store,g);}return g;};
 const conflicts=new Map(),markConflict=(credit,store)=>{if(!conflicts.has(credit))conflicts.set(credit,new Set());conflicts.get(credit).add(store);};
 for(const [credit,list] of occurrences)if(list.length!==1)for(const x of list)markConflict(credit,x.store);
 const presentByCohort=new Map([...latest].map(([month,cut])=>[month,new Map(cut.rows.map(r=>[r.credit.trim().toLowerCase(),{store:r.store.trim(),status:r.status}]))]));
 const histories=new Map();for(const x of past){const key=x.cut.cohort+'|'+x.credit;if(!histories.has(key))histories.set(key,[]);histories.get(key).push({credit:x.credit,store:x.store,status:x.status,cutoff:x.cut.cutoff});}
 for(const [credit,list] of occurrences)for(const x of list){const key=x.cut.cohort+'|'+credit;if(!histories.has(key))histories.set(key,[]);histories.get(key).push({credit,store:x.store,status:x.r.status,cutoff:x.cut.cutoff});}
 for(const history of histories.values()){let cancelled=false,reactivated=false;for(const h of history.sort((a,b)=>a.cutoff.localeCompare(b.cutoff))){if(h.status==='cancelled_approved')cancelled=true;else if(cancelled)reactivated=true;}if(reactivated)for(const h of history)markConflict(h.credit,h.store);}
 const vanished=new Map();for(const x of past){const current=presentByCohort.get(x.cut.cohort).get(x.credit),key=x.cut.cohort+'|'+x.credit;if(current!==undefined){if(current.store!==x.store||x.status==='cancelled_approved'&&current.status==='signed_approved'){markConflict(x.credit,x.store);markConflict(x.credit,current.store);}continue;}const previous=vanished.get(key);if(!previous)vanished.set(key,{...x,stores:new Set([x.store]),history:[{cutoff:x.cut.cutoff,status:x.status}]});else{previous.stores.add(x.store);previous.history.push({cutoff:x.cut.cutoff,status:x.status});if(x.cut.cutoff>previous.cut.cutoff){previous.cut=x.cut;previous.status=x.status;}}}
 const historicalCohorts=new Map();for(const x of vanished.values()){if(!historicalCohorts.has(x.credit))historicalCohorts.set(x.credit,new Set());historicalCohorts.get(x.credit).add(x.cut.cohort);}
 for(const x of vanished.values()){let cancelled=false,reactivated=false;for(const h of x.history.sort((a,b)=>a.cutoff.localeCompare(b.cutoff))){if(h.status==='cancelled_approved')cancelled=true;else if(cancelled)reactivated=true;}if(x.stores.size>1||reactivated||occurrences.has(x.credit)||historicalCohorts.get(x.credit).size>1){for(const store of x.stores)markConflict(x.credit,store);for(const current of occurrences.get(x.credit)||[])markConflict(x.credit,current.store);}}
 for(const [credit,stores] of conflicts){for(const store of stores)group(store).conflicts++;const current=(occurrences.get(credit)||[]).length;excludedObservations+=current;if(!current)unresolvedHistoricalCredits++;excludedAmbiguous+=current||1;}
 for(const list of occurrences.values()){
  if(conflicts.has(list[0].credit))continue;
  const {r,cut,store,credit}=list[0],g=group(store);
  if(r.status==='cancelled_approved')g.cancelled++;
  else{g.active++;if(g.oldestCutoff===null||cut.cutoff<g.oldestCutoff)g.oldestCutoff=cut.cutoff;if(r.financed_cents==null)g.financedComplete=false;else{g.financedCents+=r.financed_cents;if(!Number.isSafeInteger(g.financedCents))throw Error('Total fuera de rango');}if(r.reported_overdue>0){g.overdue++;g.months.add(cut.cohort);g.estimatedArrearsCents+=r.reported_overdue*r.fee_cents;g.overdueCustomers.push({credit,customer:r.customer||null,cohort:cut.cohort,cutoff:cut.cutoff,cutId:cut.cutId||null,sourceKind:cut.sourceKind||null,operationId:r.operation_id||null,installments:r.reported_overdue,feeCents:r.fee_cents});if(!Number.isSafeInteger(g.estimatedArrearsCents))throw Error('Total fuera de rango');}}
 }
 for(const [key, observations] of histories){
  if(!observations.some(entry=>entry.status==='cancelled_approved'))continue;
  const last=observations.at(-1),cohort=key.slice(0,7);
  group(last.store).cancellationHistory.push({credit:last.credit,cohort,observations,needsReview:conflicts.has(last.credit)});
 }
 for(const x of vanished.values())if(!conflicts.has(x.credit)&&x.status==='signed_approved')group(x.store).unknown++;
 const results=[...groups.values()].map(g=>({...g,financedComplete:g.financedComplete&&g.active>0&&!g.unknown&&!g.conflicts,months:[...g.months].sort(),costs:'not_verified'})).sort((a,b)=>(b.active?b.overdue/b.active:-1)-(a.active?a.overdue/a.active:-1)||b.overdue-a.overdue||a.reportedStore.localeCompare(b.reportedStore,'es'));
 // A conflict can touch several stores; store-level conflict counts are not additive.
 return {asOf,cuts:[...latest.values()].map(c=>({cohort:c.cohort,cutoff:c.cutoff,rowCount:c.rowCount})).sort((a,b)=>a.cohort.localeCompare(b.cohort)),results,excludedAmbiguous,excludedObservations,unresolvedHistoricalCredits,conflictingCredits:conflicts.size,originIdentity:'reported_name_unverified',coverage:'not_verified'};
}
const api={rank};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.KoraIndependentRanking=api;
})(typeof window!=='undefined'?window:globalThis);
