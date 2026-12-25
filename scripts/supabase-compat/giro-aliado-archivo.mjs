// Evidencia de permisos para la emisión de órdenes con giros por archivo.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {installation,capture as installExecutive} from './krediya-giro-ejecutivo.mjs';
export {installation};
import {checkPermissionContract} from './check-permission-contract.mjs';

const migration = 'supabase/migrations/20261225005500_giro_aliado_archivo.sql';
const folder = 'tests/fixtures/supabase-compat/giro-aliado-archivo';
const testPath = 'tests/security/supabase-compatibility-giro-aliado-archivo.test.mjs';
const read = path => readFileSync(path,'utf8');
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');

const identity = 'p_request uuid, p_rows jsonb';
const privateName = 'kora_private.payment_dispatch_create';
export async function migrate(db) {
  await db.exec(read(migration));
}

// La captura anterior prueba instalación y permisos de la primera versión.
// Aplicamos la segunda sobre ese mismo catálogo y comprobamos el delta combinado.
export async function capture(db) {
  const {before,after:intermediate,contract,created} = await installExecutive(db);
  await migrate(db);
  const {rows} = await db.query(read('scripts/supabase-compat/catalog-query.sql'));
  const {captured_at,...after} = rows[0].snapshot;
  const target = fn => fn.schema+'.'+fn.name===privateName && fn.identity===identity;
  const previous = intermediate.functions.find(target);
  const current = after.functions.find(target);
  assert.notEqual(previous.definition_md5,current.definition_md5);
  assert.deepEqual({...current,definition_md5:previous.definition_md5},previous);
  assert.deepEqual(after.functions.filter(fn=>!target(fn)),intermediate.functions.filter(fn=>!target(fn)));
  const object = contract.objects.find(target);
  object.definition_md5 = current.definition_md5;
  object.isolation_test = testPath;
  object.justification = 'Se preserva el acceso a la emisión de giros al validar grupos completos de un mismo archivo, beneficiario y destino.';
  const result = checkPermissionContract({before,after,contract,created});
  assert.ok(result.ok,result.errors.join('\n'));
  return {before,after,contract,created};
}

function pin(path,value) {
  writeFileSync(path,JSON.stringify(value,null,2)+'\n');
  return {path,sha256:sha(path)};
}

async function emit() {
  const configPath = 'config/kora-permission-release.json';
  const config = JSON.parse(read(configPath));
  const supersedes = ['krediya-giro-ejecutivo'].map(name=>{
    const path = 'tests/fixtures/supabase-compat/'+name+'/release.json';
    const ref = config.additional_releases.find(item=>item.path===path);
    assert.equal(ref?.sha256,sha(path),'No coincide el contrato de '+name);
    return ref;
  });
  const migrations = Object.assign({},...supersedes.map(ref=>JSON.parse(read(ref.path)).migration_sha256));
  for (const [path,digest] of Object.entries(migrations)) assert.equal(sha(path),digest);
  const release = {
    schema_version:1,project:'kora',supersedes,
    scope:'Emisión de giros de ejecutivos y aliados con datos ficticios en PostgreSQL aislado. No certifica el catálogo de producción.',
    migration_sha256:{...migrations,[migration]:sha(migration)},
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
  config.additional_releases = config.additional_releases.filter(item=>item.path!==ref.path).concat(ref);
  pin(configPath,config);
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)
  && process.argv.includes('--emit-giro-aliado-archivo')) await emit();
