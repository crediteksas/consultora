import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {checkPermissionContract} from '../../scripts/supabase-compat/check-permission-contract.mjs';
const hash=createHash('sha256').update(readFileSync('supabase/migrations/20261211170500_cartera_tareas_cobranza.sql')).digest('hex');
for(const scenario of ['upgrade','rebuild'])test('Cartera · tareas privadas por operador '+scenario,()=>{
 const load=key=>JSON.parse(readFileSync('tests/fixtures/supabase-compat/cartera-tareas/'+scenario+'-'+key+'.json'));
 const proof=load('http');
 assert.equal(proof.tasks_sha256,hash);
 assert.equal(proof.production_writes,0);
 for(const check of ['empty inbox','only assigned task','other assignment denied','no direct task access','followup recorded','retry rejected','invalid date denied','rescheduled','closed and preserved','no false promises','revoked task operator denied'])assert.ok(proof.checks.includes(check),check);
 assert.ok(checkPermissionContract({before:load('before'),after:load('after'),contract:load('contract'),created:load('created')}).ok);
});
