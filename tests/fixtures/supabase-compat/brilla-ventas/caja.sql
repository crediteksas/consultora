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