create role anon; create role authenticated; create schema auth; create schema kora_private;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.origenes(codigo text primary key,tipo text default 'propia',activo boolean default true);
create table public.perfiles(id uuid primary key,nombre text,rol text,activo boolean default true);
create table public.ventas(id uuid primary key,consecutivo bigint,tienda_codigo text,vendedor uuid,tipo text,cliente_id uuid,total numeric,fecha date,anulada boolean default false,nota text,created_at timestamptz default now(),efectivo_devuelto_registrado numeric default 0);
create table public.creditos(id uuid primary key,venta_id uuid unique,financiera text,cuota_inicial numeric,valor_esperado_financiera numeric,valor_real_financiera numeric,contrato_ref text,plazo_meses int,estado_conciliacion text default 'pendiente',conciliado_at timestamptz,importacion_id uuid,created_at timestamptz default now(),medio_pago_complementario text,referencia_pago_complementario text,check(estado_conciliacion in ('pendiente','conciliado','novedad')));
create table public.unidades(id uuid primary key,imei text,estado text,producto_id uuid,tienda_actual text,costo_remision numeric);
create table public.venta_items(id uuid primary key,venta_id uuid,producto_id uuid,unidad_id uuid,cantidad integer,precio_venta numeric,costo_congelado numeric);
create table public.movimientos(id bigserial primary key,tipo text,tienda_codigo text,producto_id uuid,unidad_id uuid,cantidad integer,costo numeric,precio numeric,referencia_tipo text,referencia_id text,reverso_de bigint references public.movimientos(id),usuario uuid,nota text,created_at timestamptz default now());
create table public.retail_b2b_compensations(id uuid primary key,operation_id uuid,liquidation_id uuid,store_code text,platform text,imei text,compensation_value numeric,initial_value numeric,applied_at timestamptz,reversed_at timestamptz,accepted_at timestamptz);
create table public.liquidation_operations(id uuid primary key,liquidation_id uuid,plataforma text,imei text,origen_codigo text,credito_id uuid);
create table public.cuenta_corriente(id bigserial primary key,tienda_codigo text,tipo text,concepto text,monto numeric check(monto>0),referencia_tipo text,referencia_id text,usuario uuid,nota text,created_at timestamptz default now());
create table public.venta_ajustes_administrativos(id uuid primary key default gen_random_uuid(),venta_id uuid references public.ventas(id),tipo text check(tipo in ('correccion_datos','anulacion')),motivo text,estado text default 'aplicado' check(estado in ('aplicado','revertido')),valores_anteriores jsonb,valores_nuevos jsonb,usuario_id uuid,created_at timestamptz default now());
create table public.audit_log(id bigserial primary key,usuario text,accion text,tabla text,registro_id text,detalle jsonb,created_at timestamptz default now());
create table public.kora_incidents(id uuid primary key,incident_code text);
create table public.caja_ciclo_config(id boolean,fecha_inicio date);
create table public.caja_diaria(id uuid default gen_random_uuid(),tienda_codigo text,fecha date,estado text,efectivo_contado numeric,efectivo_esperado numeric,apertura numeric,arrastre_movimientos_incorporado numeric default 0);
create table public.caja_cortes(tienda_codigo text,fecha date,estado text,efectivo_contado numeric);
create table public.movimientos_caja_tienda(id uuid default gen_random_uuid(),tienda_codigo text,fecha date,tipo text,monto numeric,creado_por uuid,autorizado_por uuid,idempotency_key uuid);
create table public.saldo_ajustes_auditoria(id uuid,tienda_codigo text,estado text,movimiento_caja_id uuid,caja_objetivo numeric,caja_base numeric);
create table public.periodos(tienda_codigo text,fecha_inicio date,fecha_fin date);
create table public.credit_portfolio_obligations(credito_id uuid); create table public.importacion_detalle(credito_id uuid);
create table public.conceptos_gasto(id uuid,preautorizado boolean);
create table public.gastos(id uuid,tienda_codigo text,fecha date,concepto_id uuid,monto numeric,estado text);
create table kora_private.rectificacion_cierre_corozal(cierre_id uuid,estado text,efectivo_corregido numeric,efectivo_original numeric);
create function kora_private.devolucion_parcial_permitida(text,text,jsonb,jsonb) returns boolean language sql as $$select false$$;
create function kora_private.venta_cero_autorizada_tras_arqueo(text,text,jsonb,text,date) returns boolean language sql as $$select false$$;
create function public.caja_pendiente_interno(text) returns date language sql as $$select null::date$$;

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
$function$;

