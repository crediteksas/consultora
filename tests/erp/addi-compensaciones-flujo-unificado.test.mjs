import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, counts, actors, id, migration } from '../fixtures/supabase-compat/addi-compensacion/setup.mjs';

test('la migración conserva los saldos, cruces y autorizaciones históricas', async () => {
  const { db, user, seed } = await fixture();
  try {
    const old = await seed(1);
    await user(actors.manager);
    await db.query('select public.addi_pago_autorizar($1)', [old]);
    const beforeCounts = await counts(db);
    const before = (await db.query(`select a.id,a.pago_autorizado_por,a.pago_autorizado_at,a.pago_autorizado_valor,
      c.id compensacion,c.applied_at,c.accepted_at from public.addi_liquidaciones a
      join public.retail_b2b_compensations c on c.addi_liquidacion_id=a.id where a.id=$1`, [old])).rows[0];
    await db.exec(migration);
    assert.deepEqual(await counts(db), beforeCounts);
    const after = (await db.query(`select a.id,a.pago_autorizado_por,a.pago_autorizado_at,a.pago_autorizado_valor,
      c.id compensacion,c.applied_at,c.accepted_at from public.addi_liquidaciones a
      join public.retail_b2b_compensations c on c.addi_liquidacion_id=a.id where a.id=$1`, [old])).rows[0];
    assert.deepEqual(after, before);
  } finally { await db.close(); }
});

test('consultar candidatas es de solo lectura y excluye ventas no elegibles y cruces existentes', async () => {
  const { db, user, seed } = await fixture();
  try {
    const valid = await seed(10);
    const old = await seed(11);
    await seed(12, {state:'revisada'});
    await seed(13, {received:499999});
    await seed(14, {depositState:'anulado'});
    await seed(15, {cancelled:true});
    await seed(16, {store:'CK-02'});
    await seed(17, {store:'CK-03'});
    await seed(18, {expectedState:'anulado'});
    await user(actors.manager);
    await db.query('select public.addi_pago_autorizar($1)', [old]);
    await db.exec(migration);
    const before = await counts(db);
    await user(actors.reviewer);
    const result = (await db.query('select public.addi_compensaciones_candidatas() candidatas')).rows[0].candidatas;
    assert.ok(Array.isArray(result));
    assert.deepEqual(result.map(row => row.id), [valid]);
    assert.deepEqual(await counts(db), before, 'la consulta no prepara ni aplica abonos');
  } finally { await db.close(); }
});

test('Gestión aplica la selección una sola vez y no requiere autorización individual', async () => {
  const { db, user, seed } = await fixture();
  try {
    const valid = await seed(20);
    await db.exec(migration);
    await user(actors.reviewer);
    const before = await counts(db);
    const applied = await db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[])) n', [[],[valid]]);
    assert.equal(Number(applied.rows[0].n), 1);
    const row = (await db.query(`select a.pago_autorizado_por,a.pago_autorizado_at,c.id,c.compensation_value,
      c.applied_at,c.accepted_at from public.addi_liquidaciones a join public.retail_b2b_compensations c on c.addi_liquidacion_id=a.id where a.id=$1`, [valid])).rows[0];
    assert.equal(row.pago_autorizado_por, null);
    assert.equal(row.pago_autorizado_at, null);
    assert.equal(Number(row.compensation_value), 400000);
    assert.ok(row.applied_at);
    assert.equal(row.accepted_at, null, 'la aceptación de la tienda es posterior');
    const after = await counts(db);
    assert.equal(after.compensations, before.compensations + 1);
    assert.equal(after.ledger, before.ledger + 1);
    assert.equal(after.movements, before.movements + 2, 'B2B y utilidad de tercerización una sola vez');
    const again = await db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[])) n', [[],[valid]]);
    assert.equal(Number(again.rows[0].n), 0);
    assert.deepEqual(await counts(db), after, 'el reintento no duplica registros ni saldo');
    await assert.rejects(db.query('select public.aceptar_compensacion_tienda($1)', [row.id]), /Solo la administración/);
    await user(actors.otherStore);
    await assert.rejects(db.query('select public.aceptar_compensacion_tienda($1)', [row.id]), /Solo la administración/);
    await user(actors.store);
    assert.equal((await db.query('select public.aceptar_compensacion_tienda($1) ok', [row.id])).rows[0].ok, true);
    assert.equal((await db.query('select public.aceptar_compensacion_tienda($1) ok', [row.id])).rows[0].ok, false);
    assert.equal((await db.query('select accepted_by from public.retail_b2b_compensations where id=$1', [row.id])).rows[0].accepted_by, actors.store);
  } finally { await db.close(); }
});

