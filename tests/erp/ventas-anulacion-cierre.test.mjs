import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const read=p=>readFile(new URL(`../../${p}`,import.meta.url),'utf8');
const baseline=await read('tests/erp/fixtures/retencion-inicial-baseline.sql');
const functions=await read('tests/erp/fixtures/anulacion-cierre-funciones-previas.sql');
const dependencies=await read('tests/erp/fixtures/anulacion-cierre-dependencias.sql');
const migration=await read('supabase/migrations/20261204220053_ventas_anulacion_auditada_tras_arqueo.sql');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor=id(1), auditor=id(2), sale=id(10), item=id(11), product=id(12), unit=id(13);
const reason='Producto ficticio devuelto en buen estado; cambio autorizado';
const rows=async(db,q,args=[])=>(await db.query(q,args)).rows;
const call=async(db,s=sale)=>(await rows(db,'select public.anular_venta_administrativa($1,$2,true) r',[s,reason]))[0].r;
async function owner(db,q,args=[]){await db.exec('reset role');try{return args.length?await rows(db,q,args):(await db.exec(q)).at(-1)?.rows;}finally{await db.exec('set role authenticated');}}
async function cash(db,offset){return (await owner(db,`select public.caja_calcular_interno('FICTICIA',(now() at time zone 'America/Bogota')::date+${offset}) r`))[0].r;}
async function snapshot(db){return (await owner(db,`select jsonb_build_object(
 'ventas',(select jsonb_agg(to_jsonb(x) order by id) from public.ventas x),
 'items',(select jsonb_agg(to_jsonb(x) order by id) from public.venta_items x),
 'creditos',(select jsonb_agg(to_jsonb(x) order by id) from public.creditos x),
 'stock',(select jsonb_agg(to_jsonb(x) order by producto_id) from public.stock_cantidad x),
 'unidades',(select jsonb_agg(to_jsonb(x) order by id) from public.unidades x),
 'movimientos',(select jsonb_agg(to_jsonb(x) order by id) from public.movimientos x),
 'diaria',(select jsonb_agg(to_jsonb(x) order by fecha) from public.caja_diaria x),
 'cortes',(select jsonb_agg(to_jsonb(x) order by fecha) from public.caja_cortes x),
 'ajustes',(select jsonb_agg(to_jsonb(x) order by id) from public.venta_ajustes_administrativos x),
 'auditoria',(select jsonb_agg(to_jsonb(x) order by id) from public.audit_log x),
 'cartera',(select jsonb_agg(to_jsonb(x) order by id) from public.cuenta_corriente x)) r`))[0].r;}
