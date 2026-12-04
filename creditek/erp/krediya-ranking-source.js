(function(root){
'use strict';
const R=typeof module!=='undefined'&&module.exports?require('./krediya-independent-ranking.js'):root.KoraIndependentRanking;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const signature=rows=>JSON.stringify(rows.map(r=>({credit:r.credit.trim().toLowerCase(),store:typeof r.store==='string'?r.store.trim():r.store,customer:typeof r.customer==='string'?r.customer.trim():r.customer,financed_cents:r.financed_cents,status:r.status,reported_overdue:r.reported_overdue,fee_cents:r.fee_cents})).sort((a,b)=>a.credit.localeCompare(b.credit)));
function associateCoverage(cuts,coverage,asOf,blockedMonths=new Set()){
 if(!coverage||coverage.version!==1||coverage.invalid_dates!==0||!Array.isArray(coverage.items)||coverage.items.length>10000)throw Error('Cobertura de costos incompleta.');
 const refs=new Map(),groups=new Map(),seen=new Set(),latest=new Map();let pendingRecords=0,pendingPesos=0;
 for(const cut of cuts){const old=latest.get(cut.cohort);if(!old||cut.cutoff>old.cutoff)latest.set(cut.cohort,cut);}
 for(const cut of latest.values())for(const row of cut.rows){const key=typeof row.credit==='string'?row.credit.trim().toLowerCase():'';if(!key)throw Error('Crédito inválido.');const entries=refs.get(key)||[];entries.push({month:cut.cohort,store:row.store});refs.set(key,entries);}
 for(const cut of cuts){if(latest.get(cut.cohort)===cut)continue;for(const row of cut.rows){const key=typeof row.credit==='string'?row.credit.trim().toLowerCase():'';for(const ref of refs.get(key)||[])if(ref.month===cut.cohort&&ref.store!==row.store)ref.ambiguous=true;}}
 for(const e of coverage.items){const key=typeof e?.credit==='string'?e.credit.trim().toLowerCase():'';if(!UUID.test(e?.id||'')||seen.has(e.id)||!key||!day(e.month)||!e.month.endsWith('-01')||!['installments','cancellation'].includes(e.kind)||!Number.isSafeInteger(e.amount_pesos)||e.amount_pesos<=0||!(e.effective_date===null||day(e.effective_date)))throw Error('Registro de costo inválido.');seen.add(e.id);
  if(e.effective_date!==null&&e.effective_date>asOf)continue;const matches=refs.get(key)||[];if(matches.length!==1||matches[0].month!==e.month.slice(0,7)||matches[0].ambiguous||blockedMonths.has(e.month.slice(0,7))){pendingRecords++;pendingPesos+=e.amount_pesos;if(!Number.isSafeInteger(pendingPesos))throw Error('Importe fuera de rango.');continue;}
  const label=matches[0].store;let g=groups.get(label);if(!g){g={reportedStore:label,records:0,installmentPesos:0,cancellationPesos:0,undatedRecords:0,dedupVerified:false};groups.set(label,g);}g.records++;if(e.effective_date===null)g.undatedRecords++;if(e.kind==='installments')g.installmentPesos+=e.amount_pesos;else g.cancellationPesos+=e.amount_pesos;if(!Number.isSafeInteger((g.installmentPesos+g.cancellationPesos)*100))throw Error('Importe fuera de rango.');
 }
 return {asOf,groups:[...groups.values()],pendingRecords,pendingPesos,originIdentity:'reported_name_unverified',transactionIdentity:'not_verified'};
}
async function build({legacyList,readIndependent,readLegacy,asOf,coverage,now=new Date()}){
 if(!Array.isArray(legacyList)||legacyList.length>500||typeof readIndependent!=='function'||typeof readLegacy!=='function'||!day(asOf))throw Error('No se pudo consultar el ranking completo.');
 const independent=[];let cursor=null;
 do{const p=await readIndependent('krediya_cuts',null,cursor,100);if(!p||p.__cartera_error||!Array.isArray(p.items)||p.items.length>100||typeof p.has_more!=='boolean'||(p.has_more?(typeof p.next_after!=='string'):p.next_after!==null))throw Error('Lista de cortes incompleta.');
  for(const x of p.items){if(!UUID.test(x?.id||'')||(cursor!==null&&x.id<=cursor)||(independent.length&&x.id<=independent.at(-1).id))throw Error('Lista de cortes incoherente.');independent.push(x);if(independent.length>500)throw Error('Demasiados cortes para consultar.');}
  if(p.has_more&&(!p.items.length||p.next_after!==p.items.at(-1).id||p.next_after===cursor))throw Error('Lista de cortes incompleta.');cursor=p.next_after;
 }while(cursor!==null);
 const metas=[...legacyList.map(x=>({...x,cohort:x.cohort_month,kind:'legacy'})),...independent.map(x=>({...x,kind:'independent'}))],ids=new Set(),selected=new Map(),latestDate=new Map(),retired=[];
 for(const x of metas){if(!UUID.test(x?.id||'')||ids.has(x.kind+':'+x.id)||!day(x.cohort)||!x.cohort.endsWith('-01')||!day(x.cutoff)||x.cutoff<x.cohort||!/^([a-f0-9]{64})$/.test(x.file_sha256||'')||!Number.isSafeInteger(x.row_count)||x.row_count<1||x.row_count>10000||(x.kind==='independent'&&typeof x.retired!=='boolean'))throw Error('Metadatos de corte inválidos.');ids.add(x.kind+':'+x.id);if(x.cutoff>asOf)continue;if(x.kind==='independent'&&x.retired){retired.push(x);continue;}
  const month=x.cohort.slice(0,7),key=month+'|'+x.cutoff,old=selected.get(key);if(!old)selected.set(key,[x]);else old.push(x);if(!latestDate.has(month)||latestDate.get(month)<x.cutoff)latestDate.set(month,x.cutoff);
 }
 const cuts=[],historicalConflicts=new Set(),currentConflicts=new Map();let total=0,scanned=0;
 for(const [key,versions] of selected){const cohort=key.slice(0,7);let canonical=null,conflict=false;const affected=new Set();for(const x of versions){let after=null,rows=[];
  do{const p=x.kind==='legacy'?await readLegacy(x.id,after,100):await readIndependent('krediya_cut',x.id,after,100);
   if(!p||p.__cartera_error||p.id!==x.id||p.cohort!==x.cohort||p.cutoff!==x.cutoff||p.file_sha256!==x.file_sha256||p.row_count!==x.row_count||!Array.isArray(p.observations)||p.observations.length>100||rows.length+p.observations.length>x.row_count||typeof p.has_more!=='boolean'||(p.has_more?(typeof p.next_after!=='string'):p.next_after!==null))throw Error('Detalle de corte incompleto.');
   scanned+=p.observations.length;if(scanned>60000)throw Error('Demasiadas observaciones para consultar sin agregación.');for(const r of p.observations){if(typeof r?.credit!=='string'||(after!==null&&r.credit<=after)||(rows.length&&r.credit<=rows.at(-1).credit))throw Error('Detalle de corte incoherente.');rows.push(r);}
   if(p.has_more&&(!p.observations.length||p.next_after!==p.observations.at(-1).credit||p.next_after===after))throw Error('Detalle de corte incompleto.');after=p.next_after;
  }while(after!==null);
  if(rows.length!==x.row_count)throw Error('Detalle de corte incompleto.');for(const r of rows){if(typeof r.store!=='string'||!r.store.trim())throw Error('Detalle de corte incompleto.');affected.add(r.store.trim());}const cut={cohort,cutoff:x.cutoff,rowCount:x.row_count,cutId:x.id,sourceKind:x.kind,rows};if(canonical&&signature(canonical.rows)!==signature(cut.rows))conflict=true;canonical=cut;
 }if(conflict){if(latestDate.get(cohort)===versions[0].cutoff)currentConflicts.set(cohort,affected);else historicalConflicts.add(cohort);continue;}total+=canonical.rowCount;if(total>30000)throw Error('Demasiados créditos para consultar sin agregación.');cuts.push(canonical);}
 for(const x of retired){const month=x.cohort.slice(0,7);if(!latestDate.has(month)||latestDate.get(month)<x.cutoff){const affected=currentConflicts.get(month)||new Set();for(const c of cuts.filter(c=>c.cohort===month))for(const r of c.rows)affected.add(r.store.trim());currentConflicts.set(month,affected);}}
 const storeHistory=new Map();
 for(const cut of cuts){
  const totals=new Map();
  for(const row of cut.rows){
   const name=row.store.trim(),entry=totals.get(name)||{cohort:cut.cohort,cutoff:cut.cutoff,active:0,overdue:0,cancelled:0,arrearsCents:0,cycledCents:0,amountsComplete:true};
   if(row.status==='cancelled_approved')entry.cancelled++;
   else if(row.status==='signed_approved' && Number.isSafeInteger(row.reported_overdue) && row.reported_overdue>=0){
    entry.active++;if(row.reported_overdue>0)entry.overdue++;
    if(Number.isSafeInteger(row.cycled)&&row.cycled>=row.reported_overdue&&Number.isSafeInteger(row.fee_cents)&&row.fee_cents>0){
     entry.cycledCents+=row.cycled*row.fee_cents;entry.arrearsCents+=row.reported_overdue*row.fee_cents;
     if(!Number.isSafeInteger(entry.cycledCents)||!Number.isSafeInteger(entry.arrearsCents))throw Error('Importe fuera de rango.');
    }else entry.amountsComplete=false;
   }else throw Error('Estado de crédito incompleto en el historial.');
   totals.set(name,entry);
  }
  for(const [name,entry] of totals){
   if(!storeHistory.has(name))storeHistory.set(name,[]);
   storeHistory.get(name).push(entry);
  }
 }
 const usable=cuts.filter(c=>!currentConflicts.has(c.cohort)),report=R.rank(usable,{asOf});for(const month of historicalConflicts){const affected=new Set(usable.filter(c=>c.cohort===month&&c.cutoff===latestDate.get(month)).flatMap(c=>c.rows.map(r=>r.store.trim())));for(const g of report.results)if(affected.has(g.reportedStore))g.conflicts++;}
 for(const stores of currentConflicts.values())for(const store of stores){let g=report.results.find(x=>x.reportedStore===store);if(!g){g={reportedStore:store,active:0,overdue:0,unknown:0,conflicts:0,cancelled:0,estimatedArrearsCents:0,financedCents:0,financedComplete:false,overdueCustomers:[],months:[],oldestCutoff:null,costs:'not_verified'};report.results.push(g);}g.conflicts++;}
 report.results.sort((a,b)=>(b.active?b.overdue/b.active:-1)-(a.active?a.overdue/a.active:-1)||b.overdue-a.overdue||a.reportedStore.localeCompare(b.reportedStore,'es'));report.historicalConflicts=[...historicalConflicts].sort();report.currentConflicts=[...currentConflicts.keys()].sort();report.retirableCuts=independent.filter(x=>!x.retired&&x.cutoff<=asOf).map(x=>({id:x.id,cohort:x.cohort,cutoff:x.cutoff,rowCount:x.row_count}));
 if(coverage!==undefined){const current=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);if(current!==asOf)throw Error('Los costos disponibles solo corresponden a la consulta actual.');report.provisional=associateCoverage(usable,coverage,asOf,new Set([...historicalConflicts,...currentConflicts.keys()]));}for(const group of report.results)group.storeHistory=(storeHistory.get(group.reportedStore)||[])
  .sort((a,b)=>b.cutoff.localeCompare(a.cutoff)||b.cohort.localeCompare(a.cohort));
 return report;
}
const api={build,associateCoverage};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.KoraKrediyaRankingSource=api;
})(typeof window!=='undefined'?window:globalThis);
