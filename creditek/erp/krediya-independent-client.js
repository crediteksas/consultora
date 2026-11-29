(function(root){
'use strict';
// No payments or store, liquidation or utility operations are made here.
// A cut is confirmed only after all minimal projections are read back.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const error=()=>Error('No se pudo confirmar el corte. Consulta el historial antes de volver a cargar el archivo.');
function create({client,sessionCurrent}){
 if(!client||typeof client.rpc!=='function'||typeof sessionCurrent!=='function')throw Error('Se requiere una sesión autorizada.');
 async function call(name,args){if(!sessionCurrent())throw error();let r;try{r=await client.rpc(name,args);}catch{throw error();}if(!sessionCurrent()||r?.error||!r?.data)throw error();if(r.data.__cartera_error){if(name==='cobra_krediya_independent_save'&&r.data.__cartera_error.code==='PT429')throw Error('Este intento no se guardó. Si ya lo intentaste antes, revisa el corte guardado; espera un minuto y vuelve a intentarlo.');const message=r.data.__cartera_error.message;if(message==='cartera_legacy_cut_already_exists')throw Error('Ya hay un corte guardado para esa fecha. Consúltalo antes de volver a importar.');if(message==='cartera_cut_version_conflict')throw Error('El corte de esa fecha contiene datos distintos. Revisa la versión antes de cargarla.');throw error();}return r.data;}
 async function save(prepared){
  if(!prepared||!UUID.test(prepared.p_request||'')||!/^[a-f0-9]{64}$/.test(prepared.p_hash||'')||!Array.isArray(prepared.p_rows)||!prepared.p_rows.length||prepared.p_rows.length>10000)throw Error('Primero revisa el archivo.');
  const args=JSON.parse(JSON.stringify(Object.fromEntries(['p_request','p_hash','p_cohort','p_cutoff','p_source_name','p_rows'].map(k=>[k,prepared[k]]))));
  const receipt=await call('cobra_krediya_independent_save',args);
  if(!UUID.test(receipt.id||'')||receipt.status!=='observations_recorded'||receipt.payments_registered!==false||receipt.row_count!==args.p_rows.length||typeof receipt.duplicate!=='boolean'||!/^[a-f0-9]{64}$/.test(receipt.file_sha256||'')||(!receipt.duplicate&&receipt.file_sha256!==args.p_hash))throw error();
  const expected=new Map();for(const x of args.p_rows){const key=String(x.credit).trim().toLowerCase();if(expected.has(key))throw error();expected.set(key,x);}
  let after=null,total=0,last=null;
  do{
   const p=await call('cobra_krediya_independent_read',{p_dataset:'krediya_cut',p_id:receipt.id,p_after:after,p_limit:100});
   if(p.id!==receipt.id||p.file_sha256!==receipt.file_sha256||p.cohort!==args.p_cohort||p.cutoff!==args.p_cutoff||p.row_count!==args.p_rows.length||!Array.isArray(p.observations)||p.observations.length>100||typeof p.has_more!=='boolean'||(p.has_more?(typeof p.next_after!=='string'):p.next_after!==null))throw error();
   for(const r of p.observations){
    if(typeof r?.credit!=='string'||(last!==null&&r.credit<=last)||!expected.has(r.credit))throw error();const x=expected.get(r.credit);
    if(r.store!==x.store.trim()||r.customer!==x.customer.trim()||r.created!==x.created||r.status!==x.status||r.total!==x.total||r.cycled!==x.cycled||r.paid!==x.paid||r.reported_overdue!==x.overdue||r.active_overdue!==(x.status==='cancelled_approved'?0:x.overdue)||r.fee_cents!==x.fee_cents||r.financed_cents!==x.financed_cents)throw error();
    expected.delete(r.credit);last=r.credit;total++;
   }
   if(total>args.p_rows.length||p.has_more&&(!p.observations.length||p.next_after!==last||p.next_after===after))throw error();after=p.next_after;
  }while(after!==null);
  if(expected.size||total!==args.p_rows.length)throw error();
  return Object.freeze({id:receipt.id,rowCount:total,duplicate:receipt.duplicate,cutoff:args.p_cutoff,cohort:args.p_cohort,paymentsRegistered:false});
 }
 return Object.freeze({save});
}
const api={create};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.KoraKrediyaIndependentClient=api;
})(typeof window!=='undefined'?window:globalThis);
