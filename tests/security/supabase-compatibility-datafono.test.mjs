import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const json=p=>JSON.parse(readFileSync(p));
const manifest=json('tests/fixtures/supabase-compat/datafono/release.json');
test('Datáfono · fuentes del ensayo aislado',()=>{
 for(const ref of [manifest.prior_combined,...manifest.refund_sources])
   assert.equal(createHash('sha256').update(readFileSync(ref.path)).digest('hex'),ref.sha256);
});
for(const scenario of ['upgrade','rebuild'])test('Datáfono · permisos '+scenario,()=>{
 assert.equal(createHash('sha256').update(readFileSync(manifest[scenario].after.path)).digest('hex'),manifest[scenario].after.sha256);
 const snap=json(manifest[scenario].after.path);
 const deny=snap.policies.find(p=>p.schema==='public'&&p.table==='datafono_conciliaciones'&&p.name==='cartera_dedicated_deny');
 assert.equal(deny.permissive,false);
 assert.deepEqual(deny.roles,['authenticated']);
 assert.equal(deny.command,'*');
 assert.equal(deny.using_md5,'283cbe44f257bec96653607b333643fd');
 assert.equal(deny.check_md5,deny.using_md5);
 for(const name of ['datafono_aplicaciones','datafono_conciliaciones']){
   const t=snap.relations.find(r=>r.name===name&&r.schema===(name==="datafono_aplicaciones"?"kora_private":"public"));
   assert.equal(t.rls,true);
   assert.deepEqual(t.grants.filter(g=>g.grantee!==t.owner).map(g=>[g.grantee,g.privilege]),name==='datafono_aplicaciones'?[]:[['authenticated','SELECT']]);
   if(name==='datafono_conciliaciones'){
     assert.deepEqual(t.columns.filter(c=>c.acl).map(c=>c.name).sort(),['bruto','clave','extracto_id','fecha','neto','ventas']);
     assert.equal(t.policy_count,3);
   }
 }
 for(const name of ['confirmar_datafono','proteger_datafono']){
   const f=snap.functions.find(f=>f.name===name&&f.schema==="kora_private");
   assert.deepEqual(f.grants.filter(g=>g.grantee!==f.owner),[]);
 }
});
import {PGlite} from '@electric-sql/pglite';
test('Aislamiento de Cartera, acceso privado y confirmación por Gerencia',async()=>{
 const db=new PGlite();
 try{
 const sql=readFileSync(Object.keys(manifest.migration_sha256).find(p=>p.endsWith('_datafono_creditek.sql')),'utf8');
 await db.exec(`create role anon; create role authenticated;
 create schema auth;create schema kora_private;create schema kora_cartera_policy;
 create function auth.uid() returns uuid language sql as $$ select md5(current_user)::uuid $$;
 create function rol_actual() returns text language sql as $$ select 'gerencia'::text $$;
 create function kora_cartera_policy.cartera_principal_restringido() returns boolean language sql as $$ select current_setting('test.cartera')::boolean $$;
 grant usage on schema auth,kora_cartera_policy to authenticated;
 grant execute on function kora_cartera_policy.cartera_principal_restringido() to authenticated;
 create table ventas(id uuid primary key,fecha date,anulada boolean,datafono_ref text,datafono_monto numeric);
 insert into ventas values(md5('a')::uuid,current_date,false,'TEST',100);
 create table banco_creditek_cuentas(id int);insert into banco_creditek_cuentas values(1);
 create table ingresos_plataformas_extractos(id uuid primary key,mes date,abonos jsonb);
 insert into ingresos_plataformas_extractos values(md5('b')::uuid,date_trunc('month',current_date),
 jsonb_build_array(jsonb_build_object('key','test','date',current_date,'amount',98.75)));
 grant select on banco_creditek_cuentas,ingresos_plataformas_extractos to authenticated;`);
 assert.ok(sql.includes('create table public.datafono_conciliaciones'));
 await db.exec(sql.slice(sql.indexOf('create table public.datafono_conciliaciones'),sql.indexOf('notify pgrst')));
 const ins="insert into datafono_conciliaciones(extracto_id,clave,fecha,neto,ventas,bruto) values(md5('b')::uuid,'test',current_date,98.75,array[md5('a')::uuid],100)";
 assert.equal((await db.query("select has_function_privilege('authenticated','kora_private.confirmar_datafono()','execute') or has_function_privilege('anon','kora_private.confirmar_datafono()','execute') as allowed")).rows[0].allowed,false);
 await db.exec("create or replace function rol_actual() returns text language sql as $$ select 'auditoria'::text $$; set role authenticated; set test.cartera='off'");
 await assert.rejects(db.exec(ins),/row-level/);
 await db.exec("reset role;create or replace function rol_actual() returns text language sql as $$ select 'gerencia'::text $$;");
 await db.exec("set role authenticated;set test.cartera='on'");
 await assert.rejects(db.exec(ins),/row-level/);
 await db.exec("set test.cartera='off'");
 await db.exec(ins);
 const count=async table=>(await db.query('select count(*)::int n from '+table)).rows[0].n;
 assert.equal(await count('datafono_conciliaciones'),1);
 await assert.rejects(count('kora_private.datafono_aplicaciones'),/permission denied/);
 await db.exec("set test.cartera='on'");
 assert.equal(await count('datafono_conciliaciones'),0);
 await assert.rejects(db.exec('update datafono_conciliaciones set neto=1'),/permission denied/);
 await db.exec('reset role;grant usage on schema kora_private to authenticated;set role authenticated');
 await assert.rejects(count('kora_private.datafono_aplicaciones'),/permission denied for table datafono_aplicaciones/);
 await db.exec('reset role');
 assert.equal(await count('kora_private.datafono_aplicaciones'),1);
 }finally{await db.close()}
});
