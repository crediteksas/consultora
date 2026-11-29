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

test('the diagnostic preserves the readiness checks and constrains Realtime memberships',()=>{
 const {diagnostics,scopedReadiness,oldInterfaceCheck,managedInterfaceCheck}=require('./cartera-readiness-guard-draft.cjs');
 assert.equal(scopedReadiness.replace(managedInterfaceCheck,oldInterfaceCheck),replacement);
 assert.match(diagnostics,/^begin read only;/);
 assert.match(diagnostics,/rollback;\s*$/);
 assert.doesNotMatch(diagnostics,/create or replace function/);
 assert.match(managedInterfaceCheck,/pg_graphql/);
 assert.match(managedInterfaceCheck,/puballtables/);
 assert.match(managedInterfaceCheck,/cartera_safe_message_partition/);
 assert.match(managedInterfaceCheck,/has_any_column_privilege\('kora_cartera_session'/);
 assert.match(managedInterfaceCheck,/has_any_column_privilege\('kora_cartera_operator'/);
});