async function fixture({closed=true,todayClosed=false,serialized=false,apply=true}={}){
 const db=await PGlite.create();
 await db.exec(baseline);
 await db.exec(`set timezone='America/Bogota'; create role service_role;
   alter table public.perfiles add column tienda_codigo text;
   create table public.stock_cantidad(producto_id uuid,tienda_codigo text,cantidad integer,costo_promedio numeric,updated_at timestamptz,primary key(producto_id,tienda_codigo));
   create table kora_private.ventas_iniciales_retenidas(venta_id uuid,tienda_codigo text,monto numeric);
   create function kora_private.anulacion_con_inicial_retenida_permitida(text,text,jsonb,jsonb) returns boolean language sql as $$select false$$;
   create function public.es_central() returns boolean language sql stable security definer set search_path='' as $$select coalesce((select activo and rol in ('gerencia','auditoria') from public.perfiles where id=auth.uid()),false)$$;
   create schema cobros_private; create schema ecredit_private;
   create table public.addi_liquidaciones(id uuid,venta_id uuid,estado text,cobro_expected_id uuid,updated_at timestamptz);
   create table public.cobros_expected(id uuid,estado text); create table public.cobros_allocations(expected_id uuid,estado text);
   create table ecredit_private.ecredit_liquidaciones(venta_id uuid);
   create table public.productos(id uuid,tipo text);
   create table public.stock_cantidad_lotes(movimiento_entrada_id bigint unique,producto_id uuid,tienda_codigo text,factura_proveedor_id uuid,cantidad int,costo_unitario numeric,precio_tienda numeric,created_at timestamptz,updated_at timestamptz);
   insert into public.origenes values('FICTICIA','propia',true),('OTRA','propia',true);
   insert into public.perfiles(id,nombre,rol,activo,tienda_codigo) values
     ('${actor}','Gerencia ficticia','gerencia',true,null),('${auditor}','Auditoría ficticia','auditoria',true,null),
     ('${id(3)}','Tienda ficticia','admin_tienda',true,'FICTICIA'),('${id(4)}','Inactivo ficticio','gerencia',false,null);
   insert into public.ventas(id,consecutivo,tienda_codigo,vendedor,tipo,total,fecha,created_at)
     values('${sale}',7,'FICTICIA','${id(3)}','contado',20000,current_date-2,now()-interval '2 days');
   insert into public.venta_items values('${item}','${sale}','${product}',${serialized?`'${unit}'`:'null'},1,20000,12000);
   insert into public.stock_cantidad values('${product}','FICTICIA',5,12000,now());
   insert into public.unidades values('${unit}','IMEI-FICTICIO','vendido','${product}','FICTICIA',12000);
   insert into public.productos values('${product}','${serialized?'serializado':'cantidad'}');
   insert into public.movimientos(tipo,tienda_codigo,producto_id,unidad_id,cantidad,costo,precio,referencia_tipo,referencia_id)
     values('venta','FICTICIA','${product}',${serialized?`'${unit}'`:'null'},1,12000,20000,'venta','${sale}');
   insert into public.cuenta_corriente(tienda_codigo,tipo,monto) values('FICTICIA','cargo',1000);
   insert into public.caja_ciclo_config values(true,current_date-10);
   grant usage on schema public,auth to authenticated,anon,service_role;
 `);
 if(closed) await db.exec(`insert into public.caja_diaria(tienda_codigo,fecha,estado,apertura,efectivo_esperado,efectivo_contado)
   values('FICTICIA',current_date-2,'cerrada',0,20000,20000),('FICTICIA',current_date-1,'cerrada',20000,20000,20000);
   insert into public.caja_cortes values('FICTICIA',current_date-2,'validada',20000),('FICTICIA',current_date-1,'validada',20000);`);
 if(todayClosed) await db.exec(`insert into public.caja_diaria(tienda_codigo,fecha,estado,apertura,efectivo_esperado,efectivo_contado) values('FICTICIA',current_date,'cerrada',20000,20000,20000); insert into public.caja_cortes values('FICTICIA',current_date,'validada',20000);`);
 await db.exec(functions);await db.exec(dependencies);
 await db.exec(`create trigger cobros_anular_venta_addi after update of anulada on public.ventas for each row execute function cobros_private.anular_venta_addi();
   create trigger ecredit_proteger_venta before update of anulada,total on public.ventas for each row execute function ecredit_private.ecredit_proteger_venta();
   create trigger stock_costo before update of cantidad,costo_promedio on public.stock_cantidad for each row execute function public.ponderar_costo_entrada_accesorio();
   create trigger lotes after insert on public.movimientos for each row execute function public.registrar_lote_cantidad_desde_movimiento();
   revoke all on function public.anular_venta_administrativa(uuid,text) from public,anon,service_role;
   grant execute on function public.anular_venta_administrativa(uuid,text) to authenticated;
   revoke all on function public.caja_componentes_rango(text,date,date),public.caja_calcular_interno(text,date),public.caja_guardar_movimiento() from public,anon,authenticated,service_role;
   revoke all on function public.calcular_efectivo_esperado_tienda(text,date) from public,anon,service_role;
   grant execute on function public.calcular_efectivo_esperado_tienda(text,date) to authenticated;
 `);
 if(apply) await db.exec(migration);
 await db.exec(`set request.jwt.claim.sub='${actor}'; set role authenticated;`);
 return db;
}

