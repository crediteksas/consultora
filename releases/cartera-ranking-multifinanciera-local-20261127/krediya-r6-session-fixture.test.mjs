import test from 'node:test';import assert from 'node:assert/strict';import{createRequire}from'node:module';
import{fullSetup,asActor,enableFictional,value,operator,manager}from'../cartera-access-20261126/compatibility-session-role/r6-fixture.mjs';
const require=createRequire(import.meta.url),{sql}=require('./krediya-r6-session-fixture.cjs');
// Rolled-back synthetic fixture output only; not a reviewed production seal.
const next='c70814cb64d613fd60184d4282616e2c51087c60db300412f2d66bbeefed3b63';
async function install(db){await enableFictional(db);await db.exec('set session authorization postgres;reset role;');const old=await value(db,'select fingerprint from kora_private.cartera_contract');await db.exec('set session authorization fictional_installer;');await db.query("select set_config('fixture.expected_old',$1,false),set_config('fixture.expected_next',$2,false)",[old,next]);await db.exec(sql);await db.exec('set session authorization postgres;reset role;');}
const row=(i)=>({credit:'credit_'+String(i).padStart(4,'0'),store:'Aliado ficticio',created:'2026-09-01',customer:'Cliente ficticio',document:'12345678',financed_cents:30000000,fee_cents:5000000,total:12,cycled:2,paid:1,overdue:1,status:i===0?'cancelled_approved':'signed_approved'});
test('sesión ficticia lee páginas mínimas; otros roles no acceden y no se tocan finanzas',async()=>{const{db}=await fullSetup();try{
 await install(db);
 const before=(await db.query("select (select jsonb_agg(to_jsonb(x) order by x.id) from public.liquidation_operations x) ops,(select jsonb_agg(to_jsonb(x) order by x.id) from public.credit_portfolio_obligations x) obligations,(select jsonb_agg(to_jsonb(x) order by x.id) from public.credit_repayments x) payments")).rows[0];
 // Owner-only fictional seeding; no production import or provider authentication.
 const rows=Array.from({length:105},(_,i)=>row(i));const seeded=(await db.query('select kora_private.krediya_independent_save_experiment($1,$2,$3,$4,$5::jsonb) v',['10000000-0000-4000-8000-000000000001','a'.repeat(64),'2026-09-01','2026-11-27',JSON.stringify(rows)])).rows[0].v;
 const sig='public.cartera_operador_krediya_experiment(text,uuid,text,integer)';for(const role of ['anon','authenticated','service_role'])assert.equal(await value(db,`select has_function_privilege('${role}','${sig}','execute')`),false);
 assert.equal(await value(db,"select has_table_privilege('kora_cartera_session','kora_private.krediya_independent_row_experiment','select')"),false);
 await asActor(db);assert.equal((await value(db,'select public.cartera_operador_inicio()')).profile.id,operator);
 const list=(await db.query('select public.cartera_operador_krediya_experiment($1,$2,$3,$4) v',['krediya_cuts',null,null,100])).rows[0].v;assert.equal(list.items.length,1);assert.equal(list.items[0].row_count,105);
 const one=(await db.query('select public.cartera_operador_krediya_experiment($1,$2,$3,$4) v',['krediya_cut',seeded.id,null,100])).rows[0].v;
 const two=(await db.query('select public.cartera_operador_krediya_experiment($1,$2,$3,$4) v',['krediya_cut',seeded.id,one.next_after,100])).rows[0].v;
 assert.equal(one.observations.length,100);assert.equal(two.observations.length,5);assert.equal(one.observations[0].status,'cancelled_approved');assert.equal(one.observations[0].active_overdue,0);assert.equal(Object.hasOwn(one.observations[0],'document'),false);
 await assert.rejects(db.query('select observation from kora_private.krediya_independent_row_experiment'),/permission denied/);
 await db.query("select set_config('request.method','POST',false),set_config('request.path','/rpc/cartera_operador_krediya_experiment',false),set_config('request.headers','{}',false)");await db.exec('select public.kora_confirmacion_deuda_pre_request()');
 await asActor(db,'33333333-3333-4333-8333-333333333333','authenticated');await assert.rejects(db.query("select public.cartera_operador_krediya_experiment('krediya_cuts',null,null,10)"),/permission denied/);
 await asActor(db,manager);await assert.rejects(db.query("select public.cartera_operador_krediya_experiment('krediya_cuts',null,null,10)"),/permission denied/);
 await db.exec('set session authorization postgres;reset role;');const after=(await db.query("select (select jsonb_agg(to_jsonb(x) order by x.id) from public.liquidation_operations x) ops,(select jsonb_agg(to_jsonb(x) order by x.id) from public.credit_portfolio_obligations x) obligations,(select jsonb_agg(to_jsonb(x) order by x.id) from public.credit_repayments x) payments")).rows[0];assert.deepEqual(after,before);
 }finally{await db.close();}});
test('capacidad insuficiente deniega lectura sin abrir importación',async()=>{const{db}=await fullSetup();try{
 await install(db);await db.exec("update public.credit_portfolio_operators set capability='read'");await asActor(db);
 const r=await value(db,"select public.cartera_operador_krediya_experiment('krediya_cuts',null,null,10)");assert.equal(r.__cartera_error.message,'cartera_quality_capability_required');
 await assert.rejects(db.query("select kora_private.krediya_independent_save_experiment(null,null,null,null,null)"),/permission denied/);
 }finally{await db.close();}});
