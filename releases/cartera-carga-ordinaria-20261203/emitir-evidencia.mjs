import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {checkPermissionContract} from '../../scripts/supabase-compat/check-permission-contract.mjs';
const json=f=>JSON.parse(readFileSync(f));
const sha=f=>createHash('sha256').update(readFileSync(f)).digest('hex');
const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const key=x=>x.schema+'.'+x.name+(x.identity===undefined?'':'('+x.identity+')');
const all=x=>[...x.relations,...x.functions.map(f=>({...f,kind:'function'}))];
const out='tests/fixtures/supabase-compat/cartera-cortes-ordinarios';
const oldFile='tests/fixtures/supabase-compat/cartera-krediya-dedicated/release.json';
const migration='supabase/migrations/20261203163000_cartera_cortes_ordinarios.sql';
const test='tests/security/supabase-compatibility-cartera-cortes-ordinarios.test.mjs';
const source=test.replace('tests/security/supabase-compatibility-cartera-cortes-ordinarios.test.mjs','releases/cartera-carga-ordinaria-20261203/validar-http.py');
const configFile='config/kora-permission-release.json',config=json(configFile),old=json(oldFile);
mkdirSync(out,{recursive:true});
const write=(path,obj)=>{writeFileSync(path,JSON.stringify(obj,null,2)+'\n');return {path,sha256:sha(path)};};
const combined={schema_version:1,project:'kora',scope:'Importación ordinaria explícita de cortes independientes de KrediYA y PayJoy. Autenticación y datos ficticios.',prior_combined:{path:oldFile,sha256:sha(oldFile)},supersedes:old.supersedes,
 migration_sha256:{...old.migration_sha256,[migration]:sha(migration)},isolation_tests:[...old.isolation_tests,{path:test,sha256:sha(test)}],test_runner_sha256:old.test_runner_sha256,runner_sha256:sha(source)};
const allowedChanges=new Set(['cartera_assert_ready','kora_confirmacion_deuda_pre_request','cartera_krediya_independent_read','cartera_krediya_independent_save','cartera_krediya_independent_trim','cartera_krediya_import_receipt','cartera_krediya_independent_cut','cartera_krediya_independent_retired','cartera_krediya_independent_row']);
const allowedNew=new Set(['cartera_cortes_legacy','cartera_importador_actual','cartera_existe_corte_anterior','payjoy_independent_immutable','payjoy_independent_save','cobra_krediya_independent_read','cobra_krediya_independent_save','cartera_payjoy_guardar','cartera_payjoy_leer','payjoy_independent_cut']);
for(const scenario of ['upgrade','rebuild']){
 const dir=process.argv[2]+'-'+scenario+'/';
 const before=json(dir+'before.json'),previous=json(dir+'before_ordinary.json'),after=json(dir+'after_ordinary.json');
 const priorContract=json(old[scenario].contract.path);
 const previousEvidence=checkPermissionContract({before,after:json(dir+'after_dedicated_release.json'),contract:priorContract,created:json(old[scenario].created.path)});
 assert.ok(previousEvidence.ok,previousEvidence.errors.join('\n'));
 const prev=new Map(all(previous).map(x=>[key(x),x])),contracts=new Map(priorContract.objects.map(x=>[key(x),x]));
 const changes=new Set(),added=new Set();
 for(const obj of all(after)){
  const k=key(obj),beforeObj=prev.get(k);
  prev.delete(k);
  if(stable(beforeObj)===stable(obj))continue;
  (beforeObj?changes:added).add(obj.name);
  contracts.set(k,{...obj,grants:obj.grants.filter(g=>g.grantee!==obj.owner),column_acls:Object.fromEntries((obj.columns||[]).filter(c=>c.acl).map(c=>[c.name,c.acl])),isolation_test:test,justification:'Permisos acotados a la importación y lectura de cortes por operadores de Cartera verificados con GoTrue y PostgREST.'});
 }
 assert.equal(prev.size,0);assert.deepEqual(changes,allowedChanges);assert.deepEqual(added,allowedNew);
 const independent=x=>x.schema==='kora_private'&&['cartera_krediya_import_receipt','cartera_krediya_independent_cut','cartera_krediya_independent_retired','cartera_krediya_independent_row','payjoy_independent_cut'].includes(x.table);
 const allowed={...priorContract.allow_catalog_changes};
 for(const k of ['defaults','role_config','schema_grants','policies','triggers']){
  if(k==='policies'||k==='triggers')assert.deepEqual(previous[k].filter(x=>!independent(x)),after[k].filter(x=>!independent(x)));
  if(k==='defaults'||k==='role_config')assert.deepEqual(previous[k],after[k]);
  if(stable(after[k])!==stable(before[k]))allowed[k]=stable(after[k]);
 }
 const contract={...priorContract,objects:[...contracts.values()],allow_catalog_changes:allowed};
 const created=contract.objects.map(({schema,name,kind,identity})=>({schema,name,kind,identity}));
 const check=checkPermissionContract({before,after,contract,created});assert.ok(check.ok,check.errors.join('\n'));
 const receipt=json(dir+'ordinary-http-result.json');
 assert.equal(receipt.migration_sha256,sha(migration));assert.equal(receipt.production_writes,0);assert.ok(receipt.checks.includes('store confirmation remains effective'));
 write(out+'/'+scenario+'-http.json',{...receipt,migration_sha256:sha(migration)});
 combined[scenario]=Object.fromEntries(Object.entries({before,after,contract,created}).map(([k,v])=>[k,write(out+'/'+scenario+'-'+k+'.json',v)]));
}
const ref=write(out+'/release.json',combined);
assert.ok(config.additional_releases.some(x=>x.path===oldFile&&x.sha256===sha(oldFile)));
config.additional_releases=config.additional_releases.map(x=>x.path===oldFile?ref:x);write(configFile,config);
