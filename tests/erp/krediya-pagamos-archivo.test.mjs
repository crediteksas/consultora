import test, {before, after, beforeEach, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {unaccent} from '@electric-sql/pglite/contrib/unaccent';
import {setupSQL, motorola, honor, rpc, id, actor, file} from './fixtures/krediya-pagamos-archivo.mjs';

const migration = readFileSync(new URL('../../supabase/migrations/20261224230000_krediya_pagamos_archivo.sql', import.meta.url),'utf8');
let db;
const rows = async (sql, args=[]) => (await db.query(sql,args)).rows;
const all = table => rows('select * from public.' + table + ' order by id');
const snapshot = async () => {
  const out = {};
  for (const table of ['liquidations','liquidation_operations','liquidation_incidents','liquidation_approvals',
    'liquidation_calculations','liquidation_bonuses','payment_orders','payment_items','liquidation_imported_files',
    'liquidation_source_rows','krediya_price_rules','liquidation_domain_events','krediya_bonus_rules']) {
    out[table] = await all(table);
  }
  out.log = await rows('select * from audit_log order by created_at,accion,registro_id,detalle::text');
  out.differences = await rows('select * from krediya_diferencias order by operation_id');
  return out;
};

before(async () => {
  db = await PGlite.create({extensions:{unaccent}});
  await db.exec(setupSQL);
  const start = await snapshot();
  assert.equal(start.liquidations.length,6);
  assert.equal(start.liquidation_operations.length,15);
  assert.equal(start.payment_orders.length,12);
  assert.equal(start.liquidation_approvals.length,3);
  await db.exec('begin');
  await db.exec(migration);
  await db.exec('commit');
  assert.deepEqual(await snapshot(),start,'la migración no debe tocar órdenes, precios ni liquidaciones antiguas');
});
after(async () => db?.close());
beforeEach(async () => db.exec('begin'));
afterEach(async () => db.exec('rollback'));

async function complete({sale,lot,price,paid}) {
  await db.exec('set local role authenticated');
  const [{result}] = await rows('select public.krediya_completar_pagamos($1,$2,$3,$4,$5) as result',
    [sale,lot,price,paid,'PAGAMOS de prueba']);
  await db.exec('reset role');
  return result;
}

// Un fallo de sintaxis, privilegios de la prueba o columna inexistente no
// demuestra que la condición de negocio se haya respetado.
async function rejected(call, expected = ['P0001','42501','22023']) {
  await db.exec('savepoint intento');
  await assert.rejects(call, error => {
    assert.ok(expected.includes(error.code),error.code+' '+error.message+' '+(error.where||''));
    return true;
  });
  await db.exec('rollback to savepoint intento; release savepoint intento');
}

test('completa las dos ventas en su registro original y conserva las doce órdenes anteriores y las revisiones', async () => {
  const before = await snapshot();
  for (const [sale,net] of [[motorola,106229.09],[honor,113328]]) {
    const saved = await complete(sale);
    assert.equal(saved.operation_id,sale.sale);
    assert.equal(saved.liquidation_id,sale.lot);
    assert.equal(Number(saved.pvp),sale.price);
    assert.equal(Number(saved.pagamos),sale.paid);
    assert.equal(saved.estado,'calculada');
    assert.equal(saved.repetido,false);
    const [operation] = await rows('select * from liquidation_operations where id=$1',[sale.sale]);
    assert.equal(operation.liquidation_id,sale.lot);
    assert.equal(Number(operation.valor_comercial),sale.price);
    assert.equal(Number(operation.pagamos),sale.paid);
    assert.equal(Number(operation.pago_neto_beneficiario),sale.paid-100000);
    assert.equal(Number(operation.utilidad_creditek),net);
    assert.equal(operation.policy_snapshot.decision_precio.usuario,actor);
    const evidence = operation.policy_snapshot.pagamos_archivo_v1;
    assert.equal(evidence.fuente,'reporte_krediya');
    assert.equal(evidence.file_id,file);
    assert.equal(evidence.sha256,'a'.repeat(64));
    assert.equal(evidence.fila,sale===motorola?6:10);
    assert.equal(evidence.usuario,actor);
    const [log] = await rows("select detalle from audit_log where accion='krediya_completar_pagamos' and registro_id=$1",[sale.sale]);
    assert.deepEqual(log.detalle,evidence);
    const [record] = await rows('select * from liquidations where id=$1',[sale.lot]);
    assert.equal(record.estado,'calculada');
    assert.equal(record.approved_at,null);
    assert.equal(record.reviewed_at,null);
    assert.equal(record.frozen_at,null);
    assert.equal(Number(record.total_pagar),sale.paid-100000+50000);
    assert.equal(Number(record.total_utilidad_creditek),net);
    assert.deepEqual(await rows('select estado from liquidation_incidents where operation_id=$1',[sale.sale]),[{estado:'resuelta'}]);
    const paid = await rows('select * from payment_items where operation_id=$1',[sale.sale]);
    assert.equal(paid.length,4);
    assert.equal(paid.filter(item=>item.concepto==='pago_aliado').length,1);
    assert.equal(paid.reduce((n,item)=>n+Number(item.valor),0),Number(record.total_pagar));
    const current = await snapshot();
    assert.equal((await complete(sale)).repetido,true);
    await rejected(()=>complete({...sale,paid:sale.paid+1}));
    assert.deepEqual(await snapshot(),current,'un reenvío no duplica el cálculo, las órdenes ni la auditoría');
  }
  const current = await snapshot();
  assert.equal(current.payment_orders.length,20);
  assert.equal(current.payment_items.length,20);
  assert.equal(current.liquidation_calculations.length,5);
  assert.equal(current.liquidations.length,6);
  assert.deepEqual(current.liquidation_operations.map(o=>[o.id,o.liquidation_id]),before.liquidation_operations.map(o=>[o.id,o.liquidation_id]));
  assert.ok(current.payment_orders.every(o=>o.estado==='pendiente' && !o.authorized_by && !o.authorized_at && !o.fecha_pagada && !o.paid_by && !o.soporte_path));
  for (const key of ['payment_orders','payment_items','liquidation_calculations','liquidation_bonuses']) {
    assert.deepEqual(current[key].filter(item=>before[key].some(old=>old.id===item.id)),before[key],key);
  }
  const unaffected = row=>![motorola.lot,honor.lot].includes(row.liquidation_id || row.id);
  for (const key of ['liquidations','liquidation_operations']) assert.deepEqual(current[key].filter(unaffected),before[key].filter(unaffected));
  for (const key of ['liquidation_approvals','liquidation_imported_files','liquidation_source_rows','krediya_price_rules','krediya_bonus_rules','liquidation_domain_events'])
    assert.deepEqual(current[key],before[key],key);
});

test('rechaza accesos anónimos, actores sin permiso y cartera restringida',async()=>{
  const privileges = await rows("select rolname,has_function_privilege(rolname,$1,'execute') as allowed from pg_roles where rolname in ('authenticated','anon','service_role') order by rolname",[rpc]);
  assert.deepEqual(privileges,[{rolname:'anon',allowed:false},{rolname:'authenticated',allowed:true},{rolname:'service_role',allowed:false}]);
  const initial = await snapshot();
  for (const [setting,value] of [['test.actor',''],['test.role','consulta'],['test.restricted','yes']]) {
    await db.exec('savepoint persona');
    await db.query("select set_config($1,$2,true)",[setting,value]);
    await rejected(()=>complete(honor));
    await db.exec('rollback to savepoint persona; release savepoint persona');
  }
  assert.deepEqual(await snapshot(),initial);
});

test('rechaza cambio de lote, PVP no respaldado, PAGAMOS inválido o venta ya gestionada',async()=>{
  const initial = await snapshot();
  for (const patch of [{lot:honor.lot},{price:689901},{price:null},{paid:0},{paid:99999},{paid:490000.5},{paid:null},{paid:'NaN'},{sale:id(113),lot:id(21)}])
    await rejected(()=>complete({...motorola,...patch}));
  assert.deepEqual(await snapshot(),initial);
  for (const sql of [
    "update liquidation_source_rows set original_data='{}' where row_number=6",
    "update liquidation_source_rows set original_data='{\"precio\":\"-$ 689.900,00\"}' where row_number=6",
    "update liquidation_source_rows set original_data='{\"precio\":\"$ 68$9.900,00\"}' where row_number=6",
    "update liquidation_operations set external_id='  CREDITO-PRUEBA-10 ' where source_key='6'",
    // Simular la reactivación de una liquidación anterior del mismo crédito.
    `update liquidations set estado='anulada' where id='${motorola.lot}';
     update liquidation_operations set external_id='  CREDITO-PRUEBA-6 ' where source_key='10';
     update liquidations set estado='con_novedades' where id='${motorola.lot}'`,
    "update liquidation_operations set normalized_data=normalized_data-'valorComercial' where source_key='6'",
    "update liquidation_imported_files set detected_cutoff='2026-12-19'",
    "update liquidation_imported_files set sha256='invalido'",
    "update liquidation_incidents set estado='resuelta'",
    "update liquidation_operations set inicial=null where source_key='6'",
    "update liquidation_operations set liquidation_id='"+motorola.lot+"' where source_key='8'",
    "update liquidation_operations set referencia='Equipo Base' where source_key='6'",
    "update liquidations set frozen_at=now() where estado='con_novedades'",
    "insert into liquidation_approvals(liquidation_id,etapa,decision) select id,'revision','aprobada' from liquidations where estado='con_novedades'",
    "insert into payment_orders(liquidation_id,beneficiary_id,valor) select id,gen_random_uuid(),100 from liquidations where estado='con_novedades'",
  ]) {
    await db.exec('savepoint changed');
    await db.exec(sql);
    await rejected(()=>complete(motorola));
    await db.exec('rollback to savepoint changed; release savepoint changed');
  }
});

test('conserva la regla de retiro explícito y el flujo de un archivo distinto con el mismo corte',async()=>{
  // Simula el punto en que el RPC de retiro ya capturó el respaldo privado.
  await db.query(`insert into kora_private.liquidaciones_retiradas
    select id,$1,now(),'Retiro de prueba',jsonb_build_object('liquidations',to_jsonb(l))
    from liquidations l where id=$2`,[actor,id(21)]);
  await db.query('delete from payment_items where operation_id=$1',[id(113)]);
  await db.query('delete from payment_orders where liquidation_id=$1',[id(21)]);
  assert.equal((await all('payment_orders')).length,8);
  // Las órdenes de otro archivo a la misma fecha no deben heredar el bloqueo.
  await db.query(`insert into liquidation_imported_files values($1,$2,repeat('b',64),'otra_prueba.xlsx','2026-12-20')`,[id(3),id(22)]);
  await db.query('update liquidation_source_rows set file_id=$1 where liquidation_id=$2',[id(3),id(22)]);
  await db.query("select public.aliados_resolver_precio_krediya($1,'editar_operacion',900000,640000,'Corrección de prueba')",[id(114)]);
  await db.query('select krediya_private.calcular_y_enviar_aprobacion($1)',[id(22)]);
  const [other] = await rows('select pagamos from liquidation_calculations where operation_id=$1',[id(114)]);
  assert.equal(Number(other.pagamos),640000);
  await rejected(()=>rows('select krediya_private.calcular_y_enviar_aprobacion($1)',[id(23)]));
});

test('si el origen es numérico, conserva la venta y permite un giro neto de cero sin generar principal',async()=>{
  await db.exec(`update liquidation_source_rows set original_data='{"precio":689900}' where row_number=6`);
  await complete({...motorola,paid:100000});
  const [calc] = await rows('select pago_aliado from liquidation_calculations where operation_id=$1',[motorola.sale]);
  assert.equal(Number(calc.pago_aliado),0);
  assert.deepEqual(await rows("select * from payment_items where operation_id=$1 and concepto='pago_aliado'",[motorola.sale]),[]);
});

test('si falla la inserción final revierte también la decisión de precio, el cálculo, las novedades y los bonos', async()=>{
  const initial = await snapshot();
  await db.exec(`create function prueba_falla_final() returns trigger language plpgsql as $$
    begin if new.concepto='bono' then raise exception using errcode='P9988',message='Interrupción de prueba'; end if;return new;end$$;
    create trigger prueba_falla_final before insert on payment_items for each row execute function prueba_falla_final();`);
  await rejected(()=>complete(motorola),['P9988']);
  assert.deepEqual(await snapshot(),initial);
});

test('impide que el recálculo anterior borre órdenes con la novedad abierta o ya resuelta',async()=>{
  const calculate = lot=>rows('select krediya_private.calcular_y_enviar_aprobacion($1)',[lot]);
  const edit = sale=>rows("select public.aliados_resolver_precio_krediya($1,'editar_operacion',900000,655000,'Prueba')",[sale]);
  const before = await snapshot();
  await rejected(()=>calculate(id(21)));
  await rejected(()=>edit(id(113)));
  assert.deepEqual(await snapshot(),before);
  await complete(motorola);
  await complete(honor);
  const after = await snapshot();
  await rejected(()=>calculate(id(21)));
  await rejected(()=>calculate(motorola.lot));
  await rejected(()=>edit(motorola.sale));
  assert.deepEqual(await snapshot(),after);
});
