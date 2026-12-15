import test from 'node:test';
import assert from 'node:assert/strict';
import {model,migrate} from '../../scripts/supabase-compat/remisiones-deuda.mjs';
import {readFileSync} from 'node:fs';

for(const scenario of ['upgrade','rebuild']) test('Remisión con deuda · '+scenario,async()=>{
 const db=await model(scenario);
 try {
  const one=async sql=>(await db.query(sql)).rows[0];
  if(scenario==='upgrade'){
   await assert.rejects(migrate(db),/Revisar cambios/);
   await db.exec('rollback');
  }
  await migrate(db,scenario==='upgrade');
  if(scenario==='upgrade'){
   assert.deepEqual(await one("select total,saldo from facturas_proveedor where numero='REM'"),{total:'0.00',saldo:'500.00'});
   assert.equal((await one("select count(*) n from facturas_proveedor where numero='ANT' and saldo=0")).n,1);
   assert.equal((await one('select count(*) n from inventario_prueba')).n,0);
  }
  const {id}=await one("select proveedor_id id from proveedores_retencion_automatica where activo limit 1");
  const create=()=>db.query("select registrar_remision_proveedor_definitiva($1,'DIRECTA',current_date,$2,'compras/prueba.pdf',null,$3) r",[id,JSON.stringify([{cantidad:1,costo_unitario:1000}]),'20000000-0000-0000-0000-000000000420']);
  const rem=(await create()).rows[0].r;
  assert.equal((await create()).rows[0].r.factura_id,rem.factura_id);
  assert.deepEqual(await one("select total,saldo,iva_facturado from facturas_proveedor where numero='DIRECTA'"),{total:'0.00',saldo:scenario==='upgrade'?'700.00':'1000.00',iva_facturado:null});
  await assert.rejects(db.query("select registrar_retencion_factura_proveedor($1,'ReteFuente',100,2.5,2.5,current_date,'Prueba')",[rem.factura_id]),/compra válida/);
  for(const table of ['pagos_proveedor','pagos_prueba','movimientos_tesoreria_central','retenciones_factura_proveedor'])assert.equal((await one('select count(*) n from '+table)).n,0);
  assert.equal((await one('select count(*) n from inventario_prueba')).n,1);
  await db.exec("set role authenticated");
  await assert.rejects(db.query('select kora_private.compensar_remision($1)',[rem.factura_id]),{code:'42501'});
 }finally{await db.close()}
});
test('Deuda visible y remisiones fuera del informe fiscal',()=>{
 const ui=readFileSync('creditek/erp/proveedores.html','utf8');
 assert.ok(!ui.includes('neq.remision_definitiva'));
 assert.match(ui,/facturasInformeImpuestos = .*remision_definitiva/);
 assert.ok(ui.includes('Ver detalle y abonar'));
});

test('Recepción B2B con anticipo superior a la compra y reintento',async()=>{
 const db=await model('rebuild');
 const key=n=>'20000000-0000-0000-0000-'+String(n).padStart(12,'0');
 try {
  await migrate(db);
  const p=(await db.query('select proveedor_id from proveedores_retencion_automatica where activo limit 1')).rows[0].proveedor_id;
  await db.query("insert into facturas_proveedor(proveedor_id,numero,fecha,total,saldo,origen_registro) values($1,'ANT',current_date,0,-700000,'anticipo_proveedor')",[p]);
  await db.exec("insert into origenes values('TIENDA-FICTICIA');insert into productos values('"+key(400)+"')");
  const orden=async()=>{
   const o=(await db.query("insert into ordenes_compra(proveedor_id,estado) values($1,'enviada') returning id",[p])).rows[0].id;
   const linea=(await db.query("insert into orden_compra_items(orden_id,producto_id,tienda_destino,cantidad_ordenada,costo_cotizado,precio_tienda_cotizado) values($1,$2,'TIENDA-FICTICIA',1,623560,700000) returning id",[o,key(400)])).rows[0].id;
   return {id:o,items:[{orden_item_id:linea,cantidad_recibida:1,costo_facturado:623560,precio_tienda_final:700000}]};
  };
  const recibir=async(o,doc,id,iva,items=o.items)=>(await db.query("select recibir_orden_b2b_documento($1,$2,'2026-11-27',$3,$4,null,'compras/prueba.pdf',$5,null,$6,$7,$8) r",
   [o.id,'FICTICIO-'+id,doc==='factura'?'credito':null,doc==='factura'?'2026-12-26':null,JSON.stringify(items),key(id),doc,iva])).rows[0].r;
  const o=await orden();
  await recibir(o,'remision',412,null);
  assert.equal((await recibir(o,'remision',412,null)).reutilizado,true);
  const rows=(await db.query("select saldo from facturas_proveedor where proveedor_id=$1 order by saldo",[p])).rows;
  assert.deepEqual(rows,[{saldo:'-76440.00'},{saldo:'0.00'}]);
  for(const tab of ['inventario_prueba','remision_items'])assert.equal((await db.query('select count(*) n from '+tab)).rows[0].n,1);
 }finally{await db.close()}
});
