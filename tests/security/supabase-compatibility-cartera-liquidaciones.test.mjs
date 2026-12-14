import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {checkPermissionContract} from '../../scripts/supabase-compat/check-permission-contract.mjs';
const hash=createHash('sha256').update(readFileSync('supabase/migrations/20261214161500_cartera_liquidaciones.sql')).digest('hex');
for(const scenario of ['upgrade','rebuild'])test('Cartera · liquidaciones y seguimiento '+scenario,()=>{
 const load=key=>JSON.parse(readFileSync('tests/fixtures/supabase-compat/cartera-liquidaciones/'+scenario+'-'+key+'.json'));
 const proof=load('http');
 assert.equal(proof.migration_sha256,hash);
 assert.equal(proof.production_writes,0);
 for(const check of ['portfolio operator sees settled loan', 'anonymous denied', 'note idempotent 1', 'financial and sales data unchanged', 'no direct notes access', 'revoked portfolio operator denied'])assert.ok(proof.checks.includes(check),check);
 assert.ok(checkPermissionContract({before:load('before'),after:load('after'),contract:load('contract'),created:load('created')}).ok);
});