test('rechaza perfiles sin capacidad y validaciones alteradas sin efectos parciales', async () => {
  const { db, user, seed } = await fixture();
  try {
    const valid = await seed(30);
    const partial = await seed(31, {received:499999});
    const voided = await seed(32, {cancelled:true});
    const unapproved = await seed(33, {state:'revisada'});
    await db.exec(migration);
    const before = await counts(db);
    for (const actor of [actors.auditor, actors.store, actors.inactive, actors.anonymous, null]) {
      await user(actor);
      await assert.rejects(db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[]))', [[],[valid]]));
      assert.deepEqual(await counts(db), before);
    }
    await user(actors.reviewer);
    for (const invalid of [partial, voided, unapproved]) {
      await assert.rejects(db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[]))', [[],[valid,invalid]]));
      assert.deepEqual(await counts(db), before, 'si una fila falla, ninguna se aplica');
    }
  } finally { await db.close(); }
});

test('un lote mixto PayJoy y Addi es atómico y deja sin cambios ante una selección inválida', async () => {
  const { db, user, seed } = await fixture();
  try {
    const valid = await seed(40), partial = await seed(41, {received:499999});
    await db.exec(`insert into public.liquidations values('${id(7000)}','aprobada',now(),now(),'${actors.manager}');
      insert into public.retail_b2b_compensations(id,liquidation_id,store_code,platform,cutoff_date,imei,compensation_value,outsourcing_commission)
      values('${id(8000)}','${id(7000)}','CK-01','payjoy','2026-12-01','ficticio',120000,0);`);
    await db.exec(migration);
    await user(actors.reviewer);
    const before = await counts(db);
    await assert.rejects(db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[]))', [[id(8000)],[valid,partial]]));
    assert.deepEqual(await counts(db), before);
    assert.equal((await db.query('select applied_at from public.retail_b2b_compensations where id=$1', [id(8000)])).rows[0].applied_at, null);
    const result = await db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[])) n', [[id(8000)],[valid]]);
    assert.equal(Number(result.rows[0].n), 2);
    const after = await counts(db);
    assert.equal(after.ledger, before.ledger + 2);
    assert.equal(after.movements, before.movements + 3);
    assert.equal((await db.query('select count(*)::int n from public.retail_b2b_compensations where applied_at is not null')).rows[0].n, 2);
  } finally { await db.close(); }
});

test('un pago bancario anulado después de consultar no permite aplicar el abono', async () => {
  const { db, user, seed } = await fixture();
  try {
    const valid = await seed(50);
    await db.exec(migration);
    await user(actors.reviewer);
    assert.equal((await db.query('select public.addi_compensaciones_candidatas() c')).rows[0].c.length, 1);
    await db.query("update public.cobros_allocations set estado='anulado' where expected_id=$1", [id(2050)]);
    const before = await counts(db);
    await assert.rejects(db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[]))', [[],[valid]]));
    assert.deepEqual(await counts(db), before);
  } finally { await db.close(); }
});

