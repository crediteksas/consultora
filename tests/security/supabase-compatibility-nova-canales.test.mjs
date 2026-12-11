import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {checkPermissionContract} from '../../scripts/supabase-compat/check-permission-contract.mjs';

const folder='tests/fixtures/supabase-compat/nova-canales/';
const digest=createHash('sha256').update(readFileSync('supabase/migrations/20261211141500_nova_canales_cobranza.sql')).digest('hex');
for (const scenario of ['upgrade','rebuild']) {
  test('NOVA y Cartera · permisos por financiera · '+scenario,()=>{
    const load=key=>JSON.parse(readFileSync(folder+scenario+'-'+key+'.json'));
    const result=load('http');
    assert.equal(result.scenario,scenario);
    assert.equal(result.production_writes,0);
    assert.equal(result.nova_sha256,digest);
    for(const label of ['all historical sources frozen','no historical channel consent inserted','supplier documents still denied',
      'no direct ledger access','revoked operator cannot read contact permissions','different sale date pending',
      'financial counts unchanged after managing','store confirmation remains effective',
      'loan permission alo0','loan permission payjoy1','loan permission otra2','loan permission otra3','loan permission krediya4','loan permission krediya5']) {
      assert.ok(result.checks.includes(label),label);
    }
    const input={before:load('before'),after:load('after'),created:load('created'),contract:load('contract')};
    assert.ok(checkPermissionContract(input).ok);
    for(const name of ['nova_collection_evidence','nova_collection_prelaunch_sources']) {
      const entry=input.contract.objects.find(x=>x.name===name);
      const grant=entry.grants.find(g=>g.grantee==='nova_collection_evidence_writer');
      assert.ok(grant);
      const original=grant.privilege;
      grant.privilege='UPDATE';
      assert.ok(checkPermissionContract(input).errors.some(s=>s.includes('finite privileges')));
      grant.privilege=original;
    }
  });
}
