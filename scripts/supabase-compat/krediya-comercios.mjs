import {setup,apply} from './krediya-venta-fixture.mjs';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {checkPermissionContract} from './check-permission-contract.mjs';
const migration='supabase/migrations/20261214163714_krediya_separar_comercios.sql';
const testPath='tests/security/supabase-compatibility-krediya-comercios.test.mjs';
const dir='tests/fixtures/supabase-compat/krediya-comercios';
const read=p=>readFileSync(p,'utf8');
export const migrate=db=>db.exec(read(migration));
export async function model(scenario){
 const db=await setup(scenario);
 await apply(db);
 await db.exec(`
 alter table liquidations add periodo_desde date, add periodo_hasta date, add fecha_corte date,add imported_at timestamptz default now(),add imported_by uuid default auth.uid(),add idempotency_key uuid unique;
 alter table liquidation_operations add source_key text;
 create table liquidation_imported_files(id uuid primary key default gen_random_uuid(),liquidation_id uuid,sha256 text unique);
 create table liquidation_source_rows(file_id uuid references liquidation_imported_files,liquidation_id uuid,source_key text);
 create table liquidation_domain_events(event_type text,aggregate_type text,aggregate_id uuid,payload jsonb,idempotency_key text unique);
 `);
 return db;
}
const stable=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const hash=v=>createHash('sha256').update(v).digest('hex');
const save=(p,v)=>{const body=JSON.stringify(v,null,2)+'\n';writeFileSync(p,body);return {path:p,sha256:hash(body)}};
if(process.argv.includes('--emit')){
 mkdirSync(dir,{recursive:true});
 const release={schema_version:1,project:'kora',scope:'Separación de comercios en importaciones nuevas. Modelo ficticio local.',migration_sha256:{[migration]:hash(read(migration))},isolation_tests:[{path:testPath,sha256:hash(read(testPath))}],test_runner_sha256:hash(read('scripts/run-kora-local-tests.mjs'))};
 for(const scenario of ['upgrade','rebuild']){
 const db=await model(scenario);
 try{
 const catalog=async()=>{const v=Object.values((await db.query(read('scripts/supabase-compat/catalog-query.sql'))).rows[0])[0];delete v.captured_at;return v};
 const before=await catalog();await migrate(db);const after=await catalog();
 assert.deepEqual(before.relations,after.relations);
 assert.equal(after.triggers.length,before.triggers.length+1);
 const fn=after.functions.find(f=>f.schema==='kora_private'&&f.name==='separar_comercios_krediya');
 assert.equal(fn.security_definer,false);assert.deepEqual(fn.grants.filter(g=>g.grantee!==fn.owner),[]);
 const objects=[{...fn,kind:'function',grants:[],column_acls:{},isolation_test:testPath,justification:'Trigger privado invocador tras captura del informe. Sin acceso RPC ni permisos adicionales.'}];
 const created=objects.map(({schema,name,kind,identity})=>({schema,name,kind,identity}));
 const contract={schema_version:1,project:'kora',objects,allow_catalog_changes:{triggers:stable(after.triggers)}};
 const result=checkPermissionContract({before,after,contract,created});assert.ok(result.ok,result.errors.join('\n'));
 release[scenario]=Object.fromEntries(Object.entries({before,after,contract,created}).map(([key,v])=>[key,save(dir+'/'+scenario+'-'+key+'.json',v)]));
 }finally{await db.close()}
 }
 const ref=save(dir+'/release.json',release);
 const path='config/kora-permission-release.json',config=JSON.parse(read(path));
 config.additional_releases=config.additional_releases.filter(o=>o.path!==ref.path).concat(ref);
 save(path,config);
}
