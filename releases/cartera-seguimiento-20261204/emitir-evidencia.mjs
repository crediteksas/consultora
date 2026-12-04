import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {checkPermissionContract} from '../../scripts/supabase-compat/check-permission-contract.mjs';
const json=f=>JSON.parse(readFileSync(f));
const sha=f=>createHash('sha256').update(readFileSync(f)).digest('hex');
const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const key=x=>x.schema+'.'+x.name+(x.identity===undefined?'':'('+x.identity+')');
const all=x=>[...x.relations,...x.functions.map(f=>({...f,kind:'function'}))];
const out='tests/fixtures/supabase-compat/cartera-gestion-ordinaria';
const oldFile='tests/fixtures/supabase-compat/cartera-cortes-ordinarios/release.json';
const migration='supabase/migrations/20261204212000_cartera_gestion_ordinaria.sql';
const test='tests/security/supabase-compatibility-cartera-gestion-ordinaria.test.mjs';
const source=test.replace('tests/security/supabase-compatibility-cartera-gestion-ordinaria.test.mjs','releases/cartera-seguimiento-20261204/validar-http.py');
const configFile='config/kora-permission-release.json',config=json(configFile),old=json(oldFile);
mkdirSync(out,{recursive:true});
const write=(path,obj)=>{writeFileSync(path,JSON.stringify(obj,null,2)+'\n');return {path,sha256:sha(path)};};
const combined={schema_version:1,project:'kora',scope:'Gestiones de cartera con identidad habitual. GoTrue y PostgREST locales con usuarios ficticios.',prior_combined:{path:oldFile,sha256:sha(oldFile)},supersedes:old.supersedes,
 migration_sha256:{...old.migration_sha256,[migration]:sha(migration)},isolation_tests:[...old.isolation_tests,{path:test,sha256:sha(test)}],test_runner_sha256:old.test_runner_sha256,runner_sha256:sha(source)};
const allowedChanges=new Set(['cartera_assert_ready','kora_confirmacion_deuda_pre_request']);
const allowedNew=new Set(['cartera_gestion_ordinaria','cobra_krediya_independent_event_save','cobra_krediya_independent_event_history','cartera_krediya_agenda_promesas','cartera_krediya_verificar_pago']);
for(const scenario of ['upgrade','rebuild']){
 const dir=(scenario==='upgrade'?process.argv[2]:process.argv[3])+'/';
 const historical=json(dir+'before.json'),before=json(dir+'before_management.json'),previous=before,after=json(dir+'after_management.json');
 const priorContract=json(old[scenario].contract.path);
 const previousEvidence=checkPermissionContract({before:historical,after:json(dir+'after_ordinary.json'),contract:priorContract,created:json(old[scenario].created.path)});
 assert.ok(previousEvidence.ok,previousEvidence.errors.join('\n'));
 const prev=new Map(all(previous).map(x=>[key(x),x])),contracts=new Map(priorContract.objects.map(x=>[key(x),x]));
 const supplierTables=['factura_proveedor_evidencia','facturas_recibidas_documentales'];
 const overlay=[];
 const changes=new Set(),added=new Set();
 for(const obj of all(after)){
  const k=key(obj),beforeObj=prev.get(k);
  prev.delete(k);
  if(stable(beforeObj)===stable(obj))continue;
  if(obj.schema==='public'&&supplierTables.includes(obj.name)&&obj.kind==='r'){
   overlay.push({schema:'public',name:obj.name,before_count:beforeObj.policy_count,after_count:obj.policy_count});
   continue;
  }
  (beforeObj?changes:added).add(obj.name);
  contracts.set(k,{...obj,grants:obj.grants.filter(g=>g.grantee!==obj.owner),column_acls:Object.fromEntries((obj.columns||[]).filter(c=>c.acl).map(c=>[c.name,c.acl])),isolation_test:test,justification:'Permisos acotados a la importación y lectura de cortes por operadores de Cartera verificados con GoTrue y PostgREST.'});
 }
 assert.equal(prev.size,0);assert.deepEqual(changes,allowedChanges);assert.deepEqual(added,allowedNew);
 const independent=x=>x.schema==='kora_private'&&['cartera_krediya_import_receipt','cartera_krediya_independent_cut','cartera_krediya_independent_retired','cartera_krediya_independent_row','payjoy_independent_cut'].includes(x.table);
 const allowed={...priorContract.allow_catalog_changes};
 for(const k of ['defaults','role_config','schema_grants','policies','triggers']){
  if(k!=='policies')assert.deepEqual(previous[k],after[k]);
  else assert.deepEqual(after[k].filter(p=>!(p.schema==='public'&&supplierTables.includes(p.table)&&p.name==='cartera_dedicated_deny')),previous[k]);
  if(k==='defaults'||k==='role_config')assert.deepEqual(previous[k],after[k]);
  if(stable(after[k])!==stable(before[k]))allowed[k]=stable(after[k]);
 }
 assert.equal(overlay.length,2);
 const contract={...priorContract,cartera_restrictive_overlay:overlay,objects:[...contracts.values()],allow_catalog_changes:allowed};
 const created=contract.objects.map(({schema,name,kind,identity})=>({schema,name,kind,identity}));
 const check=checkPermissionContract({before,after,contract,created});assert.ok(check.ok,check.errors.join('\n'));
 const receipt=json(dir+'ordinary-http-result.json');
 assert.equal(receipt.migration_sha256,sha(migration));assert.equal(receipt.production_writes,0);assert.ok(receipt.checks.includes('store confirmation remains effective'));
 write(out+'/'+scenario+'-http.json',{...receipt,migration_sha256:sha(migration)});
 combined[scenario]=Object.fromEntries(Object.entries({before,after,contract,created}).map(([k,v])=>[k,write(out+'/'+scenario+'-'+k+'.json',v)]));
}
const ref=write(out+'/release.json',combined);
const idx=config.additional_releases.findIndex(x=>x.path===oldFile||x.path===ref.path);
assert.ok(idx>=0);config.additional_releases[idx]=ref;write(configFile,config);
