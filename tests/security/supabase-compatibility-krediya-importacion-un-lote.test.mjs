import test from 'node:test';
import assert from 'node:assert/strict';
import {installation,capture} from '../../scripts/supabase-compat/krediya-importacion-un-lote.mjs';
import {seed} from '../../scripts/supabase-compat/krediya-venta-fixture.mjs';

const root='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const event = key => `insert into public.liquidation_domain_events
  values('liquidation.imported','liquidation','${root}','{"platform":"krediya"}','${key}')`;
const value = async (db,sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];

async function example(db) {
  await seed(db);
  await db.exec(`
    set test.actor='11111111-1111-4111-8111-111111111111';
    update public.liquidations set estado='importada',fecha_corte='2026-11-20';
    update public.liquidation_operations set source_key=external_id;
    update public.liquidation_operations set referencia='Equipo sin tarifa' where external_id='F-2';
    insert into public.liquidation_imported_files(liquidation_id,sha256) values('${root}',repeat('a',64));
    insert into public.liquidation_source_rows select f.id,o.liquidation_id,o.source_key
      from public.liquidation_imported_files f join public.liquidation_operations o using(liquidation_id);
  `);
}

async function records(db) {
  const tables = ['liquidations','liquidation_operations','liquidation_source_rows','liquidation_incidents',
    'liquidation_imported_files','payment_orders','payment_items','liquidation_domain_events','audit_log'];
  return value(db,'select jsonb_build_object('+tables.map(name=>
    `'${name}',(select coalesce(jsonb_agg(to_jsonb(r) order by to_jsonb(r)),'[]') from public.${name} r)`
  ).join(',')+')');
}

for (const scenario of ['upgrade','rebuild']) test('Importación KrediYA · funciones privadas y lote original · '+scenario,async()=>{
  const {db,before} = await installation(scenario);
  try {
    await example(db);
    if (scenario==='upgrade') await db.exec(event('historial'));
    const initial = await records(db);
    assert.equal(initial.liquidations.length,scenario==='upgrade'?2:1);
    await capture(db,before);
    assert.deepEqual(await records(db),initial,'La instalación no mueve ni reinterpreta ventas anteriores');
    // Verificar el EXECUTE aun cuando se permita resolver nombres de esquema
    // en el entorno de prueba. Ningún cliente puede disparar el importador.
    await db.exec('grant usage on schema kora_private to anon,authenticated,service_role');
    for (const role of ['anon','authenticated','service_role']) {
      await db.exec('set role '+role);
      try {
        for (const fn of ['separar_comercios_krediya()','krediya_tarifa_importada()','krediya_diferir_tarifa(uuid)']) {
          assert.equal(await value(db,'select has_function_privilege($1,$2,\'EXECUTE\')',[role,'kora_private.'+fn]),false);
          await assert.rejects(db.query('select kora_private.'+fn.replace('(uuid)','(null)')),{code:'42501'});
        }
        await assert.rejects(db.exec(event('sin-autorizacion')),{code:'42501'});
      } finally { await db.exec('reset role'); }
    }
    assert.deepEqual(await records(db),initial);
    if (scenario==='rebuild') {
      await db.exec(event('nueva'));
      await db.exec(event('repetida'));
      const current = await records(db);
      assert.equal(current.liquidations.length,1);
      assert.deepEqual(current.liquidation_operations.map(r=>r.liquidation_id),[root,root,root]);
      assert.deepEqual(current.liquidation_source_rows,initial.liquidation_source_rows);
      const missing = current.liquidation_incidents.filter(i=>i.tipo==='krediya_regla_precio_ausente');
      assert.equal(missing.length,1);
      assert.equal(missing[0].liquidation_id,root);
      assert.equal(missing[0].operation_id,current.liquidation_operations.find(o=>o.external_id==='F-2').id);
      assert.equal(current.payment_orders.length,0);
      assert.equal(current.payment_items.length,0);
    }
  } finally { await db.close(); }
});