test('reproduce bloqueo; anula una vez, conserva cierres y devuelve la unidad sin tocar reemplazos',async()=>{
 const db=await fixture({apply:false});try{
  const before=await snapshot(db);await assert.rejects(db.query('select public.anular_venta_administrativa($1,$2)',[sale,reason]),/arqueo validado/);assert.deepEqual(await snapshot(db),before);
  await owner(db,migration);
  const old=await cash(db,-2),previous=await cash(db,-1),today=await cash(db,0);
  const r=await call(db);assert.equal(r.ok,true);assert.equal(r.ya_aplicado,false);assert.equal(r.ajuste_caja,-20000);
  const after=await snapshot(db);assert.equal(after.ventas[0].anulada,true);assert.equal(after.stock[0].cantidad,6);
  for(const key of ['diaria','cortes','creditos','cartera','items','unidades'])assert.deepEqual(after[key],before[key]);
  assert.deepEqual(after.movimientos[0],before.movimientos[0]);assert.equal(after.movimientos.length,2);assert.equal(after.movimientos[1].reverso_de,before.movimientos[0].id);
  assert.equal(after.ajustes.length,1);assert.equal(after.auditoria.length,1);
  assert.equal((await cash(db,-2)).esperado,old.esperado);assert.equal((await cash(db,-1)).esperado,previous.esperado);
  assert.equal((await cash(db,0)).esperado,today.esperado-20000);assert.equal((await cash(db,1)).esperado,0);
  assert.equal((await cash(db,-2)).anulaciones_libro[0].clase,'cobro_original');assert.equal((await cash(db,0)).anulaciones_libro[0].clase,'anulacion');
  const retry=await call(db);assert.equal(retry.ya_aplicado,true);assert.equal(retry.ajuste_id,r.ajuste_id);assert.deepEqual(await snapshot(db),after);
 }finally{await db.close();}
});
test('si hoy también está cerrado, conserva ese cierre y el siguiente arrastre descuenta solo una vez',async()=>{
 const db=await fixture({todayClosed:true});try{
  const before=await snapshot(db);await call(db);assert.equal((await cash(db,0)).esperado,0);assert.equal((await cash(db,1)).esperado,0);
  const after=await snapshot(db);assert.deepEqual(after.diaria,before.diaria);assert.deepEqual(after.cortes,before.cortes);
  const tomorrow=await cash(db,1);
  await owner(db,`insert into public.caja_diaria(tienda_codigo,fecha,estado,apertura,efectivo_esperado,efectivo_contado,arrastre_movimientos_incorporado) values('FICTICIA',current_date+1,'cerrada',$1,$2,$2,$3)`,[tomorrow.apertura,tomorrow.esperado,tomorrow.arrastre_movimientos_total]);
  assert.equal((await cash(db,2)).esperado,0);assert.equal((await cash(db,2)).ajuste_arrastre_movimientos,0);
 }finally{await db.close();}
});
test('inventario serializado se devuelve a la misma tienda; ninguna otra unidad cambia',async()=>{
 const db=await fixture({serialized:true});try{const before=await snapshot(db);await call(db);const after=await snapshot(db);
  assert.equal(after.unidades[0].estado,'disponible');assert.equal(after.unidades[0].tienda_actual,'FICTICIA');assert.deepEqual(after.stock,before.stock);
 }finally{await db.close();}
});
test('perfiles inactivos, ausentes y tienda no anulan; Auditoría conserva su permiso',async()=>{
 const db=await fixture();try{const before=await snapshot(db);
  for(const uid of ['',id(3),id(4),id(99)]){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);await assert.rejects(call(db),/Solo Gerencia o Auditoría/);assert.deepEqual(await snapshot(db),before);}
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[auditor]);assert.equal((await call(db)).ok,true);
 }finally{await db.close();}
});
test('un fallo final revierte juntos stock, venta, contramovimiento, caja y auditoría',async()=>{
 const db=await fixture();try{const before=await snapshot(db);
  await owner(db,"create function public.fallo_final() returns trigger language plpgsql as $$begin raise exception 'Fallo final ficticio'; end$$; create trigger fallo_final before insert on public.audit_log for each row execute function public.fallo_final()");
  await assert.rejects(call(db),/Fallo final ficticio/);assert.deepEqual(await snapshot(db),before);
  assert.equal((await owner(db,'select count(*)::int n from kora_private.venta_anulaciones_auditadas'))[0].n,0);
 }finally{await db.close();}
});
test('prohíbe editar el cierre, usar settings para saltar la guardia y escribir el permiso privado',async()=>{
 const db=await fixture();try{
  for(const role of ['authenticated','anon','service_role']){
   await db.exec('reset role; set role '+role);
   await assert.rejects(db.exec('select * from kora_private.venta_anulaciones_auditadas'),/permission denied/);
   await assert.rejects(db.exec('insert into kora_private.venta_anulaciones_auditadas default values'),/permission denied/);
  }
  await db.exec('reset role; set role authenticated');const before=await snapshot(db);
  await owner(db,"set app.ajuste_venta_autorizado='1'; set app.venta_anulacion='1'");
  for(const q of ["update public.ventas set anulada=true", "update public.ventas set total=total+1", "update public.ventas set fecha=current_date"]){await assert.rejects(owner(db,q),/arqueo validado/);assert.deepEqual(await snapshot(db),before);}
  await call(db);await assert.rejects(owner(db,'update public.ventas set total=total+1'),/arqueo validado/);
 }finally{await db.close();}
});
test('rechaza crédito cerrado, período contable y devolución parcial sin efectos',async()=>{
 for(const [change,error] of [
  ["set app.ajuste_venta_autorizado='1'; alter table public.ventas disable trigger caja_ciclo_ventas; update public.ventas set tipo='credito'; alter table public.ventas enable trigger caja_ciclo_ventas",/crédito tiene arqueo/],
  ["insert into public.periodos values('FICTICIA',current_date-3,current_date)",/período cerrado/],
  ["set app.ajuste_venta_autorizado='1'; update public.ventas set efectivo_devuelto_registrado=1",/devolución parcial/]
 ]){const db=await fixture();try{await owner(db,change);const before=await snapshot(db);await assert.rejects(call(db),error);assert.deepEqual(await snapshot(db),before);}finally{await db.close();}}
});
test('venta sin arqueo conserva anulación original e idempotencia sin ajuste adicional',async()=>{
 const db=await fixture({closed:false});try{const r=await call(db);assert.equal(r.preserva_arqueo,false);assert.equal((await cash(db,-2)).esperado,0);assert.equal((await cash(db,0)).anulaciones_ventas,0);assert.equal((await call(db)).ya_aplicado,true);}finally{await db.close();}
});
test('protege inventario ya devuelto, salida ausente o unidad que cambió de tienda',async()=>{
 for(const [change,error] of [
  ["insert into public.movimientos(tipo,tienda_codigo,producto_id,cantidad,reverso_de) select 'ajuste_entrada',tienda_codigo,producto_id,1,id from public.movimientos",/ya tiene una reversión/],
  ["insert into public.movimientos(tipo,tienda_codigo,producto_id,unidad_id,cantidad,referencia_tipo,referencia_id) select tipo,tienda_codigo,producto_id,unidad_id,cantidad,referencia_tipo,referencia_id from public.movimientos",/no es única/],
  ["update public.unidades set tienda_actual='OTRA'",/unidad ya cambió/]
 ]){const db=await fixture({serialized:true});try{await owner(db,change);const before=await snapshot(db);await assert.rejects(call(db),error);assert.deepEqual(await snapshot(db),before);}finally{await db.close();}}
});
test('la guardia eCredit y los abonos Addi siguen bloqueando y revierten el reingreso',async()=>{
 for(const kind of ['ecredit','addi']){const db=await fixture();try{
  if(kind==='ecredit')await owner(db,'insert into ecredit_private.ecredit_liquidaciones values($1)',[sale]);
  else await owner(db,`insert into public.addi_liquidaciones values('${id(60)}','${sale}','pendiente','${id(61)}',now()); insert into public.cobros_allocations values('${id(61)}','activo')`);
  const before=await snapshot(db);await assert.rejects(call(db),/eCredit ya fue liquidada|Addi tiene un abono/);assert.deepEqual(await snapshot(db),before);
 }finally{await db.close();}}
});
test('preflight rechaza fuente cambiada y revierte la instalación completa',async()=>{
 const db=await fixture({apply:false});try{
  await owner(db,"create or replace function public.caja_guardar_movimiento() returns trigger language plpgsql as $$begin return new; end$$");
  await db.exec('reset role');
  await assert.rejects(db.exec('begin; '+migration+' commit;'),/funciones de ventas o caja cambiaron/);
  await db.exec('rollback; set role authenticated');
  assert.equal((await owner(db,"select to_regclass('kora_private.venta_anulaciones_auditadas') r"))[0].r,null);
 }finally{await db.close();}
});

