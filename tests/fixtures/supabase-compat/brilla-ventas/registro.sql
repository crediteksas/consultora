CREATE OR REPLACE FUNCTION kora_private.contabilizar_venta_registrada(p_tienda_codigo text, p_tipo text, p_cliente_id uuid, p_items jsonb, p_credito jsonb, p_nota text DEFAULT NULL::text, p_vendedor uuid DEFAULT NULL::uuid, p_registro_id uuid DEFAULT NULL::uuid, p_numero bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rol text;
  v_venta_id uuid;
  v_consecutivo bigint;
  v_total numeric := 0;
  v_item jsonb;
  v_producto record;
  v_unidad record;
  v_stock record;
  v_costo numeric;
  v_cantidad int;
  v_precio numeric;
begin
  v_rol := rol_actual();
  if v_rol is null then
    raise exception 'Tu usuario no tiene un perfil asignado. Contacta al administrador.';
  end if;
  if not coalesce((es_central() or tienda_actual() = p_tienda_codigo),false) then
    raise exception 'No autorizado para vender en esta tienda';
  end if;
  if p_tipo not in ('contado','credito') then
    raise exception 'Tipo de venta inválido';
  end if;
  if p_tipo = 'credito' and p_cliente_id is null then
    raise exception 'La venta a crédito requiere cliente';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta debe tener al menos un producto';
  end if;

  insert into ventas (id, consecutivo, tienda_codigo, vendedor, tipo, cliente_id, total, anulada, nota)
  overriding system value values (p_registro_id, p_numero, p_tienda_codigo, p_vendedor, p_tipo, p_cliente_id, 0, false, p_nota)
  returning id, consecutivo into v_venta_id, v_consecutivo;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    select * into v_producto from productos where id = (v_item->>'producto_id')::uuid;
    if not found then raise exception 'Producto no encontrado'; end if;

    v_cantidad := coalesce((v_item->>'cantidad')::int, 1);
    v_precio := (v_item->>'precio_venta')::numeric;
    if v_precio is null or v_precio < 0 then
      raise exception 'Precio de venta inválido para "%"', v_producto.nombre;
    end if;

    if v_producto.tipo = 'serializado' then
      if v_item->>'unidad_id' is null then
        raise exception 'Falta el IMEI para "%"', v_producto.nombre;
      end if;
      select * into v_unidad from unidades where id = (v_item->>'unidad_id')::uuid for update;
      if not found then
        raise exception 'IMEI no registrado en inventario';
      end if;
      if v_unidad.producto_id <> v_producto.id then
        raise exception 'El IMEI ingresado no corresponde al producto "%"', v_producto.nombre;
      end if;
      if v_unidad.tienda_actual is distinct from p_tienda_codigo then
        raise exception 'Este equipo está en otra tienda (%)', coalesce(v_unidad.tienda_actual, 'sin asignar');
      end if;
      if v_unidad.estado <> 'disponible' then
        raise exception 'Este equipo ya no está disponible (estado: %)', v_unidad.estado;
      end if;

      v_costo := v_unidad.costo_remision;
      if v_costo is null or v_costo < 0 then
        raise exception 'El equipo "%" no tiene costo real trazable', v_producto.nombre;
      end if;

      insert into venta_items (venta_id, producto_id, unidad_id, cantidad, precio_venta, costo_congelado)
      values (v_venta_id, v_producto.id, v_unidad.id, 1, v_precio, v_costo);

      update unidades set estado = 'vendido' where id = v_unidad.id;

      insert into movimientos (tipo, tienda_codigo, producto_id, unidad_id, cantidad, costo, precio, referencia_tipo, referencia_id, usuario)
      values ('venta', p_tienda_codigo, v_producto.id, v_unidad.id, 1, v_costo, v_precio, 'venta', v_venta_id::text, auth.uid());

      v_total := v_total + v_precio;
    else
      select * into v_stock from stock_cantidad where producto_id = v_producto.id and tienda_codigo = p_tienda_codigo for update;
      if not found or v_stock.cantidad < v_cantidad then
        raise exception 'Stock insuficiente para "%": disponible %, solicitado %', v_producto.nombre, coalesce(v_stock.cantidad, 0), v_cantidad;
      end if;

      v_costo := v_stock.costo_promedio;
      if v_costo is null or v_costo < 0 then
        raise exception 'El producto "%" no tiene costo real trazable', v_producto.nombre;
      end if;

      insert into venta_items (venta_id, producto_id, unidad_id, cantidad, precio_venta, costo_congelado)
      values (v_venta_id, v_producto.id, null, v_cantidad, v_precio, v_costo);

      update stock_cantidad set cantidad = cantidad - v_cantidad, updated_at = now()
      where producto_id = v_producto.id and tienda_codigo = p_tienda_codigo;

      insert into movimientos (tipo, tienda_codigo, producto_id, cantidad, costo, precio, referencia_tipo, referencia_id, usuario)
      values ('venta', p_tienda_codigo, v_producto.id, v_cantidad, v_costo, v_precio, 'venta', v_venta_id::text, auth.uid());

      v_total := v_total + (v_precio * v_cantidad);
    end if;
  end loop;

  update ventas set total = v_total where id = v_venta_id;

  if p_tipo = 'credito' then
    if p_credito is null then
      raise exception 'Faltan los datos del crédito';
    end if;
    insert into creditos (venta_id, financiera, cuota_inicial, valor_esperado_financiera, plazo_meses, estado_conciliacion, medio_pago_complementario, referencia_pago_complementario)
    values (
      v_venta_id,
      p_credito->>'financiera',
      coalesce((p_credito->>'cuota_inicial')::numeric, 0),
      (p_credito->>'valor_esperado')::numeric,
      (p_credito->>'plazo_meses')::int,
      'pendiente',
      nullif(p_credito->>'medio_pago_complementario',''),
      nullif(p_credito->>'referencia_pago_complementario','')
    );
  end if;

  return jsonb_build_object('ok', true, 'venta_id', v_venta_id, 'consecutivo', v_consecutivo, 'total', v_total);
end;
$function$
;
CREATE OR REPLACE FUNCTION kora_private.fecha_venta_registrada()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_creado_en timestamptz;
begin
  select creado_en into v_creado_en from public.ventas_autorizaciones where id = new.id;
  if found then new.fecha := (v_creado_en at time zone 'America/Bogota')::date; end if;
  return new;
end;
$function$
;
CREATE OR REPLACE FUNCTION kora_private.inspeccionar_venta_excepcional(p_tienda text, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare i jsonb; p public.productos; u public.unidades; s public.stock_cantidad;
 precio numeric; cantidad numeric; costo numeric; detalle jsonb:='[]'; total numeric:=0; requiere boolean:=false;
begin
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then
   raise exception 'Agrega al menos un producto'; end if;
 for i in select value from jsonb_array_elements(p_items) order by value->>'producto_id',value->>'unidad_id' loop
   select * into p from public.productos where id=(i->>'producto_id')::uuid;
   if not found then raise exception 'Producto no encontrado'; end if;
   precio:=(i->>'precio_venta')::numeric; cantidad:=(i->>'cantidad')::numeric;
   if precio is null or precio<0 or precio::text in ('NaN','Infinity','-Infinity') then
     raise exception 'El precio debe ser cero o un valor positivo'; end if;
   if cantidad is null or cantidad<=0 or cantidad<>trunc(cantidad) or cantidad::text in ('NaN','Infinity','-Infinity') then
     raise exception 'La cantidad debe ser un entero positivo'; end if;
   if p.tipo='serializado' then
     if cantidad<>1 then raise exception 'Cada IMEI requiere cantidad 1'; end if;
     if (select count(*) from jsonb_array_elements(p_items) x where x->>'unidad_id'=i->>'unidad_id')>1 then
       raise exception 'El mismo IMEI está repetido'; end if;
     select * into u from public.unidades where id=(i->>'unidad_id')::uuid for update;
     if not found or u.producto_id is distinct from p.id or u.tienda_actual is distinct from p_tienda or u.estado is distinct from 'disponible' then
       raise exception 'El IMEI no está disponible en esta tienda'; end if;
     -- Retail paga el costo de remisión, no el costo interno de compra central.
     costo:=u.precio_tienda;
   else
     if nullif(i->>'unidad_id','') is not null then raise exception 'Un accesorio no lleva IMEI'; end if;
     select * into s from public.stock_cantidad where producto_id=p.id and tienda_codigo=p_tienda for update;
     if not found or s.cantidad < (select sum((x->>'cantidad')::numeric) from jsonb_array_elements(p_items) x where x->>'producto_id'=p.id::text) then
       raise exception 'Stock insuficiente para %',p.nombre; end if;
     costo:=s.costo_promedio;
   end if;
   if costo is null or costo<=0 or costo::text in ('NaN','Infinity','-Infinity') then
     raise exception 'Falta el costo de remisión de %',p.nombre; end if;
   requiere:=requiere or precio=0 or precio<costo;
   total:=total+precio*cantidad;
   detalle:=detalle||jsonb_build_array(jsonb_build_object('producto_id',p.id,'nombre',p.nombre,
     'unidad_id',i->>'unidad_id','imei',case when p.tipo='serializado' then u.imei else null end,
     'cantidad',cantidad,'precio_venta',precio,'costo_unitario',costo,'requiere_autorizacion',precio=0 or precio<costo));
 end loop;
 return jsonb_build_object('detalle',detalle,'total',total,'requiere_autorizacion',requiere);
end $function$
;
CREATE OR REPLACE FUNCTION kora_private.registrar_venta_autorizada_interno(p_tienda_codigo text, p_tipo text, p_cliente_id uuid, p_items jsonb, p_credito jsonb, p_nota text DEFAULT NULL::text, p_vendedor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rol text;
  v_venta_id uuid;
  v_consecutivo bigint;
  v_total numeric := 0;
  v_item jsonb;
  v_producto record;
  v_unidad record;
  v_stock record;
  v_costo numeric;
  v_cantidad int;
  v_precio numeric;
begin
  v_rol := rol_actual();
  if v_rol is null then
    raise exception 'Tu usuario no tiene un perfil asignado. Contacta al administrador.';
  end if;
  if not coalesce((es_central() or tienda_actual() = p_tienda_codigo),false) then
    raise exception 'No autorizado para vender en esta tienda';
  end if;
  if p_tipo not in ('contado','credito') then
    raise exception 'Tipo de venta inválido';
  end if;
  if p_tipo = 'credito' and p_cliente_id is null then
    raise exception 'La venta a crédito requiere cliente';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta debe tener al menos un producto';
  end if;

  insert into ventas (tienda_codigo, vendedor, tipo, cliente_id, total, anulada, nota)
  values (p_tienda_codigo, p_vendedor, p_tipo, p_cliente_id, 0, false, p_nota)
  returning id, consecutivo into v_venta_id, v_consecutivo;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    select * into v_producto from productos where id = (v_item->>'producto_id')::uuid;
    if not found then raise exception 'Producto no encontrado'; end if;

    v_cantidad := coalesce((v_item->>'cantidad')::int, 1);
    v_precio := (v_item->>'precio_venta')::numeric;
    if v_precio is null or v_precio < 0 then
      raise exception 'Precio de venta inválido para "%"', v_producto.nombre;
    end if;

    if v_producto.tipo = 'serializado' then
      if v_item->>'unidad_id' is null then
        raise exception 'Falta el IMEI para "%"', v_producto.nombre;
      end if;
      select * into v_unidad from unidades where id = (v_item->>'unidad_id')::uuid for update;
      if not found then
        raise exception 'IMEI no registrado en inventario';
      end if;
      if v_unidad.producto_id <> v_producto.id then
        raise exception 'El IMEI ingresado no corresponde al producto "%"', v_producto.nombre;
      end if;
      if v_unidad.tienda_actual is distinct from p_tienda_codigo then
        raise exception 'Este equipo está en otra tienda (%)', coalesce(v_unidad.tienda_actual, 'sin asignar');
      end if;
      if v_unidad.estado <> 'disponible' then
        raise exception 'Este equipo ya no está disponible (estado: %)', v_unidad.estado;
      end if;

      v_costo := v_unidad.costo_remision;
      if v_costo is null or v_costo < 0 then
        raise exception 'El equipo "%" no tiene costo real trazable', v_producto.nombre;
      end if;

      insert into venta_items (venta_id, producto_id, unidad_id, cantidad, precio_venta, costo_congelado)
      values (v_venta_id, v_producto.id, v_unidad.id, 1, v_precio, v_costo);

      update unidades set estado = 'vendido' where id = v_unidad.id;

      insert into movimientos (tipo, tienda_codigo, producto_id, unidad_id, cantidad, costo, precio, referencia_tipo, referencia_id, usuario)
      values ('venta', p_tienda_codigo, v_producto.id, v_unidad.id, 1, v_costo, v_precio, 'venta', v_venta_id::text, auth.uid());

      v_total := v_total + v_precio;
    else
      select * into v_stock from stock_cantidad where producto_id = v_producto.id and tienda_codigo = p_tienda_codigo for update;
      if not found or v_stock.cantidad < v_cantidad then
        raise exception 'Stock insuficiente para "%": disponible %, solicitado %', v_producto.nombre, coalesce(v_stock.cantidad, 0), v_cantidad;
      end if;

      v_costo := v_stock.costo_promedio;
      if v_costo is null or v_costo < 0 then
        raise exception 'El producto "%" no tiene costo real trazable', v_producto.nombre;
      end if;

      insert into venta_items (venta_id, producto_id, unidad_id, cantidad, precio_venta, costo_congelado)
      values (v_venta_id, v_producto.id, null, v_cantidad, v_precio, v_costo);

      update stock_cantidad set cantidad = cantidad - v_cantidad, updated_at = now()
      where producto_id = v_producto.id and tienda_codigo = p_tienda_codigo;

      insert into movimientos (tipo, tienda_codigo, producto_id, cantidad, costo, precio, referencia_tipo, referencia_id, usuario)
      values ('venta', p_tienda_codigo, v_producto.id, v_cantidad, v_costo, v_precio, 'venta', v_venta_id::text, auth.uid());

      v_total := v_total + (v_precio * v_cantidad);
    end if;
  end loop;

  update ventas set total = v_total where id = v_venta_id;

  if p_tipo = 'credito' then
    if p_credito is null then
      raise exception 'Faltan los datos del crédito';
    end if;
    insert into creditos (venta_id, financiera, cuota_inicial, valor_esperado_financiera, plazo_meses, estado_conciliacion, medio_pago_complementario, referencia_pago_complementario)
    values (
      v_venta_id,
      p_credito->>'financiera',
      coalesce((p_credito->>'cuota_inicial')::numeric, 0),
      (p_credito->>'valor_esperado')::numeric,
      (p_credito->>'plazo_meses')::int,
      'pendiente',
      nullif(p_credito->>'medio_pago_complementario',''),
      nullif(p_credito->>'referencia_pago_complementario','')
    );
  end if;

  return jsonb_build_object('ok', true, 'venta_id', v_venta_id, 'consecutivo', v_consecutivo, 'total', v_total);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.registrar_venta_con_autorizacion(p_solicitud_id uuid, p_tienda_codigo text, p_tipo text, p_cliente_id uuid, p_items jsonb, p_credito jsonb, p_nota text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.ventas_autorizaciones; revision jsonb; resultado jsonb;
begin
 if auth.uid() is null or public.rol_actual() is null or not coalesce(public.es_central() or public.tienda_actual()=p_tienda_codigo,false) then
   raise exception 'No autorizado para vender en esta tienda'; end if;
 if p_solicitud_id is null then raise exception 'Falta el identificador de la solicitud'; end if;
 if p_tipo is null or p_tipo not in ('contado','credito') then raise exception 'Tipo de venta inválido'; end if;
 if p_tipo='credito' and (p_cliente_id is null or p_credito is null) then raise exception 'Faltan los datos del cliente o crédito'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_solicitud_id::text,0));
 select * into r from public.ventas_autorizaciones where id=p_solicitud_id for update;
 if found then
   if r.creado_por<>auth.uid() or r.tienda_codigo<>p_tienda_codigo or r.tipo<>p_tipo
      or r.cliente_id is distinct from p_cliente_id or r.items is distinct from p_items
      or r.credito is distinct from p_credito or r.nota is distinct from p_nota then
     raise exception 'La solicitud ya existe con otros datos'; end if;
   return r.resultado;
 end if;
 revision:=kora_private.inspeccionar_venta_excepcional(p_tienda_codigo,p_items);
 if (revision->>'requiere_autorizacion')::boolean then
   resultado:=jsonb_build_object('ok',true,'estado','pendiente','solicitud_id',p_solicitud_id,
 'venta_id',p_solicitud_id,'total',revision->'total','consecutivo',nextval(pg_get_serial_sequence('public.ventas','consecutivo')::regclass));
 else
   resultado:=kora_private.registrar_venta_autorizada_interno(p_tienda_codigo,p_tipo,p_cliente_id,p_items,p_credito,p_nota,auth.uid())
     ||jsonb_build_object('estado','registrada','solicitud_id',p_solicitud_id);
 end if;
 resultado:=resultado||jsonb_build_object('registro_id',p_solicitud_id,'registrada',true,'contabilizada',resultado->>'estado'='registrada');
 insert into public.ventas_autorizaciones(id,tienda_codigo,creado_por,tipo,cliente_id,items,credito,nota,detalle,total,estado,resultado,consecutivo_venta)
 values(p_solicitud_id,p_tienda_codigo,auth.uid(),p_tipo,p_cliente_id,p_items,p_credito,p_nota,
   revision->'detalle',(revision->>'total')::numeric,resultado->>'estado',resultado,(resultado->>'consecutivo')::bigint);
 return resultado;
end $function$
;
CREATE OR REPLACE FUNCTION public.resolver_autorizacion_venta(p_id uuid, p_aprobar boolean, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
<<resolucion>>
declare r public.ventas_autorizaciones; revision jsonb; resultado jsonb;
begin
 if not public.puede_autorizar_venta_excepcional() then raise exception 'Solo Mayte u Óscar pueden autorizar este movimiento'; end if;
 if p_aprobar is null then raise exception 'Selecciona aprobar o rechazar'; end if;
 select * into r from public.ventas_autorizaciones where id=p_id for update;
 if not found then raise exception 'Solicitud no encontrada'; end if;
 if r.estado<>'pendiente' then return r.resultado; end if;
 if not p_aprobar and nullif(btrim(p_motivo),'') is null then raise exception 'Indica el motivo del rechazo'; end if;
 if p_aprobar then
   revision:=kora_private.inspeccionar_venta_excepcional(r.tienda_codigo,r.items);
   if revision->'detalle' is distinct from r.detalle then
     raise exception 'El costo o detalle cambió. Rechaza esta solicitud y carga una nueva para revisar los valores actuales'; end if;
   resultado:=kora_private.contabilizar_venta_registrada(r.tienda_codigo,r.tipo,r.cliente_id,r.items,r.credito,r.nota,r.creado_por,r.id,r.consecutivo_venta);
   resultado:=resultado||jsonb_build_object('estado','aprobada','solicitud_id',r.id);
 else
   resultado:=jsonb_build_object('ok',true,'estado','rechazada','solicitud_id',r.id,'total',r.total);
 end if;
 resultado:=resultado||jsonb_build_object('consecutivo',r.consecutivo_venta,'venta_id',r.id,'registro_id',r.id,'registrada',true,'contabilizada',p_aprobar);
 update public.ventas_autorizaciones set estado=resolucion.resultado->>'estado',resuelto_por=auth.uid(),resuelto_en=now(),
   motivo=nullif(btrim(p_motivo),''),resultado=resolucion.resultado where id=r.id;
 return resultado;
end $function$
;