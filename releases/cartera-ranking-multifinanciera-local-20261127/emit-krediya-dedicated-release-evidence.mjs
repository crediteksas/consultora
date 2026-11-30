import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {checkPermissionContract} from '../../scripts/supabase-compat/check-permission-contract.mjs';

const [rootArg,nativeArg,migration]=process.argv.slice(2);
const root=realpathSync(rootArg);
const native=realpathSync(nativeArg);
if(!root.startsWith('/private/tmp/kora-krediya-release-review.')||
 !/^supabase\/migrations\/\d{14}_cartera_krediya_operaciones_dedicadas\.sql$/.test(migration)){
 throw Error('Expected a disposable KrediYA release checkout and its exact migration.');
}
const read=p=>readFileSync(path.join(root,p));
const json=p=>JSON.parse(read(p));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
 ?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const identity=x=>x.schema+'.'+x.name+(x.identity===undefined?'':'('+x.identity+')');
const objects=x=>[...x.relations,...x.functions.map(f=>({...f,kind:'function'}))];
const output='tests/fixtures/supabase-compat/cartera-krediya-dedicated';
const oldPath='tests/fixtures/supabase-compat/cobra-cobertura/release.json';
const configPath='config/kora-permission-release.json';
const isolationTest='tests/security/supabase-compatibility-cartera-catalog-transition.test.mjs';
const migrationHash=sha(read(migration));
const old=json(oldPath);
const priorRef={path:oldPath,sha256:sha(read(oldPath))};
const config=json(configPath);
assert.ok(config.additional_releases.some(x=>stable(x)===stable(priorRef)),'Previous permission evidence must stay pinned');
const combined={
 schema_version:1,project:'kora',scope:'combined isolated KORA permission evidence; hosted migration not applied',
 prior_combined:priorRef,supersedes:old.supersedes??[],migration_sha256:{...old.migration_sha256,[migration]:migrationHash},
 isolation_tests:[...old.isolation_tests,{path:isolationTest,sha256:sha(read(isolationTest))}],
 test_runner_sha256:sha(read('scripts/run-kora-local-tests.mjs'))
};
const expectedChanges=new Set([
 'kora_private.cartera_api_pre_request()','kora_private.cartera_assert_ready()',
 'kora_private.cartera_assert_session_surface()','public.cartera_operador_inicio()'
]);
const bundleByScenario=new Map();

