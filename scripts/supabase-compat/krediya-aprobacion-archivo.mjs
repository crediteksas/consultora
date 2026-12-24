// Contrato local de la transición por archivo. No usa la red ni credenciales.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
import {unaccent} from '@electric-sql/pglite/contrib/unaccent';
import {installation as previous,migrate as previousMigration} from './krediya-pagamos-archivo.mjs';
import {baseSQL,legacySQL,legacySignature,prepareSQL,privateName,sibling} from '../../tests/erp/fixtures/krediya-aprobacion-archivo.mjs';
import {checkPermissionContract} from './check-permission-contract.mjs';

const migration = 'supabase/migrations/20261224233500_krediya_aprobacion_archivo.sql';
const folder = 'tests/fixtures/supabase-compat/krediya-aprobacion-archivo';
const testPath = 'tests/security/supabase-compatibility-krediya-aprobacion-archivo.test.mjs';
const read = path => readFileSync(path,'utf8');
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const identity = 'p_id uuid, p_estado text, p_comentario text';

// El inventario de permisos se reconstruye sobre la secuencia de versiones
// KrediYA ya contratadas. No simular una instalación parcial de Cartera aquí.
// La ejecución con veto de Cartera y datos de prueba se realiza aparte.
export async function installation(scenario) {
  const db = await previous(scenario);
  try {
    await previousMigration(db);
    await db.exec(legacySQL);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

export async function businessFixture(scenario) {
  assert.ok(['upgrade','rebuild'].includes(scenario));
  const db = await PGlite.create({extensions:{unaccent}});
  try {
    await db.exec(baseSQL);
    const {rows} = await db.query('select md5(prosrc) signature from pg_proc where oid=$1::regprocedure',
      [privateName+'(uuid,text,text)']);
    assert.equal(rows[0].signature,legacySignature,'Cambió la transición anterior');
    if (scenario === 'upgrade') {
      // Una decisión previa al cambio no se vuelve a emitir. El escenario de
      // reconstrucción calcula y revisa el archivo solo tras instalar el cambio.
      await db.exec(prepareSQL);
      await db.query("select public.aliados_cambiar_estado($1,'aprobada','Decisión anterior')",[sibling]);
    }
    return db;
  } catch(error) {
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
    justification:'La RPC pública invocadora se conserva. Solo Gerencia puede aprobar el archivo validado y completo mediante la transición privada existente.'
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
    scope:'Reemplazo privado de la transición de liquidaciones sobre PostgreSQL aislado. Archivo sintético con y sin una aprobación previa. No certifica producción, PostgREST ni el esquema completo de Cartera.',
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
  && process.argv.includes('--emit-aprobacion-archivo')) await emit();
