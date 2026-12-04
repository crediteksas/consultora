
-- Fictional supplier fixture only. No production data.
create schema fixture_aux;
create table auth.users(id uuid primary key);
insert into auth.users values('00000000-0000-4000-8000-000000000001');
do $$begin if (select array_agg(attname::text order by attnum) from pg_attribute where attrelid='public.proveedores'::regclass and attnum>0 and not attisdropped) is distinct from array['id','secret'] then raise exception 'Refuse non-placeholder proveedores';end if;end$$;drop table public.proveedores;
create table public.proveedores(id uuid primary key default gen_random_uuid(),nombre text);
insert into proveedores(nombre) values('INITY'),('MR MOVIL SAS'),('COMQUIA SAS'),('COMUNICARIBE'),('CONMOVIL'),('TEKMOBILE'),('OTRO FICTICIO');
do $$begin if (select array_agg(attname::text order by attnum) from pg_attribute where attrelid='public.facturas_proveedor'::regclass and attnum>0 and not attisdropped) is distinct from array['id','secret'] then raise exception 'Refuse non-placeholder facturas_proveedor';end if;end$$;drop table public.facturas_proveedor;
create table public.facturas_proveedor(id uuid primary key default gen_random_uuid(),proveedor_id uuid,numero text,fecha date,total numeric(16,2),saldo numeric(16,2),origen_registro text,tipo_compra text,fecha_vencimiento date,operacion_idempotency_key uuid unique);
do $$begin if (select array_agg(attname::text order by attnum) from pg_attribute where attrelid='public.movimientos_tesoreria_central'::regclass and attnum>0 and not attisdropped) is distinct from array['id','secret'] then raise exception 'Refuse non-placeholder movimientos_tesoreria_central';end if;end$$;drop table public.movimientos_tesoreria_central;
create table public.movimientos_tesoreria_central(fecha date,tipo text,fuente_fondos text,monto numeric,referencia_tipo text,referencia_id uuid,soporte_path text,observacion text,idempotency_key uuid unique);
create table fixture_aux.pagos_prueba(factura_id uuid,monto numeric);
do $$begin if (select array_agg(attname::text order by attnum) from pg_attribute where attrelid='public.pagos_proveedor'::regclass and attnum>0 and not attisdropped) is distinct from array['id','secret'] then raise exception 'Refuse non-placeholder pagos_proveedor';end if;end$$;drop table public.pagos_proveedor;
create table public.pagos_proveedor(factura_id uuid);
do $$begin if (select array_agg(attname::text order by attnum) from pg_attribute where attrelid='public.proveedores_ajustes_detalle'::regclass and attnum>0 and not attisdropped) is distinct from array['id','secret'] then raise exception 'Refuse non-placeholder proveedores_ajustes_detalle';end if;end$$;drop table public.proveedores_ajustes_detalle;
create table public.proveedores_ajustes_detalle(factura_id uuid);
create table fixture_aux.inventario_prueba(factura_id uuid,cantidad numeric);
create function registrar_compra_proveedor(uuid,text,date,jsonb,text,text) returns jsonb language plpgsql set search_path=public as $$
 declare i uuid;t numeric;begin
 select sum((x->>'cantidad')::numeric*(x->>'costo_unitario')::numeric) into t from jsonb_array_elements($4) x;
 insert into facturas_proveedor(proveedor_id,numero,fecha,total,saldo) values($1,$2,$3,t,t) returning id into i;
 insert into fixture_aux.inventario_prueba values(i,1);
 return jsonb_build_object('ok',true,'factura_id',i,'total',t);end$$;
create function registrar_pago_proveedor(uuid,numeric,date,text,text,text,text,uuid) returns jsonb language sql set search_path=public as $$
 insert into fixture_aux.pagos_prueba values($1,$2);update facturas_proveedor set saldo=saldo-$2 where id=$1;select '{}'::jsonb$$;
drop table public.retenciones_factura_proveedor;
create table public.retenciones_factura_proveedor (
  id uuid primary key default gen_random_uuid(),
  factura_id uuid not null references public.facturas_proveedor(id),
  tipo text not null check (tipo in ('ReteFuente', 'ReteIVA', 'ReteICA')),
  base numeric(16,2) not null check (base > 0),
  tarifa_porcentaje numeric(8,5) not null check (tarifa_porcentaje > 0 and tarifa_porcentaje <= 100),
  valor numeric(16,2) not null check (valor > 0 and valor <= base),
  fecha date not null,
  descontada_al_registrar boolean not null default false,
  referencia text not null check (char_length(referencia) between 1 and 250),
  registrado_por uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (factura_id, tipo, fecha, base, tarifa_porcentaje, valor)
);

alter table public.retenciones_factura_proveedor enable row level security;
revoke all on public.retenciones_factura_proveedor from public, anon, authenticated;
grant select on public.retenciones_factura_proveedor to authenticated;

create policy retenciones_proveedor_lectura_central
  on public.retenciones_factura_proveedor for select to authenticated
  using ((select public.es_central()));

