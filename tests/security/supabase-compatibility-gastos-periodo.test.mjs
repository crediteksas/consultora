import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { checkPermissionContract } from '../../scripts/supabase-compat/check-permission-contract.mjs';

const migration = 'supabase/migrations/20261204213624_gastos_periodo_y_conceptos.sql';
const folder = 'tests/fixtures/supabase-compat/gastos-periodo';
const testPath = 'tests/security/supabase-compatibility-gastos-periodo.test.mjs';
const read = path => readFileSync(path, 'utf8');
const sha = body => createHash('sha256').update(body).digest('hex');

async function capture(scenario) {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.gastos (id int primary key, fecha date, created_at timestamptz, estado text, monto numeric);
      create table public.conceptos_gasto (nombre text, activo boolean, preautorizado boolean);
      alter table public.gastos enable row level security;
      alter table public.conceptos_gasto enable row level security;
      grant all on public.gastos, public.conceptos_gasto to anon, authenticated, service_role;
      create policy gastos_test_lectura on public.gastos for select to authenticated using (id = 1);
      create policy conceptos_test_lectura on public.conceptos_gasto for select to authenticated using (activo);
      insert into public.conceptos_gasto values ('Publicidad', true, true);
    `);
    if (scenario === 'rebuild') await db.exec('alter default privileges revoke execute on functions from public');
    if (scenario === 'upgrade') await db.exec("insert into public.gastos values (1,'2026-10-31','2026-11-01 04:59+00','aprobado',123)");
    const catalog = async () => {
      const snapshot = Object.values((await db.query(read('scripts/supabase-compat/catalog-query.sql'))).rows[0])[0];
      delete snapshot.captured_at;
      return snapshot;
    };
    const before = await catalog();
    await db.exec(read(migration));
    const after = await catalog();
    if (scenario === 'rebuild') await db.exec("insert into public.gastos (id,fecha,created_at,estado,monto) values (1,'2026-10-31','2026-11-01 04:59+00','aprobado',123)");
    await db.exec("insert into public.gastos (id,fecha,created_at,estado,monto,periodo_gasto) values (2,'2026-12-02','2026-12-02 15:00+00','aprobado',789,'2026-11-01')");
    const rows = (await db.query('select fecha::text, fecha_resultado::text from public.gastos order by id')).rows;
    assert.deepEqual(rows, [{fecha:'2026-10-31',fecha_resultado:'2026-10-31'},{fecha:'2026-12-02',fecha_resultado:'2026-11-01'}]);
    await assert.rejects(db.exec("update public.gastos set periodo_gasto='2027-01-01' where id=2"), /gastos_periodo_primer_dia/);
    assert.deepEqual((await db.query("select preautorizado from public.conceptos_gasto where nombre='Publicidad'")).rows, [{preautorizado:true}]);
    await db.exec('set role anon');
    assert.equal((await db.query('select periodo_gasto from public.gastos')).rows.length, 0);
    assert.equal((await db.query('select nombre from public.conceptos_gasto')).rows.length, 0);
    await db.exec('reset role; set role authenticated');
    assert.deepEqual((await db.query('select id, periodo_gasto from public.gastos')).rows, [{id:1,periodo_gasto:null}]);
    assert.equal((await db.query('select nombre from public.conceptos_gasto')).rows.length, 6);
    await assert.rejects(db.exec("insert into public.gastos (id) values (3)"), {code:'42501'});
    const objects = after.relations.filter(row => row.schema === 'public' && ['gastos','conceptos_gasto'].includes(row.name));
    assert.equal(objects.length, 2);
    for (const {columns, ...security} of objects) {
      const {columns: previous, ...oldSecurity} = before.relations.find(old => old.schema === security.schema && old.name === security.name);
      assert.deepEqual(security, oldSecurity);
      assert.deepEqual(columns.slice(0, previous.length), previous);
      assert.ok(columns.slice(previous.length).every(column => column.acl === null));
    }
    const contract = { schema_version:1, project:'kora', objects:objects.map(row => ({
      ...row, grants:row.grants.filter(grant => grant.grantee !== row.owner), column_acls:{},
      isolation_test:testPath, justification:'Se conserva la seguridad de las tablas existentes en este escenario aislado ficticio.'
    })) };
    const created = [];
    const checked = checkPermissionContract({before,after,contract,created});
    assert.ok(checked.ok, checked.errors.join('\n'));
    return {before,after,contract,created};
  } finally {
    await db.close();
  }
}

if (process.argv.includes('--emit')) {
  mkdirSync(folder, {recursive:true});
  const pin = (path,value) => {
    const body = JSON.stringify(value, null, 2) + '\n';
    writeFileSync(path, body);
    return {path,sha256:sha(body)};
  };
  const release = {
    schema_version:1, project:'kora', scope:'Pruebas ficticias aisladas de columnas y catálogo sin cambio de permisos.',
    migration_sha256:{[migration]:sha(read(migration))},
    isolation_tests:[{path:testPath,sha256:sha(read(testPath))}],
    test_runner_sha256:sha(read('scripts/run-kora-local-tests.mjs'))
  };
  for (const scenario of ['upgrade','rebuild']) {
    release[scenario] = Object.fromEntries(Object.entries(await capture(scenario)).map(([key,value]) => [key,pin(folder+'/'+scenario+'-'+key+'.json',value)]));
  }
  const config = 'config/kora-permission-release.json';
  const root = JSON.parse(read(config));
  const ref = pin(folder+'/release.json', release);
  root.additional_releases = [...root.additional_releases.filter(item => item.path !== ref.path),ref];
  pin(config,root);
} else {
  for (const scenario of ['upgrade','rebuild']) test('Período de gastos, permisos y fechas: '+scenario, async () => { await capture(scenario); });
}
