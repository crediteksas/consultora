-- Crédito de tienda propia. El recibo conserva el origen y autoriza una única salida.
begin;
do $verificar$
declare f record;
begin
  for f in select * from (values
    ('public.anular_venta_administrativa(uuid,text)','d2e881d44cecfcb6364855d45a3d2b36'),
    ('public.anular_venta_administrativa(uuid,text,boolean)','d9d06138f787551391d2b6a9364c8bdb'),
    ('public.caja_guardar_movimiento()','d5dae77eaaab6f1a50998e06a4be4b0d'),
    ('public.caja_componentes_rango(text,date,date)','04f14c34484e3cd54b25f555c0e577e1')
  ) as firmas(nombre,huella) loop
    if (select md5(prosrc) from pg_proc where oid=f.nombre::regprocedure) is distinct from f.huella then
      raise exception 'Cambió %. Revisar antes de instalar',f.nombre;
    end if;
  end loop;
end $verificar$;

create table kora_private.anulaciones_inicial (
  venta_id uuid primary key references public.ventas(id),
  credito_id uuid not null unique references public.creditos(id),
  ajuste_id uuid not null unique references public.venta_ajustes_administrativos(id) deferrable initially deferred,
  tienda_codigo text not null,
  consecutivo bigint not null,
  fecha_venta date not null,
  fecha_efecto date not null check(fecha_efecto >= fecha_venta),
  preserva_arqueo boolean not null,
  inicial_recibida numeric not null check(inicial_recibida between 0 and 9007199254740991 and inicial_recibida=trunc(inicial_recibida)),
  reembolso_efectivo numeric not null check(reembolso_efectivo between 0 and inicial_recibida and reembolso_efectivo=trunc(reembolso_efectivo)),
  vendedor uuid,
  venta_creada_en timestamptz not null,
  autorizado_por uuid not null,
  motivo text not null check(length(btrim(motivo)) between 10 and 500),
  venta_antes jsonb not null,
  venta_prevista jsonb not null,
  transaccion xid8 not null,
  aplicada boolean not null default false,
  created_at timestamptz not null default now()
);
alter table kora_private.anulaciones_inicial enable row level security;
revoke all on kora_private.anulaciones_inicial from public,anon,authenticated,service_role;
create index inicial_origen on kora_private.anulaciones_inicial(tienda_codigo,fecha_venta) where aplicada;
create index inicial_salida on kora_private.anulaciones_inicial(tienda_codigo,fecha_efecto) where aplicada;

-- Preservar los permisos y los demás controles de las funciones existentes.
do $integrar$
declare
  fn regprocedure;
  def text;
  ancla text;
