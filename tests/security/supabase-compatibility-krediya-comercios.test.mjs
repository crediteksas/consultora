import test from 'node:test';
import assert from 'node:assert/strict';
import {model,migrate} from '../../scripts/supabase-compat/krediya-comercios.mjs';
import {seed} from '../../scripts/supabase-compat/krediya-venta-fixture.mjs';
const lot='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const event="insert into liquidation_domain_events values('liquidation.imported','liquidation','"+lot+"','{\"platform\":\"krediya\"}','import')";
for(const scenario of ['upgrade','rebuild'])test('Comercios sin identificar · '+scenario,async()=>{
 const db=await model(scenario);
 const val=async sql=>Object.values((await db.query(sql)).rows[0])[0];
 try{
 await seed(db);await migrate(db);
 assert.equal(await val("select has_function_privilege('authenticated','kora_private.separar_comercios_krediya()','execute')"),false);
 await db.exec(`
 update liquidations set estado='con_novedades';
 update liquidation_operations set source_key=external_id;
 update liquidation_operations set reconocida=false,origen_codigo=null where external_id='F-3';
 insert into liquidation_incidents(liquidation_id,operation_id,tipo,bloquea_aprobacion)
 select liquidation_id,id,'comercio_no_reconocido',true from liquidation_operations where not reconocida;
 insert into liquidation_imported_files(liquidation_id,sha256) values('${lot}','archivo-ficticio');
 `);
 await assert.rejects(db.exec(event),/Falta fila/);
 assert.equal(await val('select count(*) from liquidations'),1);
 await db.exec('insert into liquidation_source_rows select f.id,o.liquidation_id,o.source_key from liquidation_imported_files f join liquidation_operations o using(liquidation_id)');
 await db.exec("begin;update liquidations set estado='aprobada';"+event);
 assert.equal(await val('select count(*) from liquidations'),1);await db.exec('rollback');
 await db.exec("begin;update liquidation_operations set reconocida=false,origen_codigo=null;insert into liquidation_incidents(liquidation_id,operation_id,tipo,bloquea_aprobacion) select liquidation_id,id,'comercio_ambiguo',true from liquidation_operations where external_id<>'F-3';"+event);
 assert.equal(await val('select count(distinct liquidation_id) from liquidation_operations'),3);await db.exec('rollback');
 await db.exec(event);
 await assert.rejects(db.exec(event),/duplicate key/);
 await assert.rejects(db.exec("insert into liquidation_imported_files(sha256) values('archivo-ficticio')"),/duplicate key/);
 assert.equal(await val('select count(*) from payment_orders'),0);
 assert.equal(await val('select count(*) from liquidations'),2);
 assert.equal(await val('select count(*) from liquidation_operations join liquidation_source_rows using(liquidation_id,source_key) join liquidation_imported_files f on f.id=file_id'),3);
 const child=await val('select liquidation_id from liquidation_incidents');
 assert.notEqual(child,lot);
 const calc=id=>db.query('select krediya_private.calcular_y_enviar_aprobacion($1)',[id]);
 const totals=()=>val('select sum(valor) from payment_orders');
 await calc(lot);const sum=await totals();assert.ok(Number(sum)>0);
 await calc(lot);assert.equal(await totals(),sum);
 await assert.rejects(calc(child));assert.equal(await totals(),sum);
 // Simulate the result of the existing supervised store link.
 await db.exec("update liquidation_operations set reconocida=true,origen_codigo='F-ALLY' where external_id='F-3';update liquidation_incidents set estado='resuelta' where tipo='comercio_no_reconocido'");
 await calc(child);const both=await totals();assert.ok(Number(both)>Number(sum));
 await calc(child);assert.equal(await totals(),both);
 assert.equal(await val('select count(distinct operation_id) from liquidation_calculations'),3);
 assert.equal(await val('select count(*) from liquidation_calculations'),3);
 }finally{await db.close()}
});