test('R2 conserva días abiertos con líneas repetidas o sin kardex previo',async()=>{
 for(const kind of ['duplicate','missing']){const db=await fixture({closed:false});try{
  if(kind==='duplicate')await owner(db,`insert into public.venta_items select '${id(15)}',venta_id,producto_id,unidad_id,cantidad,precio_venta,costo_congelado from public.venta_items;
   insert into public.movimientos(tipo,tienda_codigo,producto_id,cantidad,costo,precio,referencia_tipo,referencia_id) select tipo,tienda_codigo,producto_id,cantidad,costo,precio,referencia_tipo,referencia_id from public.movimientos;`);
  else await owner(db,"alter table public.movimientos disable trigger kardex_inmutable;delete from public.movimientos;alter table public.movimientos enable trigger kardex_inmutable;");
  const result=await call(db);assert.equal(result.ok,true);assert.equal(result.preserva_arqueo,false);
  assert.equal((await snapshot(db)).stock[0].cantidad,kind==='duplicate'?7:6);
  assert.equal((await call(db)).ya_aplicado,true);
 }finally{await db.close();}}
});

test('R3 exige autorización financiera para el día cerrado y la conserva en el recibo privado',async()=>{
 const db=await fixture();try{const before=await snapshot(db);
 for(const suffix of ['',',false',',null'])await assert.rejects(db.query(`select public.anular_venta_administrativa($1,$2${suffix})`,[sale,reason]),/autoriza el reembolso/);
 assert.deepEqual(await snapshot(db),before);await call(db);
 const [receipt]=await owner(db,'select devolucion_total_autorizada,reembolso_autorizado,autorizado_por from kora_private.venta_anulaciones_auditadas');
 assert.equal(receipt.devolucion_total_autorizada,true);assert.equal(Number(receipt.reembolso_autorizado),20000);assert.equal(receipt.autorizado_por,actor);
 }finally{await db.close();}
 const open=await fixture({closed:false});try{const r=await open.query('select public.anular_venta_administrativa($1,$2) r',[sale,reason]);assert.equal(r.rows[0].r.ok,true);}finally{await open.close();}
});