begin
  fn:='public.anular_venta_administrativa(uuid,text,boolean)'::regprocedure;
  def:=pg_get_functiondef(fn);
  ancla:='  select * into v_registro from kora_private.venta_anulaciones_auditadas';
  if strpos(def,ancla)=0 then raise exception 'Firma de anulación inesperada'; end if;
  -- El envoltorio de dos parámetros también pasa por aquí.
  execute replace(def,ancla,$bloqueo$  if v_venta.tipo is distinct from 'contado' or exists(select 1 from public.creditos where venta_id=p_venta_id) then
    -- Solo se admite repetir un recibo antiguo ya aplicado, con el mismo operador y motivo.
    if coalesce(v_venta.anulada,false) and exists(
      select 1 from kora_private.venta_anulaciones_auditadas a where a.venta_id=p_venta_id and a.aplicada
        and a.autorizado_por=auth.uid() and a.motivo=btrim(p_motivo)
    ) then
      null;
    elsif coalesce(v_venta.anulada,false) then
      raise exception 'La venta ya está anulada. Revisa el historial';
    else
      raise exception 'Actualiza Ventas y elige cuánto devolver de la inicial del crédito';
    end if;
  end if;
$bloqueo$||ancla);

  fn:='public.caja_guardar_movimiento()'::regprocedure;
  def:=pg_get_functiondef(fn);
  ancla:=$ancla$  if tg_table_schema='public' and tg_table_name='ventas' and tg_op='UPDATE' then$ancla$;
  if strpos(def,ancla)=0 then raise exception 'Guarda de caja inesperada'; end if;
  execute replace(def,ancla,ancla||$permiso$
    if old.tipo='credito' and not coalesce(old.anulada,false) and new.anulada
      and auth.uid() is not null and coalesce(public.es_central(),false)
      and exists(select 1 from kora_private.anulaciones_inicial a
        where a.venta_id=old.id and not a.aplicada and a.transaccion=pg_current_xact_id()
          and a.autorizado_por=auth.uid() and a.fecha_efecto=(now() at time zone 'America/Bogota')::date
          and a.venta_antes=to_jsonb(old) and a.venta_prevista=to_jsonb(new))
    then return new; end if;$permiso$);

  -- La consulta heredada suma los mismos importes sin cambiar sus reglas de acceso.
  fn:=to_regprocedure('public.obtener_cuadre_caja(text,date)');
  if fn is not null then
    if (select md5(prosrc) from pg_proc where oid=fn)<>'81cadefb56549dd333630a481e7aec5f' then
      raise exception 'Revisar el cuadre heredado';
    end if;
    ancla:='  v_esperado := v_apertura + v_contado_ventas';
    if strpos(pg_get_functiondef(fn),ancla||' + v_iniciales - v_gastos - v_salidas;')=0 then
      raise exception 'Fórmula de cuadre inesperada';
    end if;
    execute replace(pg_get_functiondef(fn),ancla,$cuadre$  select v_iniciales+coalesce(sum(inicial_recibida) filter(where fecha_venta=p_fecha),0),
         v_salidas+coalesce(sum(reembolso_efectivo) filter(where fecha_efecto=p_fecha),0)
  into v_iniciales,v_salidas from kora_private.anulaciones_inicial
  where aplicada and tienda_codigo=p_tienda_codigo and (fecha_venta=p_fecha or fecha_efecto=p_fecha);
$cuadre$||ancla);
  end if;
end $integrar$;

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
  ), inicial as (
    select * from kora_private.anulaciones_inicial
    where tienda_codigo=p_tienda and aplicada
      and (fecha_venta between p_desde and p_hasta or fecha_efecto between p_desde and p_hasta)
  ), devoluciones as (
    select coalesce(sum(inicial_recibida) filter(where fecha_venta between p_desde and p_hasta),0) origen,
      coalesce(sum(reembolso_efectivo) filter(where fecha_efecto between p_desde and p_hasta),0) salida,
      count(*) filter(where fecha_venta between p_desde and p_hasta) operaciones from inicial
  ), libro as (
    select venta_id,consecutivo,ajuste_id,fecha_venta fecha,venta_creada_en registro,
      vendedor usuario,autorizado_por,efectivo_original importe,'cobro_original'::text clase
    from anulaciones where p_desde=p_hasta and fecha_venta=p_desde
    union all
    select venta_id,consecutivo,ajuste_id,fecha_efecto,created_at,autorizado_por,autorizado_por,
      -efectivo_original,'anulacion' from anulaciones where p_desde=p_hasta and fecha_efecto=p_desde
    union all
    select venta_id,consecutivo,ajuste_id,fecha_venta,venta_creada_en,vendedor,autorizado_por,
      inicial_recibida,'cobro_inicial' from inicial where p_desde=p_hasta and fecha_venta=p_desde and inicial_recibida>0
    union all
    select venta_id,consecutivo,ajuste_id,fecha_efecto,created_at,autorizado_por,autorizado_por,
      -reembolso_efectivo,'devolucion_inicial' from inicial where p_desde=p_hasta and fecha_efecto=p_desde and reembolso_efectivo>0
  ), retenidas as (
    select coalesce(sum(r.monto),0) monto from kora_private.ventas_iniciales_retenidas r
    join public.ventas v on v.id=r.venta_id and v.anulada
    where not exists(select 1 from inicial i where i.venta_id=r.venta_id) and r.tienda_codigo=p_tienda and v.fecha between p_desde and p_hasta
  ), v as (
    select coalesce(sum(v.total+v.efectivo_devuelto_registrado) filter(where v.tipo='contado'),0) contado,
      coalesce(sum(case when lower(coalesce(c.financiera,'')) in ('addi','brilla') and c.medio_pago_complementario is not null and c.medio_pago_complementario<>'efectivo' then 0 else c.cuota_inicial end) filter(where v.tipo='credito'),0) iniciales,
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
  ) select jsonb_build_object('contado_ventas',v.contado+efectos.origen,'iniciales',v.iniciales+retenidas.monto+devoluciones.origen,
    'financiado_ventas',0,'saldo_por_cobrar',v.cartera,'otros_ingresos',m.ingresos,
    'gastos_efectivo',g.gastos,'salidas_explicitas',m.salidas,
    'ajustes_auditoria',m.ajuste-efectos.salida-devoluciones.salida,'anulaciones_ventas',efectos.salida+devoluciones.salida,'gastos_pendientes',g.pendientes,
    'operaciones',v.operaciones+efectos.operaciones+devoluciones.operaciones,
    'anulaciones_libro',coalesce((select jsonb_agg(to_jsonb(l) order by l.registro,l.ajuste_id,l.clase) from libro l),'[]'::jsonb),
    'neto',v.contado+v.iniciales+retenidas.monto+devoluciones.origen+m.ingresos-g.gastos-m.salidas+m.ajuste+efectos.origen-efectos.salida-devoluciones.salida)
  from v,g,m,retenidas,efectos,devoluciones;
