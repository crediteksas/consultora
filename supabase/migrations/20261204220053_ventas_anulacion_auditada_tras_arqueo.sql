-- Anulación de contado tras arqueo: conserva el cierre y registra el efecto hoy.
-- No aplica ninguna anulación durante la instalación.
do $preflight$
begin
  if md5(pg_get_functiondef('public.anular_venta_administrativa(uuid,text)'::regprocedure)) <> '6478af257e941ba13839f31350c5d861'
    or md5(pg_get_functiondef('public.caja_guardar_movimiento()'::regprocedure)) <> '9d7b70508e9bb4e4268fd8382cf041ad'
    or md5(pg_get_functiondef('public.caja_componentes_rango(text,date,date)'::regprocedure)) <> '820213073d29676b31c6448ae4c2e820' then
    raise exception 'Las funciones de ventas o caja cambiaron. Revisar la migración antes de instalar.';
  end if;
end $preflight$;

create table kora_private.venta_anulaciones_auditadas (
  venta_id uuid primary key references public.ventas(id),
  ajuste_id uuid not null unique references public.venta_ajustes_administrativos(id) deferrable initially deferred,
  tienda_codigo text not null,
  consecutivo bigint not null,
  fecha_venta date not null,
  fecha_efecto date not null,
  preserva_arqueo boolean not null,
  efectivo_original numeric not null check(efectivo_original >= 0),
  devolucion_total_autorizada boolean not null,
  reembolso_autorizado numeric not null check(reembolso_autorizado >= 0),
  vendedor uuid,
  venta_creada_en timestamptz not null,
  autorizado_por uuid not null,
  motivo text not null check(length(btrim(motivo)) >= 10),
  venta_antes jsonb not null,
  venta_prevista jsonb not null,
  transaccion xid8 not null,
  aplicada boolean not null default false,
  created_at timestamptz not null default now(),
  check(fecha_efecto >= fecha_venta),
  check(preserva_arqueo or efectivo_original = 0),
  check(not preserva_arqueo or (devolucion_total_autorizada and reembolso_autorizado = efectivo_original))
);
comment on column kora_private.venta_anulaciones_auditadas.efectivo_original is 'Cobro histórico que se conserva exclusivamente cuando existe arqueo validado; cero en días abiertos.';
comment on column kora_private.venta_anulaciones_auditadas.reembolso_autorizado is 'Importe de contado expresamente autorizado; cero con API antigua sin confirmación. No acredita entrega física de dinero.';
alter table kora_private.venta_anulaciones_auditadas enable row level security;
revoke all on table kora_private.venta_anulaciones_auditadas from public,anon,authenticated,service_role;
create index venta_anulaciones_auditadas_efecto_idx on kora_private.venta_anulaciones_auditadas(tienda_codigo,fecha_efecto) where preserva_arqueo and aplicada;
create index venta_anulaciones_auditadas_origen_idx on kora_private.venta_anulaciones_auditadas(tienda_codigo,fecha_venta) where preserva_arqueo and aplicada;

CREATE OR REPLACE FUNCTION public.caja_guardar_movimiento()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare fila jsonb; anterior jsonb; tienda text; fecha_mov date; venta uuid;
begin
  fila:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  -- Excepción de una sola venta exacta, creada por el RPC en esta transacción.
  -- El cliente no puede crear el permiso ni activarlo mediante un setting.
  if tg_table_schema='public' and tg_table_name='ventas' and tg_op='UPDATE' then
    if auth.uid() is not null and coalesce(public.es_central(),false) and exists(
      select 1 from kora_private.venta_anulaciones_auditadas a
      where a.venta_id=old.id and a.preserva_arqueo and not a.aplicada
        and a.transaccion=pg_current_xact_id() and a.autorizado_por=auth.uid()
        and a.fecha_efecto=(now() at time zone 'America/Bogota')::date
        and a.venta_antes=to_jsonb(old) and a.venta_prevista=to_jsonb(new)
        and old.tipo='contado' and not coalesce(old.anulada,false) and new.anulada
    ) then return new; end if;
  end if;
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