create function public.registrar_retencion_factura_proveedor(
  p_factura_id uuid, p_tipo text, p_base numeric, p_tarifa_porcentaje numeric,
  p_valor numeric, p_fecha date, p_referencia text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usuario uuid := auth.uid();
  v_factura public.facturas_proveedor%rowtype;
  v_id uuid;
begin
  if v_usuario is null or not coalesce(public.es_central(), false) then
    raise exception 'Solo gerencia o auditoría pueden registrar retenciones' using errcode = '42501';
  end if;

  select * into v_factura
  from public.facturas_proveedor
  where id = p_factura_id
  for update;

  if not found or v_factura.origen_registro in ('saldo_inicial', 'ajuste_gerencia', 'anticipo_proveedor')
      or coalesce(v_factura.total, 0) <= 0 then
    raise exception 'Selecciona una factura de compra válida';
  end if;

  if p_fecha is null or p_fecha < v_factura.fecha
      or p_fecha > (now() at time zone 'America/Bogota')::date then
    raise exception 'La fecha debe estar entre la fecha de la factura y hoy';
  end if;

  if p_base is null or p_tarifa_porcentaje is null or p_valor is null
      or p_base <> round(p_base, 2) or p_valor <> round(p_valor, 2)
      or p_tarifa_porcentaje <> round(p_tarifa_porcentaje, 5)
      or p_valor > v_factura.total then
    raise exception 'Revisa la base, la tarifa y el importe de la retención';
  end if;

  if abs(p_valor - round(p_base * p_tarifa_porcentaje / 100, 2)) > 0.02 then
    raise exception 'El valor retenido debe coincidir con la base y la tarifa';
  end if;

  if p_valor + coalesce((select sum(valor) from public.retenciones_factura_proveedor
                         where factura_id = p_factura_id), 0) > v_factura.total then
    raise exception 'Las retenciones superan el total de la factura';
  end if;

  insert into public.retenciones_factura_proveedor
    (factura_id, tipo, base, tarifa_porcentaje, valor, fecha, referencia, registrado_por)
  values (p_factura_id, p_tipo, p_base, p_tarifa_porcentaje, p_valor,
          p_fecha, btrim(p_referencia), v_usuario)
  on conflict (factura_id, tipo, fecha, base, tarifa_porcentaje, valor) do nothing
  returning id into v_id;

  if v_id is null then
    raise exception 'Esta retención ya está registrada en la factura';
  end if;

  return v_id;
end;
$$;

revoke all on function public.registrar_retencion_factura_proveedor(uuid, text, numeric, numeric, numeric, date, text)
  from public, anon, authenticated;
grant execute on function public.registrar_retencion_factura_proveedor(uuid, text, numeric, numeric, numeric, date, text)
  to authenticated;

create or replace function public.registrar_compra_proveedor_operativa(
  p_proveedor_id uuid,
  p_numero_factura text,
  p_fecha date,
  p_tipo_compra text,
  p_fecha_vencimiento date,
  p_fuente_fondos text,
  p_items jsonb,
  p_soporte_path text,
  p_nota text,
  p_idempotency_key uuid,
  p_retenciones jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_resultado jsonb;
  v_retencion record;
  v_retencion_id uuid;
  v_total_retenido numeric := 0;
  v_neto numeric;
  v_factura_id uuid;
  v_total numeric;
begin
  if not coalesce(public.es_central(), false) then
    raise exception 'Solo gerencia o auditoría pueden registrar compras';
  end if;
  if jsonb_typeof(p_retenciones) is distinct from 'array' then
    raise exception 'Las retenciones deben enviarse como una lista';
  end if;
  if p_idempotency_key is null then
    raise exception 'La llave de idempotencia es requerida';
  end if;
  if p_tipo_compra not in ('credito', 'contado') then
    raise exception 'Tipo de compra inválido';
  end if;
  if p_tipo_compra = 'credito' and p_fecha_vencimiento is null then
    raise exception 'La fecha de vencimiento es requerida';
  end if;
  if p_tipo_compra = 'contado'
     and p_fuente_fondos not in ('caja_central', 'banco_corporativo') then
    raise exception 'La fuente de fondos es requerida para compras de contado';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_idempotency_key::text, 0));
  select id, total into v_factura_id, v_total
  from public.facturas_proveedor
  where operacion_idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object(
      'ok', true, 'reutilizado', true, 'factura_id', v_factura_id,
      'total', v_total, 'tipo_compra', p_tipo_compra,
      'total_retenido', coalesce((select sum(valor) from public.retenciones_factura_proveedor
        where factura_id = v_factura_id and descontada_al_registrar), 0)
    );
  end if;

  v_resultado := public.registrar_compra_proveedor(
    p_proveedor_id, p_numero_factura, p_fecha, p_items,
    p_soporte_path, p_nota
  );
  v_factura_id := (v_resultado->>'factura_id')::uuid;
  v_total := (v_resultado->>'total')::numeric;

  update public.facturas_proveedor
  set tipo_compra = p_tipo_compra,
      fecha_vencimiento = case when p_tipo_compra = 'credito' then p_fecha_vencimiento else null end,
      operacion_idempotency_key = p_idempotency_key
  where id = v_factura_id;

  for v_retencion in
    select * from jsonb_to_recordset(p_retenciones)
      as r(tipo text, base numeric, tarifa numeric, valor numeric)
  loop
    v_retencion_id := public.registrar_retencion_factura_proveedor(
      v_factura_id, v_retencion.tipo, v_retencion.base, v_retencion.tarifa,
      v_retencion.valor, p_fecha, 'Registrada con la factura ' || p_numero_factura
    );
    update public.retenciones_factura_proveedor set descontada_al_registrar = true
    where id = v_retencion_id;
    v_total_retenido := v_total_retenido + v_retencion.valor;
  end loop;

  v_neto := v_total - v_total_retenido;
  if v_total_retenido > 0 then
    if v_neto < 0 then
      raise exception 'Las retenciones superan el total de la factura';
    end if;
    update public.facturas_proveedor set saldo = saldo - v_total_retenido
    where id = v_factura_id;
  end if;

  if p_tipo_compra = 'contado' and (v_neto > 0 or v_total_retenido = 0) then
    perform public.registrar_pago_proveedor(
      v_factura_id, v_neto, p_fecha, p_fuente_fondos,
      p_numero_factura, p_soporte_path, 'Compra pagada de contado',
      p_idempotency_key
    );
    insert into public.movimientos_tesoreria_central(
      fecha, tipo, fuente_fondos, monto, referencia_tipo, referencia_id,
      soporte_path, observacion, idempotency_key
    ) values (
      p_fecha, 'compra_contado', p_fuente_fondos, v_neto,
      'factura_proveedor', v_factura_id, p_soporte_path,
      coalesce(nullif(btrim(coalesce(p_nota, '')), ''), 'Compra de contado ' || p_numero_factura),
      p_idempotency_key
    );
  end if;

  return v_resultado || jsonb_build_object(
    'tipo_compra', p_tipo_compra,
    'pagada', p_tipo_compra = 'contado',
    'total_retenido', v_total_retenido,
    'fuente_fondos', p_fuente_fondos
  );
