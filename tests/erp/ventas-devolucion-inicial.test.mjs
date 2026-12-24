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
const delta=await read('supabase/migrations/20261224194500_anulacion_credito_devolucion_inicial.sql');
const patchCash='do $ajuste$'+(await read('supabase/migrations/20261218175729_brilla_ventas.sql')).split('do $ajuste$').at(-1);
const legacy=await read('tests/erp/fixtures/devolucion-inicial-caja.sql');
const closeSql=await read('supabase/migrations/20261105180752_caja_arqueo_redondeo_pesos.sql');
const retention=await read('supabase/migrations/20261121165939_retail_anulacion_inicial_retenida_auditada.sql');
const rpc='select public.anular_credito_con_devolucion($1,$2,$3,$4,$5,$6,$7) r';
const argsFor=amount=>[sale,id(20),200000,amount,reason,true,auditor];
const call=async(db,...args)=>(await rows(db,rpc,args))[0].r;
async function owner(db,q,args=[]){await db.exec('reset role');try{return args.length?await rows(db,q,args):(await db.exec(q)).at(-1)?.rows;}finally{await db.exec('set role authenticated');}}
async function cash(db,offset){return (await owner(db,`select public.caja_calcular_interno('FICTICIA',(now() at time zone 'America/Bogota')::date+${offset}) r`))[0].r;}
async function snapshot(db){return (await owner(db,`select jsonb_build_object(
 'expected',(select jsonb_agg(to_jsonb(x)) from public.cobros_expected x),
 'addi',(select jsonb_agg(to_jsonb(x)) from public.addi_liquidaciones x),
 'recibos',(select jsonb_agg(to_jsonb(x)) from kora_private.anulaciones_inicial x),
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
async function fixture({closed=true,todayClosed=false,serialized=false,sameDay=false,engine=null,cashSale=false,prior=false}={}){
 const db=engine || await PGlite.create();
 await db.exec(baseline);
 await db.exec(`set timezone='America/Bogota'; create role service_role;
   create table public.venta_devoluciones(venta_id uuid);
   alter table public.perfiles add column tienda_codigo text;
   create table public.stock_cantidad(producto_id uuid,tienda_codigo text,cantidad integer,costo_promedio numeric,updated_at timestamptz,primary key(producto_id,tienda_codigo));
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
     values('${sale}',7,'FICTICIA','${id(3)}','${cashSale?'contado':'credito'}',400000,current_date-${sameDay?0:2},now()-interval '${sameDay?'1 hour':'2 days'}');
   insert into public.creditos(id,venta_id,financiera,cuota_inicial,valor_esperado_financiera) values('${id(20)}','${sale}','payjoy',200000,200000);
   insert into public.venta_items values('${item}','${sale}','${product}',${serialized?`'${unit}'`:'null'},1,400000,12000);
   insert into public.stock_cantidad values('${product}','FICTICIA',5,12000,now());
   insert into public.unidades values('${unit}','IMEI-FICTICIO','vendido','${product}','FICTICIA',12000);
   insert into public.productos values('${product}','${serialized?'serializado':'cantidad'}');
   insert into public.movimientos(tipo,tienda_codigo,producto_id,unidad_id,cantidad,costo,precio,referencia_tipo,referencia_id)
     values('venta','FICTICIA','${product}',${serialized?`'${unit}'`:'null'},1,12000,400000,'venta','${sale}');
   insert into public.cuenta_corriente(tienda_codigo,tipo,monto) values('FICTICIA','cargo',1000);
   insert into public.caja_ciclo_config values(true,current_date-10);
   grant usage on schema public,auth to authenticated,anon,service_role;
 `);
 if(cashSale) await db.exec("delete from public.creditos");
 if(closed) await db.exec(`insert into public.caja_diaria(tienda_codigo,fecha,estado,apertura,efectivo_esperado,efectivo_contado)
   values('FICTICIA',current_date-2,'cerrada',0,200000,200000),('FICTICIA',current_date-1,'cerrada',200000,200000,200000);
   insert into public.caja_cortes values('FICTICIA',current_date-2,'validada',200000),('FICTICIA',current_date-1,'validada',200000);`);
 if(todayClosed) await db.exec(`insert into public.caja_diaria(tienda_codigo,fecha,estado,apertura,efectivo_esperado,efectivo_contado) values('FICTICIA',current_date,'cerrada',200000,200000,200000); insert into public.caja_cortes values('FICTICIA',current_date,'validada',200000);`);
 await db.exec(retention);await db.exec(functions);await db.exec(dependencies);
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
 await db.exec(migration);await db.exec(legacy);await db.exec(patchCash);await db.exec(closeSql);
 if(prior)await db.exec(`set request.jwt.claim.sub='${auditor}'; select public.anular_venta_administrativa('${sale}','${reason}',false);`);
 await db.exec(delta);
 await db.exec(`set request.jwt.claim.sub='${auditor}'; set role authenticated;`);
 return db;
}

import vm from 'node:vm';
const html=await readFile(new URL('../../creditek/erp/ventas.html',import.meta.url),'utf8');
const domain=await readFile(new URL('../../creditek/erp/caja-libro-domain.js',import.meta.url),'utf8');
const source=html.slice(html.indexOf('function abrirAjusteVenta()'),html.indexOf('// La base de datos controla'));
function pantalla(rpc){
 const elements=new Map();
 const get=id=>{if(!elements.has(id)){const classes=new Set();elements.set(id,{value:'',checked:false,disabled:false,hidden:false,textContent:'',style:{},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x)}});}return elements.get(id);};
 let refresh=0;const banners=[],calls=[];
 const c=vm.createContext({document:{getElementById:get},detalleVentaActiva:{id:sale,nota:'Nota original',tipo:'credito',consecutivo:7},detalleCreditoActivo:{id:id(20),financiera:'payjoy',cuota_inicial:200000,estado_conciliacion:'pendiente'},currentUser:{id:auditor},puedeAjustarVentas:()=>true,confirm:()=>true,fmtCOP:n=>String(n),mostrarBanner:t=>banners.push(t),cargarVentas:async()=>{refresh++;},sb:{auth:{getSession:async()=>({data:{session:{user:{id:auditor}}}})},rpc:async(...a)=>{calls.push(a);return rpc(...a);}}});
 vm.runInContext(source,c);c.abrirAjusteVenta();get('ajusteTipo').value='anulacion';get('ajusteMotivo').value='Producto ficticio devuelto en buen estado';get('ajusteDevolucionConfirmada').checked=true;c.actualizarCamposAjuste();
 return {c,get,calls,banners,refresh:()=>refresh};
}
const ctx=vm.createContext({});vm.runInContext(domain,ctx);
const libro=cuadre=>ctx.CreditekCajaLibro.construir({cuadre});
for(const closed of [true,false]) for(const serialized of [true,false]) for(const amount of [0,80000,200000]){
 test('Crédito de prueba, arqueo '+closed+', serie '+serialized+', devolución '+amount,async()=>{
  const db=await fixture({closed,serialized});
  try{
   const before=await snapshot(db),today=await cash(db,0);
   const f=pantalla(async(name,p)=>{
    assert.equal(name,'anular_credito_con_devolucion');
    return {data:await call(db,p.p_venta_id,p.p_credito_id,p.p_inicial_esperada,p.p_devolver,p.p_motivo,p.p_articulos_recibidos,p.p_actor)};
   });
   f.get('ajusteMotivo').value=reason;
   f.get(amount===0?'inicialCero':amount===200000?'inicialTotal':'inicialParcial').checked=true;
   if(amount===80000) f.get('valorParcial').value='80000';
   await f.c.aplicarAjusteVenta();
   assert.equal(f.refresh(),1,f.get('ajusteVentaErr').textContent);
   const after=await snapshot(db),origin=await cash(db,-2),end=await cash(db,0);
   assert.equal(origin.iniciales,200000);assert.equal(origin.neto,200000);assert.equal(origin.saldo_por_cobrar,0);
   assert.equal(end.esperado,today.esperado-amount);assert.equal(end.neto,-amount||0);
   assert.equal(end.anulaciones_ventas,amount);assert.equal(end.anulaciones_libro.length,amount?1:0);
   assert.equal(libro(origin).cuadra,true);assert.equal(libro(end).cuadra,true);
   assert.equal(libro(origin).entradas,200000);assert.equal(libro(end).salidas,amount);
   for(const key of ['cortes','diaria','cartera','creditos','items']) assert.deepEqual(after[key],before[key],key);
   assert.equal(after.ventas[0].anulada,true);assert.equal(after.movimientos.length,2);
   if(serialized) assert.equal(after.unidades[0].estado,'disponible');else assert.equal(after.stock[0].cantidad,6);
   assert.equal(after.recibos.length,1);assert.equal(after.recibos[0].autorizado_por,auditor);
   assert.equal(after.auditoria.length,1);
   for(const r of [after.ajustes[0].valores_nuevos,after.auditoria[0].detalle]){
    assert.equal(r.inicial_recibida,200000);assert.equal(r.reembolso_autorizado,amount);assert.equal(r.sin_devolver,200000-amount);
   }
   assert.equal((await call(db,...argsFor(amount))).ya_aplicado,true);
   await assert.rejects(call(db,...argsFor(amount?0:1)),/diferentes/);
   await db.exec("set request.jwt.claim.sub='"+actor+"'");
   await assert.rejects(call(db,...argsFor(amount).slice(0,-1),actor),/diferentes/);
   assert.deepEqual(await snapshot(db),after);
  }finally{await db.close()}
 });
}
test('Día de venta abierto, libro con entrada y salida separadas',async()=>{
 const db=await fixture({closed:false,sameDay:true});
 try{
  await call(db,...argsFor(80000));
  const day=libro(await cash(db,0));
  assert.equal(day.cuadra,true);assert.equal(day.saldo,120000);assert.deepEqual(Array.from(day.filas,r=>r.importe),[200000,-80000]);
 }finally{await db.close()}
});
test('Rechaza datos incompletos, clientes antiguos y permisos insuficientes',async()=>{
 const db=await fixture();
 try{
  const before=await snapshot(db);
  for(const [key,val] of [[0,id(99)],[1,id(99)],[2,null],[2,200001],[3,null],[3,-1],[3,1.5],[3,200001],[3,'NaN'],[3,'Infinity'],[4,'corto'],[5,false],[5,null],[6,actor]]){
   const errors=[/Venta no encontrada/,/inicial cambió/,val===null?/valor entero/:/inicial cambió/,/valor entero/,/motivo/,/artículos/,/sesión/];
   const args=argsFor(0);args[key]=val;await assert.rejects(call(db,...args),errors[key]);
  }
  for(const suffix of ['',',false',',true']) await assert.rejects(rows(db,'select public.anular_venta_administrativa($1,$2'+suffix+')',[sale,reason]),/elige cuánto/);
  await assert.rejects(rows(db,'select * from kora_private.anulaciones_inicial'),/permission/);
  for(const user of [id(3),id(4)]){
   await db.exec("set request.jwt.claim.sub='"+user+"'");
   await assert.rejects(call(db,...argsFor(0).slice(0,-1),user),/Solo Gerencia/);
  }
  assert.deepEqual(await snapshot(db),before);
 }finally{await db.close()}
});
test('Protege vínculos, retenciones, apertura, medio y reversiones de inventario',async()=>{
 const db=await fixture({closed:false});
 try{
  for(const [sql,error] of [
   ["insert into caja_cortes(tienda_codigo,fecha,estado) values('FICTICIA',current_date,'observada')",/diferencia o gastos pendientes/],
   ["insert into caja_diaria(tienda_codigo,fecha,estado) values('FICTICIA',current_date,'cerrada')",/caja de hoy está cerrada/],
   ["update creditos set estado_conciliacion='conciliado'",/conciliación/],
   ["update creditos set valor_real_financiera=0",/conciliación/],
   ["insert into liquidation_operations(id,credito_id) select gen_random_uuid(),id from creditos",/liquidación/],
   ["insert into credit_portfolio_obligations select id from creditos",/cartera/],
   ["insert into importacion_detalle select id from creditos",/importación/],
   ["insert into periodos values('FICTICIA',current_date-2,current_date-2)",/período cerrado/],
   ["insert into periodos values('FICTICIA',current_date,current_date)",/período cerrado/],
   ["insert into venta_devoluciones select id from ventas",/anterior/],
   ["insert into ecredit_private.ecredit_liquidaciones select id from ventas",/eCredit/],
   ["update creditos set financiera='addi',medio_pago_complementario='efectivo';insert into cobros_expected values(gen_random_uuid(),'activo');insert into addi_liquidaciones select gen_random_uuid(),ventas.id,'aprobada',cobros_expected.id,now() from ventas,cobros_expected",/Addi/],
   ["update creditos set financiera='brilla',medio_pago_complementario='transferencia'",/efectivo/],
   ["update creditos set financiera='addi'",/efectivo/],
   ["update creditos set medio_pago_complementario='tarjeta'",/efectivo/],
   ["insert into movimientos(reverso_de) select id from movimientos",/reversión/],
   ["insert into movimientos(tipo,tienda_codigo,producto_id,cantidad,referencia_tipo,referencia_id) select tipo,tienda_codigo,producto_id,cantidad,referencia_tipo,referencia_id from movimientos",/única/],
   ["create or replace function public.caja_pendiente_interno(text) returns date language sql as $$select current_date-1$$",/CAJA_PENDIENTE/],
   ["create function public.fallar() returns trigger language plpgsql as $$begin raise exception 'Fallo simulado';end;$$;create trigger fallo before insert on audit_log for each row execute function fallar()",/Fallo simulado/]
  ]){
   await db.exec('begin; reset role; '+sql+'; set role authenticated;');
   const before=await snapshot(db);await db.exec('savepoint intento');
   await assert.rejects(call(db,...argsFor(80000)),error);
   await db.exec('rollback to intento');assert.deepEqual(await snapshot(db),before);
   await db.exec('rollback');
  }
 }finally{await db.close()}
});
test('Cierre de hoy validado rechaza incluso cero',async()=>{
 const db=await fixture({todayClosed:true});
 try{const before=await snapshot(db);await assert.rejects(call(db,...argsFor(0)),/arqueo validado/);assert.deepEqual(await snapshot(db),before)}finally{await db.close()}
});
test('La misma migración mantiene la devolución de contado',async()=>{
 const db=await fixture({cashSale:true});
 try{
  const before=await cash(db,0);
  await assert.rejects(rows(db,'select public.anular_venta_administrativa($1,$2,false)',[sale,reason]),/reembolso total/);
  await rows(db,'select public.anular_venta_administrativa($1,$2,true)',[sale,reason]);
  assert.equal((await cash(db,0)).esperado,before.esperado-400000);
 }finally{await db.close()}
});
test('Sin elegir o parcial inválida, cambio de sesión o cancelación no envían nada',async()=>{
 const f=pantalla(()=>{throw Error('RPC inesperada')});
 await f.c.aplicarAjusteVenta();
 f.get('inicialParcial').checked=true;
 for(const n of ['',' ','-1','0','1.0','1e3','80.000','200000','200001']){
  f.get('valorParcial').value=n;await f.c.aplicarAjusteVenta();assert.match(f.get('ajusteVentaErr').textContent,/entero mayor/);
 }
 f.get('valorParcial').value='80000';f.c.confirm=()=>false;await f.c.aplicarAjusteVenta();
 f.c.confirm=()=>true;f.c.sb.auth.getSession=async()=>({data:{session:{user:{id:actor}}}});await f.c.aplicarAjusteVenta();
 assert.equal(f.calls.length,0);assert.match(f.get('ajusteVentaErr').textContent,/sesión cambió o venció/);
 f.c.currentUser.id=actor;await f.c.aplicarAjusteVenta();
 assert.match(f.get('ajusteVentaErr').textContent,/sesión o la venta cambió/);assert.equal(f.calls.length,0);
});
test('Crédito sin inicial requiere cero explícito y no agrega filas al libro',async()=>{
 const db=await fixture({closed:false});
 try{
  await owner(db,'update creditos set cuota_inicial=0');
  const args=argsFor(0);args[2]=0;
  const result=await call(db,...args);
  assert.equal(result.ajuste_caja,0);
  for(const day of [-2,0])assert.equal((await cash(db,day)).anulaciones_libro.length,0);
 }finally{await db.close()}
});
test('Al perder la respuesta no se repite la salida y el recibo advierte del reintento',async()=>{
 const db=await fixture();
 try{
  let n=0;
  const f=pantalla(async(_name,p)=>{
   const data=await call(db,p.p_venta_id,p.p_credito_id,p.p_inicial_esperada,p.p_devolver,p.p_motivo,p.p_articulos_recibidos,p.p_actor);
   if(!n++)throw Error('Pérdida de conexión ficticia');
   return {data};
  });
  f.get('inicialTotal').checked=true;await f.c.aplicarAjusteVenta();
  const after=await snapshot(db);
  await f.c.aplicarAjusteVenta();assert.deepEqual(await snapshot(db),after);
  assert.deepEqual(f.calls[0],f.calls[1]);assert.match(f.banners[0],/No repitas/);
 }finally{await db.close()}
});
test('Reintento de un crédito ya anulado antes de instalar no escribe ni reembolsa',async()=>{
 const db=await fixture({closed:false,prior:true});
 try{
  const before=await snapshot(db);
  const retry=(await rows(db,'select public.anular_venta_administrativa($1,$2) r',[sale,reason]))[0].r;
  assert.equal(retry.ya_aplicado,true);
  await assert.rejects(call(db,...argsFor(80000)),/anterior/);
  assert.deepEqual(await snapshot(db),before);
 }finally{await db.close()}
});
test('La compensación por IMEI se reserva al flujo privado, que sigue funcionando sin sumar dos veces',async()=>{
 const db=await fixture({serialized:true});
 try{
  await owner(db,`insert into kora_incidents values('${id(60)}','INC-FICTICIA');
    insert into liquidation_operations values('${id(61)}','${id(62)}','payjoy','IMEI-FICTICIO','FICTICIA',null);
    insert into retail_b2b_compensations values('${id(63)}','${id(61)}','${id(62)}','FICTICIA','payjoy','IMEI-FICTICIO',600,200000,now(),null,now());
    insert into cuenta_corriente(tienda_codigo,tipo,monto,referencia_tipo,referencia_id)
      values('FICTICIA','abono',600,'compensacion_liquidacion_retail','${id(63)}');`);
  await assert.rejects(call(db,...argsFor(0)),/IMEI/);
  const prior=await cash(db,0);
  const res=await owner(db,'select kora_private.rectificar_credito_retail_con_inicial_retenida($1,$2,$3,$4,$5,$6,600,200000) r',[id(64),id(60),sale,id(63),actor,reason]);
  assert.equal(res[0].r.inicial_retenida_caja,200000);
  assert.equal((await cash(db,0)).esperado,prior.esperado);assert.equal((await cash(db,-2)).iniciales,200000);
  await assert.rejects(call(db,...argsFor(0)),/anterior/);
 }finally{await db.close()}
});
test('Addi en efectivo pendiente de revisión, sin cobro, mantiene el trigger de anulación',async()=>{
 const db=await fixture();
 try{
  await owner(db,"update creditos set financiera='addi',medio_pago_complementario='efectivo'; insert into addi_liquidaciones select gen_random_uuid(),id,'pendiente_revision',null,now() from ventas");
  await call(db,...argsFor(80000));
  assert.equal((await snapshot(db)).addi[0].estado,'anulada');
  assert.equal((await cash(db,0)).esperado,120000);
 }finally{await db.close()}
});
test('Cuadre heredado, arqueo real posterior y arrastre del siguiente día',async()=>{
 const db=await fixture();
 try{
  await call(db,...argsFor(80000));
  for(const [offset,expected] of [[-2,200000],[0,120000]]){
   const result=await rows(db,"select obtener_cuadre_caja('FICTICIA',current_date+$1::int) r",[offset]);
   assert.equal(result[0].r.esperado,expected);
  }
  const closed=await rows(db,"select validar_arqueo_caja('FICTICIA',current_date,120000,gen_random_uuid()) r");
  assert.equal(closed[0].r.estado,'validada');assert.equal(closed[0].r.diferencia,0);
  assert.equal((await cash(db,1)).esperado,120000);
 }finally{await db.close()}
});

test('Si se desactiva la tienda, el mismo operador recupera el recibo sin repetir el reembolso',async()=>{
 const db=await fixture();
 try{
  const applied=await call(db,...argsFor(80000));
  await owner(db,"update origenes set activo=false where codigo='FICTICIA'");
  const before=await snapshot(db);
  const result=await call(db,...argsFor(80000));
  assert.equal(result.ya_aplicado,true);assert.equal(result.ajuste_id,applied.ajuste_id);
  assert.deepEqual(await snapshot(db),before);
 }finally{await db.close()}
});
