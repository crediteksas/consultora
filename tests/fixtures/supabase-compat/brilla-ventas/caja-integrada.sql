-- Funciones de caja. El UUID fijo de un ajuste administrativo ajeno se sustituyó por uno ficticio.
alter table public.ventas add column efectivo_devuelto_registrado numeric default 0,add column created_at timestamptz default now();
create table origenes(codigo text,activo bool,tipo text);
insert into origenes values('T1',true,'propia');
create table perfiles(id uuid,activo boolean,rol text,tienda_codigo text);
insert into perfiles values('10000000-0000-4000-8000-000000000001',true,'admin_tienda','T1'),('10000000-0000-4000-8000-000000000002',true,'gerencia',null);
create table caja_cortes(tienda_codigo text,fecha date,estado text);
create table caja_diaria(id uuid,tienda_codigo text,fecha date,estado text,apertura numeric,efectivo_contado numeric,efectivo_esperado numeric,arrastre_movimientos_incorporado numeric);
create table caja_ciclo_config(id boolean,fecha_inicio date);
insert into caja_ciclo_config values(true,(now() at time zone 'America/Bogota')::date);
create table kora_private.rectificacion_cierre_corozal(cierre_id uuid,estado text,efectivo_original numeric,efectivo_corregido numeric);
create table kora_private.venta_anulaciones_auditadas(venta_id uuid,tienda_codigo text,preserva_arqueo bool,aplicada bool,transaccion xid8,autorizado_por uuid,fecha_efecto date,venta_antes jsonb,venta_prevista jsonb,fecha_venta date,efectivo_original numeric,consecutivo bigint,ajuste_id uuid,venta_creada_en timestamptz,vendedor uuid,created_at timestamptz);
create table kora_private.ventas_iniciales_retenidas(venta_id uuid,tienda_codigo text,monto numeric);
create table gastos(estado text,tienda_codigo text,fecha date,concepto_id uuid,monto numeric);
create table conceptos_gasto(id uuid,preautorizado bool);
create table movimientos_caja_tienda(tipo text,tienda_codigo text,fecha date,monto numeric);
create function kora_private.anulacion_con_inicial_retenida_permitida(text,text,jsonb,jsonb) returns boolean language sql as $$select false$$;
create function kora_private.devolucion_parcial_permitida(text,text,jsonb,jsonb) returns boolean language sql as $$select false$$;
CREATE OR REPLACE FUNCTION public.caja_exigir_apertura(p_tienda text, p_fecha date, p_es_gasto boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare pendiente date; hoy date:=(now() at time zone 'America/Bogota')::date;
begin
  if not exists(select 1 from public.origenes where codigo=p_tienda and activo and tipo='propia') then return; end if;
  if p_fecha is null or p_fecha>hoy then raise exception 'La fecha del movimiento no puede ser futura ni estar vacía'; end if;
  perform pg_advisory_xact_lock(hashtextextended('caja-arrastre:'||p_tienda,0));
  if exists(select 1 from public.caja_cortes where tienda_codigo=p_tienda and fecha>=p_fecha and estado in ('validada','autorizada')) then
    raise exception 'El día ya tiene arqueo validado. La corrección requiere revisión de Gestión; no se modifica el cierre original';
  end if;
  if p_fecha<hoy and (p_es_gasto or exists(select 1 from public.perfiles where id=auth.uid() and activo and rol in ('gerencia','auditoria'))) then return; end if;
  pendiente:=public.caja_pendiente_interno(p_tienda);
  if pendiente is not null then raise exception 'CAJA_PENDIENTE: valida el efectivo y los gastos del % en Mi tienda > Caja antes de nuevos movimientos',pendiente; end if;
end;
$function$
;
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
    if auth.uid() is distinct from '10000000-0000-4000-8000-000000000099'::uuid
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
$function$
;
CREATE OR REPLACE FUNCTION public.caja_pendiente_interno(p_tienda text)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select min(d::date) from public.caja_ciclo_config cfg,
    generate_series(cfg.fecha_inicio::timestamp,((now() at time zone 'America/Bogota')::date-1)::timestamp,interval '1 day') d
  where cfg.id and not exists(select 1 from public.caja_cortes c where c.tienda_codigo=p_tienda and c.fecha=d::date and c.estado in ('validada','autorizada'));
$function$
;
CREATE OR REPLACE FUNCTION public.calcular_efectivo_esperado_tienda(p_tienda_codigo text, p_fecha date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if not exists(select 1 from public.perfiles p where p.id=auth.uid() and p.activo and
    (p.rol in ('gerencia','auditoria') or (p.rol='admin_tienda' and p.tienda_codigo=p_tienda_codigo))) then
    raise exception 'No autorizado para consultar esta caja';
  end if;
  if p_fecha is null or p_fecha>(now() at time zone 'America/Bogota')::date then
    raise exception 'Selecciona una fecha válida de Colombia, no una fecha futura';
  end if;
  return public.caja_calcular_interno(p_tienda_codigo,p_fecha);
end;
$function$
;
CREATE OR REPLACE FUNCTION kora_private.venta_cero_autorizada_tras_arqueo(p_tabla text, p_operacion text, p_fila jsonb, p_tienda text, p_fecha date)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.ventas_autorizaciones;
begin
  if p_tabla not in ('ventas', 'venta_items')
     or p_operacion not in ('INSERT', 'UPDATE')
     or not public.puede_autorizar_venta_excepcional() then return false; end if;

  select * into r from public.ventas_autorizaciones
   where id = case when p_tabla = 'ventas' then (p_fila->>'id')::uuid
                   else (p_fila->>'venta_id')::uuid end;
  if not found or r.estado <> 'pendiente' or r.tipo <> 'contado'
     or r.credito is not null or r.total <> 0
     or r.tienda_codigo is distinct from p_tienda
     or p_fecha is distinct from (r.creado_en at time zone 'America/Bogota')::date
     or p_fecha > (now() at time zone 'America/Bogota')::date
     or jsonb_typeof(r.items) <> 'array' or jsonb_array_length(r.items) = 0
     or exists (select 1 from jsonb_array_elements(r.items) i
                where (i->>'precio_venta')::numeric <> 0) then return false; end if;

  if p_tabla = 'ventas' then
    return (p_fila->>'id')::uuid = r.id
       and (p_fila->>'consecutivo')::bigint = r.consecutivo_venta
       and (p_fila->>'vendedor')::uuid is not distinct from r.creado_por
       and (p_fila->>'cliente_id')::uuid is not distinct from r.cliente_id
       and p_fila->>'tipo' = 'contado'
       and (p_fila->>'total')::numeric = 0
       and (p_fila->>'anulada')::boolean = false
       and p_fila->>'nota' is not distinct from r.nota;
  end if;

  -- Cada renglón debe ser exactamente uno de los ya revisados. No se habilitan
  -- ventas mixtas, iniciales, cobros ni cambios posteriores al visto bueno.
  return p_operacion = 'INSERT'
     and (p_fila->>'precio_venta')::numeric = 0
     and (select count(*) from public.venta_items vi
           where vi.venta_id = r.id
             and vi.producto_id = (p_fila->>'producto_id')::uuid
             and vi.unidad_id is not distinct from (p_fila->>'unidad_id')::uuid
             and vi.cantidad = (p_fila->>'cantidad')::numeric
             and vi.precio_venta = 0)
         < (select count(*) from jsonb_array_elements(r.items) i
             where (i->>'producto_id')::uuid = (p_fila->>'producto_id')::uuid
               and (i->>'unidad_id')::uuid is not distinct from (p_fila->>'unidad_id')::uuid
               and (i->>'cantidad')::numeric = (p_fila->>'cantidad')::numeric
               and (i->>'precio_venta')::numeric = 0)
     and exists (
       select 1 from jsonb_array_elements(r.items) i
        where (i->>'producto_id')::uuid = (p_fila->>'producto_id')::uuid
          and (i->>'unidad_id')::uuid is not distinct from (p_fila->>'unidad_id')::uuid
          and (i->>'cantidad')::numeric = (p_fila->>'cantidad')::numeric
          and (i->>'precio_venta')::numeric = 0
     );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.caja_calcular_interno(p_tienda text, p_fecha date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  anterior public.caja_diaria%rowtype;
  original public.caja_diaria%rowtype;
  desde date;
  dia jsonb;
  pasado jsonb;
  registrado numeric;
  arrastre numeric;
  incorporado numeric;
  ajuste numeric;
  apertura numeric;
  diferencia_rectificada numeric;
  rectificacion jsonb;
begin
  select * into anterior from public.caja_diaria where tienda_codigo=p_tienda and fecha<p_fecha
    and estado='cerrada' order by fecha desc limit 1;
  select min(fecha) into desde from public.caja_diaria where tienda_codigo=p_tienda and fecha<p_fecha and estado='cerrada';
  desde:=coalesce(desde,'1900-01-01'::date);
  pasado:=public.caja_componentes_rango(p_tienda,desde,p_fecha-1);
  -- Incluye los ajustes de auditoría ya incorporados al cierre, no solo ventas/gastos.
  select coalesce(sum(c.efectivo_esperado-c.apertura),0)
    into registrado from public.caja_diaria c where c.tienda_codigo=p_tienda and c.fecha between desde and p_fecha-1 and c.estado='cerrada';
  -- La diferencia entra al arrastre una sola vez. Un arqueo nuevo que ya la
  -- incorpora guarda el total del arrastre, igual que para otros movimientos.
  select coalesce(sum(r.efectivo_corregido-r.efectivo_original),0)
    into diferencia_rectificada
    from kora_private.rectificacion_cierre_corozal r
    join public.caja_diaria c on c.id=r.cierre_id
    where c.tienda_codigo=p_tienda and c.fecha between desde and p_fecha-1
      and r.estado='autorizada';
  arrastre:=(pasado->>'neto')::numeric-registrado+diferencia_rectificada;
  incorporado:=case when anterior.fecha=desde then 0
    else coalesce(anterior.arrastre_movimientos_incorporado,0) end;
  ajuste:=arrastre-incorporado;
  apertura:=coalesce(anterior.efectivo_contado,0)+ajuste;
  dia:=public.caja_componentes_rango(p_tienda,p_fecha,p_fecha);
  select * into original from public.caja_diaria where tienda_codigo=p_tienda and fecha=p_fecha;
  select jsonb_build_object('efectivo_original',r.efectivo_original,
    'efectivo_corregido',r.efectivo_corregido,'diferencia',r.efectivo_corregido-r.efectivo_original)
    into rectificacion from kora_private.rectificacion_cierre_corozal r
    where r.cierre_id=original.id and r.estado='autorizada';
  return dia || jsonb_build_object('ok',true,'tienda_codigo',p_tienda,'fecha',p_fecha,'apertura',apertura,'esperado',apertura+(dia->>'neto')::numeric,
    'apertura_cierre_anterior',coalesce(anterior.efectivo_contado,0),
    'rectificacion_cierre',rectificacion,
    'ajuste_arrastre_movimientos',ajuste,'arrastre_movimientos_total',arrastre,
    'apertura_sin_arqueo',anterior.id is null,
    'fecha_inicio_ciclo',(select fecha_inicio from public.caja_ciclo_config where id),
    'caja',case when original.id is null then null else to_jsonb(original) end);
end;
$function$
;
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
$function$
;
CREATE OR REPLACE FUNCTION public.cerrar_caja(p_tienda_codigo text, p_fecha date, p_efectivo_contado numeric, p_nota text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rol text;
  v_contado_ventas numeric := 0;
  v_iniciales numeric := 0;
  v_gastos numeric := 0;
  v_esperado numeric;
  v_diferencia numeric;
  v_existente record;
  v_existe boolean;
begin
  v_rol := rol_actual();
  if v_rol is null then
    raise exception 'Tu usuario no tiene un perfil asignado. Contacta al administrador.';
  end if;
  if not (es_central() or tienda_actual() = p_tienda_codigo) then
    raise exception 'No autorizado para cerrar la caja de esta tienda';
  end if;
  if p_efectivo_contado is null then
    raise exception 'Debes ingresar el efectivo contado (arqueo)';
  end if;

  select * into v_existente from caja_diaria where tienda_codigo = p_tienda_codigo and fecha = p_fecha for update;
  v_existe := found; -- capturado aquí porque los SELECT INTO siguientes (agregados) pisan FOUND

  if v_existe and v_existente.estado = 'cerrada' then
    raise exception 'La caja de % del % ya está cerrada', p_tienda_codigo, p_fecha;
  end if;

  select coalesce(sum(v.total + v.efectivo_devuelto_registrado), 0) into v_contado_ventas from ventas v
  where v.tienda_codigo = p_tienda_codigo and v.fecha = p_fecha and v.tipo = 'contado' and not coalesce(v.anulada, false);

  select coalesce(sum(case when lower(coalesce(c.financiera,''))='addi' and c.medio_pago_complementario is not null and c.medio_pago_complementario<>'efectivo' then 0 else c.cuota_inicial end), 0) into v_iniciales
  from ventas v join creditos c on c.venta_id = v.id
  where v.tienda_codigo = p_tienda_codigo and v.fecha = p_fecha and v.tipo = 'credito' and not coalesce(v.anulada, false);

  select coalesce(sum(g.monto), 0) into v_gastos
  from gastos g join conceptos_gasto cg on cg.id = g.concepto_id
  where g.tienda_codigo = p_tienda_codigo and g.fecha = p_fecha
    and (cg.preautorizado = true or g.estado = 'aprobado');

  v_esperado := v_contado_ventas + v_iniciales - v_gastos;
  v_diferencia := p_efectivo_contado - v_esperado;

  if v_diferencia <> 0 and (p_nota is null or trim(p_nota) = '') then
    raise exception 'La diferencia no es cero (%) — agrega una nota explicando por qué', v_diferencia;
  end if;

  if v_existe then
    update caja_diaria set
      estado = 'cerrada', efectivo_esperado = v_esperado, efectivo_contado = p_efectivo_contado,
      diferencia = v_diferencia, cerrada_por = auth.uid(), cerrada_at = now(), nota = p_nota
    where tienda_codigo = p_tienda_codigo and fecha = p_fecha;
  else
    insert into caja_diaria (tienda_codigo, fecha, estado, efectivo_esperado, efectivo_contado, diferencia, cerrada_por, cerrada_at, nota)
    values (p_tienda_codigo, p_fecha, 'cerrada', v_esperado, p_efectivo_contado, v_diferencia, auth.uid(), now(), p_nota);
  end if;

  return jsonb_build_object('ok', true, 'esperado', v_esperado, 'contado_ventas', v_contado_ventas, 'iniciales', v_iniciales, 'gastos', v_gastos, 'diferencia', v_diferencia);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.obtener_cuadre_caja(p_tienda_codigo text, p_fecha date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rol text;
  v_apertura numeric := 0;
  v_contado_ventas numeric := 0;
  v_iniciales numeric := 0;
  v_gastos numeric := 0;
  v_salidas numeric := 0;
  v_esperado numeric := 0;
  v_caja jsonb;
begin
  v_rol := public.rol_actual();
  if v_rol is null then
    raise exception 'Usuario sin perfil activo';
  end if;

  if not (
    public.es_central()
    or (
      v_rol = 'admin_tienda'
      and public.tienda_actual() = p_tienda_codigo
    )
  ) then
    raise exception 'No autorizado para consultar esta caja';
  end if;

  select coalesce(cd.efectivo_contado, 0)
  into v_apertura
  from public.caja_diaria cd
  where cd.tienda_codigo = p_tienda_codigo
    and cd.fecha < p_fecha
    and cd.estado = 'cerrada'
  order by cd.fecha desc
  limit 1;

  v_apertura := coalesce(v_apertura, 0);

  select coalesce(sum(v.total+v.efectivo_devuelto_registrado), 0)
  into v_contado_ventas
  from public.ventas v
  where v.tienda_codigo = p_tienda_codigo
    and v.fecha = p_fecha
    and v.tipo = 'contado'
    and not coalesce(v.anulada, false);

  select coalesce(sum(case when lower(coalesce(c.financiera,''))='addi' and c.medio_pago_complementario is not null and c.medio_pago_complementario<>'efectivo' then 0 else c.cuota_inicial end), 0)
  into v_iniciales
  from public.ventas v
  join public.creditos c on c.venta_id = v.id
  where v.tienda_codigo = p_tienda_codigo
    and v.fecha = p_fecha
    and v.tipo = 'credito'
    and not coalesce(v.anulada, false);

  select coalesce(sum(g.monto), 0)
  into v_gastos
  from public.gastos g
  join public.conceptos_gasto cg on cg.id = g.concepto_id
  where g.tienda_codigo = p_tienda_codigo
    and g.fecha = p_fecha
    and (cg.preautorizado = true or g.estado = 'aprobado');

  select coalesce(sum(mc.monto), 0)
  into v_salidas
  from public.movimientos_cartera mc
  join public.cuentas_cartera cc on cc.id = mc.cuenta_id
  where cc.tipo_cuenta = 'caja'
    and cc.tienda_codigo = p_tienda_codigo
    and mc.tienda_codigo = p_tienda_codigo
    and mc.efecto = 'credito'
    and mc.fecha_efectiva = p_fecha;

  v_esperado := v_apertura + v_contado_ventas + v_iniciales - v_gastos - v_salidas;

  select to_jsonb(cd)
  into v_caja
  from public.caja_diaria cd
  where cd.tienda_codigo = p_tienda_codigo
    and cd.fecha = p_fecha;

  return jsonb_build_object(
    'ok', true,
    'tienda_codigo', p_tienda_codigo,
    'fecha', p_fecha,
    'apertura', v_apertura,
    'contado_ventas', v_contado_ventas,
    'iniciales', v_iniciales,
    'gastos', v_gastos,
    'salidas_verificadas', v_salidas,
    'esperado', v_esperado,
    'caja', v_caja
  );
end;
$function$
;
CREATE TRIGGER caja_ciclo_creditos BEFORE INSERT OR DELETE OR UPDATE OF cuota_inicial, venta_id, medio_pago_complementario ON public.creditos FOR EACH ROW EXECUTE FUNCTION caja_guardar_movimiento();
CREATE TRIGGER caja_ciclo_items BEFORE INSERT OR DELETE OR UPDATE OF precio_venta, cantidad, venta_id ON public.venta_items FOR EACH ROW EXECUTE FUNCTION caja_guardar_movimiento();
CREATE TRIGGER caja_ciclo_ventas BEFORE INSERT OR DELETE OR UPDATE OF total, tipo, fecha, tienda_codigo, anulada ON public.ventas FOR EACH ROW EXECUTE FUNCTION caja_guardar_movimiento();
