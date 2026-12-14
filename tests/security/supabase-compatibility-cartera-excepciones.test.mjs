import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {checkPermissionContract} from '../../scripts/supabase-compat/check-permission-contract.mjs';
const hash=createHash('sha256').update(readFileSync('supabase/migrations/20261214194500_cartera_excepciones.sql')).digest('hex');
for(const scenario of ['upgrade','rebuild'])test('Cartera · excepciones de validación '+scenario,()=>{
 const load=key=>JSON.parse(readFileSync('tests/fixtures/supabase-compat/cartera-excepciones/'+scenario+'-'+key+'.json'));
 const proof=load('http');
 assert.equal(proof.migration_sha256,hash);
 assert.equal(proof.production_writes,0);
 for(const check of ['call recorded without approving review','verified delivery remains verified','delivery wrong store pending','revoked operator detail denied','latest cut never sums prior observations','same order different device conflict','review exception detected','prior approval excluded','later approval not backdated','no bypass no exception','no evidence remains uncertain','two loans pending','revoked liquidation consent pending','wrong device pending','generic lender otra','no direct helper','bulk has no channels','reading twice has no side effects','portfolio operator sees settled loan', 'anonymous denied', 'note idempotent 1', 'financial and sales data unchanged', 'no direct notes access', 'revoked portfolio operator denied'])assert.ok(proof.checks.includes(check),check);
 assert.ok(checkPermissionContract({before:load('before'),after:load('after'),contract:load('contract'),created:load('created')}).ok);
});