end;
$$;

revoke all on function public.registrar_compra_proveedor_operativa(
  uuid, text, date, text, date, text, jsonb, text, text, uuid, jsonb
) from public, anon, authenticated;
grant execute on function public.registrar_compra_proveedor_operativa(
  uuid, text, date, text, date, text, jsonb, text, text, uuid, jsonb
) to authenticated;

create or replace function public.registrar_compra_proveedor_operativa(
  p_proveedor_id uuid,
  p_numero_factura text,
  p_fecha date,
  p_tipo_compra text,
  p_fecha_vencimiento date,
  p_fuente_fondos text,
  p_items jsonb,
  p_soporte_path text default null,
  p_nota text default null,
  p_idempotency_key uuid default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public.registrar_compra_proveedor_operativa(
    p_proveedor_id, p_numero_factura, p_fecha, p_tipo_compra, p_fecha_vencimiento,
    p_fuente_fondos, p_items, p_soporte_path, p_nota, p_idempotency_key, '[]'::jsonb
  );
$$;

drop function kora_private.anulacion_con_inicial_retenida_permitida(text,text,jsonb,jsonb);drop table kora_private.ventas_iniciales_retenidas;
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
$function$;;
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
$function$;;
alter table public.proveedores enable row level security;grant select,insert,update,delete on public.proveedores to authenticated;create policy existing_authenticated_access on public.proveedores for all to authenticated using(true) with check(true);
alter table public.facturas_proveedor enable row level security;grant select,insert,update,delete on public.facturas_proveedor to authenticated;create policy existing_authenticated_access on public.facturas_proveedor for all to authenticated using(true) with check(true);
alter table public.movimientos_tesoreria_central enable row level security;grant select,insert,update,delete on public.movimientos_tesoreria_central to authenticated;create policy existing_authenticated_access on public.movimientos_tesoreria_central for all to authenticated using(true) with check(true);
alter table public.pagos_proveedor enable row level security;grant select,insert,update,delete on public.pagos_proveedor to authenticated;create policy existing_authenticated_access on public.pagos_proveedor for all to authenticated using(true) with check(true);
alter table public.proveedores_ajustes_detalle enable row level security;grant select,insert,update,delete on public.proveedores_ajustes_detalle to authenticated;create policy existing_authenticated_access on public.proveedores_ajustes_detalle for all to authenticated using(true) with check(true);
alter table fixture_aux.pagos_prueba enable row level security;alter table fixture_aux.inventario_prueba enable row level security;
grant usage on schema fixture_aux to postgres;grant all on all tables in schema fixture_aux to postgres;grant usage on schema auth to postgres;grant references on table auth.users to postgres;
grant execute on function public.anular_venta_administrativa(uuid,text),public.caja_guardar_movimiento(),public.caja_componentes_rango(text,date,date) to service_role;
do $$declare f regprocedure;begin for f in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname='registrar_compra_proveedor_operativa' loop execute format('revoke execute on function %s from public,anon',f);execute format('grant execute on function %s to authenticated,service_role',f);end loop;end$$;
