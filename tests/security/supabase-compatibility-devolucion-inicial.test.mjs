import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import '../erp/ventas-devolucion-inicial.test.mjs';

const read=path=>readFile(new URL('../../'+path,import.meta.url));
const sha=body=>createHash('sha256').update(body).digest('hex');
const dir='tests/fixtures/supabase-compat/devolucion-inicial';
const manifest=JSON.parse(await read(dir+'/release.json'));
test('La evidencia controla el SQL y las pruebas de devolución utilizadas',async()=>{
 for(const ref of [manifest.prior_combined,...manifest.refund_sources]){
  assert.equal(sha(await read(ref.path)),ref.sha256);
 }
});
for(const scenario of ['upgrade','rebuild'])test('Permisos de anulación con devolución · '+scenario,async()=>{
 const snapshot=JSON.parse(await read(manifest[scenario].after.path));
 const functions=snapshot.functions.filter(f=>f.name==='anular_credito_con_devolucion' && f.schema==='public');
 assert.equal(functions.length,1);
 const [fn]=functions;
 assert.equal(fn.security_definer,true);
 assert.deepEqual(fn.config,['search_path=pg_catalog, pg_temp']);
 assert.deepEqual(fn.grants.filter(g=>g.grantee!==fn.owner).map(g=>[g.grantee,g.privilege,g.grantable]),[['authenticated','EXECUTE',false]]);
 const receipt=snapshot.relations.find(r=>r.schema==='kora_private' && r.name==='anulaciones_inicial');
 assert.equal(receipt.rls,true);
 assert.deepEqual(receipt.grants.filter(g=>g.grantee!==receipt.owner),[]);
 const sql=(await read('supabase/migrations/20261224194500_anulacion_credito_devolucion_inicial.sql')).toString();
 assert.match(sql,/p_actor is distinct from auth.uid\(\)/);
 assert.match(sql,/where id=auth.uid\(\) and activo and rol in \('gerencia','auditoria'\)/);
 assert.match(sql,/a.transaccion=pg_current_xact_id\(\)/);
});
