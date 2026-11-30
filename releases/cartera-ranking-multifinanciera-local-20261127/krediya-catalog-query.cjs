'use strict';

const {readFileSync}=require('node:fs');
const path=require('node:path');
const reviewed=readFileSync(path.join(__dirname,'../../scripts/supabase-compat/catalog-query.sql'),'utf8');

const oldSignatures="'cartera_operador_guardar_gestion','cartera_operador_solicitar_provision')),";
const newSignatures="'cartera_operador_guardar_gestion','cartera_operador_solicitar_provision','cartera_operador_krediya_leer','cartera_operador_krediya_importar','cartera_operador_krediya_gestion')),";
const oldPublications="    'publications',(select coalesce(jsonb_agg(jsonb_build_object('publication',pubname,'schema',schemaname,'table',tablename) order by pubname,schemaname,tablename),'[]') from pg_publication_tables)),";
const newPublications="    'publications',(select coalesce(jsonb_agg(jsonb_build_object(\n     'publication',p.pubname,'schema',p.schemaname,'table',p.tablename,'all_tables',q.puballtables,\n     'session_select',pg_catalog.has_any_column_privilege('kora_cartera_session',c.oid,'SELECT'),\n     'operator_select',pg_catalog.has_any_column_privilege('kora_cartera_operator',c.oid,'SELECT')\n     ) order by p.pubname,p.schemaname,p.tablename),'[]')\n     from pg_catalog.pg_publication_tables p join pg_catalog.pg_publication q on q.pubname=p.pubname\n     left join pg_catalog.pg_namespace n on n.nspname=p.schemaname\n     left join pg_catalog.pg_class c on c.relnamespace=n.oid and c.relname=p.tablename)),";

if(reviewed.split(oldSignatures).length!==2||reviewed.split(oldPublications).length!==2){
 throw Error('Historical catalog query changed; review KrediYA inventory.');
}
const sql=reviewed.replace(oldSignatures,()=>newSignatures).replace(oldPublications,()=>newPublications);
module.exports={sql};