// ACL cases are wholly fictional, independent of any production catalog.
test('la firma nueva conserva exactamente ACL y opciones de concesión de la anterior',async()=>{
 for(const extra of ['', 'grant execute on function public.anular_venta_administrativa(uuid,text) to service_role;',
   'create role revisor_ficticio; grant execute on function public.anular_venta_administrativa(uuid,text) to revisor_ficticio with grant option;']){
  const db=await fixture({apply:false});try{
   if(extra)await owner(db,extra);
   const acl=oid=>`select a.grantor,a.grantee,a.privilege_type,a.is_grantable from pg_proc p,lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.anular_venta_administrativa(${oid})'::regprocedure order by a.grantee`;
   const before=await owner(db,acl('uuid,text'));await owner(db,migration);
   assert.deepEqual(await owner(db,acl('uuid,text')),before);
   assert.deepEqual(await owner(db,acl('uuid,text,boolean')),before);
   const denied=(await owner(db,"select has_function_privilege('anon','public.anular_venta_administrativa(uuid,text,boolean)','execute') allowed"))[0];assert.equal(denied.allowed,false);
  }finally{await db.close();}
 }
});
test('rechaza ACL anterior abierta y revierte la instalación completa',async()=>{
 const db=await fixture({apply:false});try{
  await owner(db,'grant execute on function public.anular_venta_administrativa(uuid,text) to public');
  await db.exec('reset role');
  await assert.rejects(db.exec('begin;'+migration+'commit;'),/ACL anterior requiere revisión/);
  await db.exec('rollback; reset role');
  assert.equal((await rows(db,"select to_regclass('kora_private.venta_anulaciones_auditadas') r"))[0].r,null);
  assert.equal((await rows(db,"select to_regprocedure('public.anular_venta_administrativa(uuid,text,boolean)') r"))[0].r,null);
 }finally{await db.close();}
});
test('la autorización completa queda en ambos registros de auditoría y el recibo impide inconsistencias',async()=>{
 const db=await fixture();try{
  await call(db);const after=await snapshot(db);
  for(const evidence of [after.ajustes[0].valores_nuevos,after.auditoria[0].detalle]){
   assert.equal(evidence.devolucion_total_autorizada,true);assert.equal(evidence.reembolso_autorizado,20000);
  }
  await assert.rejects(owner(db,'update kora_private.venta_anulaciones_auditadas set reembolso_autorizado=1'),/check constraint/);
 }finally{await db.close();}
});


