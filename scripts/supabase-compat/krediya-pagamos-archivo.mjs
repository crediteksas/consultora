// Isolated installation contract over the same synthetic schema as the tariff
// release. Dedicated user authorization is exercised separately with the
// functional fixture, not reconstructed as a full portfolio installation here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { model as previous, migrate as previousMigration } from './krediya-tarifa.mjs';
import { checkPermissionContract } from './check-permission-contract.mjs';

const migration = 'supabase/migrations/20261224230000_krediya_pagamos_archivo.sql';
const testPath = 'tests/security/supabase-compatibility-krediya-pagamos-archivo.test.mjs';
const folder = 'tests/fixtures/supabase-compat/krediya-pagamos-archivo';
const read = path => readFileSync(path,'utf8');
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const stable = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map(k => [k,x[k]])) : x);

export async function installation(scenario) {
  const db = await previous(scenario);
  try {
    await previousMigration(db);
    await db.exec(`
      alter table public.liquidation_imported_files add detected_cutoff date;
      alter table public.liquidation_source_rows add id uuid primary key default gen_random_uuid(),
        add sheet_name text, add row_number int, add original_data jsonb;
      alter table public.payment_orders add fecha_pagada timestamptz, add paid_by uuid, add soporte_path text;
      create table kora_private.liquidaciones_retiradas(
        liquidation_id uuid primary key, retirado_por uuid, snapshot jsonb
      );
    `);
    if (scenario === 'upgrade') {
      await db.exec('alter default privileges in schema public grant execute on functions to anon,authenticated,service_role');
    }
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

export const migrate = db => db.exec(read(migration));

async function catalog(db) {
  const { rows } = await db.query(read('scripts/supabase-compat/catalog-query.sql'));
  const {captured_at, ...snapshot} = rows[0].snapshot;
  return snapshot;
}

const expectations = [
  {
    schema:'public', name:'krediya_completar_pagamos',
    identity:'p_operation_id uuid, p_liquidation_id uuid, p_pvp numeric, p_pagamos numeric, p_motivo text',
    grants:[{grantee:'authenticated',grantor:'postgres',grantable:false,privilege:'EXECUTE'}],
    justification:'Only authenticated reviewers may finish the missing price for an existing sale. Role and batch checks run inside the RPC.'
  },
  {
    schema:'kora_private', name:'krediya_conservar_orden_archivo',
    identity:'', grants:[],
    justification:'The private trigger protects existing payment orders and cannot be invoked by clients.'
  }
];

export async function capture(db) {
  const before = await catalog(db);
  await migrate(db);
  const after = await catalog(db);
  assert.deepEqual(after.relations,before.relations);
  assert.equal(after.functions.length,before.functions.length + expectations.length);
  const objects = expectations.map(expected => {
    const matches = after.functions.filter(f => f.schema === expected.schema && f.name === expected.name);
    assert.equal(matches.length,1);
    const [fn] = matches;
    assert.equal(fn.identity,expected.identity);
    assert.equal(fn.owner,'postgres');
    assert.equal(fn.security_definer,true);
    assert.deepEqual(fn.config,['search_path=""']);
    assert.deepEqual(fn.grants.filter(g => g.grantee !== fn.owner),expected.grants);
    return {...fn,...expected,kind:'function',column_acls:{},isolation_test:testPath};
  });
  const created = objects.map(({schema,name,kind,identity}) => ({schema,name,kind,identity}));
  const added = after.triggers.filter(t => t.function_name === 'krediya_conservar_orden_archivo');
  assert.deepEqual(added.map(t => t.table),['liquidation_operations','payment_orders']);
  assert.deepEqual(after.triggers.filter(t => !added.includes(t)),before.triggers);
  for (const trigger of added) {
    assert.equal(trigger.schema,'public');
    assert.equal(trigger.function_schema,'kora_private');
    assert.equal(trigger.enabled,'O');
    const { rows } = await db.query(`select tgtype,pg_get_triggerdef(oid,true) as definition from pg_trigger
      where tgrelid=$1::regclass and tgname=$2`,['public.'+trigger.table,trigger.name]);
    if (trigger.table === 'payment_orders') {
      assert.equal(rows[0].tgtype,11,'Expected BEFORE DELETE FOR EACH ROW');
    } else {
      assert.equal(rows[0].tgtype,19,'Expected BEFORE UPDATE FOR EACH ROW');
      assert.match(rows[0].definition,/BEFORE UPDATE OF policy_snapshot ON /);
    }
  }
  const contract = {schema_version:1,project:'kora',objects,allow_catalog_changes:{triggers:stable(after.triggers)}};
  const result = checkPermissionContract({before,after,contract,created});
  assert.ok(result.ok,result.errors.join('\n'));
  return {before,after,contract,created};
}

function pin(path,value) {
  writeFileSync(path,JSON.stringify(value,null,2)+'\n');
  return {path,sha256:hash(path)};
}

async function emit() {
  const release = {
    schema_version:1, project:'kora',
    scope:'KrediYA tariff fixture, offline install of RPC and order triggers under legacy and restricted default privileges. Independent synthetic business tests exercise the reviewer and portfolio veto. No hosted catalog, PostgREST or full Cartera reconstruction.',
    migration_sha256:{[migration]:hash(migration)},
    isolation_tests:[{path:testPath,sha256:hash(testPath)}],
    test_runner_sha256:hash('scripts/run-kora-local-tests.mjs')
  };
  const evidence = {};
  for (const scenario of ['upgrade','rebuild']) {
    const db = await installation(scenario);
    try { evidence[scenario] = await capture(db); }
    finally { await db.close(); }
  }
  mkdirSync(folder,{recursive:true});
  for (const [scenario,snapshot] of Object.entries(evidence)) {
    release[scenario] = Object.fromEntries(Object.entries(snapshot).map(([kind,value]) =>
      [kind,pin(`${folder}/${scenario}-${kind}.json`,value)]));
  }
  const ref = pin(folder+'/release.json',release);
  const path = 'config/kora-permission-release.json';
  const config = JSON.parse(read(path));
  config.additional_releases = config.additional_releases.filter(x => x.path !== ref.path).concat(ref);
  pin(path,config);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  && process.argv.includes('--emit-pagamos-archivo')) await emit();