test('anular conciliación revierte preparación antigua sin aplicar y bloquea anular después de aplicar', async () => {
  const { db, user, seed } = await fixture();
  try {
    const historical = await seed(51), current = await seed(52);
    await user(actors.manager);
    await db.query('select public.addi_pago_autorizar($1)', [historical]);
    await db.exec(migration);
    const oldBefore = await counts(db);
    await db.query("update public.cobros_allocations set estado='anulado' where expected_id=$1", [id(2051)]);
    const oldComp = (await db.query('select applied_at,reversed_at from public.retail_b2b_compensations where addi_liquidacion_id=$1',[historical])).rows[0];
    assert.equal(oldComp.applied_at,null);
    assert.ok(oldComp.reversed_at);
    const oldAfter = await counts(db);
    assert.equal(oldAfter.ledger,oldBefore.ledger);
    assert.equal(oldAfter.movements,oldBefore.movements);
    assert.deepEqual(oldAfter.balances,oldBefore.balances);
    assert.equal(oldAfter.audit,oldBefore.audit+1);
    await user(actors.reviewer);
    assert.equal(Number((await db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[])) n',[[],[current]])).rows[0].n),1);
    const applied = await counts(db);
    await assert.rejects(db.query("update public.cobros_allocations set estado='anulado' where expected_id=$1",[id(2052)]), /ya se aplicó/i);
    assert.deepEqual(await counts(db),applied);
    assert.equal((await db.query('select estado from public.cobros_allocations where expected_id=$1',[id(2052)])).rows[0].estado,'activo');
  } finally { await db.close(); }
});

test('la acción antigua queda deshabilitada sin modificar saldos ni autorizaciones', async () => {
  const { db, user, seed } = await fixture();
  try {
    const valid = await seed(60);
    await db.exec(migration);
    await user(actors.manager);
    const before = await counts(db);
    await assert.rejects(db.query('select public.addi_pago_autorizar($1)', [valid]), /compensacion|compensación/i);
    assert.deepEqual(await counts(db), before);
    const row = (await db.query('select pago_autorizado_at,pago_autorizado_por from public.addi_liquidaciones where id=$1',[valid])).rows[0];
    assert.equal(row.pago_autorizado_at, null);
    assert.equal(row.pago_autorizado_por, null);
  } finally { await db.close(); }
});

test('aplicación directa rechaza parámetros vacíos, duplicados y límite excesivo sin saldos', async () => {
  const { db, user, seed } = await fixture();
  try {
    const valid = await seed(70);
    await db.exec(migration);
    await user(actors.reviewer);
    const before = await counts(db);
    await assert.rejects(db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[]))', [[],[]]));
    await assert.rejects(db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[]))', [[],Array(201).fill(valid)]));
    assert.deepEqual(await counts(db), before);
    const result = await db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[])) n', [[],[valid,valid]]);
    assert.equal(Number(result.rows[0].n), 1, 'seleccionar dos veces la misma venta no duplica abono');
    assert.equal((await db.query('select count(*)::int n from public.retail_b2b_compensations where addi_liquidacion_id=$1', [valid])).rows[0].n, 1);
  } finally { await db.close(); }
});

test('permisos de API: anónimo y tienda no preparan ni aplican, Gestión autorizada sí', async () => {
  const { db, user, seed } = await fixture();
  try {
    const valid = await seed(80);
    await db.exec(migration);
    await user(actors.reviewer);
    await db.exec('set role anon');
    await assert.rejects(db.query('select public.addi_compensaciones_candidatas()'), /permission denied/i);
    await assert.rejects(db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[]))', [[],[valid]]), /permission denied/i);
    await db.exec('reset role');
    await user(actors.store);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select public.addi_compensaciones_candidatas()'), /no autorizado/i);
    await assert.rejects(db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[]))', [[],[valid]]), /Solo Gestión/i);
    await assert.rejects(db.query("select compensaciones_private.preparar_addi($1,'{}'::jsonb)", [valid]), /permission denied/i);
    await db.exec('reset role');
    await user(actors.reviewer);
    await db.exec('set role authenticated');
    const rows = (await db.query('select public.addi_compensaciones_candidatas() c')).rows[0].c;
    assert.deepEqual(rows.map(row => row.id), [valid]);
    assert.equal(Number((await db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[])) n',[[],[valid]])).rows[0].n), 1);
    await db.exec('reset role');
  } finally { await db.close(); }
});


