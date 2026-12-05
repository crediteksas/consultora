import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {PGlite} from '@electric-sql/pglite';
const root=new URL('../../',import.meta.url);
const old=await readFile(new URL('supabase/migrations/20261110180316_registro_retenciones_proveedor.sql',root),'utf8');
const migration=await readFile(new URL('supabase/migrations/20261124164506_proveedores_retencion_automatica.sql',root),'utf8');
const actor='10000000-0000-0000-0000-000000000001';
const key=n=>`20000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
async function fixture(){
 const db=await PGlite.create();
 await db.exec(await readFile(new URL('tests/fixtures/supabase-compat/retenciones-automaticas/baseline.sql',root),'utf8'));
 await db.exec(old);
 const ids=(await db.query('select id,nombre from proveedores')).rows;
 const p=ids.find(x=>x.nombre==='COMUNICARIBE').id;
 const legacy=(await db.query("insert into facturas_proveedor(proveedor_id,numero,fecha,total,saldo) values($1,'HISTORICA-FICTICIA',current_date-10,1190,1190) returning id",[p])).rows[0].id;
 const legacyPaid=(await db.query("insert into facturas_proveedor(proveedor_id,numero,fecha,total,saldo) values($1,'PAGO-FICTICIO',current_date-10,1190,1190) returning id",[p])).rows[0].id;
 await db.exec(migration);
 return {db,ids,p,legacy,legacyPaid};
}

test('mínimo UVT deja factura e IVA intactos, aplica en el límite y evita duplicar el asiento',async()=>{
 const {db,p}=await fixture();try{
  const context={};
  vm.runInNewContext(await readFile(new URL('creditek/erp/compra-retencion-automatica.js',root),'utf8'),context);
  const {calcularDesdeIVA}=context.CreditekRetencionAutomatica;
  await db.exec(await readFile(new URL('supabase/migrations/20261204220500_retefuente_compras_minimo_uvt.sql',root),'utf8'));
  const registrar=async (n,fecha,base,total)=>(await db.query(
   'select public.registrar_compra_proveedor_automatica($1,$2,$3,\'credito\',$3,null,$4,null,null,$5,\'[]\',$6) r',
   [p,String(n),fecha,JSON.stringify([{cantidad:1,costo_unitario:total}]),key(n),base])).rows[0].r;
  const vigencias=(await db.query('select desde::text,hasta::text,minimo from vigencias_retefuente_compras()')).rows;
  const casos=[
   {n:87,fecha:'2025-01-01',base:600000,total:714000,minimo:1345000,retenido:0},
   {n:88,fecha:'2025-06-01',base:498000,total:592620,minimo:498000,retenido:12450},
   {n:91,fecha:'2026-11-26',base:200000,total:238000,minimo:524000,retenido:0},
   {n:92,fecha:'2026-07-01',base:524000,total:623560,minimo:524000,retenido:13100},
   {n:93,fecha:'2026-06-30',base:524000,total:623560,minimo:1414000,retenido:0},
   {n:94,fecha:'2026-11-25',base:523999.99,total:623559.99,minimo:524000,retenido:0}
  ];
  for(const {n,fecha,base,total,minimo,retenido} of casos){
   const vista=calcularDesdeIVA({total,iva:Number((total-base).toFixed(2)),fecha,vigencias});
   assert.equal(vista.minimo,minimo);
   assert.equal(vista.valor,retenido);
   const result=await registrar(n,fecha,base,total);
   assert.equal(result.retefuente_automatica,retenido);
   const {rows:[factura]}=await db.query('select total,saldo,retencion_automatica_snapshot as fiscal from facturas_proveedor where id=$1',[result.factura_id]);
   assert.equal(Number(factura.total),total);
   assert.equal(Number(factura.saldo),total-retenido);
   assert.equal(factura.fiscal.iva,Number((total-base).toFixed(2)));
   assert.equal(factura.fiscal.minimo,minimo);
   assert.equal((await registrar(n,fecha,base,total)).reutilizado,true);
  }
  const baja=(await db.query("select id from facturas_proveedor where numero='91'")).rows[0].id;
  await assert.rejects(db.query("select registrar_retencion_factura_proveedor($1,'ReteFuente',200000,2.5,5000,'2026-11-26','Ficticio')",[baja]),/inferior al mínimo/);
  assert.equal((await db.query('select count(*) n from retenciones_factura_proveedor')).rows[0].n,2);
  await assert.rejects(registrar(95,'2027-01-01',524000,623560),/No hay un mínimo/);
  assert.throws(()=>calcularDesdeIVA({total:623560,iva:99560,fecha:'2027-01-01'}),/No hay un mínimo/);
  await db.exec("insert into kora_private.retefuente_compras_vigencias(desde,hasta,uvt,unidades,fuente) values('2027-01-01','2028-01-01',61000,10,'Prueba ficticia')");
  const nuevas=(await db.query('select desde::text,hasta::text,minimo from vigencias_retefuente_compras()')).rows;
  assert.equal(calcularDesdeIVA({total:700000,iva:90000,fecha:'2027-01-01',vigencias:nuevas}).valor,15250);
  assert.equal(Number((await db.query("select kora_private.minimo_retefuente_compras(date '2027-01-01') minimo")).rows[0].minimo),610000);
 }finally{await db.close();}
});

test('guarda IVA de compras nuevas con y sin perfil automático, incluso IVA cero',async()=>{
 const {db,p,ids,legacy}=await fixture();try{
  for(const file of ['20261204220500_retefuente_compras_minimo_uvt.sql','20261204222000_iva_factura_compra.sql']){
   await db.exec(await readFile(new URL('supabase/migrations/'+file,root),'utf8'));
  }
  const sinPerfil=ids.find(row=>row.nombre==='OTRO FICTICIO').id;
  const registrar=async (id,n,iva)=>(await db.query(
   "select public.registrar_compra_proveedor_con_iva($1,$2,'2026-11-26','credito','2026-12-26',null,$3,'compras/prueba.pdf',null,$4,'[]',$5) r",
   [id,'FICTICIA-'+n,JSON.stringify([{cantidad:1,costo_unitario:800000}]),key(n),iva])).rows[0].r;
  const con=await registrar(p,100,127731.09);
  const sin=await registrar(sinPerfil,101,127731.09);
  const cero=await registrar(sinPerfil,102,0);
  assert.equal(con.iva_facturado,127731.09);
  assert.equal(sin.iva_facturado,127731.09);
  assert.equal(cero.iva_facturado,0);
  assert.equal(con.total_retenido,16806.72);
  assert.equal(sin.total_retenido,0);
  assert.equal((await registrar(sinPerfil,101,127731.09)).reutilizado,true);
  await assert.rejects(registrar(sinPerfil,101,0),/otros datos fiscales/);
  await assert.rejects(registrar(sinPerfil,103,null),/Confirma el IVA/);
  await assert.rejects(registrar(sinPerfil,103,800000),/Confirma el IVA/);
  assert.equal((await db.query('select iva_facturado from facturas_proveedor where id=$1',[legacy])).rows[0].iva_facturado,null);
  await db.exec("set test.central='no'");
  await assert.rejects(registrar(sinPerfil,104,0),{code:'42501'});
 }finally{await db.close();}
});

const archivo = nombre => readFile(new URL('supabase/migrations/'+nombre,root),'utf8');
test('recepción B2B y remisión definitiva: mercancía, despacho, saldos, reintento y acceso',async()=>{
 const {db,p,legacy}=await fixture();
 try {
  // Dependencias de la migración original de órdenes. Sólo datos ficticios.
  await db.exec(`create table public.origenes(codigo text primary key);
    create table public.productos(id uuid primary key);
    create table public.remisiones(id uuid primary key default gen_random_uuid(), tienda_codigo text, estado text, nota text, creada_por uuid);
    create table public.remision_items(remision_id uuid,producto_id uuid,cantidad int,precio_remision numeric,factura_proveedor_id uuid);
    alter table perfiles add column tienda_codigo text;`);
  const b2b=await archivo('20260903195442_flujo_pedidos_compras_b2b_kora.sql');
  await db.exec(b2b.slice(0,b2b.indexOf('alter table public.pedidos_b2b enable row level security'))+'commit;');
  for(const file of ['20261204220500_retefuente_compras_minimo_uvt.sql','20261204222000_iva_factura_compra.sql','20261205031145_documento_proveedor_recepcion_b2b.sql'])await db.exec(await archivo(file));
  await db.exec("insert into origenes values('TIENDA-FICTICIA');insert into productos values('"+key(400)+"')");
  const orden=async()=>{
   const o=(await db.query("insert into ordenes_compra(proveedor_id,estado) values($1,'enviada') returning id",[p])).rows[0].id;
   const linea=(await db.query("insert into orden_compra_items(orden_id,producto_id,tienda_destino,cantidad_ordenada,costo_cotizado,precio_tienda_cotizado) values($1,$2,'TIENDA-FICTICIA',1,623560,700000) returning id",[o,key(400)])).rows[0].id;
   return {id:o,items:[{orden_item_id:linea,cantidad_recibida:1,costo_facturado:623560,precio_tienda_final:700000}]};
  };
  const recibir=async(o,doc,id,iva,items=o.items)=>(await db.query("select recibir_orden_b2b_documento($1,$2,'2026-11-27',$3,$4,null,'compras/prueba.pdf',$5,null,$6,$7,$8) r",
   [o.id,'FICTICIO-'+id,doc==='factura'?'credito':null,doc==='factura'?'2026-12-26':null,JSON.stringify(items),key(id),doc,iva])).rows[0].r;
  const [o1,o2]=[await orden(),await orden()];
  await assert.rejects(recibir(o1,'factura',411,null),/IVA/);
  await assert.rejects(recibir(o1,'factura',411,99560,[]),/líneas/);
  const invoice=await recibir(o1,'factura',411,99560);
  assert.equal(invoice.total_retenido,13100);
  const rem=await recibir(o2,'remision',412,null);
  assert.equal(rem.total,623560);
  assert.equal((await recibir(o2,'remision',412,null)).reutilizado,true);
  await assert.rejects(recibir(o2,'factura',413,99560),/ya fue recibida/);
  const d=(await db.query('select origen_registro,valor_remision_definitiva,total,saldo,iva_facturado from facturas_proveedor where id=$1',[rem.factura_id])).rows[0];
  assert.deepEqual(d,{origen_registro:'remision_definitiva',valor_remision_definitiva:'623560.00',total:'0.00',saldo:'0.00',iva_facturado:null});
  assert.equal((await db.query('select saldo from facturas_proveedor where id=$1',[invoice.factura_id])).rows[0].saldo,'610460.00');
  assert.equal((await db.query("select count(*) n from remisiones where estado='borrador'")).rows[0].n,2);
  assert.equal((await db.query('select sum(cantidad) n from remision_items where factura_proveedor_id=$1',[rem.factura_id])).rows[0].n,1);
  assert.equal((await db.query('select count(*) n from inventario_prueba')).rows[0].n,2);
  for(const table of ['movimientos_tesoreria_central','pagos_prueba']) assert.equal((await db.query('select count(*) n from '+table)).rows[0].n,0);
  await assert.rejects(db.query("select registrar_retencion_factura_proveedor($1,'ReteFuente',100,2.5,2.5,'2026-11-27','Ficticio')",[rem.factura_id]),/compra válida/);
  assert.deepEqual((await db.query('select total,saldo,iva_facturado from facturas_proveedor where id=$1',[legacy])).rows[0],{total:'1190.00',saldo:'1190.00',iva_facturado:null});
  await db.exec("set test.central='no'");
  await assert.rejects(recibir(o2,'remision',412,null),/Solo/);
  const directa=()=>db.query("select registrar_remision_proveedor_definitiva($1,'REM-DIRECTA','2026-11-27',$2,'compras/prueba.pdf',null,$3) r",[p,JSON.stringify([{cantidad:1,costo_unitario:1000}]),key(420)]);
  await assert.rejects(directa(),{code:'42501'});await db.exec("set test.central='yes'");
  const directaId=(await directa()).rows[0].r.factura_id;
  assert.equal((await directa()).rows[0].r.factura_id,directaId);
  assert.equal((await db.query('select count(*) n from inventario_prueba')).rows[0].n,3);
  await db.exec('set role anon');await assert.rejects(directa(),{code:'42501'});
 }finally{await db.close();}
});
