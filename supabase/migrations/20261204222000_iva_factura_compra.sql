begin;

alter table public.facturas_proveedor add column iva_facturado numeric(16,2)
  check (iva_facturado >= 0 and iva_facturado < total), add column huella_factura_con_iva text;

create function public.registrar_compra_proveedor_con_iva(
  p_proveedor_id uuid, p_numero_factura text, p_fecha date, p_tipo_compra text,
  p_fecha_vencimiento date, p_fuente_fondos text, p_items jsonb, p_soporte_path text,
  p_nota text, p_idempotency_key uuid, p_retenciones jsonb, p_iva_facturado numeric
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_total numeric;
  v_huella text;
  v_resultado jsonb;
  v_automatica boolean;
  v_factura public.facturas_proveedor%rowtype;
begin
  if auth.uid() is null or not coalesce(public.es_central(), false) then
    raise exception 'Solo Gerencia o Gestión puede registrar compras' using errcode = '42501';
  end if;
  if p_soporte_path is null or btrim(p_soporte_path)='' or p_idempotency_key is null or p_fecha is null
    or p_numero_factura is null or p_numero_factura !~ '[a-zA-Z0-9]' or p_tipo_compra is null
    or p_tipo_compra not in ('contado','credito') or (p_tipo_compra='contado' and p_fuente_fondos is null) then
    raise exception 'Completa el documento, el soporte y las condiciones de compra';
  end if;
  v_huella:=md5(jsonb_build_array(p_proveedor_id,btrim(p_numero_factura),p_fecha,p_tipo_compra,p_fecha_vencimiento,
    p_fuente_fondos,p_items,p_nota,p_retenciones,p_iva_facturado)::text);
  perform pg_advisory_xact_lock(hashtextextended(p_idempotency_key::text,0));
  select * into v_factura from public.facturas_proveedor where operacion_idempotency_key=p_idempotency_key;
  if found and v_factura.huella_factura_con_iva is distinct from v_huella then
    raise exception 'La solicitud ya fue utilizada con otros datos fiscales';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('proveedor-factura:'||p_proveedor_id::text||upper(regexp_replace(p_numero_factura,'[^a-zA-Z0-9]','','g')),0));
  if exists(select 1 from public.facturas_proveedor where proveedor_id=p_proveedor_id
      and coalesce(origen_registro,'') <> 'remision_definitiva'
      and operacion_idempotency_key is distinct from p_idempotency_key
      and upper(regexp_replace(numero,'[^a-zA-Z0-9]','','g'))=upper(regexp_replace(p_numero_factura,'[^a-zA-Z0-9]','','g'))) then
    raise exception 'La factura ya existe para este proveedor';
  end if;
  select round(sum((i->>'cantidad')::numeric * (i->>'costo_unitario')::numeric), 2)
    into v_total from jsonb_array_elements(p_items) i;
  if v_total is null or p_iva_facturado is null or p_iva_facturado < 0
    or p_iva_facturado >= v_total or p_iva_facturado <> round(p_iva_facturado, 2) then
    raise exception 'Confirma el IVA facturado antes de registrar la compra';
  end if;
  select exists(select 1 from public.proveedores_retencion_automatica
    where proveedor_id = p_proveedor_id and activo) into v_automatica;
  if v_automatica then
    v_resultado := public.registrar_compra_proveedor_automatica(
    p_proveedor_id,p_numero_factura,p_fecha,p_tipo_compra,p_fecha_vencimiento,p_fuente_fondos,
    p_items,p_soporte_path,p_nota,p_idempotency_key,p_retenciones,v_total-p_iva_facturado);
  else
    v_resultado := public.registrar_compra_proveedor_operativa(
      p_proveedor_id,p_numero_factura,p_fecha,p_tipo_compra,p_fecha_vencimiento,p_fuente_fondos,
      p_items,p_soporte_path,p_nota,p_idempotency_key,p_retenciones);
  end if;

  select * into strict v_factura from public.facturas_proveedor
    where id = (v_resultado->>'factura_id')::uuid for update;
  if v_factura.proveedor_id is distinct from p_proveedor_id
    or v_factura.numero is distinct from btrim(p_numero_factura)
    or v_factura.fecha is distinct from p_fecha or v_factura.total is distinct from v_total
    or (coalesce((v_resultado->>'reutilizado')::boolean, false)
      and v_factura.iva_facturado is distinct from p_iva_facturado) then
    raise exception 'La solicitud ya fue utilizada con otros datos fiscales';
  end if;
  if v_factura.iva_facturado is null then
    update public.facturas_proveedor set iva_facturado = p_iva_facturado, huella_factura_con_iva=v_huella where id = v_factura.id;
  end if;
  return v_resultado || jsonb_build_object('iva_facturado',p_iva_facturado);
end $$;

revoke all on function public.registrar_compra_proveedor_con_iva(uuid,text,date,text,date,text,jsonb,text,text,uuid,jsonb,numeric) from public,anon;
grant execute on function public.registrar_compra_proveedor_con_iva(uuid,text,date,text,date,text,jsonb,text,text,uuid,jsonb,numeric) to authenticated;
commit;
