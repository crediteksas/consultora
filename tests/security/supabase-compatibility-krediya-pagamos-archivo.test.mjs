import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { capture, installation, migrate } from '../../scripts/supabase-compat/krediya-pagamos-archivo.mjs';
import { setupSQL, motorola, honor, rpc } from '../erp/fixtures/krediya-pagamos-archivo.mjs';

const value = async (db, sql, params=[]) => Object.values((await db.query(sql,params)).rows[0])[0];
const denied = e => e.code === '42501';

for (const scenario of ['upgrade','rebuild']) test('PAGAMOS por archivo · instalación y acceso mínimo · '+scenario, async () => {
  const db = await installation(scenario);
  try {
    await capture(db);
    // Test private-function ACL independently of the schema's visibility.
    await db.exec('grant usage on schema kora_private to anon, authenticated, service_role');
    for (const role of ['anon','authenticated','service_role']) {
      assert.equal(await value(db,`select has_function_privilege($1,$2,'execute')`,[role,rpc]),role === 'authenticated');
      assert.equal(await value(db,`select has_function_privilege($1,'kora_private.krediya_conservar_orden_archivo()','execute')`,[role]),false);
      await db.exec('set role '+role);
      await assert.rejects(db.query('select kora_private.krediya_conservar_orden_archivo()'),denied);
      await assert.rejects(db.query('delete from public.payment_orders'),denied);
      await assert.rejects(db.query("update public.liquidation_operations set policy_snapshot='{}'"),denied);
      if (role !== 'authenticated') {
        await assert.rejects(db.query('select public.krediya_completar_pagamos(null,null,1,1,null)'),denied);
      }
      await db.exec('reset role');
    }
  } finally { await db.close(); }
});

async function snapshot(db) {
  const tables = ['payment_orders','payment_items','liquidation_bonuses','liquidation_calculations','liquidations',
    'liquidation_operations','liquidation_approvals','liquidation_incidents','audit_log','krediya_price_rules'];
  const records = {};
  for (const name of tables) {
    records[name] = await value(db,`select coalesce(jsonb_agg(to_jsonb(t) order by t.id),'[]') from public.${name} t`);
  }
  return records;
}

test('PAGAMOS en el archivo original · controles de usuario, revisión y órdenes', async () => {
  const db = await PGlite.create({extensions:{unaccent}});
  try {
    await db.exec(setupSQL);
    const original = await snapshot(db);
    assert.equal(original.payment_orders.length,12);
    await migrate(db);
    assert.deepEqual(await snapshot(db),original,'La migración solo instala controles');
    const save = sale => value(db,'select public.krediya_completar_pagamos($1,$2,$3,$4,$5)',
      [sale.sale,sale.lot,sale.price,sale.paid,'Completar PAGAMOS de prueba']);
    const submit = async sale => {
      await db.exec('set role authenticated');
      try { return await save(sale); }
      finally { await db.exec('reset role'); }
    };
    for (const setting of ["test.actor=''","test.role='consulta'","test.restricted='yes'"]) {
      await db.exec('begin;set local '+setting+'; set local role authenticated');
      try { await assert.rejects(save(motorola),/No autorizado/i); }
      finally { await db.exec('rollback'); }
    }
    await assert.rejects(submit({...motorola,lot:honor.lot}),/lote/i);
    await assert.rejects(submit({...motorola,price:motorola.price+1}),/PVP/i);
    assert.deepEqual(await snapshot(db),original);

    assert.equal((await submit(motorola)).repetido,false);
    const once = await snapshot(db);
    assert.equal(once.payment_orders.length,16);
    assert.equal(once.liquidation_calculations.length,4);
    assert.equal((await submit(motorola)).repetido,true);
    assert.deepEqual(await snapshot(db),once,'Un reintento no crea otra decisión ni sustituye órdenes');
    await assert.rejects(submit({...motorola,paid:motorola.paid+1}),/otro cálculo/);
    assert.equal((await submit(honor)).repetido,false);
    const final = await snapshot(db);
    for (const table of ['payment_orders','payment_items','liquidation_calculations','liquidation_bonuses']) {
      const ids = new Set(once[table].map(row => row.id));
      assert.deepEqual(final[table].filter(row => ids.has(row.id)),once[table]);
      const previous = new Set(original[table].map(row => row.id));
      assert.deepEqual(final[table].filter(row => previous.has(row.id)),original[table]);
    }
    assert.equal(final.payment_orders.length,20);
    assert.ok(final.payment_orders.every(r=>r.estado==='pendiente' && !r.authorized_by && !r.authorized_at));
    assert.equal(final.liquidation_calculations.length,5);
    assert.equal(final.liquidations.length,6);
    assert.equal(final.liquidation_operations.length,15);
    assert.deepEqual(final.krediya_price_rules,original.krediya_price_rules);
    assert.deepEqual(final.liquidation_approvals,original.liquidation_approvals);
    assert.equal(await value(db,`select count(*) from liquidation_incidents where tipo='krediya_regla_precio_ausente' and estado='abierta'`),0);
    for (const sale of [motorola,honor]) {
      const stored=final.liquidation_operations.find(row=>row.id===sale.sale);
      assert.equal(stored.liquidation_id,sale.lot);
      assert.equal(stored.valor_comercial,sale.price);
      assert.equal(stored.pagamos,sale.paid);
      assert.equal(stored.pago_neto_beneficiario,sale.paid-100000);
    }
    // The legacy editor and batch recalculation must roll back the whole
    // statement, including item removals made before the protected order.
    const reviewed = original.liquidation_operations.find(o=>o.liquidation_id===original.payment_orders[0].liquidation_id);
    for (const sale of [motorola,{sale:reviewed.id,lot:reviewed.liquidation_id}]) {
      await assert.rejects(db.query("select public.aliados_resolver_precio_krediya($1,'editar_operacion',900000,600000,'Edición anterior')",[sale.sale]),/órdenes/i);
      await assert.rejects(db.query('select krediya_private.calcular_y_enviar_aprobacion($1)',[sale.lot]),/órdenes/i);
    }
    assert.deepEqual(await snapshot(db),final,'La ruta histórica tampoco puede sustituir las órdenes');
  } finally { await db.close(); }
});