for(const scenario of ['upgrade','rebuild']){
 const nativeRead=file=>readFileSync(path.join(native,scenario,file));
 const receipt=JSON.parse(nativeRead('combined-result.json'));
 assert.equal(receipt.catalog_source_sha256,migrationHash);
 assert.equal(receipt.production_operations,0);
 assert.equal(receipt.scenario,scenario);
 const priorReceipt=JSON.parse(nativeRead('result.json'));
 assert.equal(priorReceipt.passed,true);
 for(const key of ['ordinary store operations still require store confirmation','two pages preserve both canceled observations','financial row counts unchanged']){
  assert.ok(priorReceipt.checks.includes(key),'Missing native proof: '+key);
 }
 const before=JSON.parse(nativeRead('before.json'));
 const prior=JSON.parse(nativeRead('after_prior_release.json'));
 const after=JSON.parse(nativeRead('after_dedicated_release.json'));
 const priorContract=json(old[scenario].contract.path);
 const oldCreated=json(old[scenario].created.path);
 const oldResult=checkPermissionContract({before,after:prior,contract:priorContract,created:oldCreated});
 assert.ok(oldResult.ok,'Replayed earlier contract differs: '+oldResult.errors.join('; '));
 const afterObjects=new Map(objects(after).map(x=>[identity(x),x]));
 const priorObjects=new Map(objects(prior).map(x=>[identity(x),x]));
 const changed=new Set();
 for(const [key,obj] of priorObjects){
  const actual=afterObjects.get(key);
  assert.ok(actual,'Removed object: '+key);
  if(stable(obj)!==stable(actual)){
   assert.ok(expectedChanges.has(key),'Unrelated object changed: '+key);
   assert.equal(stable({...obj,definition_md5:null}),stable({...actual,definition_md5:null}));
   changed.add(key);
  }
 }
 assert.equal(changed.size,expectedChanges.size);
 const added=objects(after).filter(o=>!priorObjects.has(identity(o)));
 const additionalTables=added.filter(o=>o.kind!=='function');
 assert.deepEqual(additionalTables.map(x=>x.name).sort(),[
  'cartera_krediya_events','cartera_krediya_events_event_no_seq','cartera_krediya_import_receipt',
  'cartera_krediya_independent_cut','cartera_krediya_independent_retired','cartera_krediya_independent_row'
 ]);
 const ownTables=new Set(additionalTables.map(x=>x.name));
 for(const x of added){
  assert.ok(x.schema==='kora_private'&&x.name.startsWith('cartera_krediya_')||
   x.schema==='public'&&x.kind==='function'&&['cartera_operador_krediya_leer','cartera_operador_krediya_importar','cartera_operador_krediya_gestion'].includes(x.name));
  assert.ok(x.grants.every(g=>g.grantee===x.owner||g.grantee===(x.schema==='public'?'kora_cartera_session':'kora_cartera_operator')));
  if(x.kind==='r')assert.ok(x.rls&&x.force_rls);
 }
 const allowed={...priorContract.allow_catalog_changes};
 for(const key of ['defaults','policies','role_config','schema_grants','triggers']){
  const local=x=>x.schema==='kora_private'&&ownTables.has(x.table);
  assert.equal(stable(after[key].filter(x=>!local(x))),stable(prior[key]),'Unrelated catalog change: '+key);
  if(stable(before[key])!==stable(after[key]))allowed[key]=stable(after[key]);
 }
 const objectContracts=new Map(priorContract.objects.map(x=>[identity(x),x]));
 for(const x of objects(after).filter(x=>changed.has(identity(x))||!priorObjects.has(identity(x)))){
  objectContracts.set(identity(x),{...x,grants:x.grants.filter(g=>g.grantee!==x.owner),
   column_acls:Object.fromEntries((x.columns||[]).filter(c=>c.acl).map(c=>[c.name,c.acl])),
   justification:'Dedicated KrediYA transition tested with isolated PostgreSQL, Auth and PostgREST.',
   isolation_test:isolationTest});
 }
 const contract={...priorContract,objects:[...objectContracts.values()],allow_catalog_changes:allowed};
 const created=[...objectContracts.values()].map(({schema,name,kind,identity})=>({schema,name,kind,identity}));
 const result=checkPermissionContract({before,after,contract,created});
 assert.ok(result.ok,result.errors.join('; '));
 bundleByScenario.set(scenario,{before,after,contract,created,native:receipt});
}

mkdirSync(path.join(root,output),{recursive:true});
function put(file,data){
 const bytes=JSON.stringify(data,null,2)+'\n';
 writeFileSync(path.join(root,file),bytes,{flag:'wx'});
 return {path:file,sha256:sha(bytes)};
}
for(const [scenario,bundle] of bundleByScenario){
 combined[scenario]=Object.fromEntries(Object.entries(bundle).filter(([key])=>key!=='native')
  .map(([key,payload])=>[key,put(output+'/'+scenario+'-'+key+'.json',payload)]));
 put(output+'/'+scenario+'-native.json',bundle.native);
}
const ref=put(output+'/release.json',combined);
config.additional_releases=config.additional_releases.map(entry=>entry.path===oldPath?ref:entry);
writeFileSync(path.join(root,configPath),JSON.stringify(config,null,2)+'\n');
console.log(JSON.stringify({written:ref.path,migration,scenarios:[...bundleByScenario.keys()]}));
