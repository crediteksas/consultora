'use strict';

const assert=require('node:assert/strict');
const test=require('node:test');
const {sql,original,oldCheck,newCheck,replacement}=require('./cartera-readiness-guard-draft.cjs');

test('the readiness draft changes only the obsolete guard reference',()=>{
 assert.equal(replacement.replace('create or replace function','create function').replace(newCheck,oldCheck),original);
 assert.match(sql,/cartera_catalog_fingerprint\(\) is distinct from reviewed/);
 assert.match(sql,/not enabled for update/);
 assert.match(sql,/select kora_private\.cartera_assert_ready\(\);\s*$/);
 assert.doesNotMatch(sql,/(update|insert into)\s+kora_private\.cartera_contract\b/i);
});
