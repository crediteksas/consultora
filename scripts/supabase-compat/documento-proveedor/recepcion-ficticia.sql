-- Ejecutar exclusivamente en una copia local sin datos del esquema productivo.
-- La transacción se revierte incluso cuando todas las verificaciones pasan.
begin;
set local request.jwt.claim.sub='90000000-0000-4000-8000-000000000001';
insert into auth.users(id) values(auth.uid());
insert into public.perfiles(id,nombre,rol) values(auth.uid(),'Auditoría ficticia','auditoria');
insert into public.origenes(codigo,nombre,tipo) values ('CENTRAL','Bodega ficticia','central'),('TEST-01','Tienda ficticia','propia');
insert into public.categorias_producto(codigo,nombre) values ('TEST','Prueba');
insert into public.productos(id,codigo,nombre,categoria,tipo) values
 ('90000000-0000-4000-8000-000000000002','TEST-001','Artículo ficticio','TEST','cantidad'),
 ('90000000-0000-4000-8000-000000000003','TEST-002','Equipo ficticio','TEST','serializado');
insert into public.proveedores(id,nombre) values ('90000000-0000-4000-8000-000000000004','Proveedor ficticio');
create function pg_temp.fallo_final() returns trigger language plpgsql as $$
begin if current_setting('test.rechazar_linea',true)='si' then raise exception 'fallo tardío de prueba'; end if;return new;end $$;
create trigger prueba_fallo_tardio before insert on public.remision_items for each row execute function pg_temp.fallo_final();
do $$
declare
  proveedor constant uuid := '90000000-0000-4000-8000-000000000004';
  producto constant uuid := '90000000-0000-4000-8000-000000000002';
  serie constant uuid := '90000000-0000-4000-8000-000000000003';
  clave uuid := gen_random_uuid(); op jsonb; doc uuid; orden uuid; linea uuid; articulos jsonb;
begin
  insert into public.proveedores_retencion_automatica(proveedor_id,tarifa_porcentaje,activo)
  values(proveedor,2.5,true);
  set local role authenticated;
  op := public.registrar_remision_proveedor_definitiva(proveedor,'REM-1',date '2026-12-04',
    jsonb_build_array(jsonb_build_object('producto_id',producto,'cantidad',2,'costo_unitario',100,'precio_remision',130),
    jsonb_build_object('producto_id',serie,'cantidad',1,'costo_unitario',300,'precio_remision',350)),
    'compras/prueba.pdf',null,clave);
  reset role;
  doc:=(op->>'factura_id')::uuid;
  assert exists(select from public.facturas_proveedor where id=doc and saldo=0 and total=0 and valor_remision_definitiva=500 and tipo_compra is null and iva_facturado is null);
  assert exists(select from public.stock_cantidad where producto_id=producto and cantidad=2);
  assert exists(select from public.unidades where producto_id=serie and factura_proveedor_id=doc);
  assert (select count(*) from public.movimientos where referencia_id=doc::text)=2;
  assert exists(select from public.stock_cantidad_lotes where factura_proveedor_id=doc);
  assert exists(select from public.audit_log where registro_id=doc::text and accion='REMISION_PROVEEDOR_DEFINITIVA');
  insert into public.ordenes_compra(proveedor_id,estado) values(proveedor,'enviada') returning id into orden;
  insert into public.orden_compra_items(orden_id,producto_id,tienda_destino,cantidad_ordenada,costo_cotizado,precio_tienda_cotizado)
    values(orden,producto,'TEST-01',1,200,240) returning id into linea;
  articulos:=jsonb_build_array(jsonb_build_object('orden_item_id',linea,'cantidad_recibida',1,'costo_facturado',200,'precio_tienda_final',240));
  clave:=gen_random_uuid();
  perform set_config('test.rechazar_linea','si',true);
  begin
    perform public.recibir_orden_b2b_documento(orden,'REM-2',date '2026-12-04',null,null,null,'compras/prueba2.pdf',articulos,null,clave,'remision',null);
    raise exception 'Se esperaba que fallara la línea';
  exception when raise_exception then if sqlerrm<>'fallo tardío de prueba' then raise;end if;end;
  assert exists(select from public.ordenes_compra where id=orden and estado='enviada');
  assert (select cantidad from public.stock_cantidad where producto_id=producto)=2;
  assert not exists(select from public.facturas_proveedor where numero='REM-2');
  assert not exists(select from public.remisiones where orden_compra_id=orden);
  perform set_config('test.rechazar_linea','no',true);
  op:=public.recibir_orden_b2b_documento(orden,'REM-2',date '2026-12-04',null,null,null,'compras/prueba2.pdf',articulos,null,clave,'remision',null);
  doc:=(op->>'factura_id')::uuid;
  assert exists(select from public.facturas_proveedor where id=doc and total=0 and saldo=0 and valor_remision_definitiva=200);
  assert exists(select from public.remisiones r join public.remision_items ri on ri.remision_id=r.id where r.estado='borrador' and ri.factura_proveedor_id=doc);
  op:=public.recibir_orden_b2b_documento(orden,'REM-2',date '2026-12-04',null,null,null,'compras/prueba2.pdf',articulos,null,clave,'remision',null);
  assert (op->>'reutilizado')::boolean and (select cantidad from public.stock_cantidad where producto_id=producto)=3;
  assert not exists(select from public.retenciones_factura_proveedor);
  assert not exists(select from public.movimientos_tesoreria_central);
  assert (select coalesce(sum(saldo),0) from public.facturas_proveedor where proveedor_id=proveedor)=0;
  insert into public.ordenes_compra(proveedor_id,estado) values(proveedor,'enviada') returning id into orden;
  insert into public.orden_compra_items(orden_id,producto_id,tienda_destino,cantidad_ordenada,costo_cotizado,precio_tienda_cotizado)
    values(orden,producto,'TEST-01',1,623560,750000) returning id into linea;
  articulos:=jsonb_build_array(jsonb_build_object('orden_item_id',linea,'cantidad_recibida',1,'costo_facturado',623560,'precio_tienda_final',750000));
  set local role authenticated;
  op:=public.recibir_orden_b2b_documento(orden,'FAC-1',date '2026-12-04','credito',date '2026-12-31',null,'compras/prueba3.pdf',articulos,null,gen_random_uuid(),'factura',99560);
  reset role;
  doc:=(op->>'factura_id')::uuid;
  assert exists(select from public.facturas_proveedor where id=doc and total=623560 and saldo=610460 and iva_facturado=99560);
  assert exists(select from public.retenciones_factura_proveedor where factura_id=doc and base=524000 and valor=13100);
  assert (select sum(saldo) from public.facturas_proveedor where proveedor_id=proveedor)=610460;
end $$;
set constraints all immediate;
rollback;