CREATE OR REPLACE FUNCTION public.caja_componentes_rango(p_tienda text, p_desde date, p_hasta date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with anulaciones as (
    select a.* from kora_private.venta_anulaciones_auditadas a
    where a.tienda_codigo=p_tienda and a.preserva_arqueo and a.aplicada
      and (a.fecha_venta between p_desde and p_hasta or a.fecha_efecto between p_desde and p_hasta)
  ), efectos as (
    select coalesce(sum(efectivo_original) filter(where fecha_venta between p_desde and p_hasta),0) origen,
      coalesce(sum(efectivo_original) filter(where fecha_efecto between p_desde and p_hasta),0) salida,
      count(*) filter(where fecha_venta between p_desde and p_hasta) operaciones
    from anulaciones
  ), libro as (
    select venta_id,consecutivo,ajuste_id,fecha_venta fecha,venta_creada_en registro,
      vendedor usuario,autorizado_por,efectivo_original importe,'cobro_original'::text clase
    from anulaciones where p_desde=p_hasta and fecha_venta=p_desde
    union all
    select venta_id,consecutivo,ajuste_id,fecha_efecto,created_at,autorizado_por,autorizado_por,
      -efectivo_original,'anulacion' from anulaciones where p_desde=p_hasta and fecha_efecto=p_desde
  ), retenidas as (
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
  ) select jsonb_build_object('contado_ventas',v.contado+efectos.origen,'iniciales',v.iniciales+retenidas.monto,
    'financiado_ventas',0,'saldo_por_cobrar',v.cartera,'otros_ingresos',m.ingresos,
    'gastos_efectivo',g.gastos,'salidas_explicitas',m.salidas,
    'ajustes_auditoria',m.ajuste-efectos.salida,'anulaciones_ventas',efectos.salida,'gastos_pendientes',g.pendientes,
    'operaciones',v.operaciones+efectos.operaciones,
    'anulaciones_libro',coalesce((select jsonb_agg(to_jsonb(l) order by l.registro,l.ajuste_id,l.clase) from libro l),'[]'::jsonb),
    'neto',v.contado+v.iniciales+retenidas.monto+m.ingresos-g.gastos-m.salidas+m.ajuste+efectos.origen-efectos.salida)
  from v,g,m,retenidas,efectos;
$function$;

CREATE OR REPLACE FUNCTION public.anular_venta_administrativa(p_venta_id uuid, p_motivo text, p_confirmar_devolucion_total boolean)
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
  v_ajuste_id uuid:=gen_random_uuid();
  v_tienda text;
  v_registro kora_private.venta_anulaciones_auditadas%rowtype;
  v_cerrada boolean;
  v_hoy date:=(now() at time zone 'America/Bogota')::date;
  v_nota text;
  v_caja_antes numeric;
  v_caja_despues numeric;
  v_mov_count bigint;
  v_contexto text;
begin
  if auth.uid() is null or not coalesce(public.es_central(), false) then
    raise exception 'Solo Gerencia o Auditoría pueden anular ventas';
  end if;
  if p_motivo is null or length(btrim(p_motivo)) < 10 then
    raise exception 'Explica el motivo de la anulación (mínimo 10 caracteres)';
  end if;
  -- Mismo candado que los arqueos; adquirirlo antes de bloquear la venta.
  select tienda_codigo into v_tienda from public.ventas where id=p_venta_id;
  if v_tienda is null then raise exception 'Venta no encontrada'; end if;
  perform pg_advisory_xact_lock(hashtextextended('caja-arrastre:'||v_tienda,0));
  select * into v_venta from public.ventas where id=p_venta_id for update;
  if not found then raise exception 'Venta no encontrada'; end if;
  if v_venta.tienda_codigo is distinct from v_tienda then raise exception 'La tienda de la venta cambió. Actualiza e intenta de nuevo'; end if;
  select * into v_registro from kora_private.venta_anulaciones_auditadas where venta_id=p_venta_id;
  if coalesce(v_venta.anulada,false) then
    if found and v_registro.aplicada and exists(select 1 from public.venta_ajustes_administrativos a
      where a.id=v_registro.ajuste_id and a.venta_id=p_venta_id and a.tipo='anulacion' and a.estado='aplicado') then
      return jsonb_build_object('ok',true,'ya_aplicado',true,'ajuste_id',v_registro.ajuste_id,
        'venta_id',p_venta_id,'consecutivo',v_venta.consecutivo,'preserva_arqueo',v_registro.preserva_arqueo,
        'fecha_efecto',v_registro.fecha_efecto,'ajuste_caja',-v_registro.efectivo_original);
    end if;
    raise exception 'La venta ya está anulada';
  end if;
  if found then raise exception 'La venta tiene una anulación inconclusa; requiere revisión'; end if;
  if v_venta.fecha is null or v_venta.fecha>v_hoy or v_venta.total is null or v_venta.total<0 then
    raise exception 'La fecha o el total de la venta no es válido para anular';
  end if;
  v_cerrada:=exists(select 1 from public.caja_cortes where tienda_codigo=v_tienda
    and fecha>=v_venta.fecha and estado in ('validada','autorizada'));
  if v_cerrada and p_confirmar_devolucion_total is distinct from true then
    raise exception 'Confirma la devolución de los artículos y autoriza el reembolso total desde la caja de la tienda';
  end if;
  if v_cerrada and (v_venta.tipo is distinct from 'contado' or exists(select 1 from public.creditos where venta_id=p_venta_id)) then
    raise exception 'La venta a crédito tiene arqueo validado. Revisa primero su reversión en Conciliación o Tesorería';
  end if;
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

  if v_cerrada and not exists(select 1 from public.venta_items where venta_id=p_venta_id) then
    raise exception 'La venta no tiene artículos verificables para devolver';
  end if;
  v_nota:=concat_ws(E'\n',nullif(v_venta.nota,''),'ANULADA: '||btrim(p_motivo));
  if v_cerrada then
    v_caja_antes:=(public.caja_calcular_interno(v_tienda,v_hoy)->>'esperado')::numeric;
  end if;
  insert into kora_private.venta_anulaciones_auditadas
    (venta_id,ajuste_id,tienda_codigo,consecutivo,fecha_venta,fecha_efecto,preserva_arqueo,
     efectivo_original,devolucion_total_autorizada,reembolso_autorizado,vendedor,venta_creada_en,autorizado_por,motivo,venta_antes,venta_prevista,transaccion)
  values(p_venta_id,v_ajuste_id,v_tienda,v_venta.consecutivo,v_venta.fecha,
    case when v_cerrada then v_hoy else v_venta.fecha end,v_cerrada,
    case when v_cerrada then v_venta.total else 0 end,p_confirmar_devolucion_total is true,
    case when p_confirmar_devolucion_total is true and v_venta.tipo='contado' then v_venta.total else 0 end,v_venta.vendedor,v_venta.created_at,
    auth.uid(),btrim(p_motivo),to_jsonb(v_venta),to_jsonb(v_venta)||jsonb_build_object('anulada',true,'nota',v_nota),pg_current_xact_id());
  v_contexto:=current_setting('app.ajuste_venta_autorizado',true);
  perform set_config('app.ajuste_venta_autorizado','1',true);
  for v_item in select * from public.venta_items where venta_id=p_venta_id order by id for update loop
    if v_cerrada then
    if v_item.cantidad is null or v_item.cantidad<=0 or v_item.costo_congelado is null or v_item.costo_congelado<0 then
      raise exception 'El artículo no tiene cantidad o costo verificable';
    end if;
    select count(*) into v_mov_count from public.movimientos
      where referencia_tipo='venta' and referencia_id=p_venta_id::text and tipo='venta'
        and tienda_codigo=v_tienda and producto_id=v_item.producto_id
        and unidad_id is not distinct from v_item.unidad_id;
    if v_mov_count<>1 then raise exception 'La salida de inventario no es única. Requiere revisión'; end if;
    select * into v_mov from public.movimientos
      where referencia_tipo='venta' and referencia_id=p_venta_id::text and tipo='venta'
        and tienda_codigo=v_tienda and producto_id=v_item.producto_id
        and unidad_id is not distinct from v_item.unidad_id for update;
    if v_mov.cantidad is distinct from v_item.cantidad or exists(select 1 from public.movimientos where reverso_de=v_mov.id) then
      raise exception 'La salida de inventario cambió o ya tiene una reversión';
    end if;
    else
      -- Preserve the existing matching rule for sales without a validated close.
      select * into v_mov from public.movimientos
        where referencia_tipo='venta' and referencia_id=p_venta_id::text
          and producto_id=v_item.producto_id and unidad_id is not distinct from v_item.unidad_id
        order by created_at,id limit 1;
    end if;
    if v_item.unidad_id is not null then
      if v_cerrada and (v_item.cantidad<>1 or not exists(select 1 from public.unidades
        where id=v_item.unidad_id and producto_id=v_item.producto_id and tienda_actual=v_tienda and estado='vendido' for update)) then
        raise exception 'La unidad ya cambió de estado o tienda';
      end if;
      update public.unidades set estado='disponible' where id=v_item.unidad_id and estado='vendido';
    else
      insert into public.stock_cantidad(producto_id,tienda_codigo,cantidad,costo_promedio,updated_at)
      values(v_item.producto_id,v_venta.tienda_codigo,v_item.cantidad,v_item.costo_congelado,now())
      on conflict(producto_id,tienda_codigo) do update
      set cantidad=public.stock_cantidad.cantidad+excluded.cantidad,updated_at=now();
    end if;

    insert into public.movimientos(tipo,tienda_codigo,producto_id,unidad_id,cantidad,costo,precio,referencia_tipo,referencia_id,reverso_de,usuario,nota)
    values('ajuste_entrada',v_venta.tienda_codigo,v_item.producto_id,v_item.unidad_id,v_item.cantidad,
      v_item.costo_congelado,v_item.precio_venta,'anulacion_venta',p_venta_id::text,v_mov.id,auth.uid(),btrim(p_motivo));
  end loop;

  update public.ventas set anulada=true,nota=v_nota where id=p_venta_id;
  perform set_config('app.ajuste_venta_autorizado',coalesce(v_contexto,''),true);
  update kora_private.venta_anulaciones_auditadas set aplicada=true where venta_id=p_venta_id;
  if v_cerrada then
    v_caja_despues:=(public.caja_calcular_interno(v_tienda,v_hoy)->>'esperado')::numeric;
    if v_caja_despues is distinct from v_caja_antes-v_venta.total then
      raise exception 'La anulación no cuadra con el ajuste de caja; no se aplicó ningún cambio';
    end if;
  end if;
  select to_jsonb(v) into v_despues from public.ventas v where id=p_venta_id;

  insert into public.venta_ajustes_administrativos
    (id,venta_id,tipo,motivo,valores_anteriores,valores_nuevos,usuario_id)
  values(v_ajuste_id,p_venta_id,'anulacion',btrim(p_motivo),v_antes,jsonb_build_object('venta',v_despues,
    'preserva_arqueo',v_cerrada,'fecha_efecto',case when v_cerrada then v_hoy else v_venta.fecha end,
    'ajuste_caja',case when v_cerrada then -v_venta.total else 0 end,
    'devolucion_total_autorizada',p_confirmar_devolucion_total is true,
    'reembolso_autorizado',case when p_confirmar_devolucion_total is true and v_venta.tipo='contado' then v_venta.total else 0 end),auth.uid())
  returning id into v_ajuste_id;
  insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
  values(auth.uid()::text,'ANULAR_VENTA_ADMINISTRATIVA','ventas',p_venta_id::text,
    jsonb_build_object('ajuste_id',v_ajuste_id,'motivo',btrim(p_motivo),'antes',v_antes,'despues',v_despues,
      'devolucion_total_autorizada',p_confirmar_devolucion_total is true,
      'reembolso_autorizado',case when p_confirmar_devolucion_total is true and v_venta.tipo='contado' then v_venta.total else 0 end));
  return jsonb_build_object('ok',true,'ya_aplicado',false,'ajuste_id',v_ajuste_id,'venta_id',p_venta_id,
    'consecutivo',v_venta.consecutivo,'preserva_arqueo',v_cerrada,
    'fecha_efecto',case when v_cerrada then v_hoy else v_venta.fecha end,
    'ajuste_caja',case when v_cerrada then -v_venta.total else 0 end);
end;
$function$;

-- Preserve the existing endpoint's direct ACL exactly, including grant options.
-- Never infer production permissions from fictional fixtures or widen to new roles.
do $acl$
declare
  old_oid oid := 'public.anular_venta_administrativa(uuid,text)'::regprocedure;
  new_oid oid := 'public.anular_venta_administrativa(uuid,text,boolean)'::regprocedure;
  old_owner oid; new_owner oid; permission record; recipient text;
begin
  select proowner into old_owner from pg_catalog.pg_proc where oid=old_oid;
  select proowner into new_owner from pg_catalog.pg_proc where oid=new_oid;
  if old_owner is distinct from new_owner then
    raise exception 'Los propietarios de las dos firmas no coinciden';
  end if;
  if exists (
    select 1 from pg_catalog.pg_proc p,
      lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    where p.oid=old_oid and (a.grantee=0 or a.grantee='anon'::regrole or a.grantor<>old_owner)
  ) then raise exception 'La ACL anterior requiere revisión; no se ampliarán permisos'; end if;
  for permission in
    select distinct a.grantee from pg_catalog.pg_proc p,
      lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    where p.oid=new_oid
  loop
    recipient:=case when permission.grantee=0 then 'PUBLIC' else pg_catalog.quote_ident(pg_catalog.pg_get_userbyid(permission.grantee)) end;
    execute 'revoke all on function public.anular_venta_administrativa(uuid,text,boolean) from '||recipient;
  end loop;
  for permission in
    select a.* from pg_catalog.pg_proc p,
      lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    where p.oid=old_oid
  loop
    execute 'grant execute on function public.anular_venta_administrativa(uuid,text,boolean) to '
      ||pg_catalog.quote_ident(pg_catalog.pg_get_userbyid(permission.grantee))
      ||case when permission.is_grantable then ' with grant option' else '' end;
  end loop;
  if exists (
    with acl as (
      select p.oid,a.grantor,a.grantee,a.privilege_type,a.is_grantable
      from pg_catalog.pg_proc p,
        lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
      where p.oid in (old_oid,new_oid)
    ), old_acl as (select grantor,grantee,privilege_type,is_grantable from acl where oid=old_oid),
       new_acl as (select grantor,grantee,privilege_type,is_grantable from acl where oid=new_oid)
    (select * from old_acl except select * from new_acl)
    union all
    (select * from new_acl except select * from old_acl)
  ) then raise exception 'La ACL nueva no coincide exactamente con la anterior'; end if;
end $acl$;

-- Old tabs retain the two-argument API; a closed day requires the new confirmation.
-- Existing owner, ACL and signature of this wrapper are preserved by replacement.
create or replace function public.anular_venta_administrativa(p_venta_id uuid,p_motivo text)
returns jsonb language sql security definer set search_path=public,pg_temp as $$
  select public.anular_venta_administrativa(p_venta_id,p_motivo,false);
$$;
