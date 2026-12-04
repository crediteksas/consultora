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
