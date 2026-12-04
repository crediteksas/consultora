import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const root='/Users/oscarm/.codex/worktrees/ventas-anulacion-cierre/consultora';
const read=p=>readFileSync(root+'/'+p,'utf8');
const {sqlStatements}=await import(pathToFileURL(root+'/scripts/supabase-compat/sql-statements.mjs'));
let out="\n-- Fictional supplier fixture only. No production data.\ncreate schema fixture_aux;\n";
const replaced=[];
for(const st of sqlStatements(read('tests/fixtures/supabase-compat/retenciones-automaticas/baseline.sql'))){
 let q=st.raw;
 if(/^create role |^create schema |^create function (auth.uid|es_central)|^create table (perfiles|audit_log)|^insert into perfiles|^set test.central/i.test(q))continue;
 q=q.replace(/\b(pagos_prueba|inventario_prueba)\b/g,'fixture_aux.$1');
 const table=q.match(/^create table ([a-z_][a-z_0-9]*)\(/i)?.[1];
 if(table){
  out+=`do $$begin if (select array_agg(attname::text order by attnum) from pg_attribute where attrelid='public.${table}'::regclass and attnum>0 and not attisdropped) is distinct from array['id','secret'] then raise exception 'Refuse non-placeholder ${table}';end if;end$$;drop table public.${table};\n`;
  q=q.replace('create table '+table,'create table public.'+table);replaced.push(table);
 }
 if(q.startsWith('insert into auth.users'))q="insert into auth.users values('00000000-0000-4000-8000-000000000001');";
 out+=q.trim().replace(/;?$/,';')+'\n';
}
out+="drop table public.retenciones_factura_proveedor;\n"+read('supabase/migrations/20261110180316_registro_retenciones_proveedor.sql')+'\n';
out+="drop function kora_private.anulacion_con_inicial_retenida_permitida(text,text,jsonb,jsonb);drop table kora_private.ventas_iniciales_retenidas;\n";
for(const st of sqlStatements(read('tests/erp/fixtures/retencion-inicial-baseline.sql'))){
 if(/^CREATE OR REPLACE FUNCTION public\.(caja_componentes_rango|caja_guardar_movimiento)\(/i.test(st.raw))out+=st.raw+';\n';
}
for(const t of replaced)out+=`alter table public.${t} enable row level security;grant select,insert,update,delete on public.${t} to authenticated;create policy existing_authenticated_access on public.${t} for all to authenticated using(true) with check(true);\n`;
out+='alter table fixture_aux.pagos_prueba enable row level security;alter table fixture_aux.inventario_prueba enable row level security;\n';
out+='grant usage on schema fixture_aux to postgres;grant all on all tables in schema fixture_aux to postgres;grant usage on schema auth to postgres;grant references on table auth.users to postgres;\n';
// Match selected current API ACL locally; independent of generic review fixtures.
out+='grant execute on function public.anular_venta_administrativa(uuid,text),public.caja_guardar_movimiento(),public.caja_componentes_rango(text,date,date) to service_role;\n';
out+=`do $$declare f regprocedure;begin for f in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname='registrar_compra_proveedor_operativa' loop execute format('revoke execute on function %s from public,anon',f);execute format('grant execute on function %s to authenticated,service_role',f);end loop;end$$;\n`;
writeFileSync(root+'/releases/ventas-anulacion-cierre-20261204/combined-preparation.sql',out);
console.log(JSON.stringify({replaced,bytes:out.length}));
