-- Addi sigue el mismo flujo de Gestión y aceptación por la tienda. Consultar
-- candidatas no modifica saldos ni crea compensaciones. Las autorizaciones
-- históricas se conservan; no se fabrica una autorización nueva.

create or replace function cobros_private.addi_compensacion_exige_autorizacion()
returns trigger language plpgsql security definer set search_path='' as $$
declare a public.addi_liquidaciones%rowtype; e public.cobros_expected%rowtype; recibido numeric;
begin
  if new.addi_liquidacion_id is null then return new; end if;
  if tg_op='UPDATE' and new.applied_at is not distinct from old.applied_at then return new; end if;
  if tg_op='UPDATE' and new.applied_at is null then return new; end if;
  select * into a from public.addi_liquidaciones where id=new.addi_liquidacion_id for update;
  if not found or a.estado <> 'aprobada' or a.aprobada_por is null or a.aprobada_at is null
    or a.pago_tienda is null or a.pago_tienda <= 0 or a.inicial_tienda is null
    or a.utilidad_creditek is null or a.credito_bruto is null or a.credito_bruto <= 0
    or new.platform is distinct from 'addi' or new.store_code is distinct from a.tienda_codigo
    or new.compensation_value is distinct from a.pago_tienda
    or new.outsourcing_commission is distinct from a.utilidad_creditek
    or new.commercial_value is distinct from a.credito_bruto
    or new.initial_value is distinct from a.inicial_tienda
    or not exists(select 1 from public.origenes o where o.codigo=a.tienda_codigo and o.activo and o.tipo='propia')
    or not exists(select 1 from public.ventas v where v.id=a.venta_id and not coalesce(v.anulada,false))
  then raise exception 'La liquidación Addi aprobada ya no coincide con la compensación'; end if;
  select * into e from public.cobros_expected where id=a.cobro_expected_id for update;
  if not found or e.estado <> 'activo' or e.importe is distinct from a.neto_estimado
    or e.plataforma is distinct from 'addi' or e.venta_id is distinct from a.venta_id
    or e.fuente_tipo is distinct from 'estimacion_venta'
  then raise exception 'El cobro esperado Addi no coincide con la liquidación aprobada'; end if;
  select coalesce(sum(ca.importe),0) into recibido from public.cobros_allocations ca
    join public.cobros_deposits d on d.id=ca.deposit_id and d.estado='activo' and d.plataforma='addi'
    where ca.expected_id=e.id and ca.estado='activo';
  if recibido is distinct from e.importe then raise exception 'Primero concilia el ingreso bancario completo de Addi'; end if;
  return new;
end $$;

-- Una instalación antigua puede mantener abierto el botón retirado; no debe
-- crear autorizaciones redundantes, ni cambiar registros ya autorizados.
create or replace function cobros_private.addi_pago_autorizar(p_addi_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not public.es_autorizador_pagos() then raise exception 'Solo Gerencia puede autorizar pagos'; end if;
  raise exception 'Addi ya no requiere autorización individual. Usa Compensaciones y movimientos de tiendas.';
end $$;

create function compensaciones_private.addi_candidatas()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not coalesce(cobros_private.autorizado(false),false) then raise exception 'Acceso a Addi no autorizado'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',a.id,'addi_liquidacion_id',a.id,'is_addi_candidate',true,
    'store_code',a.tienda_codigo,'platform','addi','cutoff_date',a.fecha_venta,
    'imei','Venta #'||a.consecutivo,'commercial_value',a.credito_bruto,
    'initial_value',a.inicial_tienda,'compensation_value',a.pago_tienda,
    'updated_at',a.updated_at,'pago_tienda',a.pago_tienda,'neto_estimado',a.neto_estimado,
    'cobro_expected_id',a.cobro_expected_id,'credito_bruto',a.credito_bruto,
    'inicial_tienda',a.inicial_tienda,'utilidad_creditek',a.utilidad_creditek,
    'tienda_codigo',a.tienda_codigo,
    'outsourcing_commission',a.utilidad_creditek,'account_balance_before',null,
    'account_balance_after',null,'applied_at',null,'accepted_at',null,'reversed_at',null
  ) order by a.fecha_venta,a.consecutivo,a.id)
  from public.addi_liquidaciones a
  join public.origenes o on o.codigo=a.tienda_codigo and o.activo and o.tipo='propia'
  join public.ventas v on v.id=a.venta_id and not coalesce(v.anulada,false)
  join public.cobros_expected e on e.id=a.cobro_expected_id and e.estado='activo' and e.importe=a.neto_estimado
    and e.plataforma='addi' and e.venta_id=a.venta_id and e.fuente_tipo='estimacion_venta'
  where a.estado='aprobada' and a.aprobada_por is not null and a.aprobada_at is not null
    and a.pago_tienda > 0 and a.credito_bruto > 0 and a.inicial_tienda is not null
    and a.utilidad_creditek is not null
    and not exists(select 1 from public.retail_b2b_compensations c where c.addi_liquidacion_id=a.id and c.reversed_at is null)
    and e.importe=(select coalesce(sum(ca.importe),0) from public.cobros_allocations ca
      join public.cobros_deposits d on d.id=ca.deposit_id and d.estado='activo' and d.plataforma='addi'
      where ca.expected_id=e.id and ca.estado='activo')
  ),'[]'::jsonb);
