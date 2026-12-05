begin;

-- Se conserva el identificador de lote utilizado por unidades, stock y despachos.
-- El valor de la mercancía recibida por remisión se registra aparte del bruto fiscal.
alter table public.facturas_proveedor
  add column valor_remision_definitiva numeric(14,2),
  add column huella_remision_definitiva text,
  add column huella_recepcion_b2b text,
  add constraint remision_proveedor_solo_inventario check (
    case when origen_registro='remision_definitiva' then
      valor_remision_definitiva is not null and valor_remision_definitiva >= 0
      and huella_remision_definitiva is not null and total=0 and saldo=0
      and iva_facturado is null and retencion_automatica_snapshot is null and tipo_compra is null and fecha_vencimiento is null
    else valor_remision_definitiva is null and huella_remision_definitiva is null end
  );

create unique index remision_proveedor_folio_unico on public.facturas_proveedor
  (proveedor_id,upper(regexp_replace(numero,'[^a-zA-Z0-9]','','g'))) where origen_registro='remision_definitiva';

create function public.registrar_remision_proveedor_definitiva(p_proveedor_id uuid,p_numero text,p_fecha date,
  p_items jsonb,p_soporte_path text,p_nota text,p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_huella text;
  v_resultado jsonb;
  v_doc public.facturas_proveedor%rowtype;
begin
  if auth.uid() is null or not coalesce(public.es_central(),false) then
    raise exception 'Solo Gestión o Gerencia puede recibir mercancía' using errcode='42501';
  end if;
  if p_numero is null or p_numero !~ '[a-zA-Z0-9]' or p_fecha is null or p_idempotency_key is null
     or nullif(btrim(p_soporte_path),'') is null or jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items)=0 then raise exception 'Completa el número, la fecha, las líneas y el soporte de la remisión'; end if;
  v_huella:=md5(jsonb_build_array(p_proveedor_id,btrim(p_numero),p_fecha,p_items,p_nota)::text);
  perform pg_advisory_xact_lock(hashtextextended(p_idempotency_key::text,0));
  select * into v_doc from public.facturas_proveedor where operacion_idempotency_key=p_idempotency_key;
  if found then
    if v_doc.huella_remision_definitiva is distinct from v_huella then raise exception 'La solicitud corresponde a otro documento'; end if;
    return jsonb_build_object('ok',true,'reutilizado',true,'factura_id',v_doc.id,'total',v_doc.valor_remision_definitiva);
  end if;
  v_resultado:=public.registrar_compra_proveedor(p_proveedor_id,btrim(p_numero),p_fecha,p_items,p_soporte_path,p_nota);
  update public.facturas_proveedor set origen_registro='remision_definitiva',valor_remision_definitiva=total,
    total=0,saldo=0,tipo_compra=null,fecha_vencimiento=null,operacion_idempotency_key=p_idempotency_key,huella_remision_definitiva=v_huella
    where id=(v_resultado->>'factura_id')::uuid;
  insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
    values(auth.uid()::text,'REMISION_PROVEEDOR_DEFINITIVA','facturas_proveedor',v_resultado->>'factura_id',
      jsonb_build_object('valor_mercancia',v_resultado->'total','idempotency_key',p_idempotency_key));
  return v_resultado;
end $$;
revoke all on function public.registrar_remision_proveedor_definitiva(uuid,text,date,jsonb,text,text,uuid) from public,anon;
grant execute on function public.registrar_remision_proveedor_definitiva(uuid,text,date,jsonb,text,text,uuid) to authenticated;

