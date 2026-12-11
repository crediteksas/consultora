import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {checkPermissionContract} from '../../scripts/supabase-compat/check-permission-contract.mjs';
const json=f=>JSON.parse(readFileSync(f));
const sha=f=>createHash('sha256').update(readFileSync(f)).digest('hex');
const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const key=x=>x.schema+'.'+x.name+(x.identity===undefined?'':'('+x.identity+')');
const all=x=>[...x.relations,...x.functions.map(f=>({...f,kind:'function'}))];
const out='tests/fixtures/supabase-compat/nova-canales';
const oldFile='tests/fixtures/supabase-compat/cartera-gestion-ordinaria/release.json';
const migration='supabase/migrations/20261211141500_nova_canales_cobranza.sql';
const test='tests/security/supabase-compatibility-nova-canales.test.mjs';
const source=test.replace('tests/security/supabase-compatibility-nova-canales.test.mjs','releases/nova-cartera-permisos-20261205/validar-http.py');
const configFile='config/kora-permission-release.json',config=json(configFile),old=json(oldFile);
mkdirSync(out,{recursive:true});
const write=(path,obj)=>{writeFileSync(path,JSON.stringify(obj,null,2)+'\n');return {path,sha256:sha(path)};};
const combined={schema_version:1,project:'kora',scope:'Permisos de cobranza por contrato. Entrega simulada y cortes ficticios. GoTrue y PostgREST locales con usuarios ficticios.',prior_combined:{path:oldFile,sha256:sha(oldFile)},supersedes:old.supersedes,
 migration_sha256:{...old.migration_sha256,[migration]:sha(migration)},isolation_tests:[...old.isolation_tests,{path:test,sha256:sha(test)}],test_runner_sha256:old.test_runner_sha256,runner_sha256:sha(source)};
const allowedChanges=new Set(['cartera_assert_ready','kora_confirmacion_deuda_pre_request','otp_codigos','kora_nova_sources']);
const allowedNew=new Set(['nova_collection_capture','nova_evidence_immutable','nova_evidence_protect_truncate','cartera_consultar_canales_credito','kora_nova_recover_with_collection','kora_nova_register_with_collection','kora_nova_retail_register_with_collection','nova_retail_confirm_delivery_contract','nova_collection_evidence','nova_collection_prelaunch_sources','nova_delivery_contract']);
for(const scenario of ['upgrade','rebuild']){
 const dir=(scenario==='upgrade'?process.argv[2]:process.argv[3])+'/';
 const historical=json(dir+'before_management.json'),before=json(dir+'before_nova_collection.json'),previous=before,after=json(dir+'after_nova_collection.json');
 const priorContract=json(old[scenario].contract.path);
 const previousEvidence=checkPermissionContract({before:historical,after:json(dir+'after_management.json'),contract:priorContract,created:json(old[scenario].created.path)});
 assert.ok(previousEvidence.ok,previousEvidence.errors.join('\n'));
 const prev=new Map(all(previous).map(x=>[key(x),x])),contracts=new Map(priorContract.objects.map(x=>[key(x),x]));

 // The older fixture only modeled a subset of these existing tables.
 for(const [name,addedColumns] of [['clientes',['celular','created_at']],['nova_authorizations',['cliente_id','plataforma','solicitud_id']]]){
   const relation=snapshot=>snapshot.relations.find(x=>x.schema==='public'&&x.name===name);
   const oldRelation=relation(json(dir+'after_management.json'));
   const extended=relation(before);
   assert.deepEqual(relation(after),extended);
   assert.deepEqual({...extended,columns:extended.columns.filter(c=>!addedColumns.includes(c.name))},oldRelation);
   assert.deepEqual(extended.columns.filter(c=>addedColumns.includes(c.name)).map(c=>c.name).sort(),addedColumns);
   assert.ok(extended.columns.filter(c=>addedColumns.includes(c.name)).every(c=>!c.acl));
   const row=contracts.get(key(extended));
   contracts.set(key(extended),{...row,columns:extended.columns});
 }
 const overlay=[];
 const changes=new Set(),added=new Set();
 for(const obj of all(after)){
  const k=key(obj),beforeObj=prev.get(k);
  prev.delete(k);
  if(stable(beforeObj)===stable(obj))continue;
  (beforeObj?changes:added).add(obj.name);
  contracts.set(k,{...obj,grants:obj.grants.filter(g=>g.grantee!==obj.owner),column_acls:Object.fromEntries((obj.columns||[]).filter(c=>c.acl).map(c=>[c.name,c.acl])),isolation_test:test,justification:'Permisos acotados a la importación y lectura de cortes por operadores de Cartera verificados con GoTrue y PostgREST.'});
 }
 assert.equal(prev.size,0);assert.deepEqual(changes,allowedChanges);assert.deepEqual(added,allowedNew);
 const allowed={};
 for(const k of ['defaults','role_config'])assert.deepEqual(previous[k],after[k]);
 const permittedPolicies=['nova_insert_evidence','nova_read_evidence','nova_read_prelaunch','nova_collection_read_source','nova_collection_read_otp'];
 assert.deepEqual(after.policies.filter(p=>!permittedPolicies.includes(p.name)),previous.policies);
 assert.deepEqual(after.triggers.filter(t=>t.table!=='nova_collection_evidence'),previous.triggers);
 for(const k of ['schema_grants','policies','triggers'])allowed[k]=stable(after[k]);
 const contract={...priorContract,cartera_restrictive_overlay:overlay,objects:[...contracts.values()],allow_catalog_changes:allowed};
 const created=contract.objects.map(({schema,name,kind,identity})=>({schema,name,kind,identity}));
 const check=checkPermissionContract({before,after,contract,created});assert.ok(check.ok,check.errors.join('\n'));
 const receipt=json(dir+'ordinary-http-result.json');
 assert.equal(receipt.nova_sha256,sha(migration));assert.equal(receipt.production_writes,0);assert.ok(receipt.checks.includes('store confirmation remains effective'));
 write(out+'/'+scenario+'-http.json',{...receipt,migration_sha256:sha(migration)});
 combined[scenario]=Object.fromEntries(Object.entries({before,after,contract,created}).map(([k,v])=>[k,write(out+'/'+scenario+'-'+k+'.json',v)]));
}
const ref=write(out+'/release.json',combined);
const idx=config.additional_releases.findIndex(x=>x.path===oldFile||x.path===ref.path);
assert.ok(idx>=0);config.additional_releases[idx]=ref;write(configFile,config);
