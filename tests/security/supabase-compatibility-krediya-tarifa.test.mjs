import test from 'node:test';
import assert from 'node:assert/strict';
import {model,migrate} from '../../scripts/supabase-compat/krediya-tarifa.mjs';
import {seed} from '../../scripts/supabase-compat/krediya-venta-fixture.mjs';
const lot='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const event="insert into liquidation_domain_events values('liquidation.imported','liquidation','"+lot+"','{\"platform\":\"krediya\"}','import')";
for(const scenario of ['upgrade','rebuild'])test('Tarifas pendientes por archivo '+scenario,async()=>{
 const db=await model(scenario);
 const val=async sql=>Object.values((await db.query(sql)).rows[0])[0];
 try{
 await seed(db);await migrate(db);await db.exec("set test.actor='11111111-1111-4111-8111-111111111111'");
 await db.exec(`create schema cobros_private;create view cobros_private.lotes_archivo as  WITH fuentes AS (
         SELECT r.liquidation_id,
            (array_agg(DISTINCT r.file_id))[1] AS archivo
           FROM liquidation_source_rows r
          GROUP BY r.liquidation_id
         HAVING count(DISTINCT r.file_id) = 1 AND count(r.file_id) = count(*)
        )
 SELECT l.id AS lote,
    COALESCE(origen.id, l.id) AS principal
   FROM liquidations l
     LEFT JOIN fuentes s ON s.liquidation_id = l.id
     LEFT JOIN liquidation_imported_files f ON f.id = s.archivo
     LEFT JOIN liquidations origen ON origen.id = f.liquidation_id AND origen.plataforma = l.plataforma AND origen.fecha_corte = l.fecha_corte;`);
 assert.equal(await val("select has_table_privilege('authenticated','public.liquidation_domain_events','insert')"),false);

 for(const fn of ['kora_private.krediya_diferir_tarifa(uuid)','kora_private.krediya_tarifa_importada()'])
 for(const role of ['anon','authenticated','service_role'])
 assert.equal(await val("select has_function_privilege('"+role+"','"+fn+"','execute')"),false);
 await db.exec(`
 update liquidations set estado='importada',fecha_corte='2026-11-20';
 update liquidation_operations set source_key=external_id,referencia='Equipo sin tarifa' where external_id in ('F-2','F-3');
 update liquidation_operations set source_key=external_id;
 insert into liquidation_operations(liquidation_id,referencia,modelo,imei,external_id,source_key,operation_at,tipo_establecimiento,origen_codigo,ejecutivo_id,establishment_name,inicial,monto_credito,monto_base,normalized_data)
 select liquidation_id,'Equipo Ficticio',modelo,'DEMO-'||i,'D-'||i,'D-'||i,operation_at,tipo_establecimiento,origen_codigo,ejecutivo_id,establishment_name,inicial,monto_credito,monto_base,normalized_data
 from liquidation_operations cross join generate_series(1,12) i where external_id='F-2';
 insert into liquidation_imported_files(liquidation_id,sha256) values('${lot}','archivo-ficticio');
 `);
 await assert.rejects(db.exec(event),/vínculo/);
 assert.equal(await val('select count(*) from liquidations'),1);
 await db.exec('insert into liquidation_source_rows select f.id,o.liquidation_id,o.source_key from liquidation_imported_files f join liquidation_operations o using(liquidation_id)');
 for(const cmd of ["set local test.actor=''","set local test.allowed='false'","update liquidations set frozen_at=now()","update liquidation_operations set referencia='Equipo Ficticio'"]){
   await db.exec('begin;'+cmd+';'+event);
   assert.equal(await val('select count(*) from liquidations'),1);await db.exec('rollback');
 }
 await db.exec(`begin;update liquidation_operations set policy_snapshot='{"decision_precio":{"ambito":"venta_v1","pagamos":""}}' where external_id='F-1';`+event);
 assert.equal(await val('select count(*) from liquidation_incidents'),3);await db.exec('rollback');
 await db.exec(`begin;
 update liquidation_operations set policy_snapshot=jsonb_build_object('decision_precio',jsonb_build_object('ambito','venta_v1','pagamos',500)) where external_id='F-2';
 update liquidation_operations set policy_snapshot=jsonb_build_object('pagamos_fuente_manual',jsonb_build_object('pagamos',400)) where external_id='F-3';
 update liquidation_operations set operation_at='2025-10-01' where external_id='D-1';
 ${event}`);
 assert.equal(await val("select count(*) from liquidation_operations o where (coalesce((public.aliados_contexto_precio_krediya(o.id)->>'pagamos_aplicado')::numeric,0)<=0) is distinct from exists(select from liquidation_incidents i where i.operation_id=o.id and i.tipo='krediya_regla_precio_ausente')"),0);
 await db.exec('rollback');
 assert.equal(await val("select count(*) from pg_trigger where tgname='zz_separar_comercios_krediya'"),1);
 for(const tieneTarifa of [true,false]){
   await db.exec("begin;update liquidation_operations set reconocida=false,origen_codigo=null"+(tieneTarifa?",referencia='Equipo Ficticio'":"")+" where external_id='F-3';insert into liquidation_incidents(liquidation_id,operation_id,tipo,bloquea_aprobacion) select liquidation_id,id,'comercio_no_reconocido',true from liquidation_operations where not reconocida;"+event);
   assert.equal(await val("select count(*) from liquidation_incidents where tipo='krediya_regla_precio_ausente'"),tieneTarifa?1:2);
   assert.equal(await val("select count(*) from liquidation_operations o join liquidations l on l.id=o.liquidation_id where o.external_id='F-3' and l.idempotency_key=o.id and l.id<>'"+lot+"'"),1);
   assert.equal(await val("select count(*) from liquidation_operations o join liquidation_incidents i on i.operation_id=o.id and i.liquidation_id=o.liquidation_id where o.external_id='F-3' and i.tipo='krediya_regla_precio_ausente'"),tieneTarifa?0:1);
   assert.equal(await val("select count(distinct liquidation_id) from liquidation_operations"),3);
   assert.equal(await val("select count(distinct principal) from cobros_private.lotes_archivo"),1);
   await db.exec('rollback');
 }
 await db.exec("begin;update liquidation_operations set referencia='Sin tarifa';"+event);
 assert.equal(await val('select count(*) from liquidation_incidents'),15);
 assert.equal(await val('select count(distinct liquidation_id) from liquidation_operations'),15);
 await db.exec('rollback');
 await db.exec("begin;insert into liquidation_approvals(liquidation_id) select id from liquidations");
 await assert.rejects(db.exec(event),/gestión financiera/);await db.exec('rollback');
 await db.exec(`create function public.importador_demo() returns void language plpgsql security definer set search_path=public as $$begin ${event}; end$$;
 grant execute on function public.importador_demo() to authenticated;
 set role authenticated;select public.importador_demo();reset role;`);
 await assert.rejects(db.exec(event),/duplicate key/);
 await db.exec(event.replace("'import'","'reintento'"));
 assert.equal(await val('select count(*) from liquidation_incidents'),2);
 assert.equal(await val('select count(*) from payment_orders'),0);
 assert.equal(await val('select count(distinct file_id) from liquidation_source_rows'),1);
 assert.equal(await val('select count(*) from liquidation_operations join liquidation_source_rows using(liquidation_id,source_key)'),15);
 assert.equal(await val('select count(distinct f.liquidation_id) from liquidation_source_rows r join liquidation_imported_files f on r.file_id=f.id join liquidations l on l.id=r.liquidation_id join liquidations origen on origen.id=f.liquidation_id and origen.plataforma=l.plataforma and origen.fecha_corte=l.fecha_corte'),1);
 assert.equal(await val("select count(*) from audit_log where accion='krediya_separacion_automatica'"),2);
 assert.equal(await val("select count(distinct principal) from cobros_private.lotes_archivo"),1);
 assert.equal(await val("select count(distinct lote) from cobros_private.lotes_archivo"),3);
 const calc=id=>db.query('select krediya_private.calcular_y_enviar_aprobacion($1)',[id]);
 await calc(lot);
 assert.equal(await val('select count(*) from liquidation_calculations'),13);
 const snapshot=()=>val("select jsonb_agg(to_jsonb(p) order by p.id) from payment_orders p where liquidation_id='"+lot+"'");
 const original=await snapshot();assert.ok(original.length);
 await db.exec("update liquidations set estado='aprobada',approved_at=now(),frozen_at=now() where id='"+lot+"'");
 await assert.rejects(calc(lot));
 let n=13;
 for(const child of (await db.query('select liquidation_id,operation_id from liquidation_incidents')).rows){
  await assert.rejects(calc(child.liquidation_id),/Falta PAGAMOS/);
  await db.query("select public.aliados_resolver_precio_krediya($1,'editar_operacion',1000000,700000,'Ensayo local')",[child.operation_id]);
  await calc(child.liquidation_id);await calc(child.liquidation_id);
  assert.deepEqual(await snapshot(),original);
  assert.equal(await val('select count(*) from liquidation_calculations'),++n);
  assert.equal(await val('select count(distinct operation_id) from liquidation_calculations'),n);
  assert.equal(await val("select count(*) from liquidation_incidents where estado='abierta' and tipo='krediya_regla_precio_ausente'"),15-n);
  assert.equal(await val("select count(*) from (select operation_id from payment_items where concepto='pago_aliado' group by 1 having count(*)>1) x"),0);
 }
 }finally{await db.close()}
});
