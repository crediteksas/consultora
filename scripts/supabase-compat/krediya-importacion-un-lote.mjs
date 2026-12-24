// Los dos contratos de separación se conservan. Esta prueba recorre su
// instalación y el cambio conjunto en un único PostgreSQL aislado.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {model,migrate as installStores} from './krediya-comercios.mjs';
import {migrate as installTariffs} from './krediya-tarifa.mjs';
import {checkPermissionContract} from './check-permission-contract.mjs';

const migration = 'supabase/migrations/20261224234500_krediya_importacion_un_lote.sql';
const folder = 'tests/fixtures/supabase-compat/krediya-importacion-un-lote';
const testPath = 'tests/security/supabase-compatibility-krediya-importacion-un-lote.test.mjs';
const read = path => readFileSync(path,'utf8');
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const stable = value => JSON.stringify(value,(_,item)=>item && typeof item==='object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])) : item);
const expected = [
  ['separar_comercios_krediya',''],
  ['krediya_diferir_tarifa','p_id uuid'],
  ['krediya_tarifa_importada','']
];

async function catalog(db) {
  const {rows} = await db.query(read('scripts/supabase-compat/catalog-query.sql'));
  const {captured_at,...snapshot} = rows[0].snapshot;
  return snapshot;
}

export async function installation(scenario) {
  const db = await model(scenario);
  try {
    const before = await catalog(db);
    await installStores(db);
    await installTariffs(db);
    return {db,before};
  } catch(error) {
    await db.close();
    throw error;
  }
}

export async function capture(db,before) {
  const prior = await catalog(db);
  await db.exec(read(migration));
  const after = await catalog(db);
  assert.deepEqual(before.relations,after.relations);
  assert.deepEqual(prior.triggers,after.triggers,'Los adjuntos de los dos disparadores se conservan');
  assert.equal(after.triggers.length,before.triggers.length+2);
  assert.equal(after.functions.length,before.functions.length+expected.length);
  const objects = expected.map(([name,identity])=>{
    const matches = snapshot => snapshot.functions.filter(fn=>fn.schema==='kora_private' && fn.name===name);
    assert.equal(matches(prior).length,1);
    assert.equal(matches(after).length,1);
    const [old] = matches(prior), [fn] = matches(after);
    assert.equal(fn.owner,'postgres');
    assert.equal(fn.identity,identity);
    assert.equal(fn.security_definer,false);
    assert.deepEqual(fn.config,['search_path=""']);
    assert.deepEqual(fn.grants.filter(g=>g.grantee!==fn.owner),[]);
    assert.deepEqual({...fn,definition_md5:old.definition_md5},old);
    return {...fn,kind:'function',grants:[],column_acls:{},isolation_test:testPath,
      justification:'Funciones privadas del importador. Conservan un lote por archivo sin nuevos permisos de ejecución.'};
  });
  const created = objects.map(({schema,name,kind,identity})=>({schema,name,kind,identity}));
  const contract = {schema_version:1,project:'kora',objects,allow_catalog_changes:{triggers:stable(after.triggers)}};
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
  const supersedes = ['krediya-comercios','krediya-tarifa'].map(name=>{
    const path = 'tests/fixtures/supabase-compat/'+name+'/release.json';
    const ref = config.additional_releases.find(item=>item.path===path);
    assert.equal(ref?.sha256,sha(path),'No coincide el contrato de '+name);
    return ref;
  });
  const migrations = Object.assign({},...supersedes.map(ref=>JSON.parse(read(ref.path)).migration_sha256));
  for (const [path,digest] of Object.entries(migrations)) assert.equal(sha(path),digest);
  const release = {
    schema_version:1,project:'kora',supersedes,
    scope:'Instalación combinada del importador KrediYA sobre la base sintética de comercios y tarifas. No certifica el catálogo de producción.',
    migration_sha256:{...migrations,[migration]:sha(migration)},
    isolation_tests:[{path:testPath,sha256:sha(testPath)}],
    test_runner_sha256:sha('scripts/run-kora-local-tests.mjs')
  };
  const evidence = {};
  for (const scenario of ['upgrade','rebuild']) {
    const {db,before} = await installation(scenario);
    try { evidence[scenario] = await capture(db,before); }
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
  && process.argv.includes('--emit-importacion-un-lote')) await emit();
