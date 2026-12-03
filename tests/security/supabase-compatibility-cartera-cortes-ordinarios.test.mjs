import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const folder='tests/fixtures/supabase-compat/cartera-cortes-ordinarios/';
const digest=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
for(const scenario of ['upgrade','rebuild']){
 test('Cortes independientes con identidad habitual y aislamiento de tiendas · '+scenario,()=>{
  const r=JSON.parse(readFileSync(folder+scenario+'-http.json'));
  assert.equal(r.scenario,scenario);
  assert.equal(r.production_writes,0);
  assert.equal(r.migration_sha256,digest('supabase/migrations/20261203163000_cartera_cortes_ordinarios.sql'));
  for(const k of ['cobra_krediya_independent_save idempotent through PostgREST','cartera_payjoy_guardar idempotent through PostgREST','cancelled excluded from active overdue','PayJoy unknown preserved','store confirmation remains effective','financial table counts preserved','cobra_krediya_independent_save revoked operator denied','cartera_payjoy_guardar revoked operator denied']) assert.ok(r.checks.includes(k),k);
 });
}