create function public.recibir_orden_b2b_documento(
  p_orden_id uuid, p_numero_factura text, p_fecha date, p_tipo_compra text,
  p_fecha_vencimiento date, p_fuente_fondos text, p_soporte_path text,
  p_items jsonb, p_nota text, p_idempotency_key uuid,
  p_documento text, p_iva_facturado numeric
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_orden public.ordenes_compra%rowtype; v_item jsonb; v_linea public.orden_compra_items%rowtype; v_compra_items jsonb := '[]'::jsonb; v_resultado jsonb; v_factura uuid; v_remision uuid; v_pedido uuid;
begin
  if not coalesce(public.es_central(),false) then raise exception 'Solo Gestión o Gerencia pueden recibir compras'; end if;
  if nullif(btrim(coalesce(p_soporte_path,'')),'') is null then raise exception 'La factura o soporte del proveedor es obligatorio'; end if;
  select * into v_orden from public.ordenes_compra where id=p_orden_id for update;
  if jsonb_typeof(p_items) is distinct from 'array' or p_idempotency_key is null then
    raise exception 'Faltan las líneas o la clave de la recepción';
  end if;
  if v_orden.estado='recibida' and exists (
    select 1 from public.facturas_proveedor f where f.id=v_orden.factura_proveedor_id
    and f.orden_compra_id=p_orden_id and f.operacion_idempotency_key=p_idempotency_key
    and f.huella_recepcion_b2b=md5(jsonb_build_array(p_numero_factura,p_fecha,p_tipo_compra,p_fecha_vencimiento,p_fuente_fondos,p_items,p_nota,p_documento,p_iva_facturado)::text)
  ) then return jsonb_build_object('ok',true,'reutilizado',true,'orden_id',p_orden_id,'factura_id',v_orden.factura_proveedor_id); end if;
  if v_orden.id is null or v_orden.estado not in ('enviada','recepcion_parcial') then raise exception 'La orden no está enviada o ya fue recibida'; end if;
  if (select count(distinct x->>'orden_item_id') from jsonb_array_elements(p_items) x) <> jsonb_array_length(p_items)
    or jsonb_array_length(p_items) <> (select count(*) from public.orden_compra_items where orden_id=p_orden_id)
    then raise exception 'Revisa las líneas de la orden antes de recibir'; end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_linea from public.orden_compra_items where id=(v_item->>'orden_item_id')::uuid and orden_id=p_orden_id for update;
    if v_linea.id is null then raise exception 'Línea ajena a la orden'; end if;
    if (v_item->>'cantidad_recibida') is null or (v_item->>'costo_facturado') is null or (v_item->>'precio_tienda_final') is null or (v_item->>'cantidad_recibida')::int < 0 then raise exception 'Cantidad recibida inválida'; end if;
    if ((v_item->>'costo_facturado')::numeric <> v_linea.costo_cotizado or (v_item->>'precio_tienda_final')::numeric <> v_linea.precio_tienda_cotizado or (v_item->>'cantidad_recibida')::int <> v_linea.cantidad_ordenada)
       and nullif(btrim(coalesce(v_item->>'motivo_ajuste','')),'') is null then raise exception 'Explica la diferencia de cantidad, costo o precio'; end if;
    if (v_item->>'costo_facturado')::numeric <> v_linea.costo_cotizado then insert into public.orden_compra_cambios(orden_id,orden_item_id,campo,valor_anterior,valor_nuevo,motivo) values(p_orden_id,v_linea.id,'costo_compra',v_linea.costo_cotizado::text,v_item->>'costo_facturado',v_item->>'motivo_ajuste'); end if;
    if (v_item->>'precio_tienda_final')::numeric <> v_linea.precio_tienda_cotizado then insert into public.orden_compra_cambios(orden_id,orden_item_id,campo,valor_anterior,valor_nuevo,motivo) values(p_orden_id,v_linea.id,'precio_tienda',v_linea.precio_tienda_cotizado::text,v_item->>'precio_tienda_final',v_item->>'motivo_ajuste'); end if;
    update public.orden_compra_items set cantidad_recibida=(v_item->>'cantidad_recibida')::int,costo_facturado=(v_item->>'costo_facturado')::numeric,precio_tienda_final=(v_item->>'precio_tienda_final')::numeric,motivo_ajuste=nullif(btrim(coalesce(v_item->>'motivo_ajuste','')),'') where id=v_linea.id;
    if (v_item->>'cantidad_recibida')::int > 0 then v_compra_items := v_compra_items || jsonb_build_array(jsonb_build_object('producto_id',v_linea.producto_id,'cantidad',(v_item->>'cantidad_recibida')::int,'costo_unitario',(v_item->>'costo_facturado')::numeric,'precio_remision',(v_item->>'precio_tienda_final')::numeric)); end if;
  end loop;
  if p_documento='factura' then
    v_resultado := public.registrar_compra_proveedor_con_iva(v_orden.proveedor_id,p_numero_factura,p_fecha,
      p_tipo_compra,p_fecha_vencimiento,p_fuente_fondos,v_compra_items,p_soporte_path,p_nota,p_idempotency_key,'[]',p_iva_facturado);
  elsif p_documento='remision' and p_tipo_compra is null and p_fecha_vencimiento is null and p_fuente_fondos is null and p_iva_facturado is null then
    v_resultado := public.registrar_remision_proveedor_definitiva(v_orden.proveedor_id,p_numero_factura,p_fecha,
      v_compra_items,p_soporte_path,p_nota,p_idempotency_key);
  else raise exception 'Revisa el tipo de documento y sus datos fiscales';
  end if;
  if coalesce((v_resultado->>'reutilizado')::boolean,false) then raise exception 'El documento ya está registrado fuera de esta recepción'; end if;
  v_factura := (v_resultado->>'factura_id')::uuid;
  update public.facturas_proveedor set orden_compra_id=p_orden_id,
    huella_recepcion_b2b=md5(jsonb_build_array(p_numero_factura,p_fecha,p_tipo_compra,p_fecha_vencimiento,p_fuente_fondos,p_items,p_nota,p_documento,p_iva_facturado)::text)
    where id=v_factura;
  update public.ordenes_compra set estado='recibida',recibida_por=auth.uid(),recibida_at=now(),factura_proveedor_id=v_factura,updated_at=now() where id=p_orden_id;
  for v_linea in select * from public.orden_compra_items where orden_id=p_orden_id and cantidad_recibida>0 loop
    insert into public.remisiones(tienda_codigo,estado,nota,creada_por,orden_compra_id)
    values(v_linea.tienda_destino,'borrador','Generada desde OC-'||lpad(v_orden.consecutivo::text,6,'0'),auth.uid(),p_orden_id)
    on conflict (orden_compra_id,tienda_codigo) where orden_compra_id is not null do nothing
    returning id into v_remision;
    if v_remision is null then
      select id into v_remision from public.remisiones where orden_compra_id=p_orden_id and tienda_codigo=v_linea.tienda_destino;
    end if;
    insert into public.remision_items(remision_id,producto_id,cantidad,precio_remision,factura_proveedor_id)
    values(v_remision,v_linea.producto_id,v_linea.cantidad_recibida,coalesce(v_linea.precio_tienda_final,v_linea.precio_tienda_cotizado),v_factura);
    update public.pedido_b2b_items set cantidad_recibida=cantidad_recibida+v_linea.cantidad_recibida where id=v_linea.pedido_item_id returning pedido_id into v_pedido;
    update public.pedidos_b2b set estado='remisionado',updated_at=now() where id=v_pedido;
  end loop;
  return v_resultado || jsonb_build_object('ok',true,'orden_id',p_orden_id,'remisiones_generadas',true);
end $$;

revoke all on function public.recibir_orden_b2b_documento(uuid,text,date,text,date,text,text,jsonb,text,uuid,text,numeric) from public,anon;
grant execute on function public.recibir_orden_b2b_documento(uuid,text,date,text,date,text,text,jsonb,text,uuid,text,numeric) to authenticated;
commit;