test('rechaza cortes obsoletos o incompletos sin aplicar ninguna parte de un lote mixto', async () => {
  const { db, user, seed } = await fixture();
  try {
    const valid = await seed(100);
    await db.exec(`insert into public.liquidations values('${id(7100)}','aprobada',now(),now(),'${actors.manager}');
      insert into public.retail_b2b_compensations(id,liquidation_id,store_code,platform,cutoff_date,imei,compensation_value,outsourcing_commission)
      values('${id(8100)}','${id(7100)}','CK-01','payjoy','2026-12-01','ficticio',120000,0);`);
    await db.exec(migration);
    await user(actors.reviewer);
    const row = (await db.query('select public.addi_compensaciones_candidatas() c')).rows[0].c.find(item => item.id===valid);
    assert.ok(row);
    const original = {[valid]: row};
    const before = await counts(db);
    const apply = corte => db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],$3::jsonb)', [[id(8100)],[valid],JSON.stringify(corte)]);
    for (const field of ['updated_at','pago_tienda','neto_estimado','cobro_expected_id','credito_bruto','inicial_tienda','utilidad_creditek','tienda_codigo']) {
      const missing = structuredClone(original); delete missing[valid][field];
      await assert.rejects(apply(missing), /cambió desde la revisión/i, `falta ${field}`);
      const nulled = structuredClone(original); nulled[valid][field] = null;
      await assert.rejects(apply(nulled), /cambió desde la revisión/i, `nulo ${field}`);
      assert.deepEqual(await counts(db), before);
    }
    for (const [column, expression] of [
      ['updated_at',"updated_at + interval '1 second'"],['pago_tienda','pago_tienda+1'],
      ['neto_estimado','neto_estimado+1'],['cobro_expected_id',`'${id(9999)}'::uuid`],
      ['credito_bruto','credito_bruto+1'],['inicial_tienda','inicial_tienda+1'],
      ['utilidad_creditek','utilidad_creditek+1'],['tienda_codigo',"'CK-03'"]
    ]) {
      await db.exec('begin');
      await db.query(`update public.addi_liquidaciones set ${column}=${expression} where id=$1`,[valid]);
      await assert.rejects(apply(original), /cambió desde la revisión/i, `cambió ${column}`);
      await db.exec('rollback');
      assert.deepEqual(await counts(db),before);
      assert.equal((await db.query('select applied_at from public.retail_b2b_compensations where id=$1',[id(8100)])).rows[0].applied_at,null);
    }
    await assert.rejects(apply({}), /cambió desde la revisión/i);
    assert.deepEqual(await counts(db),before);
  } finally { await db.close(); }
});

test('rechaza cobros o depósitos de otra venta, plataforma o fuente en lectura, preparación y guardia', async () => {
  const {db,user,seed} = await fixture();
  try {
    const valid = await seed(150);
    await db.exec(migration);
    await user(actors.reviewer);
    const corte = (await db.query('select public.addi_compensaciones_candidatas() c')).rows[0].c[0];
    assert.equal(corte.id,valid);
    const before = await counts(db);
    const mismatches = [
      ['public.cobros_expected','plataforma',id(2150),'payjoy','addi'],
      ['public.cobros_expected','venta_id',id(2150),id(9999),id(1150)],
      ['public.cobros_expected','fuente_tipo',id(2150),'otro','estimacion_venta'],
      ['public.cobros_deposits','plataforma',id(3150),'payjoy','addi']
    ];
    for (const [table,column,row,wrong,original] of mismatches) {
      await db.query(`update ${table} set ${column}=$1 where id=$2`,[wrong,row]);
      assert.equal((await db.query('select public.addi_compensaciones_candidatas() c')).rows[0].c.length,0,`${table}.${column}: no candidato`);
      await assert.rejects(db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],$3::jsonb)',[[],[valid],JSON.stringify({[valid]:corte})]));
      await assert.rejects(db.query(`insert into public.retail_b2b_compensations(addi_liquidacion_id,store_code,platform,compensation_value,outsourcing_commission,commercial_value,initial_value)
        values($1,'CK-01','addi',400000,100000,550000,10000)`,[valid]));
      assert.deepEqual(await counts(db),before,`${table}.${column}: ningún movimiento`);
      await db.query(`update ${table} set ${column}=$1 where id=$2`,[original,row]);
    }
  } finally { await db.close(); }
});
