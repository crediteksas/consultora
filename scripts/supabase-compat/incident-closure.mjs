// Verifica el contrato de los dos triggers con las migraciones de Incidencias
// y dependencias de autenticación, almacenamiento y tiendas aisladas en PGlite.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
import {checkPermissionContract} from './check-permission-contract.mjs';

const migration = 'supabase/migrations/20261226172201_incident_closure_recipient_read.sql';
const folder = 'tests/fixtures/supabase-compat/incident-closure';
const testPath = 'tests/security/supabase-compatibility-incident-closure.test.mjs';
const read = path => readFileSync(path,'utf8');
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const dependencies = [
  'creditek/erp/migrations/20260727_kora_incident_center_v1.sql',
  'creditek/erp/migrations/20260727_kora_incident_center_rls_execute.sql',
  'creditek/erp/migrations/20260727_kora_incident_comment_evidence.sql',
  'creditek/erp/migrations/20260728_kora_incident_center_v1_1.sql',
  'creditek/erp/migrations/20260731_kora_incident_permissions.sql',
  'creditek/erp/migrations/20260801_kora_incident_close_transition.sql',
  'creditek/erp/migrations/20260805_kora_incident_oscar_close.sql',
  'supabase/migrations/20261007145000_incident_notifications_close_read.sql'
];

const setup = `
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  create schema kora_private;
  create schema auth;
  grant usage on schema auth to authenticated;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('test.actor',true),'')::uuid
  $$;
  create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects(bucket_id text, name text);
  alter table storage.objects enable row level security;
  create function storage.foldername(text) returns text[] language sql immutable as $$
    select folders[1:cardinality(folders)-1] from (select string_to_array($1,'/') as folders) parts
  $$;
  create table public.perfiles(id uuid primary key, nombre text, rol text, tienda_codigo text, activo boolean default true);
  create table public.origenes(codigo text primary key, nombre text, activo boolean default true);
`;

export async function installation(scenario) {
  assert.ok(['upgrade','rebuild'].includes(scenario));
  const baseline = JSON.parse(read('config/kora-permission-baseline.json')).migration_sha256;
  const db = await PGlite.create();
  try {
    await db.exec(setup);
    if (scenario==='rebuild') await db.exec('alter default privileges revoke execute on functions from public');
    for (const file of dependencies) {
      assert.equal(sha(file),baseline[file],file);
      await db.exec(read(file));
    }
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

export const migrate = db => db.exec(read(migration));

async function catalog(db) {
  const {rows} = await db.query(read('scripts/supabase-compat/catalog-query.sql'));
  const {captured_at,...snapshot} = rows[0].snapshot;
  return snapshot;
}

export async function capture(db) {
  const before = await catalog(db);
  await migrate(db);
  const after = await catalog(db);
  const created = [];
  const contract = {schema_version:1,project:'kora',objects:[]};
  for (const name of ['read_terminal_incident_notices','read_new_terminal_incident_notice']) {
    const target = fn => fn.schema==='kora_private' && fn.name===name && fn.identity==='';
    const original = before.functions.find(target);
    const fn = after.functions.find(target);
    assert.ok(original && fn,name);
    assert.equal(fn.owner,'postgres');
    assert.equal(fn.security_definer,true);
    assert.deepEqual(fn.config,['search_path=""']);
    assert.deepEqual(fn.grants.filter(g=>g.grantee!==fn.owner),[]);
    assert.notEqual(fn.definition_md5,original.definition_md5);
    assert.deepEqual({...fn,definition_md5:original.definition_md5},original);
    created.push({kind:'function',schema:fn.schema,name,identity:fn.identity});
    contract.objects.push({
      ...fn,kind:'function',grants:[],column_acls:{},isolation_test:testPath,
      justification:'El trigger privado conserva los permisos y la visibilidad por destinatario al proteger las respuestas sin leer.'
    });
  }
  const result = checkPermissionContract({before,after,contract,created});
  assert.ok(result.ok,result.errors.join('\n'));
  return {before,after,contract,created};
}

function pin(path,value) {
  writeFileSync(path,JSON.stringify(value,null,2)+'\n');
  return {path,sha256:sha(path)};
}

async function emit() {
  const release = {
    schema_version:1,project:'kora',
    scope:'Avisos de cierre en PostgreSQL aislado con las migraciones del Centro de Incidencias. La captura cubre los permisos locales de ambos triggers.',
    migration_sha256:{[migration]:sha(migration)},
    isolation_tests:[{path:testPath,sha256:sha(testPath)}],
    test_runner_sha256:sha('scripts/run-kora-local-tests.mjs')
  };
  const evidence = {};
  for (const scenario of ['upgrade','rebuild']) {
    const db = await installation(scenario);
    try { evidence[scenario] = await capture(db); }
    finally { await db.close(); }
  }
  mkdirSync(folder,{recursive:true});
  for (const [scenario,snapshot] of Object.entries(evidence)) {
    release[scenario] = Object.fromEntries(Object.entries(snapshot).map(([key,value])=>
      [key,pin(folder+'/'+scenario+'-'+key+'.json',value)]));
  }
  const ref = pin(folder+'/release.json',release);
  const configPath = 'config/kora-permission-release.json';
  const config = JSON.parse(read(configPath));
  config.additional_releases = config.additional_releases.filter(item=>item.path!==ref.path).concat(ref);
  pin(configPath,config);
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)
  && process.argv.includes('--emit-incident-closure')) await emit();
