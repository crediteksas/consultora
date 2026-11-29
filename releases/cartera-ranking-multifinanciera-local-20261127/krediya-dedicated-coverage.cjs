'use strict';

const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const path=require('node:path');
const migration=readFileSync(path.join(__dirname,'../../supabase/migrations/20261127222343_cobra_costos_historicos.sql'),'utf8');
const original=migration.match(/^create function kora_private\.cobra_cobertura_calcular\(\)[\s\S]*?^end\$\$;/m)?.[0];
const ordinary="or coalesce(kora_cartera_policy.cartera_principal_restringido(),true) ";
const sourceMetadata=",'source_name',h.source_name,'source_row',h.source_row,'source_note',h.source_note";
if(!original||original.split(ordinary).length!==2||original.split(sourceMetadata).length!==2)throw Error('Unexpected historical coverage source');
const originalBody=original.match(/ as \$\$([\s\S]+)\$\$;$/)[1];
const digest=createHash('md5').update(originalBody).digest('hex');
const historicalCoverage=original
 .replace('kora_private.cobra_cobertura_calcular()','kora_private.cartera_krediya_calcular_costos()')
 .replace(ordinary,"or current_setting('role',true) is distinct from 'kora_cartera_session' or not coalesce(kora_cartera_policy.cartera_principal_restringido(),false) ")
 .replace('a.user_id=(select auth.uid())','a.user_id=(select public.cartera_subject())')
 .replace("then raise exception 'cobra_coverage_not_authorized' using errcode='42501'; end if;","then return null; end if;")
 .replace(sourceMetadata,'');
const sql=`
do $cartera_coverage_source$
begin
 if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
    where oid='kora_private.cobra_cobertura_calcular()'::regprocedure) is distinct from '${digest}' then
  raise exception 'cartera_historical_coverage_source_changed';
 end if;
end $cartera_coverage_source$;
${historicalCoverage}
revoke all on function kora_private.cartera_krediya_calcular_costos() from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
grant execute on function kora_private.cartera_krediya_calcular_costos() to kora_cartera_operator;
`;
module.exports={sql,original,digest};
