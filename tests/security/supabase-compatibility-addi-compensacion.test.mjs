import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { checkPermissionContract } from '../../scripts/supabase-compat/check-permission-contract.mjs';
import { fixture, counts, actors, migration } from '../fixtures/supabase-compat/addi-compensacion/setup.mjs';

const migrationPath = 'supabase/migrations/20261211171709_addi_compensaciones_sin_autorizacion_individual.sql';
const testPath = 'tests/security/supabase-compatibility-addi-compensacion.test.mjs';
const setupPath = 'tests/fixtures/supabase-compat/addi-compensacion/setup.mjs';
const folder = 'tests/fixtures/supabase-compat/addi-compensacion';
const read = path => readFileSync(path, 'utf8');
const sha = body => createHash('sha256').update(body).digest('hex');
const setupHash = '02226dec861104db6df4c3bd9ccd0ffd40526ed37143181e7336285c4f5662dd';
const names = new Set(['addi_compensacion_exige_autorizacion','addi_pago_autorizar','addi_candidatas',
  'addi_compensaciones_candidatas','preparar_addi','aplicar_con_addi','compensaciones_aplicar_con_addi']);

async function capture(scenario) {
  assert.equal(sha(read(setupPath)), setupHash, 'La preparación aislada debe estar fijada');
  const { db, user, seed } = await fixture();
  try {
    await db.exec(`create role service_role bypassrls;
      alter table public.addi_liquidaciones enable row level security;
      alter table public.retail_b2b_compensations enable row level security;
      alter table public.cuenta_corriente enable row level security;
      grant select,insert,update,delete on public.addi_liquidaciones, public.retail_b2b_compensations, public.cuenta_corriente to authenticated;
      create policy addi_ficticia_lectura on public.addi_liquidaciones for select to authenticated using (false);
      create policy compensacion_ficticia_lectura on public.retail_b2b_compensations for select to authenticated using (false);
      create policy cuenta_ficticia_lectura on public.cuenta_corriente for select to authenticated using (false);`);
    if (scenario === 'rebuild') await db.exec('alter default privileges revoke execute on functions from public');
    const valid = await seed(201);
    if (scenario === 'upgrade') {
      const old = await seed(202);
      await user(actors.manager);
      await db.query('select public.addi_pago_autorizar($1)', [old]);
    }
    const historyBefore = await counts(db);
    const catalog = async () => { const snapshot = Object.values((await db.query(read('scripts/supabase-compat/catalog-query.sql'))).rows[0])[0]; delete snapshot.captured_at; return snapshot; };
    const before = await catalog();
    await db.exec(migration);
    const after = await catalog();
    assert.deepEqual(await counts(db), historyBefore);
    await db.exec('set role anon');
    await assert.rejects(db.query('select public.addi_compensaciones_candidatas()'), { code: '42501' });
    await db.exec('reset role; set role authenticated');
    await user(actors.store);
    assert.equal((await db.query('select * from public.addi_liquidaciones')).rows.length, 0);
    assert.equal((await db.query("update public.addi_liquidaciones set pago_tienda=1 returning id")).rows.length,0);
    await assert.rejects(db.query('select public.addi_compensaciones_candidatas()'));
    await assert.rejects(db.query("select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[]))",[[],[valid]]));
    await assert.rejects(db.query("select compensaciones_private.preparar_addi($1,'{}'::jsonb)",[valid]), { code: '42501' });
    await user(actors.inactive);
    await assert.rejects(db.query('select public.addi_compensaciones_candidatas()'));
    await user(actors.auditor);
    await assert.rejects(db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[]))',[[],[valid]]));
    await user(actors.reviewer);
    const rows = (await db.query('select public.addi_compensaciones_candidatas() rows')).rows[0].rows;
    assert.deepEqual(rows.map(row => row.id), [valid]);
    await db.exec('reset role');
    assert.deepEqual(await counts(db), historyBefore, 'la lectura no prepara ni aplica abonos');
    assert.equal(Number((await db.query('select pago_tienda from public.addi_liquidaciones where id=$1',[valid])).rows[0].pago_tienda),400000);
    await db.exec('set role authenticated');
    assert.equal(Number((await db.query('select public.compensaciones_aplicar_con_addi($1::uuid[],$2::uuid[],public.test_cortes($2::uuid[])) n',[[],[valid]])).rows[0].n),1);
    await db.exec('reset role');
    const funcs = after.functions.filter(fn => names.has(fn.name) && !(fn.schema === 'public' && fn.name === 'addi_pago_autorizar'));
    assert.equal(funcs.length, 7);
    const created = funcs.map(({schema,name,identity}) => ({schema,name,identity,kind:'function'}));
    const contract = {schema_version:1,project:'kora',objects:funcs.map(fn => ({...fn,kind:'function',
      grants:fn.grants.filter(grant => grant.grantee !== fn.owner),column_acls:{},isolation_test:testPath,
      justification:'Permisos y acceso verificados en escenario ficticio aislado; no acredita permisos de producción.'}))};
    const checked = checkPermissionContract({before,after,contract,created});
    assert.ok(checked.ok,checked.errors.join('\n'));
    return {before,after,contract,created};
  } finally { await db.close(); }
}

if (process.argv.includes('--emit')) {
  mkdirSync(folder,{recursive:true});
  const pin = (path,value) => { const body=JSON.stringify(value,null,2)+'\n'; writeFileSync(path,body); return {path,sha256:sha(body)}; };
  const release={schema_version:1,project:'kora',scope:'Catálogo y acceso con identidades, tablas y saldos ficticios; no verifica RLS de producción.',
    migration_sha256:{[migrationPath]:sha(read(migrationPath))},isolation_tests:[{path:testPath,sha256:sha(read(testPath))}],
    test_runner_sha256:sha(read('scripts/run-kora-local-tests.mjs'))};
  for(const scenario of ['upgrade','rebuild']) release[scenario]=Object.fromEntries(Object.entries(await capture(scenario)).map(([key,value]) => [key,pin(folder+'/'+scenario+'-'+key+'.json',value)]));
  console.log(JSON.stringify(pin(folder+'/release.json',release)));
} else {
  for(const scenario of ['upgrade','rebuild']) test('Addi cruce: contrato y acceso ficticio '+scenario,async()=>{await capture(scenario);});
}
