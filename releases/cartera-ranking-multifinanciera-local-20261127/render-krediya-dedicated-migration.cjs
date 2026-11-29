'use strict';

// Candidate for review and isolated evidence. No database access or activation.
const {render:renderPackage,postflight}=require('./render-krediya-dedicated-release-fixture.cjs');

function replaceOnce(sql,from,to){
 if(sql.split(from).length!==2)throw Error('KrediYA migration source anchor changed: '+from);
 return sql.replace(from,()=>to);
}

function render(refs){
 let sql=renderPackage(refs)
  .replaceAll('krediya_fixture_bootstrap_anchor_changed','cartera_krediya_bootstrap_anchor_changed')
  .replace(/\bkrediya_([a-z_]+)_(?:fixture|experiment)(_allow|_bound)?\b/g,'cartera_krediya_$1$2')
  .replace(/^-- (?:LOCAL EXPERIMENT ONLY|SYNTHETIC FIXTURE ONLY):?.*$/gm,'-- Dedicated KrediYA candidate');
 sql=replaceOnce(sql,
  '  saved:=kora_private.cartera_krediya_independent_save(p_request,p_hash,p_cohort,p_cutoff,p_rows);',
  `  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cartera:krediya:'||p_cohort::text,0));
  if exists(select 1 from public.cobra_krediya_cuts where cohort_month=p_cohort and cutoff=p_cutoff) then
   return kora_private.cartera_error('PT400','cartera_legacy_cut_already_exists');
  end if;
  saved:=kora_private.cartera_krediya_independent_save(p_request,p_hash,p_cohort,p_cutoff,p_rows);`);
 sql=replaceOnce(sql,
  'select id,cohort,cutoff,row_count,received_at,file_sha256 from kora_private.cartera_krediya_independent_cut where after_uuid',
  'select id,cohort,cutoff,row_count,received_at,file_sha256,exists(select 1 from kora_private.cartera_krediya_independent_retired t where t.cut_id=c.id) as retired from kora_private.cartera_krediya_independent_cut c where after_uuid');
 sql=replaceOnce(sql,
  "'received_at',received_at,'file_sha256',file_sha256) order by id",
  "'received_at',received_at,'file_sha256',file_sha256,'retired',retired) order by id");
 return sql;
}
module.exports={render,postflight};
