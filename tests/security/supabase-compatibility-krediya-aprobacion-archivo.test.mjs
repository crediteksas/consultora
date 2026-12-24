import assert from 'node:assert/strict';
import test from 'node:test';
import {capture,installation,businessFixture,migrate} from '../../scripts/supabase-compat/krediya-aprobacion-archivo.mjs';
import {calculateSQL,fingerprint,manager,prefix,privateName,publicName,root,sibling} from '../erp/fixtures/krediya-aprobacion-archivo.mjs';
import {id} from '../erp/fixtures/krediya-pagamos-archivo.mjs';

const payload = rows => prefix+JSON.stringify(rows);
const value = async (db,sql,params=[]) => Object.values((await db.query(sql,params)).rows[0])[0];
const paymentTables = ['payment_orders','payment_items','liquidation_bonuses','liquidation_calculations',
  'liquidation_operations','liquidation_source_rows','liquidation_imported_files','liquidation_incidents'];
const allTables = [...paymentTables,'liquidations','liquidation_approvals','liquidation_domain_events','audit_log'];

async function snapshot(db) {
  const entries = allTables.map(table=>
    `'${table}',(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)),'[]') from public.${table} t)`);
  return value(db,'select jsonb_build_object('+entries.join(',')+')');
}

async function submit(db,comment,{batch=root,state='aprobada',api=publicName,role='authenticated'}={}) {
  await db.exec('set role '+role);
  try {
    return await value(db,`select to_jsonb(${api}($1,$2,$3))`,[batch,state,comment]);
  } finally { await db.exec('reset role'); }
}

async function checkPermissions(db) {
  for (const role of ['anon','authenticated','service_role']) {
    for (const api of [publicName,privateName]) {
      assert.equal(await value(db,`select has_function_privilege($1,$2,'execute')`,[role,api+'(uuid,text,text)']),
        role==='authenticated');
      if (role!=='authenticated') await assert.rejects(submit(db,null,{role,api}),{code:'42501'});
    }
    await db.exec('set role '+role);
    try {
      await assert.rejects(db.query("update public.liquidations set estado='aprobada'"),{code:'42501'});
      await assert.rejects(db.query('delete from public.payment_orders'),{code:'42501'});
    } finally { await db.exec('reset role'); }
  }
}

const ruleFailure = error => error.code==='P0001';
async function rejected(db,sql,operation,reason=ruleFailure) {
  // Cada rechazo se ejecuta fuera de una transacción de prueba para demostrar
  // que la propia sentencia revierte todos los cambios, incluidos los de auditoría.
  await db.exec(sql);
  const before = await snapshot(db);
  await assert.rejects(operation(),reason);
  assert.deepEqual(await snapshot(db),before);
}

async function checkRejections(db,rows) {
  const valid = payload(rows);
  const attempted = () => submit(db,valid);
  for (const [alter,restore] of [
    ["set test.actor=''","set test.actor='"+manager+"'"],
    ["set test.role='revisor'","set test.role='aprobador'"],
    ["set test.restricted='yes'","set test.restricted='no'"]
  ]) {
    await rejected(db,alter,attempted);
    await db.exec(restore);
  }
  const before = await snapshot(db);
  for (const api of [publicName,privateName]) {
    for (const batch of [root,id(22)]) {
      await assert.rejects(submit(db,null,{batch,api}),ruleFailure);
    }
    await assert.rejects(submit(db,valid,{batch:id(22),api}),ruleFailure);
  }
  const wrongAmount = structuredClone(rows);
  wrongAmount.at(-1).total_pagar++;
  const wrongOperation = structuredClone(rows);
  wrongOperation[0].operaciones.pop();
  for (const stale of [rows.slice(0,-1),[...rows,rows[0]],wrongOperation,wrongAmount]) {
    await assert.rejects(submit(db,payload(stale)),ruleFailure);
  }
  assert.deepEqual(await snapshot(db),before);
  await rejected(db,`update public.liquidation_source_rows set source_key='otra-venta'
    where liquidation_id='${id(25)}'`,attempted,/vínculo|archivo/i);
  await db.exec(`update public.liquidation_source_rows set source_key='10' where liquidation_id='${id(25)}'`);
  await rejected(db,`update public.liquidation_operations set pagamos=null where liquidation_id='${id(25)}'`,
    attempted,/pagamos/i);
  await db.exec(`update public.liquidation_operations o set pagamos=c.pagamos from public.liquidation_calculations c
    where c.operation_id=o.id and o.liquidation_id='${id(25)}'`);
  await rejected(db,`insert into public.liquidation_incidents(liquidation_id,tipo,bloquea_aprobacion,estado)
     values('${id(25)}','prueba_bloqueante',true,'abierta')`,attempted);
  await db.exec("delete from public.liquidation_incidents where tipo='prueba_bloqueante'");
  // Forzar una excepción de escritura tras una actualización anterior del mismo archivo.
  await rejected(db,`
    create function kora_private.fallo_en_archivo() returns trigger language plpgsql as $$
    begin
      if exists(select from public.liquidations where estado='aprobada' and id not in (new.id,'${sibling}')) then
        raise exception 'Falla controlada tras iniciar aprobación';
      end if;
      return new;
    end $$;
    create trigger prueba_fallo before update of estado on public.liquidations
     for each row when(new.estado='aprobada') execute function kora_private.fallo_en_archivo();
  `,attempted,/Falla controlada tras iniciar aprobación/);
  await db.exec('drop trigger prueba_fallo on public.liquidations; drop function kora_private.fallo_en_archivo()');
  assert.deepEqual(await snapshot(db),before);
}

