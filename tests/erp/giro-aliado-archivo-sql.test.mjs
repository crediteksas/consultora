import {after,afterEach,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {installation,migrate} from '../../scripts/supabase-compat/giro-aliado-archivo.mjs';
import {migrate as installExecutive} from '../../scripts/supabase-compat/krediya-giro-ejecutivo.mjs';
import {id,po,group,issue,payment,example,state} from '../../scripts/supabase-compat/giro-aliado-fixture.mjs';

let db;
before(async()=>{
  db=await installation('upgrade');
  await installExecutive(db);
  await example(db);
  await db.exec('begin');
  // Una OP pendiente creada por la versión anterior conserva ambos renglones.
  const original = [await payment(db,20),await payment(db,21),...await group(db,[23,24],'executive_transfer')];
  const old=await issue(db,original);
  const saved=await state(db);
  await migrate(db);
  assert.deepEqual(await state(db),saved);
  assert.deepEqual(await issue(db,original),old);
  assert.deepEqual(await state(db),saved);
  await db.exec('rollback');
  await migrate(db);
});
after(async()=>db?.close());
beforeEach(async()=>db.exec('begin'));
afterEach(async()=>db.exec('rollback'));

async function reject(items,pattern,key=80) {
  await db.exec('savepoint fail');
  await assert.rejects(issue(db,items,key),e=>{
    assert.equal(e.code,'P0001',e.message+' '+e.where);
    assert.match(e.message,pattern);
    return true;
  });
  await db.exec('rollback to savepoint fail');
}

for (const platform of ['krediya','alo','payjoy']) {
  for(const same of [false,true])test('Agrupar por archivo y cuenta · '+platform+(same?' mismo lote':' lotes separados'),async()=>{
    await db.exec(`update liquidations set plataforma='${platform}';
      update payment_orders set platform_snapshot='${platform}';`);
    if (same) await db.exec(`update payment_orders set liquidation_id='${id(10)}' where id='${id(21)}'`);
    const parts=await group(db,[21,20]);
    const items=[...parts,await payment(db,22)];
    await reject([await payment(db,21)],/giro completo/);
    const before=await state(db);
    const saved=await issue(db,items);
    const lines=saved.payment_dispatch_items.map(i=>i.snapshot);
    assert.equal(lines.length,3);
    assert.equal(lines[0].valor+lines[1].valor,841523);
    assert.equal(lines[2].ally_transfer,undefined,'otro archivo del mismo corte');
    for(const line of lines.slice(0,2)){
      assert.deepEqual(line.ally_transfer,{file_id:id(70),refs:[po(20),po(21)]});
      assert.equal(line.executive_transfer,undefined);
    }
    assert.deepEqual(await issue(db,items.reverse()),saved);
    await reject(items,/ya tiene/,81);
    await reject(items.map(({ally_transfer,...p})=>p),/otra orden/);
    assert.deepEqual((await state(db)).payment_orders,before.payment_orders);
  });
}

test('Rechaza referencias parciales, duplicadas o manipuladas y mezcla de marcadores',async()=>{
  const before=await state(db);
  const [a,b]=await group(db,[20,21]);
  await reject([a],/giro completo/);
  await reject([a,await payment(db,21)],/giro completo/);
  await reject([a,a],/duplicados/);
  for (const change of [{file_id:id(71)},{refs:[po(20)]},{refs:[po(21),po(20)]},{refs:[po(20),po(21),po(22)]}])
    await reject([a,b].map(p=>({...p,ally_transfer:{...a.ally_transfer,...change}})),/giro completo/);
  await reject([a,{...b,executive_transfer:b.ally_transfer}],/agrupación/);
  await reject(await group(db,[20,21],'executive_transfer'),/giro completo/);
  await reject(await group(db,[23,24]),/giro completo/);
  for(const change of [{bank_account_id:id(90)},{beneficiary_id:id(90)},{liquidation_id:id(90)},
    {bank_snapshot:{...b.bank_snapshot,holder:'Otro'}},{valor:1}])
    await reject([a,{...b,...change}],/cambió/);
  assert.deepEqual(await state(db),before);
});

test('Sin archivo, con varios orígenes, fechas inconsistentes o raíz ambigua no atribuye un archivo',async()=>{
  for(const change of [
    'delete from liquidation_source_rows',
    `insert into liquidation_source_rows values('${id(71)}','${id(11)}')`,
    `insert into liquidation_imported_files values('${id(72)}','${id(10)}','2026-12-20')`,
    "update liquidation_imported_files set detected_cutoff='2026-12-21'",
    `update liquidations set fecha_corte='2026-12-21' where id='${id(11)}'`,
    `update liquidations set plataforma='alo' where id='${id(11)}'`
  ]) {
    await db.exec('savepoint branch;'+change);
    await reject(await group(db,[20,21]),/agrupación/);
    const doc=await issue(db,[await payment(db,20),await payment(db,21)]);
    assert.ok(doc.payment_dispatch_items.every(i=>!i.snapshot.ally_transfer));
    await db.exec('rollback to savepoint branch');
  }
});

test('No agrupa por coincidencia de nombre, no incluye pagos cerrados ni ya emitidos',async()=>{
  for(const delta of [`beneficiary_id='${id(30)}'`,`bank_account_id='${id(31)}'`,
    `bank_snapshot=bank_snapshot||'{"account_number":"122222222"}'::jsonb`,"recovery_review_required=true",
    "estado='pagado',fecha_pagada=now()","soporte_path='soporte'","authorized_at=null"]){
    await db.exec('savepoint branch');
    const marked=await group(db,[20,21]);
    await db.exec(`update payment_orders set ${delta} where id='${id(21)}'`);
    await reject(marked,/agrupación/);
    const first=await issue(db,[await payment(db,20)]);
    assert.equal(first.payment_dispatch_items[0].snapshot.ally_transfer,undefined);
    await db.exec(`update payment_orders p set beneficiary_id=other.beneficiary_id,
      bank_account_id=other.bank_account_id,bank_snapshot=other.bank_snapshot,estado='programado',
      fecha_pagada=null,soporte_path=null,authorized_at=now(),recovery_review_required=false
      from payment_orders other where other.id='${id(20)}' and p.id='${id(21)}'`);
    const rest=await issue(db,[await payment(db,21)],81);
    assert.equal(rest.payment_dispatch_items[0].snapshot.ally_transfer,undefined);
    await db.exec('rollback to savepoint branch');
  }
});

test('Impide grupos mayores de 50 referencias y no crea una orden parcial',async()=>{
  await db.exec(`insert into payment_orders(id,liquidation_id,beneficiary_id,bank_account_id,payment_kind,
    platform_snapshot,cutoff_snapshot,estado,valor,bank_snapshot,authorized_by,authorized_at)
    select gen_random_uuid(),liquidation_id,beneficiary_id,bank_account_id,payment_kind,
      platform_snapshot,cutoff_snapshot,estado,1,bank_snapshot,authorized_by,authorized_at
    from payment_orders cross join generate_series(1,49) where id='${id(20)}'`);
  await reject([await payment(db,20)],/conjunto/);
  assert.equal((await state(db)).payment_dispatches.length,0);
});