$function$;

create function public.anular_credito_con_devolucion(
  p_venta_id uuid, p_credito_id uuid, p_inicial_esperada numeric, p_devolver numeric,
  p_motivo text, p_articulos_recibidos boolean, p_actor uuid)
 returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp
as $function$
declare
  c_activo public.creditos%rowtype;
  resumen jsonb;
  v_venta public.ventas%rowtype;
  v_item record;
  v_mov record;
  v_antes jsonb;
  v_despues jsonb;
  v_ajuste_id uuid:=gen_random_uuid();
  v_tienda text;
  v_registro kora_private.anulaciones_inicial%rowtype;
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
  if p_actor is distinct from auth.uid() or not exists(
    select 1 from public.perfiles where id=auth.uid() and activo and rol in ('gerencia','auditoria') for share
  ) then raise exception 'La sesión o los permisos cambiaron'; end if;
  if p_articulos_recibidos is not true then raise exception 'Confirma la devolución de los artículos'; end if;
  if p_devolver is null or p_inicial_esperada is null or p_devolver<>trunc(p_devolver)
    or p_inicial_esperada not between 0 and 9007199254740991 or p_devolver not between 0 and p_inicial_esperada then
    raise exception 'Indica un valor entero entre cero y la inicial recibida';
  end if;
  if p_motivo is null or length(btrim(p_motivo))>500 or length(regexp_replace(p_motivo,'^[[:space:]]+|[[:space:]]+$','','g'))<10 then
    raise exception 'Explica el motivo de la anulación (mínimo 10 caracteres)';
  end if;
  -- Mismo candado que los arqueos; adquirirlo antes de bloquear la venta.
  select tienda_codigo into v_tienda from public.ventas where id=p_venta_id;
  if v_tienda is null then raise exception 'Venta no encontrada'; end if;
  -- La rectificación privada toma este candado antes de bloquear la venta.
  perform pg_advisory_xact_lock(hashtextextended('retencion-venta:'||p_venta_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended('caja-arrastre:'||v_tienda,0));
  select * into v_venta from public.ventas where id=p_venta_id for update;
  if not found then raise exception 'Venta no encontrada'; end if;
  if v_venta.tienda_codigo is distinct from v_tienda then raise exception 'La tienda de la venta cambió. Actualiza e intenta de nuevo'; end if;
  select * into v_registro from kora_private.anulaciones_inicial where venta_id=p_venta_id;
  if found then
    if not (v_registro.aplicada and coalesce(v_venta.anulada,false))
      or v_registro.credito_id is distinct from p_credito_id or v_registro.autorizado_por<>auth.uid()
      or v_registro.motivo<>btrim(p_motivo) or v_registro.inicial_recibida<>p_inicial_esperada
      or v_registro.reembolso_efectivo<>p_devolver then
      raise exception 'Ya existe una anulación con datos diferentes o sin confirmar. Revisa el historial';
    end if;
    select valores_nuevos-'venta' into resumen from public.venta_ajustes_administrativos
      where id=v_registro.ajuste_id and venta_id=p_venta_id and tipo='anulacion' and estado='aplicado';
    if resumen is null then raise exception 'Ajuste sin confirmar'; end if;
    return resumen||jsonb_build_object('ok',true,'ya_aplicado',true);
  end if;
  if v_venta.tipo is distinct from 'credito' or not exists(
    select 1 from public.origenes where codigo=v_tienda and activo and tipo='propia'
  ) then raise exception 'Se requiere una venta a crédito de tienda propia activa'; end if;
  if coalesce(v_venta.anulada,false)
     or exists(select 1 from kora_private.ventas_iniciales_retenidas where venta_id=p_venta_id)
     or exists(select 1 from kora_private.venta_anulaciones_auditadas where venta_id=p_venta_id)
     or exists(select 1 from public.venta_ajustes_administrativos where venta_id=p_venta_id and tipo='anulacion')
     or exists(select 1 from public.venta_devoluciones where venta_id=p_venta_id)
     or v_venta.efectivo_devuelto_registrado is distinct from 0 then
    raise exception 'Hay una anulación, devolución o retención anterior. Revisa el historial';
  end if;
  perform public.caja_exigir_apertura(v_tienda,v_hoy,false);
  if exists(select 1 from public.caja_cortes where tienda_codigo=v_tienda and fecha=v_hoy and estado='observada')
    then raise exception 'El arqueo de hoy tiene una diferencia o gastos pendientes. Revisa la caja con Gestión antes de anular'; end if;
  if exists(select 1 from public.caja_diaria where tienda_codigo=v_tienda and fecha=v_hoy and estado='cerrada')
    then raise exception 'La caja de hoy está cerrada'; end if;
  if v_venta.fecha is null or v_venta.fecha>v_hoy or v_venta.total is null or v_venta.total<0 then
    raise exception 'La fecha o el total de la venta no es válido para anular';
  end if;
  v_cerrada:=exists(select 1 from public.caja_cortes where tienda_codigo=v_tienda
    and fecha>=v_venta.fecha and estado in ('validada','autorizada'));
  if exists (
    select 1 from public.periodos p
    where p.tienda_codigo = v_venta.tienda_codigo
      and (v_venta.fecha between p.fecha_inicio and p.fecha_fin or v_hoy between p.fecha_inicio and p.fecha_fin)
  ) then
    raise exception 'La venta pertenece a un período cerrado. No se puede corregir ni anular desde documentos.';
  end if;
  select * into strict c_activo from public.creditos where venta_id=p_venta_id for update;
  if c_activo.id is distinct from p_credito_id or c_activo.cuota_inicial is distinct from p_inicial_esperada
    or c_activo.cuota_inicial>v_venta.total or c_activo.cuota_inicial<>trunc(c_activo.cuota_inicial)
    then raise exception 'El crédito o la inicial cambió. Vuelve a consultar la venta'; end if;
  if p_inicial_esperada>0 and (nullif(btrim(c_activo.financiera),'') is null
    or c_activo.medio_pago_complementario<>'efectivo'
    or (lower(btrim(c_activo.financiera)) in ('addi','brilla') and c_activo.medio_pago_complementario is null))
    then raise exception 'Inicial sin respaldo en efectivo. Revisa el medio de pago con Tesorería'; end if;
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

  -- El flujo privado de compensaciones tiene su propia reversión y su propio recibo.
  if exists(select 1 from public.venta_items i join public.unidades u on u.id=i.unidad_id
    where i.venta_id=p_venta_id and (
      exists(select 1 from public.retail_b2b_compensations b where b.imei=u.imei and b.store_code=v_tienda
        and b.platform=c_activo.financiera and b.reversed_at is null)
      or exists(select 1 from public.liquidation_operations l where l.imei=u.imei and l.origen_codigo=v_tienda
        and l.plataforma=c_activo.financiera and l.credito_id is null)
    )) then raise exception 'El IMEI tiene liquidación o compensación vinculada. Revisa su reversión'; end if;
  if exists(select 1 from ecredit_private.ecredit_liquidaciones where venta_id=p_venta_id) then
    raise exception 'La venta eCredit ya fue liquidada';
  end if;
  perform 1 from public.addi_liquidaciones where venta_id=p_venta_id for update;
  if exists(select 1 from public.addi_liquidaciones a where a.venta_id=p_venta_id
    and (a.estado is distinct from 'pendiente_revision' or a.cobro_expected_id is not null)) then
    raise exception 'Addi ya tiene revisión o cobro vinculado. Revisa su conciliación';
  end if;
  select jsonb_build_object(
    'venta',to_jsonb(v_venta),
    'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.venta_items i where i.venta_id=p_venta_id),'[]'::jsonb),
    'credito',(select to_jsonb(c) from public.creditos c where c.venta_id=p_venta_id)
  ) into v_antes;

  if not exists(select 1 from public.venta_items where venta_id=p_venta_id) then
    raise exception 'La venta no tiene artículos verificables para devolver';
  end if;
  v_nota:=concat_ws(E'\n',nullif(v_venta.nota,''),'ANULADA: '||btrim(p_motivo));
  v_caja_antes:=(public.caja_calcular_interno(v_tienda,v_hoy)->>'esperado')::numeric;
  insert into kora_private.anulaciones_inicial
    (venta_id,credito_id,ajuste_id,tienda_codigo,consecutivo,fecha_venta,fecha_efecto,preserva_arqueo,
     inicial_recibida,reembolso_efectivo,vendedor,venta_creada_en,autorizado_por,motivo,venta_antes,venta_prevista,transaccion)
  values(p_venta_id,p_credito_id,v_ajuste_id,v_tienda,v_venta.consecutivo,v_venta.fecha,v_hoy,v_cerrada,
    c_activo.cuota_inicial,p_devolver,v_venta.vendedor,v_venta.created_at,auth.uid(),btrim(p_motivo),
    to_jsonb(v_venta),to_jsonb(v_venta)||jsonb_build_object('anulada',true,'nota',v_nota),pg_current_xact_id());
  v_contexto:=current_setting('app.ajuste_venta_autorizado',true);
  perform set_config('app.ajuste_venta_autorizado','1',true);
  for v_item in select * from public.venta_items where venta_id=p_venta_id order by id for update loop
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
    if v_item.unidad_id is not null then
      if (v_item.cantidad<>1 or not exists(select 1 from public.unidades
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
  if not found then raise exception 'No se actualizó la venta'; end if;
  perform set_config('app.ajuste_venta_autorizado',coalesce(v_contexto,''),true);
  update kora_private.anulaciones_inicial set aplicada=true where venta_id=p_venta_id;
  v_caja_despues:=(public.caja_calcular_interno(v_tienda,v_hoy)->>'esperado')::numeric;
  if v_caja_antes is null or v_caja_despues is distinct from v_caja_antes-p_devolver then
    raise exception 'El reembolso no cuadra con caja. No se aplicó ningún cambio';
  end if;
  select to_jsonb(v) into strict v_despues from public.ventas v where id=p_venta_id and anulada;
  resumen:=jsonb_build_object('ajuste_id',v_ajuste_id,'venta_id',p_venta_id,'credito_id',p_credito_id,
    'consecutivo',v_venta.consecutivo,'preserva_arqueo',v_cerrada,'fecha_efecto',v_hoy,
    'inicial_recibida',c_activo.cuota_inicial,'reembolso_autorizado',p_devolver,
    'sin_devolver',c_activo.cuota_inicial-p_devolver,'ajuste_caja',-p_devolver);
  insert into public.venta_ajustes_administrativos
    (id,venta_id,tipo,motivo,valores_anteriores,valores_nuevos,usuario_id)
  values(v_ajuste_id,p_venta_id,'anulacion',btrim(p_motivo),v_antes,
    resumen||jsonb_build_object('venta',v_despues),auth.uid());
  insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
  values(auth.uid()::text,'ANULAR_VENTA_ADMINISTRATIVA','ventas',p_venta_id::text,
    resumen||jsonb_build_object('motivo',btrim(p_motivo),'antes',v_antes,'despues',v_despues));
  return resumen||jsonb_build_object('ok',true,'ya_aplicado',false);
end;
$function$;
revoke all on function public.anular_credito_con_devolucion(uuid,uuid,numeric,numeric,text,boolean,uuid) from public,anon,authenticated,service_role;
grant execute on function public.anular_credito_con_devolucion(uuid,uuid,numeric,numeric,text,boolean,uuid) to authenticated;
commit;
