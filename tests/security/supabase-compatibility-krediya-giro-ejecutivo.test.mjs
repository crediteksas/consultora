import test from 'node:test';
import assert from 'node:assert/strict';
import {installation,capture} from '../../scripts/supabase-compat/krediya-giro-ejecutivo.mjs';

const id = n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor = id(1);
const request = id(2);
const bank = {holder:'Persona ficticia',holder_identification:'12345678',
  bank:'Banco ficticio',account_type:'ahorros',account_number:'1234567890'};
const row = n=>({report_ref:'PO-'+id(n),beneficiary_name:bank.holder,
  beneficiary_identification:bank.holder_identification,bank_snapshot:bank,valor:100*n,
  liquidation_id:id(n===10 ? 3 : n===11 ? 4 : 8),beneficiary_id:id(6),bank_account_id:id(7)});
const value = async (db,sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];

async function example(db) {
  await db.exec(`
    insert into public.perfiles(id,nombre,rol) values('${actor}','Revisor ficticio','auditoria');
    insert into public.liquidations values
      ('${id(3)}','aprobada','payjoy','2026-12-12',now(),now()),
      ('${id(4)}','aprobada','krediya','2026-12-13',now(),now()),
      ('${id(8)}','aprobada','krediya','2026-12-13',now(),now());
    insert into public.liquidation_imported_files values('${id(5)}','${id(4)}','2026-12-13');
    insert into public.liquidation_source_rows values ('${id(5)}','${id(4)}'),('${id(5)}','${id(8)}');
    insert into public.payment_orders(id,liquidation_id,beneficiary_id,bank_account_id,
      payment_kind,platform_snapshot,cutoff_snapshot,estado,valor,bank_snapshot,authorized_by,authorized_at)
    select x.id,l.id,'${id(6)}','${id(7)}','ejecutivo',l.plataforma,l.fecha_corte,'programado',x.valor,
      '${JSON.stringify(bank)}','${actor}',now()
    from public.liquidations l join (values
       ('${id(10)}'::uuid,'${id(3)}'::uuid,1000),
       ('${id(11)}'::uuid,'${id(4)}'::uuid,1100),
       ('${id(12)}'::uuid,'${id(8)}'::uuid,1200)
    ) as x(id,lot,valor) on x.lot=l.id;
    set test.actor='${actor}';
    set test.profile='revisor';
  `);
}

async function state(db) {
  const tables=['payment_orders','liquidations','payment_dispatches','payment_dispatch_items','audit_log'];
  return value(db,'select jsonb_build_object('+tables.map(table=>
    `'${table}',(select coalesce(jsonb_agg(to_jsonb(r) order by to_jsonb(r)),'[]') from public.${table} r)`
  ).join(',')+')');
}

const issue = (db,rows,key=request,schema='public')=>value(db,
  'select '+schema+'.payment_dispatch_create($1,$2::jsonb)',[key,JSON.stringify(rows)]);

async function isolation(db) {
  // Ambos puntos de entrada deben impedir el acceso no autorizado, incluso
  // si el cliente tiene USAGE sobre el esquema de implementación.
  await db.exec('grant usage on schema kora_private to anon,service_role');
  for (const role of ['anon','service_role','authenticated']) {
    await db.exec('set role '+role);
    try {
      for (const schema of ['public','kora_private']) {
        const signature=schema+'.payment_dispatch_create(uuid,jsonb)';
        assert.equal(await value(db,"select has_function_privilege($1,$2,'EXECUTE')",[role,signature]),role==='authenticated');
        if (role!=='authenticated') await assert.rejects(issue(db,[row(10)],request,schema),{code:'42501'});
      }
      await assert.rejects(db.query('select kora_private.payment_dispatch_snapshot(null::text)'),{code:'42501'});
      await assert.rejects(db.query('delete from public.payment_dispatch_items'),{code:'42501'});
      await assert.rejects(db.query('update public.payment_orders set valor=0'),{code:'42501'});
    } finally { await db.exec('reset role'); }
  }
  await db.exec('set role authenticated');
  try {
    for (const schema of ['public','kora_private']) {
      await db.exec("set test.actor=''");
      await assert.rejects(issue(db,[row(10)],request,schema),/No autorizado/);
      await db.exec(`set test.actor='${actor}'; set test.profile='sin_permiso'`);
      await assert.rejects(issue(db,[row(10)],request,schema),/No autorizado/);
      assert.equal(await value(db,'select count(*) from public.payment_dispatch_items'),0);
      await db.exec("set test.profile='revisor'");
      for (const prefix of ['FIN','BP']) {
        await assert.rejects(issue(db,[{report_ref:prefix+'-'+id(8)}],request,schema),/Sin acceso a gastos/);
      }
    }
  } finally { await db.exec('reset role'); }
}

for (const scenario of ['upgrade','rebuild']) test('Giro de ejecutivo · permisos, archivo y referencias · '+scenario,async()=>{
  const db=await installation(scenario);
  try {
    await example(db);
    const prior=scenario==='upgrade' ? await issue(db,[row(10)]) : null;
    const initial=await state(db);
    await capture(db);
    await isolation(db);
    assert.deepEqual(await state(db),initial,'La instalación y accesos rechazados conservan los registros');
    await db.exec('set role authenticated');
    try {
      const current=await issue(db,[row(10)]);
      if (prior) assert.deepEqual(current,prior,'Se conserva el documento anterior');
      assert.deepEqual(await issue(db,[row(10)]),current);
      assert.equal(current.payment_dispatch_items.length,1);
      assert.equal(current.payment_dispatch_items[0].report_ref,row(10).report_ref);
      await assert.rejects(issue(db,[row(10)],id(30)),/orden emitida/);
      const refs=[row(11).report_ref,row(12).report_ref];
      const rows=[11,12].map(n=>({...row(n),executive_transfer:{file_id:id(5),refs}}));
      await assert.rejects(issue(db,[rows[0]],id(31)),/giro completo/);
      await assert.rejects(issue(db,[row(11),row(12)],id(31)),/giro completo/);
      await assert.rejects(issue(db,[rows[0],rows[0]],id(31)),{code:'P0001'});
      for (const change of [{bank_account_id:id(55)},{beneficiary_id:id(56)},{liquidation_id:id(57)},
        {bank_snapshot:{...bank,holder:'Otro titular'}}]) {
        await assert.rejects(issue(db,[rows[0],{...rows[1],...change}],id(31)),/destino o la liquidación/);
      }
      const grouped=await issue(db,rows,id(31));
      assert.deepEqual(grouped.payment_dispatch_items.map(r=>r.report_ref),refs);
      for (const item of grouped.payment_dispatch_items) assert.deepEqual(item.snapshot.executive_transfer,rows[0].executive_transfer);
      assert.deepEqual(await issue(db,rows,id(31)),grouped);
      await assert.rejects(issue(db,[row(11),row(12)],id(31)),/otra orden/);
      await assert.rejects(issue(db,rows,id(32)),{code:'P0001'});
    } finally { await db.exec('reset role'); }
    const final=await state(db);
    assert.deepEqual(final.payment_orders,initial.payment_orders);
    assert.deepEqual(final.liquidations,initial.liquidations);
    assert.equal(final.payment_dispatches.length,2);
    assert.equal(final.payment_dispatch_items.length,3);
    assert.equal(final.audit_log.length,2);
  } finally { await db.close(); }
});
