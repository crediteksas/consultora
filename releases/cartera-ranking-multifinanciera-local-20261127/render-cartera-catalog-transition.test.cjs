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
