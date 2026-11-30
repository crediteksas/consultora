import test from 'node:test';import assert from 'node:assert/strict';import{createRequire}from'node:module';
import {writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {fullSetup as priorSetup} from '../cartera-access-20261126/compatibility-session-role/full-fixture.mjs';
import {read as readPriorMigration} from '../cartera-access-20261126/compatibility-session-role/core-fixture.mjs';
import {checkPermissionContract} from '../../scripts/supabase-compat/check-permission-contract.mjs';
import{fullSetup,asActor,enableFictional,value,operator,manager}from'../cartera-access-20261126/compatibility-session-role/r6-fixture.mjs';
const require=createRequire(import.meta.url),{sql}=require('./krediya-r6-import-fixture.cjs');
// Synthetic, from rolled-back fixture; not an authorization or production seal.
const next='975279cb6dac04f60a1c4e4fb81ed5c6282f59e7566676dae21ff8e8166471a1';
const req='10000000-0000-4000-8000-000000000001',hash='a'.repeat(64);
const row=i=>({credit:'credit_'+String(i).padStart(4,'0'),store:'Aliado ficticio',created:'2026-09-01',customer:'Cliente ficticio',document:'12345678',financed_cents:30000000,fee_cents:5000000,total:12,cycled:2,paid:1,overdue:1,status:i<2?'cancelled_approved':'signed_approved'});
async function install(db, candidate=sql, expectedNext=next){await enableFictional(db);await db.exec('set session authorization postgres;reset role;');const old=await value(db,'select fingerprint from kora_private.cartera_contract');await db.exec('set session authorization fictional_installer;');await db.query("select set_config('fixture.expected_old',$1,false),set_config('fixture.expected_next',$2,false)",[old,expectedNext]);await db.exec(candidate);await db.exec('set session authorization postgres;reset role;');}
async function runImport(db,rows,name='fixture.xlsx',request=req,file=hash){return(await db.query('select public.cartera_operador_krediya_import_fixture($1,$2,$3,$4,$5,$6::jsonb) v',[request,file,'2026-09-01','2026-11-27',name,JSON.stringify(rows)])).rows[0].v;}
test('operadora ficticia importa 101 observaciones y reintenta sin duplicar ni alterar finanzas',async()=>{const{db}=await fullSetup();try{
 await install(db);const before=(await db.query("select (select jsonb_agg(to_jsonb(x) order by x.id) from public.liquidation_operations x) ops,(select jsonb_agg(to_jsonb(x) order by x.id) from public.credit_portfolio_obligations x) obligations,(select jsonb_agg(to_jsonb(x) order by x.id) from public.credit_repayments x) payments")).rows[0];
 const rows=Array.from({length:101},(_,i)=>row(i));await asActor(db);assert.equal((await value(db,'select public.cartera_operador_inicio()')).profile.id,operator);
 const first=await runImport(db,rows);assert.equal(first.row_count,101);assert.equal(first.duplicate,false);assert.equal(first.payments_registered,false);assert.equal(first.provider_verified,false);
 const again=await runImport(db,rows);assert.equal(again.id,first.id);assert.equal(again.duplicate,true);
 const bad=await runImport(db,rows,'otro-nombre.xlsx');assert.equal(bad.__cartera_error.message,'cartera_operation_not_confirmed');
 const different=await runImport(db,[{...rows[0],fee_cents:7000000}]);assert.equal(different.__cartera_error.message,'cartera_operation_not_confirmed');
 const invalid=await runImport(db,[{...rows[0],status:'unexpected'}],'invalid.xlsx','10000000-0000-4000-8000-000000000002','b'.repeat(64));assert.equal(invalid.__cartera_error.message,'cartera_operation_not_confirmed');
 const page=(await db.query("select public.cartera_operador_krediya_experiment('krediya_cut',$1,null,100) v",[first.id])).rows[0].v;
 assert.equal(page.observations.length,100);assert.equal(page.observations[0].status,'cancelled_approved');assert.equal(page.observations[0].active_overdue,0);
 await assert.rejects(db.query('select observation from kora_private.krediya_independent_row_experiment'),/permission denied/);
 await assert.rejects(db.query('select kora_private.krediya_independent_save_experiment(null,null,null,null,null)'),/permission denied/);
 await db.query("select set_config('request.method','POST',false),set_config('request.path','/rpc/cartera_operador_krediya_import_fixture',false),set_config('request.headers','{}',false)");await db.exec('select public.kora_confirmacion_deuda_pre_request()');
 await db.exec('set session authorization postgres;reset role;');assert.equal(await value(db,'select count(*)::integer from kora_private.krediya_import_receipt_fixture'),1);assert.equal(await value(db,'select count(*)::integer from kora_private.krediya_independent_cut_experiment'),1);
 const after=(await db.query("select (select jsonb_agg(to_jsonb(x) order by x.id) from public.liquidation_operations x) ops,(select jsonb_agg(to_jsonb(x) order by x.id) from public.credit_portfolio_obligations x) obligations,(select jsonb_agg(to_jsonb(x) order by x.id) from public.credit_repayments x) payments")).rows[0];assert.deepEqual(after,before);
 }finally{await db.close();}});
test('roles ajenos y capacidad de lectura no pueden importar',async()=>{const{db}=await fullSetup();try{
 await install(db);const sig='public.cartera_operador_krediya_import_fixture(uuid,text,date,date,text,jsonb)';
 for(const role of ['anon','authenticated','service_role'])assert.equal(await value(db,`select has_function_privilege('${role}','${sig}','execute')`),false);
 await asActor(db,manager);await assert.rejects(runImport(db,[row(0)]),/permission denied/);
 await asActor(db,'33333333-3333-4333-8333-333333333333','authenticated');await assert.rejects(runImport(db,[row(0)]),/permission denied/);
 await db.exec('set session authorization postgres;reset role;');await db.exec("update public.credit_portfolio_operators set capability='read'");await asActor(db);
 const denied=await runImport(db,[row(0)]);assert.equal(denied.__cartera_error.message,'cartera_quality_capability_required');
 await db.exec('set session authorization postgres;reset role;');assert.equal(await value(db,'select count(*)::integer from kora_private.krediya_independent_cut_experiment'),0);
 }finally{await db.close();}});

test('el cliente de KORA confirma las 101 observaciones a través de la sesión dedicada ficticia', async () => {
 const {db}=await fullSetup();
 try{
  const {sql:endpointCandidate}=require('./krediya-dedicated-endpoints-fixture.cjs');
  const endpointSeal='3b0132b0eb0e87d2ac123d1199b6bcd624d0e302e48366ae0c259143fb27180d';
  await install(db,endpointCandidate,endpointSeal);
  await asActor(db);
  const {create}=require('../../creditek/erp/krediya-independent-client.js');
  const {create:createPortfolioClient,resolveBootstrap}=require('../../creditek/erp/cartera-operador-client.js');
  const bootstrap=await value(db,'select public.cartera_operador_inicio()');
  const boot=resolveBootstrap({data:bootstrap},operator);
  assert.equal(boot.krediyaIndependent,true);
  const reads=[];
  const dedicated=createPortfolioClient({
    auth:{},
    async rpc(name,args){
     assert.ok(['cartera_operador_krediya_leer','cartera_operador_krediya_importar'].includes(name));
     await db.query("select set_config('request.method','POST',false),set_config('request.path',$1,false),set_config('request.headers','{}',false)",['/rpc/'+name]);
     await db.exec('select public.kora_confirmacion_deuda_pre_request()');
     if(name==='cartera_operador_krediya_importar'){
      const result=await db.query(
       'select public.cartera_operador_krediya_importar($1,$2,$3,$4,$5,$6::jsonb) v',
       [args.p_request,args.p_hash,args.p_cohort,args.p_cutoff,args.p_source_name,JSON.stringify(args.p_rows)]
      );
      return {data:result.rows[0].v,error:null};
     }
     assert.equal(name,'cartera_operador_krediya_leer');
     reads.push(args.p_after);
     const result=await db.query(
      'select public.cartera_operador_krediya_leer($1,$2,$3,$4) v',
      [args.p_dataset,args.p_id,args.p_after,args.p_limit]
     );
     return {data:result.rows[0].v,error:null};
    }
  },boot);
  const client=create({client:dedicated,sessionCurrent:()=>true});
  const prepared={
   p_request:req,p_hash:hash,p_cohort:'2026-09-01',p_cutoff:'2026-11-27',
   p_source_name:'septiembre-ficticio.xlsx',p_rows:Array.from({length:101},(_,i)=>row(i))
  };
  const first=await client.save(prepared);
  const repeated=await client.save(prepared);
  assert.equal(first.rowCount,101);
  assert.equal(first.paymentsRegistered,false);
  assert.equal(repeated.id,first.id);
  assert.equal(repeated.duplicate,true);
  assert.deepEqual(reads,[null,'credit_0099',null,'credit_0099']);
 }finally{
  await db.close();
 }
});

test('el cliente dedicado exige habilitación explícita, limita la lectura y conserva el permiso de escritura', async () => {
 const {create:createPortfolioClient,resolveBootstrap}=require('../../creditek/erp/cartera-operador-client.js');
 const base={restricted:true,read:true,manage:true,importer:false,authorizer:false,
  profile:{id:operator,nombre:'Ficticia',rol:'operador_cartera',activo:true,tienda_codigo:null}};
 const calls=[];
 const transport={auth:{},rpc(name){calls.push(name);return Promise.resolve({data:[],error:null});}};
 const disabled=createPortfolioClient(transport,resolveBootstrap({data:base},operator));
 await assert.rejects(Promise.resolve(disabled.rpc('cobra_krediya_independent_read',{p_dataset:'krediya_cuts'})));
 const readOnly=createPortfolioClient(transport,resolveBootstrap({data:{...base,manage:false,krediya_independent:true}},operator));
 await assert.rejects(Promise.resolve(readOnly.rpc('cobra_krediya_independent_save',{})));
 await assert.rejects(Promise.resolve(readOnly.rpc('cobra_krediya_independent_read',{p_dataset:'payments'})));
 assert.deepEqual(calls,[]);
 await readOnly.rpc('cobra_krediya_independent_read',{p_dataset:'krediya_cuts'});
 assert.deepEqual(calls,['cartera_operador_krediya_leer']);
});

for(const scenario of ['upgrade','rebuild'])test(`la transición y el importador se instalan juntos con Cartera desactivada (${scenario})`,async()=>{
 const {db}=await priorSetup({install:false,bothOrigins:scenario==='upgrade'});
 try{
  const {render,postflight}=require('./render-krediya-dedicated-migration.cjs');
  const priorMigration=readPriorMigration('candidate/scope-full.sql');
  const grant='grant kora_cartera_session to authenticator with admin false,inherit false,set true;';
  assert.equal(priorMigration.split(grant).length,2);
  // The local superuser needs the explicit membership that Supabase grants on creation.
  await db.exec(priorMigration.replace(grant,'grant kora_cartera_session to postgres with admin true,inherit false,set false;\n'+grant));
  const {original:ordinaryCoverage}=require('./krediya-dedicated-coverage.cjs');
  await db.exec(`
   alter table public.aliados_reversiones add column if not exists original_operation_id uuid;
   create table kora_private.cobra_cobertura_autorizados(user_id uuid primary key);
   create table kora_private.cobra_cobertura_historica(id uuid primary key,credit_id text,cohort_month date,kind text,
    amount_pesos bigint,effective_date date,recorded_at timestamptz,source_name text,source_row int,source_note text);
   create table kora_private.cobra_cobertura_correcciones(target_id uuid);
   insert into kora_private.cobra_cobertura_historica values(
    '40000000-0000-4000-8000-000000000001','fiction001','2026-10-01','installments',
    12500,'2026-11-27',now(),'ficticio.xlsx',1,'detalle de prueba');
   ${ordinaryCoverage}
   revoke execute on function kora_private.cobra_cobertura_calcular() from public;
  `);
  const catalogQuery=require('./krediya-catalog-query.cjs').sql;
  const catalogBefore=await value(db,catalogQuery);
  const old=await value(db,'select fingerprint from kora_private.cartera_contract');
  const projection=require('./project-krediya-dedicated-release.cjs');
  async function capturePreimage(){
   const priorPath=await value(db,'show search_path');
   await db.exec("set search_path=pg_catalog;");
   try{return await value(db,projection.captureSql);}
   finally{await db.query("select set_config('search_path',$1,false)",[priorPath]);}
  }
  const roleNames=await value(db,'select jsonb_object_agg(oid,rolname) from pg_catalog.pg_roles');
  const beforeImage=await capturePreimage();
  const before=await value(db,'select kora_private.cartera_catalog_fingerprint()');
  const definitions=(await db.query(`select
    md5(pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure)) as entry,
    md5(pg_get_functiondef('kora_private.exigir_confirmacion_deuda_api()'::regprocedure)) as debt,
    md5(prosrc) as readiness from pg_proc where oid='kora_private.cartera_assert_ready()'::regprocedure`)).rows[0];
  const forFixture=sql=>sql
   .replaceAll('9bed256af7305c4752bdde1a865bcb6e',definitions.entry)
   .replaceAll('a8aad0e67f70551625e9ede1937b92cd',definitions.debt)
   .replace(/(where oid='kora_private\.cartera_assert_ready\(\)'::regprocedure\) is distinct from ')[a-f0-9]{32}/,(_match,prefix)=>prefix+definitions.readiness);
  const refs={recordedFingerprint:old,beforeFingerprint:before,afterFingerprint:'a'.repeat(64)};
  const draft=forFixture(render(refs));
  await db.exec(draft.slice(0,draft.indexOf(postflight)));
  const after=await value(db,'select kora_private.cartera_catalog_fingerprint()');
  const afterImage=await capturePreimage();
  await db.exec('rollback;');
  const localModel=projection.delta({before:beforeImage,after:afterImage,roleNames,
   fixtureGuards:{entry:'9bed256af7305c4752bdde1a865bcb6e',debt:'a8aad0e67f70551625e9ede1937b92cd'}});
  const projectionSql=projection.renderProjection(localModel);
  const statement=projectionSql.slice(projectionSql.indexOf(' with base'),projectionSql.indexOf(' rollback;'));
  await db.exec('begin read only;set local search_path=pg_catalog;');
  const projected=(await db.query(statement)).rows[0];
  await db.exec('rollback;');
  assert.deepEqual(projected,{unmatched_functions:[],hits:0,algorithm_matches:true,projected_fingerprint:after});
  assert.notEqual(after,before);
  await assert.rejects(db.exec(draft),/cartera_transition_after_catalog_mismatch/);
  await db.exec('rollback;');
  assert.equal(await value(db,'select kora_private.cartera_catalog_fingerprint()'),before);
  assert.equal(await value(db,"select to_regprocedure('public.cartera_operador_krediya_importar(uuid,text,date,date,text,jsonb)') is null"),true);
  const fixtureSql=forFixture(render({...refs,afterFingerprint:after}));
  await db.exec(fixtureSql);

  assert.equal(await value(db,'select enabled from kora_private.cartera_contract'),false);
  assert.equal(await value(db,'select fingerprint from kora_private.cartera_contract'),after);
  await db.exec('set session authorization postgres;reset role;');
  const catalogAfter=await value(db,catalogQuery);
  const objectKey=o=>o.schema+'.'+o.name+(o.identity===undefined?'':'('+o.identity+')');
  const previous=new Map(catalogBefore.functions.map(f=>[objectKey(f),f]));
  const current=new Map(catalogAfter.functions.map(f=>[objectKey(f),f]));
  const changed=[...previous.keys()].filter(key=>{
   assert.ok(current.has(key),'Removed function '+key);
   return !isDeepStrictEqual(previous.get(key),current.get(key));
  });
  assert.deepEqual(changed.sort(),[
   'kora_private.cartera_api_pre_request()','kora_private.cartera_assert_ready()',
   'kora_private.cartera_assert_session_surface()','public.cartera_operador_inicio()'
  ]);
  const relationKeys=new Set(catalogBefore.relations.map(objectKey));
  const addedRelations=catalogAfter.relations.filter(r=>!relationKeys.has(objectKey(r)));
  assert.deepEqual(addedRelations.map(r=>r.name).sort(),[
   'cartera_krediya_events','cartera_krediya_events_event_no_seq','cartera_krediya_import_receipt','cartera_krediya_independent_cut',
   'cartera_krediya_independent_retired','cartera_krediya_independent_row'
  ]);
  for(const table of addedRelations){
   assert.equal(table.schema,'kora_private');
   if(table.kind==='S'){assert.ok(table.grants.every(g=>g.grantee===table.owner));continue;}
   assert.equal(table.rls,true);
   assert.equal(table.force_rls,true);
   assert.ok(table.grants.every(g=>g.grantee===table.owner||g.grantee==='kora_cartera_operator'));
   assert.equal(await value(db,`select pg_catalog.has_any_column_privilege('kora_cartera_session','kora_private.${table.name}','SELECT,INSERT,UPDATE,REFERENCES')`),false);
  }
  const addedFunctions=catalogAfter.functions.filter(f=>!previous.has(objectKey(f)));
  assert.deepEqual(addedFunctions.map(f=>f.name).sort(),[
   'cartera_krediya_calcular_costos','cartera_krediya_gestion','cartera_krediya_independent_immutable','cartera_krediya_independent_read',
   'cartera_krediya_independent_save','cartera_krediya_independent_trim',
   'cartera_operador_krediya_gestion','cartera_operador_krediya_importar','cartera_operador_krediya_leer'
  ]);
  for(const fn of addedFunctions.filter(f=>f.schema==='public')){
   assert.equal(fn.owner,'kora_cartera_operator');
   assert.equal(fn.security_definer,true);
   assert.deepEqual(fn.grants.filter(g=>g.grantee!==fn.owner).map(g=>[g.grantee,g.privilege,g.grantable]),[
    ['kora_cartera_session','EXECUTE',false]
   ]);
  }
  const reviewed=[...addedRelations,...addedFunctions.map(f=>({...f,kind:'function'})),
   ...changed.map(key=>({...current.get(key),kind:'function'}))];
  const newTables=new Set(addedRelations.filter(r=>r.kind==='r').map(r=>r.name));
  const addedEntries=kind=>{
   const isNew=x=>x.schema==='kora_private'&&newTables.has(x.table);
   assert.deepEqual(catalogAfter[kind].filter(x=>!isNew(x)),catalogBefore[kind]);
   return catalogAfter[kind].filter(isNew);
  };
  const policies=addedEntries('policies');
  assert.deepEqual(policies.map(x=>x.name).sort(),[
   'cartera_krediya_cut_allow','cartera_krediya_cut_bound','cartera_krediya_cut_insert','cartera_krediya_cut_insert_bound',
   'cartera_krediya_receipt_allow','cartera_krediya_receipt_bound','cartera_krediya_retired_read',
   'cartera_krediya_row_allow','cartera_krediya_row_bound','cartera_krediya_row_insert','cartera_krediya_row_insert_bound'
  ]);
  for(const policy of policies){
   assert.deepEqual(policy.roles,['kora_cartera_operator']);
   assert.equal(policy.permissive,!policy.name.endsWith('_bound'));
   if(policy.name.includes('_insert'))assert.equal(policy.command,'a');
   else if(policy.name.includes('_receipt'))assert.equal(policy.command,'*');
   else assert.equal(policy.command,'r');
  }
  const triggers=addedEntries('triggers');
  assert.deepEqual(triggers.map(x=>x.name).sort(),[
   'cartera_krediya_events_immutable','cartera_krediya_events_no_truncate',
   ...['cut','receipt','retired','row'].flatMap(k=>['immutable','no_truncate'].map(suffix=>'krediya_'+k+'_'+suffix))
  ]);
  assert.ok(triggers.every(x=>x.enabled==='O'&&x.function_schema==='kora_private'&&x.function_name==='cartera_krediya_independent_immutable'));
  const stable=value=>JSON.stringify(value,(_,part)=>part&&typeof part==='object'&&!Array.isArray(part)
   ?Object.fromEntries(Object.entries(part).sort(([a],[b])=>a.localeCompare(b))):part);
  const contract={schema_version:1,project:'kora',
   allow_catalog_changes:{policies:stable(catalogAfter.policies),triggers:stable(catalogAfter.triggers)},
   objects:reviewed.map(object=>({
    ...object,grants:object.grants.filter(grant=>grant.grantee!==object.owner),
    column_acls:Object.fromEntries((object.columns||[]).filter(column=>column.acl).map(column=>[column.name,column.acl])),
    justification:'Dedicated KrediYA migration with a fixed inventory and scoped execution.',
    isolation_test:'tests/security/supabase-compatibility-cartera-catalog-transition.test.mjs'
   }))};
  const created=reviewed.map(({schema,name,identity,kind})=>({schema,name,identity,kind}));
  const evidence=checkPermissionContract({before:catalogBefore,after:catalogAfter,contract,created});
  assert.deepEqual(evidence.errors,[]);
  assert.equal(evidence.ok,true);
  await enableFictional(db);
  const financialState=()=>db.query(`select
   (select jsonb_agg(to_jsonb(x) order by x.id) from public.liquidation_operations x) as liquidations,
   (select jsonb_agg(to_jsonb(x) order by x.id) from public.credit_repayments x) as payments,
   (select jsonb_agg(to_jsonb(x) order by x.codigo) from public.origenes x) as stores`).then(r=>r.rows[0]);
  const financialBefore=await financialState();
  await asActor(db);
  const bootstrap=await value(db,'select public.cartera_operador_inicio()');
  assert.equal(bootstrap.krediya_independent,true);
  const getCosts=()=>value(db,"select public.cartera_operador_krediya_leer('historical_costs',null,null,1)");
  assert.deepEqual(await getCosts(),{available:false,coverage:null});
  await db.exec('set session authorization postgres;reset role;');
  await db.query('insert into kora_private.cobra_cobertura_autorizados values($1)',[operator]);
  await asActor(db);
  const costs=await getCosts();
  assert.equal(costs.available,true);
  assert.equal(costs.coverage.items[0].amount_pesos,12500);
  assert.equal(Object.hasOwn(costs.coverage.items[0],'source_note'),false);
  await db.exec('set session authorization postgres;reset role;');
  await db.query('delete from kora_private.cobra_cobertura_autorizados where user_id=$1',[operator]);
  await asActor(db);
  assert.deepEqual(await getCosts(),{available:false,coverage:null});
  const historical=await value(db,"select public.cartera_operador_krediya_leer('legacy_cuts',null,null,100)");
  assert.equal(historical.length,1);
  assert.equal(historical[0].cohort_month,'2026-10-01');
  const details=(await db.query("select public.cartera_operador_krediya_leer('legacy_cut',$1,null,100) v",[historical[0].id])).rows[0].v;
  assert.equal(details.observations.length,historical[0].row_count);
  assert.equal(details.observations[0].status,'signed_approved');
  assert.equal(typeof details.observations[0].fee_cents,'number');
  assert.ok(details.observations.every(observation=>!Object.hasOwn(observation,'document')));
  const input=Array.from({length:101},(_,i)=>row(i));
  const args=[req,hash,'2026-09-01','2026-11-27','septiembre-ficticio.xlsx',JSON.stringify(input)];
  const saveArgs=x=>db.query('select public.cartera_operador_krediya_importar($1,$2,$3,$4,$5,$6::jsonb) v',x).then(r=>r.rows[0].v);
  const conflicting=await saveArgs(['20000000-0000-4000-8000-000000000001',hash,'2026-10-01','2026-11-26',
   'corte-historico-ficticio.xlsx',JSON.stringify([{...row(0),created:'2026-10-01'}])]);
  assert.equal(conflicting.__cartera_error.message,'cartera_legacy_cut_already_exists');
  const save=()=>saveArgs(args);
  const first=await save();
  assert.equal(first.row_count,101);
  assert.equal(first.payments_registered,false);
  assert.equal((await save()).duplicate,true);
  const firstPage=(await db.query("select public.cartera_operador_krediya_leer('krediya_cut',$1,null,100) v",[first.id])).rows[0].v;
  assert.equal(firstPage.observations.filter(x=>x.status==='cancelled_approved'&&x.active_overdue===0).length,2);
  assert.equal(firstPage.has_more,true);
  const last=(await db.query("select public.cartera_operador_krediya_leer('krediya_cut',$1,$2,100) v",[first.id,firstPage.next_after])).rows[0].v;
  assert.equal(firstPage.observations.length+last.observations.length,101);
  assert.equal(last.has_more,false);
  const known=await value(db,"select public.cartera_operador_krediya_leer('krediya_cuts',null,null,100)");
  assert.deepEqual(known.items.map(x=>[x.id,x.retired]),[[first.id,false]]);
  const manage=(credit,note)=>db.query(
   "select public.cartera_operador_krediya_gestion($1,$2,$3,'note','internal',$4) v",
   [first.id,credit,'30000000-0000-4000-8000-000000000001',note]
  ).then(r=>r.rows[0].v);
  const canceled=await manage('credit_0000','Prueba ficticia');
  assert.equal(canceled.__cartera_error.message,'cartera_credit_unavailable');
  const event=await manage('credit_0002','Prueba ficticia');
  assert.equal(event.duplicate,false);
  assert.equal(event.payment_created,false);
  assert.equal(event.message_sent,false);
  assert.equal((await manage('credit_0002','Prueba ficticia')).duplicate,true);
  assert.equal((await manage('credit_0002','Cambio ficticio')).__cartera_error.code,'23505');
  const history=(await db.query('select public.cartera_operador_krediya_gestion($1,$2,p_limit=>100) v',[first.id,'credit_0002'])).rows[0].v;
  assert.equal(history.items.length,1);
  assert.equal(history.items[0].note,'Prueba ficticia');
  const retire=reason=>db.query(
   "select public.cartera_operador_krediya_gestion($1,null,$2,'retire_cut',p_note=>$3) v",
   [first.id,'50000000-0000-4000-8000-000000000001',reason]
  ).then(r=>r.rows[0].v);
  const retired=await retire('Corrección ficticia');
  assert.equal(retired.retired,true);
  assert.equal(retired.duplicate,false);
  assert.equal(retired.payments_changed,false);
  assert.equal((await retire('Corrección ficticia')).duplicate,true);
  assert.equal((await retire('Otra corrección ficticia')).__cartera_error.code,'23505');
  const retiredList=await value(db,"select public.cartera_operador_krediya_leer('krediya_cuts',null,null,100)");
  assert.deepEqual(retiredList.items.map(x=>[x.id,x.retired]),[[first.id,true]]);
  const previousNotes=(await db.query('select public.cartera_operador_krediya_gestion($1,$2,p_limit=>100) v',[first.id,'credit_0002'])).rows[0].v;
  assert.equal(previousNotes.items.length,1);
  await db.exec('set session authorization postgres;reset role;');
  assert.deepEqual(await financialState(),financialBefore);
  const output=process.env.KORA_KREDIYA_FICTIONAL_EVIDENCE_DIR;
  if(output){
   const data={scope:'fictional PostgreSQL only',scenario,production_operations:0,
    fixture_sql_sha256:createHash('sha256').update(fixtureSql).digest('hex'),permission_check:evidence,
    before:catalogBefore,after:catalogAfter,contract,created};
   writeFileSync(path.join(output,scenario+'.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});
   const model=projection.delta({before:beforeImage,after:afterImage,roleNames,fixtureGuards:definitions});
   writeFileSync(path.join(output,scenario+'-projection.sql'),projection.renderProjection(model),{flag:'wx',mode:0o600});
  }
 }finally{
  await db.close();
 }
});
