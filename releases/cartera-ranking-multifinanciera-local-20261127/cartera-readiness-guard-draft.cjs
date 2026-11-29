'use strict';

// Draft fragment for a reviewed transaction. It does not activate Cartera.
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const path=require('node:path');
const migration=readFileSync(path.join(__dirname,'../../supabase/migrations/20261127025816_cartera_dedicated_session_access.sql'),'utf8');
const definitions=[...migration.matchAll(/^create function kora_private\.cartera_assert_ready\(\)[^\n]* as \$\$([\s\S]*?)^end\$\$;/gm)];
if(definitions.length!==1)throw Error('Expected one original Cartera readiness function');

const original=definitions[0][0];
const originalBody=definitions[0][1]+'end';
const bodyDigest=createHash('md5').update(originalBody).digest('hex');
const oldCheck="(select md5(prosrc) from pg_proc where oid='public.kora_confirmacion_deuda_pre_request()'::regprocedure)<>'799023da2e442e5ba83d0df4965a6531'";
const newCheck="pg_catalog.md5(pg_catalog.pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure)) is distinct from '9bed256af7305c4752bdde1a865bcb6e'";
if(original.split(oldCheck).length!==2)throw Error('Expected one obsolete guard reference');
const replacement=original.replace('create function','create or replace function').replace(oldCheck,newCheck);

const sql=`
do $readiness_preflight$
declare reviewed text:=nullif(current_setting('kora.reviewed_cartera_catalog',true),'');
begin
 if reviewed is null or reviewed !~ '^[0-9a-f]{64}$'
 or kora_private.cartera_catalog_fingerprint() is distinct from reviewed then
  raise exception 'cartera_reviewed_catalog_required';
 end if;
 if not exists(select 1 from kora_private.cartera_contract where singleton and not enabled for update) then
  raise exception 'cartera_contract_must_be_disabled';
 end if;
 if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
     where oid='kora_private.cartera_assert_ready()'::regprocedure) is distinct from '${bodyDigest}'
 or ${newCheck} then
  raise exception 'cartera_guard_reference_preflight_failed';
 end if;
end $readiness_preflight$;
${replacement}
select kora_private.cartera_assert_ready();
`;
// Read-only diagnostic for the reviewed guard and the provider-managed publication.
const oldInterfaceCheck = "if exists(select 1 from pg_catalog.pg_extension where extname='pg_graphql') or exists(select 1 from pg_catalog.pg_publication_tables) then raise exception 'cartera_unreviewed_interface';end if;";
const managedInterfaceCheck = `if exists(select 1 from pg_catalog.pg_extension where extname='pg_graphql')
 or exists(select 1 from pg_catalog.pg_publication where puballtables or pubname not in ('supabase_realtime','supabase_realtime_messages_publication'))
 or exists(
  select 1 from pg_catalog.pg_publication_tables p
  cross join lateral (select pg_catalog.to_regclass(pg_catalog.format('%I.%I',p.schemaname,p.tablename)) as relation_id) r
  where p.pubname<>'supabase_realtime_messages_publication' or p.schemaname<>'realtime' or r.relation_id is null
   or not coalesce(kora_private.cartera_safe_message_partition(r.relation_id),false)
   or pg_catalog.has_any_column_privilege('kora_cartera_session',r.relation_id,'SELECT')
   or pg_catalog.has_any_column_privilege('kora_cartera_operator',r.relation_id,'SELECT')
 ) then raise exception 'cartera_unreviewed_interface';end if;`;
if(replacement.split(oldInterfaceCheck).length!==2)throw Error('Expected one publication control');
const scopedReadiness=replacement.replace(oldInterfaceCheck,managedInterfaceCheck);
const diagnostics='begin read only;\nset local search_path=pg_catalog;\ndo '+scopedReadiness.slice(scopedReadiness.indexOf('as $$')+3)+'\nselect true as scoped_readiness_passed;\nrollback;\n';

module.exports={sql,original,oldCheck,newCheck,replacement,oldInterfaceCheck,managedInterfaceCheck,scopedReadiness,diagnostics};
