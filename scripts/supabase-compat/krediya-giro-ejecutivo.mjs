// Evidencia de permisos para la emisión de órdenes con giros por ejecutivo.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
import {checkPermissionContract} from './check-permission-contract.mjs';

const migration = 'supabase/migrations/20261225002000_krediya_giro_ejecutivo.sql';
const folder = 'tests/fixtures/supabase-compat/krediya-giro-ejecutivo';
const testPath = 'tests/security/supabase-compatibility-krediya-giro-ejecutivo.test.mjs';
const read = path => readFileSync(path,'utf8');
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');

const identity = 'p_request uuid, p_rows jsonb';
const privateName = 'kora_private.payment_dispatch_create';
const original = 'supabase/migrations/20261001025844_payment_dispatch_registry.sql';
const supplier = 'supabase/migrations/20261005220600_supplier_bank_payment_dispatch.sql';

// Dependencias sintéticas de las funciones de emisión y lectura. Los objetos
// de Tesorería y sus ACL provienen directamente de las dos migraciones.
const setup = `
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  create schema auth;
  create schema kora_private;
  grant usage on schema auth,kora_private to authenticated;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('test.actor',true),'')::uuid
  $$;
  create function public.es_controlador_financiero() returns boolean language sql stable as $$
    select current_setting('test.profile',true)='financiero'
  $$;
  create function public.tiene_capacidad_aliados(text) returns boolean language sql stable as $$
    select $1='revisor' and current_setting('test.profile',true)='revisor'
  $$;
  create table public.perfiles(id uuid primary key,nombre text,rol text,activo boolean default true);
  create table public.audit_log(usuario text,accion text,tabla text,registro_id text,detalle jsonb);
  create table public.payment_destination_corrections(item_id uuid,status text,item_kind text);
  create table public.liquidations(
    id uuid primary key,estado text,plataforma text,fecha_corte date,approved_at timestamptz,frozen_at timestamptz
  );
  create table public.liquidation_imported_files(
    id uuid primary key,liquidation_id uuid references public.liquidations,detected_cutoff date
  );
  create table public.liquidation_source_rows(
    file_id uuid references public.liquidation_imported_files,liquidation_id uuid references public.liquidations
  );
  create table public.payment_orders(
    id uuid primary key,liquidation_id uuid references public.liquidations,beneficiary_id uuid,bank_account_id uuid,
    payment_kind text,platform_snapshot text,cutoff_snapshot date,estado text,valor numeric,bank_snapshot jsonb,
    authorized_by uuid,authorized_at timestamptz,historico_inicial boolean default false,soporte_path text,
    fecha_pagada timestamptz,paid_by uuid,recovery_review_required boolean default false
  );
`;

export async function installation(scenario) {
  assert.ok(['upgrade','rebuild'].includes(scenario));
  const baseline=JSON.parse(read('config/kora-permission-baseline.json')).migration_sha256;
  for (const path of [original,supplier]) assert.equal(sha(path),baseline[path]);
  // La parte final de la primera migración importa documentos históricos.
  // No se reproducen los datos de esos documentos en el entorno aislado.
  const [registry,history] = read(original).split('-- Gerencia confirmed');
  assert.ok(history && registry.endsWith('to authenticated;\n\n'));
  const db = await PGlite.create();
  try {
    await db.exec(setup);
    if (scenario==='rebuild') await db.exec('alter default privileges revoke execute on functions from public');
    await db.exec(registry);
    await db.exec(read(supplier));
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
  const find = snapshot => snapshot.functions.filter(fn=>fn.schema+'.'+fn.name===privateName);
  const [old] = find(before), [fn] = find(after);
  assert.equal(find(before).length,1);
  assert.equal(find(after).length,1);
  assert.equal(after.functions.length,before.functions.length);
  assert.equal(fn.owner,'postgres');
  assert.equal(fn.identity,identity);
  assert.equal(fn.security_definer,true);
  assert.deepEqual(fn.config,['search_path=""']);
  assert.notEqual(fn.definition_md5,old.definition_md5);
  assert.deepEqual({...fn,definition_md5:old.definition_md5},old,'El cambio solo reemplaza el cuerpo de la función');
  const grants = [{grantee:'authenticated',grantor:'postgres',grantable:false,privilege:'EXECUTE'}];
  assert.deepEqual(fn.grants.filter(g=>g.grantee!==fn.owner),grants);
  const created = [{kind:'function',schema:fn.schema,name:fn.name,identity}];
  const contract = {schema_version:1,project:'kora',objects:[{
    ...fn,kind:'function',grants,column_acls:{},isolation_test:testPath,
    justification:'La emisión mantiene la RPC pública invocadora, su control de acceso y cada referencia PO. Agrupa únicamente órdenes autorizadas elegibles para un mismo giro.'
  }]};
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
    scope:'Emisión de órdenes en PostgreSQL aislado con las funciones originales de registro, documentos sintéticos y roles locales. No certifica producción ni PostgREST.',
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
  && process.argv.includes('--emit-giro-ejecutivo')) await emit();
