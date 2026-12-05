begin;

-- La vigencia es semiabierta. Sólo se cargan normas oficiales, sin reescribir compras.
create table kora_private.retefuente_compras_vigencias (
  desde date primary key, hasta date not null, uvt numeric(12,2) not null check (uvt>0),
  unidades integer not null check (unidades>0), fuente text not null check (btrim(fuente)<>''),
  minimo numeric generated always as (round(uvt*unidades,-3)) stored,
  check (desde<hasta), exclude using gist (daterange(desde,hasta,'[)') with &&)
);
alter table kora_private.retefuente_compras_vigencias enable row level security;
revoke all on kora_private.retefuente_compras_vigencias from public,anon,authenticated;
insert into kora_private.retefuente_compras_vigencias(desde,hasta,uvt,unidades,fuente) values
  ('2025-01-01','2025-06-01',49799,27,'DIAN Res. 193/2024 y DUR 1625/2016 art. 1.2.4.9.1'),
  ('2025-06-01','2026-01-01',49799,10,'DIAN Res. 193/2024 y Decreto 572/2025 art. 6'),
  ('2026-01-01','2026-05-08',52374,10,'DIAN Res. 238/2025 y Decreto 572/2025 art. 6'),
  ('2026-05-08','2026-07-01',52374,27,'DIAN Res. 238/2025 y suspensión expediente 30229'),
  ('2026-07-01','2027-01-01',52374,10,'DIAN Res. 238/2025 y revocatoria expediente 30229');
create function public.vigencias_retefuente_compras() returns table(desde date,hasta date,minimo numeric)
language sql stable security definer set search_path='' as $$
  select v.desde,v.hasta,v.minimo from kora_private.retefuente_compras_vigencias v
  where auth.uid() is not null and public.es_central() order by v.desde
$$;
revoke all on function public.vigencias_retefuente_compras() from public,anon;
grant execute on function public.vigencias_retefuente_compras() to authenticated;

create function kora_private.minimo_retefuente_compras(p_fecha date)
returns numeric language plpgsql stable set search_path='' as $$
declare valor numeric;
begin
  select v.minimo into valor from kora_private.retefuente_compras_vigencias v
    where v.desde<=p_fecha and p_fecha<v.hasta;
  if not found then raise exception 'No hay un mínimo de ReteFuente configurado para la fecha indicada'; end if;
  return valor;
end $$;
revoke all on function kora_private.minimo_retefuente_compras(date) from public,anon,authenticated;

create or replace function kora_private.validar_retencion_compra_automatica() returns trigger
language plpgsql security definer set search_path='' as $$
declare f public.facturas_proveedor%rowtype; r record; tarifa numeric; v_base numeric;
begin
  select * into f from public.facturas_proveedor where id=new.id;
  select tarifa_porcentaje into tarifa from public.proveedores_retencion_automatica
    where proveedor_id=f.proveedor_id and activo;
  if not found or f.total<=0 or coalesce(f.origen_registro,'') in
      ('saldo_inicial','ajuste_gerencia','anticipo_proveedor') then return null; end if;
  v_base:=(f.retencion_automatica_snapshot->>'base')::numeric;
  if v_base is null or v_base<=0 or v_base>f.total then
    raise exception 'RETENCION_AUTOMATICA: confirma la base antes de IVA en Registrar compra';
  end if;
  select count(*) cantidad,min(valor) valor,min(base) base,min(tarifa_porcentaje) tarifa,
    bool_and(descontada_al_registrar) descontada into r
    from public.retenciones_factura_proveedor where factura_id=f.id and tipo='ReteFuente';
  if f.retencion_automatica_snapshot->>'regla' = 'compras_generales_uvt'
      and v_base < kora_private.minimo_retefuente_compras(f.fecha) then
    if r.cantidad <> 0 or (f.retencion_automatica_snapshot->>'valor')::numeric is distinct from 0 then
      raise exception 'RETENCION_AUTOMATICA: debajo del mínimo no se registra ReteFuente';
    end if;
    return null;
  end if;
  if r.cantidad<>1 or r.base is distinct from v_base or r.tarifa is distinct from tarifa
    or r.valor is distinct from round(v_base*tarifa/100,2) or r.descontada is distinct from true then
    raise exception 'RETENCION_AUTOMATICA: la compra exige una sola ReteFuente calculada y aplicada';
  end if;
  return null;
end $$;

create or replace function kora_private.registrar_compra_retencion_automatica(
  p_proveedor_id uuid,p_numero_factura text,p_fecha date,p_tipo_compra text,
  p_fecha_vencimiento date,p_fuente_fondos text,p_items jsonb,p_soporte_path text,
  p_nota text,p_idempotency_key uuid,p_retenciones jsonb,p_base_sin_iva numeric
) returns jsonb language plpgsql security definer set search_path='' as $$
declare tarifa numeric; v_total numeric; retenido numeric; resultado jsonb; f public.facturas_proveedor%rowtype;
  minimo numeric; huella text; adicionales jsonb; id_factura uuid;
