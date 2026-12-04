import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const folder='tests/fixtures/supabase-compat/cartera-gestion-ordinaria/';
const digest=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
for(const scenario of ['upgrade','rebuild']){
 test('Cortes independientes con identidad habitual y aislamiento de tiendas · '+scenario,()=>{
  const r=JSON.parse(readFileSync(folder+scenario+'-http.json'));
  assert.equal(r.scenario,scenario);
  assert.equal(r.production_writes,0);
  assert.equal(r.migration_sha256,digest('supabase/migrations/20261204212000_cartera_gestion_ordinaria.sql'));
  for(const k of ['cobra_krediya_independent_save idempotent through PostgREST','cartera_payjoy_guardar idempotent through PostgREST','cancelled excluded from active overdue','PayJoy unknown preserved','promise persisted exactly once without payment','all contact dispositions and notes persisted','resolved promise removed from agenda','payment verification idempotent without posting money','conflicting payment reference rejected','references cannot be logged as collection calls','revoked operator cannot read agenda','store confirmation remains effective','financial table counts preserved','cobra_krediya_independent_save revoked operator denied','cartera_payjoy_guardar revoked operator denied']) assert.ok(r.checks.includes(k),k);
 });
}