end $$;
revoke all on function compensaciones_private.addi_candidatas() from public,anon;
grant execute on function compensaciones_private.addi_candidatas() to authenticated;
create function public.addi_compensaciones_candidatas()
returns jsonb language sql stable security invoker set search_path='' as $$
  select compensaciones_private.addi_candidatas()
$$;
revoke all on function public.addi_compensaciones_candidatas() from public,anon;
grant execute on function public.addi_compensaciones_candidatas() to authenticated;

-- Función interna, solo llamada en la transacción que Gestión decidió aplicar.
create function compensaciones_private.preparar_addi(p_addi_id uuid,p_corte jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare a public.addi_liquidaciones%rowtype; e public.cobros_expected%rowtype;
  v_id uuid; v_saldo numeric; v_recibido numeric; v_pct numeric;
begin
  if auth.uid() is null or not exists(select 1 from public.perfiles p where p.id=auth.uid()
      and p.activo and p.rol in ('gerencia','auditoria'))
    or not coalesce(public.tiene_capacidad_aliados('revisor'),false)
  then raise exception 'Solo Gestión o Gerencia autorizada puede aplicar abonos'; end if;
  select * into a from public.addi_liquidaciones where id=p_addi_id for update;
  if not found then raise exception 'Liquidación Addi no disponible'; end if;
  if p_corte is null or jsonb_typeof(p_corte) is distinct from 'object'
    or not (p_corte ?& array['updated_at','pago_tienda','neto_estimado','cobro_expected_id',
      'credito_bruto','inicial_tienda','utilidad_creditek','tienda_codigo'])
    or p_corte->>'updated_at' is null or p_corte->>'pago_tienda' is null
    or p_corte->>'neto_estimado' is null or p_corte->>'cobro_expected_id' is null
    or p_corte->>'credito_bruto' is null or p_corte->>'inicial_tienda' is null
    or p_corte->>'utilidad_creditek' is null or p_corte->>'tienda_codigo' is null
    or (p_corte->>'updated_at')::timestamptz is distinct from a.updated_at
    or (p_corte->>'pago_tienda')::numeric is distinct from a.pago_tienda
    or (p_corte->>'neto_estimado')::numeric is distinct from a.neto_estimado
    or (p_corte->>'cobro_expected_id')::uuid is distinct from a.cobro_expected_id
    or (p_corte->>'credito_bruto')::numeric is distinct from a.credito_bruto
    or (p_corte->>'inicial_tienda')::numeric is distinct from a.inicial_tienda
    or (p_corte->>'utilidad_creditek')::numeric is distinct from a.utilidad_creditek
    or (p_corte->>'tienda_codigo') is distinct from a.tienda_codigo
  then raise exception 'La liquidación Addi cambió desde la revisión. Actualiza y revisa el cruce.'; end if;
  select id into v_id from public.retail_b2b_compensations
    where addi_liquidacion_id=a.id and reversed_at is null;
  if found then return v_id; end if;
  if a.estado <> 'aprobada' or a.aprobada_por is null or a.aprobada_at is null
    or a.pago_tienda is null or a.pago_tienda <= 0 or a.credito_bruto is null or a.credito_bruto <= 0
    or a.inicial_tienda is null or a.utilidad_creditek is null
    or not exists(select 1 from public.origenes o where o.codigo=a.tienda_codigo and o.activo and o.tipo='propia')
    or not exists(select 1 from public.ventas v where v.id=a.venta_id and not coalesce(v.anulada,false))
  then raise exception 'La liquidación Addi aprobada no está disponible para cruzar'; end if;
  select * into e from public.cobros_expected where id=a.cobro_expected_id for update;
  if not found or e.estado <> 'activo' or e.importe is distinct from a.neto_estimado
    or e.plataforma is distinct from 'addi' or e.venta_id is distinct from a.venta_id
    or e.fuente_tipo is distinct from 'estimacion_venta'
  then raise exception 'El cobro esperado Addi no coincide con la liquidación'; end if;
  select coalesce(sum(ca.importe),0) into v_recibido from public.cobros_allocations ca
    join public.cobros_deposits d on d.id=ca.deposit_id and d.estado='activo' and d.plataforma='addi'
    where ca.expected_id=e.id and ca.estado='activo';
  if v_recibido is distinct from e.importe then raise exception 'Primero concilia el ingreso bancario completo de Addi'; end if;
  v_pct:=round((a.pago_tienda+a.inicial_tienda)/a.credito_bruto,6);
  -- El saldo se vuelve a calcular con el bloqueo de tienda en aplicar(). Esta
  -- preparación queda en la misma transacción y no es visible por separado.
  select coalesce(sum(case when tipo='cargo' then monto else -monto end),0) into v_saldo
    from public.cuenta_corriente where tienda_codigo=a.tienda_codigo;
  insert into public.retail_b2b_compensations(addi_liquidacion_id,store_code,platform,cutoff_date,imei,
    commercial_value,initial_value,policy_percentage,compensation_value,outsourcing_commission,
    account_balance_before,account_balance_after,created_by)
  values(a.id,a.tienda_codigo,'addi',a.fecha_venta,'Venta #'||a.consecutivo,a.credito_bruto,
    a.inicial_tienda,v_pct,a.pago_tienda,a.utilidad_creditek,v_saldo,v_saldo-a.pago_tienda,auth.uid())
    returning id into v_id;
  insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
    values(auth.uid(),'addi_compensacion_preparada','retail_b2b_compensations',v_id,
      jsonb_build_object('addi_liquidacion_id',a.id,'cobro_expected_id',e.id,
        'recibido',v_recibido,'pago_tienda',a.pago_tienda,'origen','gestion_compensaciones'));
  return v_id;
end $$;
revoke all on function compensaciones_private.preparar_addi(uuid,jsonb) from public,anon,authenticated;

create function compensaciones_private.aplicar_con_addi(p_compensacion_ids uuid[],p_addi_ids uuid[],p_addi_cortes jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare p public.perfiles%rowtype; k uuid; ids uuid[]:=coalesce(p_compensacion_ids,'{}'::uuid[]);
  addis uuid[]:=coalesce(p_addi_ids,'{}'::uuid[]); v_id uuid;
begin
  select * into p from public.perfiles where id=auth.uid() and activo;
  if p.id is null or p.rol is null or p.rol not in ('gerencia','auditoria')
    or not coalesce(public.tiene_capacidad_aliados('revisor'),false)
  then raise exception 'Solo Gestión o Gerencia autorizada puede aplicar abonos'; end if;
  if cardinality(ids)+cardinality(addis) < 1 or cardinality(ids)+cardinality(addis) > 200
    or array_position(ids,null) is not null or array_position(addis,null) is not null
    or coalesce(array_ndims(ids),1)>1 or coalesce(array_ndims(addis),1)>1
    or p_addi_cortes is null or jsonb_typeof(p_addi_cortes) is distinct from 'object'
  then raise exception 'Selecciona entre 1 y 200 abonos'; end if;
  for k in select distinct unnest(addis) order by 1 loop
    v_id:=compensaciones_private.preparar_addi(k,p_addi_cortes->k::text);
    ids:=array_append(ids,v_id);
  end loop;
  select array_agg(distinct x order by x) into ids from unnest(ids) x;
  return compensaciones_private.aplicar(ids);
end $$;
revoke all on function compensaciones_private.aplicar_con_addi(uuid[],uuid[],jsonb) from public,anon;
grant execute on function compensaciones_private.aplicar_con_addi(uuid[],uuid[],jsonb) to authenticated;
create function public.compensaciones_aplicar_con_addi(p_compensacion_ids uuid[],p_addi_ids uuid[],p_addi_cortes jsonb)
returns integer language sql security invoker set search_path='' as $$
  select compensaciones_private.aplicar_con_addi(p_compensacion_ids,p_addi_ids,p_addi_cortes)
$$;
revoke all on function public.compensaciones_aplicar_con_addi(uuid[],uuid[],jsonb) from public,anon;
grant execute on function public.compensaciones_aplicar_con_addi(uuid[],uuid[],jsonb) to authenticated;

notify pgrst,'reload schema';