begin
  if auth.uid() is null or not coalesce(public.es_central(),false) then
    raise exception 'Solo Gerencia o Gestión puede registrar compras' using errcode='42501';
  end if;
  select tarifa_porcentaje into tarifa from public.proveedores_retencion_automatica
    where proveedor_id=p_proveedor_id and activo;
  if not found then raise exception 'Este proveedor no tiene retención automática configurada'; end if;
  if nullif(btrim(p_numero_factura),'') is null or p_fecha is null or p_idempotency_key is null or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_array_length(p_items)=0 or jsonb_typeof(p_retenciones) is distinct from 'array' then
    raise exception 'Compra incompleta';
  end if;
  if exists(select 1 from jsonb_array_elements(p_retenciones) x where x->>'tipo'='ReteFuente') then
    raise exception 'ReteFuente se calcula automáticamente; no la agregues otra vez';
  end if;
  select round(sum((x->>'cantidad')::numeric*(x->>'costo_unitario')::numeric),2)
    into v_total from jsonb_array_elements(p_items) x;
  if p_base_sin_iva is null or p_base_sin_iva<=0 or p_base_sin_iva<>round(p_base_sin_iva,2)
    or v_total is null or p_base_sin_iva>v_total then raise exception 'Confirma la base antes de IVA de la factura'; end if;
  huella:=md5(jsonb_build_object('proveedor',p_proveedor_id,'numero',p_numero_factura,'fecha',p_fecha,
    'tipo',p_tipo_compra,'vencimiento',p_fecha_vencimiento,'fondos',p_fuente_fondos,'items',p_items,
    'base',p_base_sin_iva,'retenciones',p_retenciones)::text);
  perform pg_advisory_xact_lock(hashtextextended(p_idempotency_key::text,0));
  select * into f from public.facturas_proveedor where operacion_idempotency_key=p_idempotency_key;
  if found then
    if f.retencion_automatica_snapshot->>'huella' is distinct from huella then
      raise exception 'La solicitud ya fue utilizada con otros datos'; end if;
    return jsonb_build_object('ok',true,'reutilizado',true,'factura_id',f.id,'total',f.total,
      'total_retenido',(select coalesce(sum(valor),0) from public.retenciones_factura_proveedor
        where factura_id=f.id and descontada_al_registrar),'base_retencion',p_base_sin_iva);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('proveedor-factura:'||p_proveedor_id::text||upper(regexp_replace(p_numero_factura,'[^a-zA-Z0-9]','','g')),0));
  if exists(select 1 from public.facturas_proveedor where proveedor_id=p_proveedor_id and coalesce(origen_registro,'') <> 'remision_definitiva'
    and upper(regexp_replace(numero,'[^a-zA-Z0-9]','','g'))=upper(regexp_replace(p_numero_factura,'[^a-zA-Z0-9]','','g'))) then
    raise exception 'La factura ya existe para este proveedor'; end if;
  minimo:=kora_private.minimo_retefuente_compras(p_fecha);
  retenido:=case when p_base_sin_iva < minimo then 0 else round(p_base_sin_iva*tarifa/100,2) end;
  adicionales:=p_retenciones;
  if retenido > 0 then
    adicionales:=adicionales||jsonb_build_array(jsonb_build_object('tipo','ReteFuente','base',p_base_sin_iva,
      'tarifa',tarifa,'valor',retenido));
  end if;
  resultado:=public.registrar_compra_proveedor_operativa(p_proveedor_id,p_numero_factura,p_fecha,
    p_tipo_compra,p_fecha_vencimiento,p_fuente_fondos,p_items,p_soporte_path,p_nota,p_idempotency_key,adicionales);
  id_factura:=(resultado->>'factura_id')::uuid;
  update public.facturas_proveedor set retencion_automatica_snapshot=jsonb_build_object(
    'base',p_base_sin_iva,'iva',v_total-p_base_sin_iva,'tarifa',tarifa,'valor',retenido,
    'huella',huella,'origen','base_confirmada_en_compra',
    'regla','compras_generales_uvt','minimo',minimo) where id=id_factura;
  insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
    values(auth.uid()::text,'RETENCION_AUTOMATICA_COMPRA','facturas_proveedor',id_factura::text,
      jsonb_build_object('base',p_base_sin_iva,'tarifa',tarifa,'valor',retenido,'idempotency_key',p_idempotency_key));
  return resultado||jsonb_build_object('base_retencion',p_base_sin_iva,'retefuente_automatica',retenido);
end $$;

create or replace function kora_private.proteger_retencion_automatica() returns trigger
language plpgsql security definer set search_path='' as $$
declare factura uuid; tarifa numeric; fiscal jsonb;
begin
  factura:=case when tg_op='DELETE' then old.factura_id else new.factura_id end;
  select p.tarifa_porcentaje,f.retencion_automatica_snapshot into tarifa,fiscal from public.facturas_proveedor f
    join public.proveedores_retencion_automatica p on p.proveedor_id=f.proveedor_id and p.activo
    where f.id=factura for update of f;
  if not found then return case when tg_op='DELETE' then old else new end; end if;
  if tg_op<>'INSERT' and old.tipo='ReteFuente' then
    if tg_op='UPDATE' and not old.descontada_al_registrar and new.descontada_al_registrar
      and to_jsonb(old)-'descontada_al_registrar'=to_jsonb(new)-'descontada_al_registrar' then return new; end if;
    raise exception 'La retención automática conserva su registro original; requiere corrección auditada';
  end if;
  if tg_op<>'DELETE' and new.tipo='ReteFuente' then
    if fiscal->>'regla'='compras_generales_uvt'
       and (fiscal->>'valor')::numeric = 0 then
      raise exception 'La base de esta factura es inferior al mínimo de ReteFuente';
    end if;
    if new.tarifa_porcentaje is distinct from tarifa
      or new.valor is distinct from round(new.base*tarifa/100,2) then
      raise exception 'La ReteFuente debe ser el 2,5 %% de la base antes de IVA';
    end if;
    if exists(select 1 from public.retenciones_factura_proveedor where factura_id=factura
      and tipo='ReteFuente' and id is distinct from new.id) then raise exception 'La factura ya tiene ReteFuente'; end if;
  end if;
  return case when tg_op='DELETE' then old else new end;
end $$;

commit;
