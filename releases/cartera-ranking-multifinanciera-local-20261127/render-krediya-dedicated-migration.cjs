'use strict';

// Candidate for review and isolated evidence. No database access or activation.
const {render:renderPackage,postflight}=require('./render-krediya-dedicated-release-fixture.cjs');
const {sql:coverage}=require('./krediya-dedicated-coverage.cjs');
const {readFileSync}=require('node:fs');
const management=readFileSync(require('node:path').join(__dirname,'krediya-dedicated-management.sql'),'utf8');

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
 const readAnchor="  else raise exception 'krediya_dataset_denied';end if;";
 const legacyRead=`  elsif p_dataset='legacy_cuts' then
   if p_id is not null or (p_after is not null and p_after !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') then
    raise exception 'krediya_invalid_cursor';
   end if;
   with page as (
    select id,cohort_month,cutoff,row_count,file_sha256 from public.cobra_krediya_cuts
    where p_after is null or id>p_after::uuid order by id limit p_limit
   )
   select coalesce(jsonb_agg(to_jsonb(page) order by id),'[]'::jsonb) into result from page;
   return result;
  elsif p_dataset='legacy_cut' then
   if p_id is null or (p_after is not null and p_after !~ '^[a-z0-9_-]{3,80}$') then raise exception 'krediya_invalid_cursor';end if;
   with cut as materialized (
    select id,cohort_month,cutoff,row_count,file_sha256,observations from public.cobra_krediya_cuts
    where id=p_id and row_count between 1 and 10000 and jsonb_typeof(observations)='array'
   ), page as materialized (
    select x,lower(btrim(x->>'contract')) collate "C" as credit
    from cut cross join lateral jsonb_array_elements(observations) x
    where p_after is null or lower(btrim(x->>'contract')) collate "C">p_after collate "C"
    order by credit limit p_limit+1
   ), numbered as (
    select *,row_number() over(order by credit) as seq from page
   ), projection as (
    select coalesce(jsonb_agg(jsonb_build_object('credit',credit,'store',btrim(x->>'store'),
     'customer',btrim(x->>'customer'),'operation_id',x->>'operation_id','financed_cents',x->'financed_cents',
     'status','signed_approved','reported_overdue',x->'overdue','fee_cents',x->'fee_cents')
     order by credit) filter(where seq<=p_limit),'[]'::jsonb) as observations,
     count(*)>p_limit as has_more,max(credit) filter(where seq=p_limit) as cursor
    from numbered
   )
   select jsonb_build_object('id',cut.id,'cohort',cut.cohort_month,'cutoff',cut.cutoff,
    'row_count',cut.row_count,'file_sha256',cut.file_sha256,'observations',projection.observations,
    'has_more',projection.has_more,'next_after',case when projection.has_more then projection.cursor end)
   into result from cut cross join projection where jsonb_array_length(cut.observations)=cut.row_count;
   if result is null then raise exception 'krediya_legacy_incomplete';end if;
   return result;
`;
 const coverageRead=`  elsif p_dataset='historical_costs' then
   if p_id is not null or p_after is not null then raise exception 'krediya_invalid_cursor';end if;
   result:=kora_private.cartera_krediya_calcular_costos();
   return jsonb_build_object('available',result is not null,'coverage',result);
`;
 const endpoint='create function public.cartera_operador_krediya_leer(';
 sql=replaceOnce(sql,endpoint,coverage+endpoint);
 sql=replaceOnce(sql,readAnchor,legacyRead+coverageRead+readAnchor);
 sql=replaceOnce(sql,"'cartera_operador_krediya_importar')$a$","'cartera_operador_krediya_importar','cartera_operador_krediya_gestion')$a$");
 sql=replaceOnce(sql,"'rpc/cartera_operador_krediya_importar')$a$","'rpc/cartera_operador_krediya_importar','rpc/cartera_operador_krediya_gestion')$a$");
 const importSignature="('cartera_operador_krediya_importar','public.cartera_operador_krediya_importar(uuid,text,date,date,text,jsonb)',null)";
 sql=replaceOnce(sql,importSignature+'$a$',importSignature+
  ",\n ('cartera_operador_krediya_gestion','public.cartera_operador_krediya_gestion(uuid,text,uuid,text,text,text,date,bigint,bigint,integer)',null)$a$");
 sql=replaceOnce(sql,'select kora_private.cartera_assert_ready();\n'+postflight,
  management+'\nselect kora_private.cartera_assert_ready();\n'+postflight);
 return sql;
}
module.exports={render,postflight};
