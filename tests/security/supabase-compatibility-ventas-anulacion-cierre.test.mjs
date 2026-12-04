import '../erp/ventas-anulacion-cierre.test.mjs';
import '../erp/ventas-anulacion-cierre-ui.test.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {checkPermissionContract} from '../../scripts/supabase-compat/check-permission-contract.mjs';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url));
const json=p=>JSON.parse(read(p));
const release=json('tests/fixtures/supabase-compat/ventas-anulacion-cierre/release.json');
const pinned=p=>{assert.equal(createHash('sha256').update(read(p.path)).digest('hex'),p.sha256);return json(p.path)};
test('combined native permission evidence pins exact source and both full R6 scenarios',()=>{
 for(const [p,h] of Object.entries(release.migration_sha256))assert.equal(createHash('sha256').update(read(p)).digest('hex'),h);
 for(const scenario of ['upgrade','rebuild']){
  const bundle=Object.fromEntries(['before','after','contract','created'].map(k=>[k,pinned(release[scenario][k])]));
  assert.deepEqual(checkPermissionContract(bundle).errors,[]);
  const altered=structuredClone(bundle);
  altered.after.cartera_coverage.tables.find(t=>t.schema==='public'&&t.name==='ventas').policy=null;
  assert.equal(checkPermissionContract(altered).ok,false);
  const exposed=structuredClone(bundle);
  exposed.after.relations.find(t=>t.schema==='kora_private'&&t.name==='venta_anulaciones_auditadas').grants.push({grantee:'authenticated',privilege:'SELECT',grantable:false,grantor:'postgres'});
  assert.equal(checkPermissionContract(exposed).ok,false);
 }
});
