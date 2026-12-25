import test from 'node:test';
import assert from 'node:assert/strict';
import {installation,capture} from '../../scripts/supabase-compat/giro-aliado-archivo.mjs';
import {actor,example,group,issue,payment,state,scalar} from '../../scripts/supabase-compat/giro-aliado-fixture.mjs';

for (const scenario of ['upgrade','rebuild']) test('Giro por aliado · permisos y conservación del registro · '+scenario,async()=>{
  const db = await installation(scenario);
  try {
    await example(db);
    const prior = await payment(db,22);
    const old = scenario==='upgrade' ? await issue(db,[prior],70) : null;
    const before = await state(db);
    await capture(db);
    const items = await group(db,[20,21]);
    const bonuses = await group(db,[23,24],'executive_transfer');
    await db.exec('grant usage on schema kora_private to anon,service_role');
    for (const role of ['anon','service_role','authenticated']) {
      await db.exec('set role '+role);
      for (const schema of ['public','kora_private']) {
        const signature = schema+'.payment_dispatch_create(uuid,jsonb)';
        assert.equal(await scalar(db,"select has_function_privilege($1,$2,'EXECUTE')",[role,signature]),role==='authenticated');
        if (role!=='authenticated') await assert.rejects(issue(db,items,80,schema),{code:'42501'});
      }
      await assert.rejects(db.query('select kora_private.payment_dispatch_snapshot(null::text)'),{code:'42501'});
      await assert.rejects(db.query('delete from public.payment_dispatch_items'),{code:'42501'});
      await assert.rejects(db.query('update public.payment_orders set valor=0'),{code:'42501'});
      await db.exec('reset role');
    }
    await db.exec('set role authenticated');
    for (const schema of ['public','kora_private']) {
      await db.exec("set test.actor=''");
      await assert.rejects(issue(db,items,80,schema),/No autorizado/);
      await db.exec(`set test.actor='${actor}'; set test.profile='sin_permiso'`);
      await assert.rejects(issue(db,items,80,schema),/No autorizado/);
      await db.exec("set test.profile='revisor'");
      await assert.rejects(issue(db,[items[0]],80,schema),/giro completo/);
      await assert.rejects(issue(db,[...items,{report_ref:'BP-'+actor}],80,schema),/Sin acceso/);
    }
    await db.exec('reset role');
    assert.deepEqual(await state(db),before);
    await db.exec('set role authenticated');
    if (old) assert.deepEqual(await issue(db,[prior],70),old);
    const saved=await issue(db,[...items,...bonuses]);
    assert.deepEqual(await issue(db,[...bonuses,...items]),saved);
    for(const {snapshot:p} of saved.payment_dispatch_items) {
      assert.deepEqual(p.ally_transfer,p.payment_kind==='aliado'?items[0].ally_transfer:undefined);
      assert.deepEqual(p.executive_transfer,p.payment_kind==='ejecutivo'?bonuses[0].executive_transfer:undefined);
    }
    await db.exec('reset role');
    const final=await state(db);
    assert.deepEqual(final.payment_orders,before.payment_orders);
    assert.deepEqual(final.liquidations,before.liquidations);
    assert.equal(final.payment_dispatches.length,before.payment_dispatches.length+1);
    assert.equal(final.payment_dispatch_items.length,before.payment_dispatch_items.length+4);
    assert.equal(final.audit_log.length,before.audit_log.length+1);
  } finally { await db.close(); }
});
