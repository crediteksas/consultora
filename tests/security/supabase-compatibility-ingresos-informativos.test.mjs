import '../erp/ingresos-plataformas.test.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {PGlite} from '@electric-sql/pglite';
const require=createRequire(import.meta.url),I=require('../../scripts/prepare-ingresos-informativos.cjs');
const migration=await readFile(new URL('../../supabase/migrations/20261211201714_ingresos_plataformas_informativos.sql',import.meta.url),'utf8');
const target='public.ingresos_plataformas_extractos';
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
async function access(db,uid,restricted=false){await db.exec(`set test.uid='${uid}';set test.restricted='${restricted}';set role authenticated;`);try{return Number((await db.query('select count(*) n from '+target)).rows[0].n);}finally{await db.exec('reset role');}}
test('RLS permite solo responsables activos y niega identidad restringida',async()=>{const db=await fixture();try{await db.exec(I.prepare([doc()]).sql);for(const id of ['6de0ad26-64af-4966-8cd9-d468880af627','d1782db6-bacc-4caf-af6f-ce1b8d1c0391'])assert.equal(await access(db,id),1);assert.equal(await access(db,'00000000-0000-4000-8000-000000000003'),0);assert.equal(await access(db,'6de0ad26-64af-4966-8cd9-d468880af627',true),0);await db.exec("update perfiles set activo=false");assert.equal(await access(db,'6de0ad26-64af-4966-8cd9-d468880af627'),0);}finally{await db.close();}});
test('ningún rol API puede escribir y solo authenticated puede intentar leer',async()=>{const db=await fixture();try{for(const role of ['anon','authenticated','service_role','kora_cartera_session','kora_cartera_operator']){for(const privilege of ['INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await db.query(`select has_table_privilege('${role}','${target}','${privilege}') ok`)).rows[0].ok,false);assert.equal((await db.query(`select has_table_privilege('${role}','${target}','SELECT') ok`)).rows[0].ok,role==='authenticated');}}finally{await db.close();}});
test('reimportar no duplica, conflicto aborta y cuatro tablas operativas siguen intactas',async()=>{const db=await fixture();try{const sql=I.prepare([doc()]).sql;await db.exec(sql);await db.exec(sql);assert.equal(Number((await db.query('select count(*) n from '+target)).rows[0].n),1);await assert.rejects(db.exec(I.prepare([{...doc(),archivo_sha256:'c'.repeat(64)}]).sql),/evidencia distinta/);await db.exec('rollback');for(const t of ['banco_creditek_movimientos','banco_creditek_cuentas','cobros_deposits','payment_orders'])assert.deepEqual((await db.query('select * from '+t)).rows,[{id:1,valor:'123.45'}]);}finally{await db.close();}});
test('disparador inesperado impide la carga antes de tocar el archivo',async()=>{const db=await fixture();try{await db.exec(`create function trigger_ficticio() returns trigger language plpgsql as $$begin return new;end$$;create trigger ficticio before insert on ${target} for each row execute function trigger_ficticio();`);await assert.rejects(db.exec(I.prepare([doc()]).sql),/disparadores no revisados/);await db.exec('rollback');assert.equal(Number((await db.query('select count(*) n from '+target)).rows[0].n),0);}finally{await db.close();}});
test('contenido alterado y duplicación mensual se rechazan antes de generar SQL',()=>{assert.throws(()=>I.prepare([{...doc(),contenido_sha256:'c'.repeat(64)}]),/Huella/);assert.throws(()=>I.prepare([doc(),doc()]),/duplicado/);});
