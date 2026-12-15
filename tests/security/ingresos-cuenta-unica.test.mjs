import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {PGlite} from '@electric-sql/pglite';
const require=createRequire(import.meta.url),I=require('../../scripts/prepare-ingresos-informativos.cjs');
const migration=await readFile(new URL('../../supabase/migrations/20261211201714_ingresos_plataformas_informativos.sql',import.meta.url),'utf8');
async function fixture(){
 const db=await PGlite.create();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create role kora_cartera_session;create role kora_cartera_operator;
 create schema auth;create schema kora_cartera_policy;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create function kora_cartera_policy.cartera_principal_restringido() returns boolean language sql stable as $$ select coalesce(current_setting('test.restricted',true),'false')='true' $$;
 grant usage on schema public,auth,kora_cartera_policy to authenticated;
 create table perfiles(id uuid primary key,rol text,activo boolean);
 insert into perfiles values ('6de0ad26-64af-4966-8cd9-d468880af627','gerencia',true),('d1782db6-bacc-4caf-af6f-ce1b8d1c0391','auditoria',true),('00000000-0000-4000-8000-000000000003','gerencia',true);
 grant select on perfiles to authenticated;
 create table banco_creditek_movimientos(id int primary key,valor numeric);insert into banco_creditek_movimientos values(1,123.45);
 create table banco_creditek_cuentas(id int primary key,valor numeric);insert into banco_creditek_cuentas values(1,123.45);
 create table cobros_deposits(id int primary key,valor numeric);insert into cobros_deposits values(1,123.45);
 create table payment_orders(id int primary key,valor numeric);insert into payment_orders values(1,123.45);`);
 await db.exec(migration);return db;
}
function doc(){const abonos=[{key:'FICTICIO-1',date:'2026-01-02',amount:'100.25',description:'PAGO DE PROV PAYJOY COLOMBIA',source:'ficticio.pdf',page:1}];return{cuenta_referencia:'FICTICIA',mes:'2026-01-01',archivo:'ficticio.pdf',archivo_sha256:I.sha('PDF FICTICIO'),contenido_sha256:I.sha(I.canonical(abonos)),cantidad:1,abonos};}
test('rechaza otra cuenta aun en importaciones sucesivas',async()=>{
 const db=await fixture();
 try {
  await db.exec(I.prepare([doc()]).sql);
  await assert.rejects(db.exec(I.prepare([{...doc(),cuenta_referencia:'OTRA'}]).sql),/Cuenta distinta/);
  await db.exec('rollback');
  assert.equal((await db.query('select cuenta_referencia from public.ingresos_plataformas_extractos')).rows.length,1);
 } finally {await db.close();}
});