CREATE OR REPLACE FUNCTION public.caja_componentes_rango(p_tienda text, p_desde date, p_hasta date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with v as (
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
  ) select jsonb_build_object('contado_ventas',v.contado,'iniciales',v.iniciales,
    'financiado_ventas',0,'saldo_por_cobrar',v.cartera,'otros_ingresos',m.ingresos,
    'gastos_efectivo',g.gastos,'salidas_explicitas',m.salidas,
    'ajustes_auditoria',m.ajuste,'gastos_pendientes',g.pendientes,
    'operaciones',v.operaciones,
    'neto',v.contado+v.iniciales+m.ingresos-g.gastos-m.salidas+m.ajuste)
  from v,g,m;
$function$;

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

CREATE OR REPLACE FUNCTION public.proteger_registro_venta_confirmada()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if current_setting('app.ajuste_venta_autorizado', true) = '1' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'UPDATE'
     and tg_table_name = 'ventas'
     and old.total = 0
     and not coalesce(old.anulada, false)
     and new.id = old.id
     and new.tienda_codigo = old.tienda_codigo
     and new.vendedor is not distinct from old.vendedor
     and new.tipo = old.tipo
     and new.cliente_id is not distinct from old.cliente_id
     and new.fecha = old.fecha
     and new.nota is not distinct from old.nota
     and not coalesce(new.anulada, false) then
    return new;
  end if;

  raise exception 'Registro de venta inmutable. Usa Corregir o anular venta para conservar la trazabilidad.';
end;
$function$;

CREATE OR REPLACE FUNCTION public.proteger_libro_cartera_retail()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if coalesce(current_setting('app.mantenimiento_cartera_retail', true), '') <> 'autorizado' then
    raise exception 'El libro oficial de cartera Retail es inmutable; registre un ajuste compensatorio';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$function$;

create trigger caja_ciclo_ventas before update of total,tipo,fecha,tienda_codigo,anulada on public.ventas for each row execute function public.caja_guardar_movimiento();
create trigger ventas_confirmadas_inmutables before update or delete on public.ventas for each row execute function public.proteger_registro_venta_confirmada();
create trigger trg_cartera_inmutable before update or delete on public.cuenta_corriente for each row execute function public.proteger_libro_cartera_retail();
create function public.test_kardex_inmutable() returns trigger language plpgsql as $$begin raise exception 'Kardex inmutable'; end$$;
create trigger kardex_inmutable before update or delete on public.movimientos for each row execute function public.test_kardex_inmutable();

set timezone='America/Bogota'; create role service_role;
   alter table public.perfiles add column tienda_codigo text;
   create table public.stock_cantidad(producto_id uuid,tienda_codigo text,cantidad integer,costo_promedio numeric,updated_at timestamptz,primary key(producto_id,tienda_codigo));
   create table kora_private.ventas_iniciales_retenidas(venta_id uuid,tienda_codigo text,monto numeric);
   create function kora_private.anulacion_con_inicial_retenida_permitida(text,text,jsonb,jsonb) returns boolean language sql as $$select false$$;
   create function public.es_central() returns boolean language sql stable security definer set search_path='' as $$select coalesce((select activo and rol in ('gerencia','auditoria') from public.perfiles where id=auth.uid()),false)$$;
   create schema cobros_private; create schema ecredit_private;
   create table public.addi_liquidaciones(id uuid,venta_id uuid,estado text,cobro_expected_id uuid,updated_at timestamptz);
   create table public.cobros_expected(id uuid,estado text); create table public.cobros_allocations(expected_id uuid,estado text);
   create table ecredit_private.ecredit_liquidaciones(venta_id uuid);
   create table public.productos(id uuid,tipo text);
   create table public.stock_cantidad_lotes(movimiento_entrada_id bigint unique,producto_id uuid,tienda_codigo text,factura_proveedor_id uuid,cantidad int,costo_unitario numeric,precio_tienda numeric,created_at timestamptz,updated_at timestamptz);
   insert into public.origenes values('FICTICIA','propia',true),('OTRA','propia',true);
   insert into public.perfiles(id,nombre,rol,activo,tienda_codigo) values
     ('00000000-0000-4000-8000-000000000001','Gerencia ficticia','gerencia',true,null),('00000000-0000-4000-8000-000000000002','Auditoría ficticia','auditoria',true,null),
     ('00000000-0000-4000-8000-000000000003','Tienda ficticia','admin_tienda',true,'FICTICIA'),('00000000-0000-4000-8000-000000000004','Inactivo ficticio','gerencia',false,null);
   insert into public.ventas(id,consecutivo,tienda_codigo,vendedor,tipo,total,fecha,created_at)
     values('00000000-0000-4000-8000-000000000010',7,'FICTICIA','00000000-0000-4000-8000-000000000003','contado',20000,current_date-2,now()-interval '2 days');
   insert into public.venta_items values('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000012',null,1,20000,12000);
   insert into public.stock_cantidad values('00000000-0000-4000-8000-000000000012','FICTICIA',5,12000,now());
   insert into public.unidades values('00000000-0000-4000-8000-000000000013','IMEI-FICTICIO','vendido','00000000-0000-4000-8000-000000000012','FICTICIA',12000);
   insert into public.productos values('00000000-0000-4000-8000-000000000012','cantidad');
   insert into public.movimientos(tipo,tienda_codigo,producto_id,unidad_id,cantidad,costo,precio,referencia_tipo,referencia_id)
     values('venta','FICTICIA','00000000-0000-4000-8000-000000000012',null,1,12000,20000,'venta','00000000-0000-4000-8000-000000000010');
   insert into public.cuenta_corriente(tienda_codigo,tipo,monto) values('FICTICIA','cargo',1000);
   insert into public.caja_ciclo_config values(true,current_date-10);
   grant usage on schema public,auth to authenticated,anon,service_role;
 
insert into public.caja_diaria(tienda_codigo,fecha,estado,apertura,efectivo_esperado,efectivo_contado)
   values('FICTICIA',current_date-2,'cerrada',0,20000,20000),('FICTICIA',current_date-1,'cerrada',20000,20000,20000);
   insert into public.caja_cortes values('FICTICIA',current_date-2,'validada',20000),('FICTICIA',current_date-1,'validada',20000);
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

CREATE OR REPLACE FUNCTION public.registrar_lote_cantidad_desde_movimiento()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.tipo = 'compra_entrada'
     and new.tienda_codigo = 'CENTRAL'
     and new.referencia_tipo = 'factura_proveedor'
     and new.referencia_id is not null
     and exists (
       select 1
       from public.productos p
       where p.id = new.producto_id and p.tipo = 'cantidad'
     )
  then
    insert into public.stock_cantidad_lotes (
      movimiento_entrada_id,
      producto_id,
      tienda_codigo,
      factura_proveedor_id,
      cantidad,
      costo_unitario,
      precio_tienda,
      created_at,
      updated_at
    )
    values (
      new.id,
      new.producto_id,
      new.tienda_codigo,
      new.referencia_id::uuid,
      new.cantidad,
      coalesce(new.costo, 0),
      coalesce(new.precio, 0),
      new.created_at,
      now()
    )
    on conflict (movimiento_entrada_id) do nothing;
  end if;
  return new;
end;
$function$;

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
$function$;

CREATE OR REPLACE FUNCTION public.ponderar_costo_entrada_accesorio()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_cantidad_entrada numeric;
begin
  if new.tienda_codigo <> 'CENTRAL'
     or new.cantidad <= old.cantidad
     or new.costo_promedio is null
     or new.costo_promedio < 0
     or not exists (
       select 1
       from public.productos p
       where p.id = new.producto_id
         and p.tipo = 'cantidad'
     ) then
    return new;
  end if;

  v_cantidad_entrada := new.cantidad - old.cantidad;
  if old.cantidad = 0 or old.costo_promedio is null then
    return new;
  end if;

  -- OLD conserva el costo histórico antes de que la compra intente sustituirlo
  -- por el último costo. El UPDATE ya mantiene bloqueada esta fila.
  new.costo_promedio := (
    (old.cantidad * old.costo_promedio)
    + ((new.cantidad - old.cantidad) * new.costo_promedio)
  ) / nullif(old.cantidad + v_cantidad_entrada, 0);

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.proteger_registro_venta_confirmada()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if current_setting('app.ajuste_venta_autorizado', true) = '1' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'UPDATE'
     and tg_table_name = 'ventas'
     and old.total = 0
     and not coalesce(old.anulada, false)
     and new.id = old.id
     and new.tienda_codigo = old.tienda_codigo
     and new.vendedor is not distinct from old.vendedor
     and new.tipo = old.tipo
     and new.cliente_id is not distinct from old.cliente_id
     and new.fecha = old.fecha
     and new.nota is not distinct from old.nota
     and not coalesce(new.anulada, false) then
    return new;
  end if;

  raise exception 'Registro de venta inmutable. Usa Corregir o anular venta para conservar la trazabilidad.';
end;
$function$;

CREATE OR REPLACE FUNCTION cobros_private.anular_venta_addi()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.addi_liquidaciones%rowtype;
begin
  if new.anulada and not old.anulada then
    select * into a from public.addi_liquidaciones where venta_id = new.id for update;
    if found and a.estado <> 'anulada' then
      if a.cobro_expected_id is not null then
        if exists (select 1 from public.cobros_allocations ca
                   where ca.expected_id = a.cobro_expected_id and ca.estado = 'activo') then
          raise exception 'La venta Addi tiene un abono aplicado; Gestión debe conciliarlo antes de anular';
        end if;
        update public.cobros_expected set estado = 'anulado' where id = a.cobro_expected_id;
      end if;
      update public.addi_liquidaciones set estado = 'anulada', updated_at = now() where id = a.id;
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION ecredit_private.ecredit_proteger_venta()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (new.anulada is distinct from old.anulada or new.total is distinct from old.total)
    and exists (select 1 from ecredit_private.ecredit_liquidaciones where venta_id=old.id)
  then raise exception 'La venta eCredit ya fue liquidada'; end if;
  return new;
end $function$;

create trigger cobros_anular_venta_addi after update of anulada on public.ventas for each row execute function cobros_private.anular_venta_addi();
   create trigger ecredit_proteger_venta before update of anulada,total on public.ventas for each row execute function ecredit_private.ecredit_proteger_venta();
   create trigger stock_costo before update of cantidad,costo_promedio on public.stock_cantidad for each row execute function public.ponderar_costo_entrada_accesorio();
   create trigger lotes after insert on public.movimientos for each row execute function public.registrar_lote_cantidad_desde_movimiento();
   revoke all on function public.anular_venta_administrativa(uuid,text) from public,anon,service_role;
   grant execute on function public.anular_venta_administrativa(uuid,text) to authenticated;
   revoke all on function public.caja_componentes_rango(text,date,date),public.caja_calcular_interno(text,date),public.caja_guardar_movimiento() from public,anon,authenticated,service_role;
   revoke all on function public.calcular_efectivo_esperado_tienda(text,date) from public,anon,service_role;
   grant execute on function public.calcular_efectivo_esperado_tienda(text,date) to authenticated;
 
set request.jwt.claim.sub='00000000-0000-4000-8000-000000000001'; set role authenticated;
reset role;