test('la guardia instalada conserva todo el código anterior fuera de la excepción nueva',async()=>{
 const db=await fixture({apply:false});try{
  const definition=async()=> (await owner(db,"select pg_get_functiondef('public.caja_guardar_movimiento()'::regprocedure) d"))[0].d;
  const before=await definition();await owner(db,migration);const after=await definition();
  const start=after.indexOf('  -- Excepción de una sola venta exacta');
  const end=after.indexOf("  if tg_op='UPDATE' and tg_table_name='ventas' and",start);
  assert(start>=0&&end>start);assert.equal(after.slice(0,start)+after.slice(end),before);
 }finally{await db.close();}
});
test('el ajuste de saldo conserva su identidad autorizada y rechaza otro actor antes y después',async()=>{
 const db=await fixture({apply:false});try{
  const guardActor=functions.match(/auth\.uid\(\) is distinct from '([^']+)'::uuid/)[1];
  assert.notEqual(guardActor,actor);
  await owner(db,"insert into public.perfiles(id,nombre,rol,activo) values($1,'Responsable ficticio de ajuste','gerencia',true)",[guardActor]);
  await owner(db,"create trigger prueba_guardia_ajuste before insert on public.movimientos_caja_tienda for each row execute function public.caja_guardar_movimiento(); insert into public.saldo_ajustes_auditoria values('00000000-0000-4000-8000-000000000901','FICTICIA','pendiente',null,1100,1000)");
  const insert="insert into public.movimientos_caja_tienda(tienda_codigo,fecha,tipo,monto,creado_por,autorizado_por,idempotency_key) values('FICTICIA',current_date,'ajuste_auditoria_entrada',100,auth.uid(),auth.uid(),'00000000-0000-4000-8000-000000000901')";
  for(const installed of [false,true]){
   if(installed)await owner(db,migration);
   await db.query("select set_config('request.jwt.claim.sub',$1,false)",[guardActor]);
   await owner(db,"set app.saldo_ajuste_id='00000000-0000-4000-8000-000000000901';"+insert);
   await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);
   await assert.rejects(owner(db,insert),/ajuste auditado autorizado/);
  }
  assert.equal((await owner(db,'select count(*)::int n from public.movimientos_caja_tienda'))[0].n,2);
 }finally{await db.close();}
});