for (const scenario of ['upgrade','rebuild']) test('Aprobación KrediYA por archivo · '+scenario,async () => {
  const schema = await installation(scenario);
  try {
    await capture(schema);
    // Incluso con los permisos por defecto antiguos del esquema público,
    // la función privada impide ejecutar la transición desde otros roles.
    for (const role of ['anon','service_role']) {
      await assert.rejects(submit(schema,null,{role}),{code:'42501'});
      await assert.rejects(submit(schema,null,{role,api:privateName}),{code:'42501'});
    }
  } finally { await schema.close(); }
  const db = await businessFixture(scenario);
  try {
    const initial = await snapshot(db);
    await migrate(db);
    await checkPermissions(db);
    assert.deepEqual(await snapshot(db),initial,'Instalar el cambio no aprueba ni altera datos');
    if (scenario==='rebuild') {
      const missing = payload(await fingerprint(db));
      await assert.rejects(submit(db,missing,{state:'revisada'}),ruleFailure);
      assert.deepEqual(await snapshot(db),initial);
      await db.exec(calculateSQL);
      const mixed = payload(await fingerprint(db));
      const preReview = await snapshot(db);
      await db.exec("set test.role='aprobador'");
      await assert.rejects(submit(db,mixed),ruleFailure,'Tres registros aún no están revisados');
      await db.exec("set test.role='revisor'");
      assert.deepEqual(await snapshot(db),preReview);
      await submit(db,mixed,{state:'revisada'});
      const postReview = await snapshot(db);
      for (const key of paymentTables) assert.deepEqual(postReview[key],preReview[key],key);
      assert.equal(postReview.liquidation_approvals.filter(a=>a.etapa==='revision').length,6);
      await submit(db,mixed,{state:'revisada'});
      assert.deepEqual(await snapshot(db),postReview,'Un reintento de revisión no duplica decisiones');
      await db.exec("set test.role='aprobador';set test.actor='"+manager+"'");
      await assert.rejects(submit(db,mixed),ruleFailure,'La señal anterior a la revisión está obsoleta');
    }
    const rows = await fingerprint(db);
    assert.equal(rows.length,6);
    assert.equal(rows.flatMap(r=>r.operaciones).length,15);
    assert.equal(rows.filter(r=>r.estado==='aprobada').length,scenario==='upgrade'?1:0);
    assert.equal(rows.filter(r=>r.estado==='revisada').length,scenario==='upgrade'?5:6);
    await checkRejections(db,rows);
    const before = await snapshot(db);
    assert.equal(before.payment_orders.length,24);
    const signal = payload(rows);
    const result = await submit(db,signal);
    assert.equal(result.id,root);
    assert.ok(result.approved_at);
    const after = await snapshot(db);
    for (const key of paymentTables) assert.deepEqual(after[key],before[key],key);
    assert.equal(after.liquidations.length,6);
    assert.ok(after.liquidations.every(row=>row.estado==='aprobada' && row.approved_at && row.frozen_at && row.approved_by===manager));
    const decisions = after.liquidation_approvals.filter(a=>a.etapa==='aprobacion');
    assert.equal(decisions.length,6);
    assert.equal(new Set(decisions.map(a=>a.liquidation_id)).size,6);
    assert.equal(after.liquidation_domain_events.filter(e=>e.event_type==='liquidation.approved').length,6);
    if (scenario==='upgrade') {
      const previous = snapshot => snapshot.liquidations.find(row=>row.id===sibling);
      const approvals = snapshot => snapshot.liquidation_approvals.filter(a=>a.liquidation_id===sibling);
      assert.deepEqual(previous(after),previous(before));
      assert.deepEqual(approvals(after),approvals(before));
    }
    assert.deepEqual(await submit(db,signal),result);
    assert.deepEqual(await snapshot(db),after,'Un reintento no vuelve a aprobar ni toca las órdenes');
    // Los demás flujos siguen usando la RPC habitual por liquidación.
    await db.exec(`insert into public.liquidations(id,plataforma,estado) values('${id(50)}','payjoy','revisada')`);
    assert.equal((await submit(db,null,{batch:id(50)})).estado,'aprobada');
  } finally { await db.close(); }
});
