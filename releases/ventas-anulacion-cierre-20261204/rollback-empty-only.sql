-- Only before any cancellation has been recorded. Run with psql -X -1 -v ON_ERROR_STOP=1.
-- If history exists, preserve it and prepare a forward correction; never delete it.
lock table kora_private.venta_anulaciones_auditadas in access exclusive mode;
do $guard$
begin
 if exists(select 1 from kora_private.venta_anulaciones_auditadas) then
  raise exception 'Hay historia: requiere correccion hacia adelante';
 end if;
end $guard$;
CREATE OR REPLACE FUNCTION public.anular_venta_administrativa(p_venta_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_venta public.ventas%rowtype;
  v_item record;
  v_mov record;
  v_antes jsonb;
  v_despues jsonb;
  v_ajuste_id uuid;
begin
  if auth.uid() is null or not coalesce(public.es_central(), false) then
    raise exception 'Solo Gerencia o Auditoría pueden anular ventas';
  end if;
  if p_motivo is null or length(btrim(p_motivo)) < 10 then
    raise exception 'Explica el motivo de la anulación (mínimo 10 caracteres)';
  end if;
  select * into v_venta from public.ventas where id=p_venta_id for update;
  if not found then raise exception 'Venta no encontrada'; end if;
  if coalesce(v_venta.anulada,false) then raise exception 'La venta ya está anulada'; end if;
  if v_venta.efectivo_devuelto_registrado>0 then raise exception 'La venta tiene devolución parcial; revisa sus artículos restantes sin repetir el reembolso'; end if;

  if exists (
    select 1 from public.periodos p
    where p.tienda_codigo = v_venta.tienda_codigo
      and v_venta.fecha between p.fecha_inicio and p.fecha_fin
  ) then
    raise exception 'La venta pertenece a un período cerrado. No se puede corregir ni anular desde documentos.';
  end if;
  -- Bloquea también la fila de crédito antes de comprobar su estado financiero.
  -- Un valor real registrado (incluso cero) no equivale a un dato ausente.
  perform 1 from public.creditos c where c.venta_id = p_venta_id for update;
  if exists (
    select 1 from public.creditos c
    where c.venta_id = p_venta_id
      and (
        c.estado_conciliacion is distinct from 'pendiente'
        or c.conciliado_at is not null
        or c.importacion_id is not null
        or c.valor_real_financiera is not null
        or exists (select 1 from public.liquidation_operations lo where lo.credito_id = c.id)
        or exists (select 1 from public.credit_portfolio_obligations o where o.credito_id = c.id)
        or exists (select 1 from public.importacion_detalle d where d.credito_id = c.id)
      )
  ) then
    raise exception 'La venta tiene conciliación, importación, liquidación o cartera vinculada. Revisa su reversión en Conciliación o Tesorería antes de anular; no se modificó ningún documento.';
  end if;

  select jsonb_build_object(
    'venta',to_jsonb(v_venta),
    'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.venta_items i where i.venta_id=p_venta_id),'[]'::jsonb),
    'credito',(select to_jsonb(c) from public.creditos c where c.venta_id=p_venta_id)
  ) into v_antes;

  perform set_config('app.ajuste_venta_autorizado','1',true);
  for v_item in select * from public.venta_items where venta_id=p_venta_id order by id for update loop
    if v_item.unidad_id is not null then
      update public.unidades set estado='disponible' where id=v_item.unidad_id and estado='vendido';
    else
      insert into public.stock_cantidad(producto_id,tienda_codigo,cantidad,costo_promedio,updated_at)
      values(v_item.producto_id,v_venta.tienda_codigo,v_item.cantidad,v_item.costo_congelado,now())
      on conflict(producto_id,tienda_codigo) do update
      set cantidad=public.stock_cantidad.cantidad+excluded.cantidad,updated_at=now();
    end if;

    select * into v_mov from public.movimientos
    where referencia_tipo='venta' and referencia_id=p_venta_id::text
      and producto_id=v_item.producto_id and unidad_id is not distinct from v_item.unidad_id
    order by created_at,id limit 1;
    insert into public.movimientos(tipo,tienda_codigo,producto_id,unidad_id,cantidad,costo,precio,referencia_tipo,referencia_id,reverso_de,usuario,nota)
    values('ajuste_entrada',v_venta.tienda_codigo,v_item.producto_id,v_item.unidad_id,v_item.cantidad,
      v_item.costo_congelado,v_item.precio_venta,'anulacion_venta',p_venta_id::text,v_mov.id,auth.uid(),btrim(p_motivo));
  end loop;

  update public.ventas set anulada=true,
    nota=concat_ws(E'
',nullif(nota,''),'ANULADA: '||btrim(p_motivo)) where id=p_venta_id;
  select to_jsonb(v) into v_despues from public.ventas v where id=p_venta_id;

  insert into public.venta_ajustes_administrativos
    (venta_id,tipo,motivo,valores_anteriores,valores_nuevos,usuario_id)
  values(p_venta_id,'anulacion',btrim(p_motivo),v_antes,jsonb_build_object('venta',v_despues),auth.uid())
  returning id into v_ajuste_id;
  insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
  values(auth.uid()::text,'ANULAR_VENTA_ADMINISTRATIVA','ventas',p_venta_id::text,
    jsonb_build_object('ajuste_id',v_ajuste_id,'motivo',btrim(p_motivo),'antes',v_antes,'despues',v_despues));
  return jsonb_build_object('ok',true,'ajuste_id',v_ajuste_id,'venta_id',p_venta_id,'consecutivo',v_venta.consecutivo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.caja_componentes_rango(p_tienda text, p_desde date, p_hasta date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with retenidas as (
    select coalesce(sum(r.monto),0) monto from kora_private.ventas_iniciales_retenidas r
    join public.ventas v on v.id=r.venta_id and v.anulada
    where r.tienda_codigo=p_tienda and v.fecha between p_desde and p_hasta
  ), v as (
    select coalesce(sum(v.total+v.efectivo_devuelto_registrado) filter(where v.tipo='contado'),0) contado,
      coalesce(sum(case when lower(coalesce(c.financiera,''))='addi' and c.medio_pago_complementario is not null and c.medio_pago_complementario<>'efectivo' then 0 else c.cuota_inicial end) filter(where v.tipo='credito'),0) iniciales,
      coalesce(sum(c.valor_esperado_financiera) filter(where v.tipo='credito'),0) cartera,
      count(*) operaciones
    from public.ventas v left join public.creditos c on c.venta_id=v.id
    where v.tienda_codigo=p_tienda and v.fecha between p_desde and p_hasta
      and not coalesce(v.anulada,false)
  ), g as (
    select coalesce(sum(g.monto) filter(where g.estado='aprobado' or
      (cg.preautorizado and g.estado='registrado')),0) gastos,
      count(*) filter(where g.estado='registrado') pendientes
    from public.gastos g left join public.conceptos_gasto cg on cg.id=g.concepto_id
    where g.tienda_codigo=p_tienda and g.fecha between p_desde and p_hasta
  ), m as (
    select coalesce(sum(monto) filter(where tipo in ('otro_ingreso','abono')),0) ingresos,
      coalesce(sum(monto) filter(where tipo in ('transferencia_central',
        'pago_directo_central','retiro','consignacion','devolucion_efectivo')),0) salidas,
      coalesce(sum(monto) filter(where tipo='ajuste_auditoria_entrada'),0)
        -coalesce(sum(monto) filter(where tipo='ajuste_auditoria_salida'),0) ajuste
    from public.movimientos_caja_tienda
    where tienda_codigo=p_tienda and fecha between p_desde and p_hasta
  ) select jsonb_build_object('contado_ventas',v.contado,'iniciales',v.iniciales+retenidas.monto,
    'financiado_ventas',0,'saldo_por_cobrar',v.cartera,'otros_ingresos',m.ingresos,
    'gastos_efectivo',g.gastos,'salidas_explicitas',m.salidas,
    'ajustes_auditoria',m.ajuste,'gastos_pendientes',g.pendientes,
    'operaciones',v.operaciones,
    'neto',v.contado+v.iniciales+retenidas.monto+m.ingresos-g.gastos-m.salidas+m.ajuste)
  from v,g,m,retenidas;
$function$;

CREATE OR REPLACE FUNCTION public.caja_guardar_movimiento()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare fila jsonb; anterior jsonb; tienda text; fecha_mov date; venta uuid;
begin
  fila:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  if tg_op='UPDATE' and tg_table_name='ventas' and
    kora_private.anulacion_con_inicial_retenida_permitida(tg_table_name,tg_op,to_jsonb(old),to_jsonb(new)) then return new; end if;
  if tg_table_name in ('ventas','venta_items') and tg_op in ('UPDATE','DELETE')
    and kora_private.devolucion_parcial_permitida(tg_table_name,tg_op,to_jsonb(old),case when tg_op='UPDATE' then to_jsonb(new) else null end) then
    if tg_op='DELETE' then return old; else return new; end if;
  end if;

  if tg_table_name in ('creditos','venta_items') then
    venta:=(fila->>'venta_id')::uuid;
    select tienda_codigo,fecha into tienda,fecha_mov from public.ventas where id=venta;
  else tienda:=fila->>'tienda_codigo'; fecha_mov:=(fila->>'fecha')::date; end if;

  -- Solo el INSERT exacto de una propuesta auditada que el RPC está autorizando.
  -- El trigger proteger_ajuste_caja y la comprobación final del RPC siguen activos.
  if tg_op='INSERT' and tg_table_schema='public'
    and tg_table_name='movimientos_caja_tienda'
    and fila->>'tipo' in ('ajuste_auditoria_entrada','ajuste_auditoria_salida') then
    if auth.uid() is distinct from '6de0ad26-64af-4966-8cd9-d468880af627'::uuid
      or not exists(select 1 from public.perfiles p
        where p.id=auth.uid() and p.activo and p.rol='gerencia')
      or fecha_mov is distinct from (now() at time zone 'America/Bogota')::date
      or (fila->>'autorizado_por')::uuid is distinct from auth.uid()
      or (fila->>'creado_por')::uuid is distinct from auth.uid()
      or not exists(
        select 1 from public.saldo_ajustes_auditoria a
        where a.id::text=nullif(current_setting('app.saldo_ajuste_id',true),'')
          and a.id::text=fila->>'idempotency_key'
          and a.tienda_codigo=tienda and a.estado='pendiente'
          and a.movimiento_caja_id is null
          and a.caja_objetivo>=0 and a.caja_objetivo<>a.caja_base
          and (fila->>'monto')::numeric=abs(a.caja_objetivo-a.caja_base)
          and fila->>'tipo'=case when a.caja_objetivo>a.caja_base
            then 'ajuste_auditoria_entrada' else 'ajuste_auditoria_salida' end
      ) then
      raise exception 'El movimiento no corresponde a un ajuste auditado autorizado por Gerencia';
    end if;
    return new;
  end if;

  -- El obsequio exacto, pendiente y autorizado no afecta efectivo del corte.
  if tg_table_name in ('ventas','venta_items') and tg_op in ('INSERT','UPDATE')
     and (tg_op = 'INSERT' or (tg_table_name = 'ventas'
       and to_jsonb(old)->>'id' = fila->>'id'
       and to_jsonb(old)->>'tienda_codigo' = fila->>'tienda_codigo'
       and to_jsonb(old)->>'fecha' = fila->>'fecha'
       and to_jsonb(old)->>'tipo' = fila->>'tipo'
       and (to_jsonb(old)->>'total')::numeric = 0))
     and kora_private.venta_cero_autorizada_tras_arqueo(tg_table_name,tg_op,fila,tienda,fecha_mov) then
    return new;
  end if;

  -- Ambas tiendas/fechas se verifican al reasignar, no solo el destino nuevo.
  if tg_op='UPDATE' then
    anterior:=to_jsonb(old);
    if tg_table_name in ('creditos','venta_items') then
      if anterior->>'venta_id' is distinct from fila->>'venta_id' then
        perform public.caja_exigir_apertura(v.tienda_codigo,v.fecha,false) from public.ventas v where v.id=(anterior->>'venta_id')::uuid;
      end if;
    else
      perform public.caja_exigir_apertura(anterior->>'tienda_codigo',(anterior->>'fecha')::date,tg_table_name='gastos');
    end if;
  end if;
  perform public.caja_exigir_apertura(tienda,fecha_mov,tg_table_name='gastos');
  if tg_op='DELETE' then return old; else return new; end if;
end;
$function$;

drop table kora_private.venta_anulaciones_auditadas;

drop function public.anular_venta_administrativa(uuid,text,boolean);
