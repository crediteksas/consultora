'use strict';

const assert=require('node:assert/strict');
const test=require('node:test');
const {render}=require('./render-cartera-catalog-transition.cjs');
const {scopedReadiness}=require('./cartera-readiness-guard-draft.cjs');
const reviewed={
 recordedFingerprint:'1'.repeat(64),
 beforeFingerprint:'2'.repeat(64),
 afterFingerprint:'3'.repeat(64)
};

test('transition rendering requires explicit valid old and projected catalog references',()=>{
 for(const key of Object.keys(reviewed)){
  assert.throws(()=>render({...reviewed,[key]:null}),/Expected reviewed/);
  assert.throws(()=>render({...reviewed,[key]:"'"+"1".repeat(63)}),/Expected reviewed/);
 }
 assert.throws(()=>render({...reviewed,afterFingerprint:reviewed.beforeFingerprint}),/Expected reviewed/);
});

test('transition preserves disabled contract and guards both sides of the change',()=>{
 const sql=render(reviewed);
 assert.match(sql,/^begin;[\s\S]*commit;$/);
 assert.ok(sql.includes(scopedReadiness));
 const before=sql.indexOf('cartera_reviewed_catalog_required');
 const definition=sql.indexOf(scopedReadiness);
 const after=sql.indexOf('cartera_transition_after_catalog_mismatch');
 const contract=sql.indexOf('update kora_private.cartera_contract');
 assert.ok(0<before&&before<definition&&definition<after&&after<contract);
 assert.match(sql,/where singleton and not enabled and fingerprint='1{64}'/);
 assert.doesNotMatch(sql,/\bset enabled\b|cartera_activate\(/);
});

test('PostgreSQL rolls back the transition when the reviewed catalog differs',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const db=new PGlite();
 try{
  await db.exec(`
   create schema kora_private;
   create table kora_private.cartera_contract(singleton boolean,enabled boolean,fingerprint text);
   insert into kora_private.cartera_contract values(true,false,repeat('1',64));
   create function kora_private.cartera_catalog_fingerprint() returns text language sql
    as 'select repeat(''9'',64)';
  `);
  await assert.rejects(db.exec(render(reviewed)),/cartera_reviewed_catalog_required/);
  await db.exec('rollback;');
  const result=await db.query('select enabled,fingerprint from kora_private.cartera_contract');
  assert.deepEqual(result.rows,[{enabled:false,fingerprint:reviewed.recordedFingerprint}]);
 }finally{
  await db.close();
 }
});

test('PostgreSQL installs a matching transition and rolls back a mismatched final reference',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');
 const {original}=require('./cartera-readiness-guard-draft.cjs');
 const db=new PGlite();
 const catalog=async()=>(await db.query('select kora_private.cartera_catalog_fingerprint() as fingerprint')).rows[0].fingerprint;
 const contract=async()=>(await db.query('select enabled,fingerprint from kora_private.cartera_contract')).rows[0];
 try{
  const names=original.match(/expected text\[\]:=array\[([^\]]+)\]/)[1].split(',').map(x=>x.trim().slice(1,-1));
  assert.ok(names.includes('perfiles'));
  for(const name of names)assert.match(name,/^[a-z0-9_]+$/);
  await db.exec(`
   create role kora_cartera_operator nologin noinherit;
   create role kora_cartera_session nologin noinherit;
   create schema auth;
   create schema storage;
   create schema realtime;
   create schema kora_private;
   alter default privileges in schema kora_private revoke execute on functions from public;
   create table storage.objects(id int);
   create table storage.buckets(id int);
   create table realtime.messages(id int);
   alter table storage.objects enable row level security;
   alter table storage.buckets enable row level security;
   alter table realtime.messages enable row level security;
   create table kora_private.cartera_contract(singleton boolean,enabled boolean,fingerprint text);
   insert into kora_private.cartera_contract values(true,false,repeat('1',64));
   create function public.kora_confirmacion_deuda_pre_request() returns void language plpgsql as 'begin null; end';
   create function kora_private.exigir_confirmacion_deuda_api() returns void language plpgsql as 'begin null; end';
   create function kora_private.cartera_assert_coverage() returns void language plpgsql as 'begin null; end';
   create function kora_private.cartera_assert_dependencies() returns void language plpgsql as 'begin null; end';
   create function kora_private.cartera_assert_session_surface() returns void language plpgsql as 'begin null; end';
   create function kora_private.cartera_safe_message_partition(oid) returns boolean language sql as 'select false';
   create table public.perfiles(rol text constraint perfiles_rol_check check(rol=any(array['gerencia','auditoria','admin_tienda','asesor','operador_cartera'])));
   ${names.filter(name=>name!=='perfiles').map(name=>'create table public."'+name+'"(id int);').join('\n')}
   ${names.map(name=>'alter table public."'+name+'" enable row level security;').join('\n')}
   ${original}
   create function kora_private.cartera_catalog_fingerprint() returns text language sql stable as
    'select encode(sha256(convert_to(pg_get_functiondef(''kora_private.cartera_assert_ready()''::regprocedure),''UTF8'')),''hex'')';
   revoke execute on all functions in schema kora_private from public;
  `);
  // Only the fixture stubs use alternate definition checks. Both the
  // original readiness body and the rest of the transition are unchanged.
  const digests=(await db.query(`select
   md5(pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure)) as entry,
   md5(pg_get_functiondef('kora_private.exigir_confirmacion_deuda_api()'::regprocedure)) as debt`)).rows[0];
  const forFixture=sql=>sql
   .replaceAll('9bed256af7305c4752bdde1a865bcb6e',digests.entry)
   .replaceAll('a8aad0e67f70551625e9ede1937b92cd',digests.debt);
  const beforeFingerprint=await catalog();
  await db.exec('begin;'+forFixture(scopedReadiness));
  const afterFingerprint=await catalog();
  await db.exec('rollback;');
  const transition={recordedFingerprint:reviewed.recordedFingerprint,beforeFingerprint,afterFingerprint};
  await assert.rejects(db.exec(forFixture(render({...transition,afterFingerprint:reviewed.afterFingerprint}))),/cartera_transition_after_catalog_mismatch/);
  await db.exec('rollback;');
  assert.equal(await catalog(),beforeFingerprint);
  assert.deepEqual(await contract(),{enabled:false,fingerprint:reviewed.recordedFingerprint});

  await db.exec(forFixture(render(transition)));
  assert.equal(await catalog(),afterFingerprint);
  assert.deepEqual(await contract(),{enabled:false,fingerprint:afterFingerprint});
 }finally{
  await db.close();
 }
});
