alter table public.b2b_presupuestos
  add column meta_ventas_celulares numeric check (meta_ventas_celulares >= 0 and meta_ventas_celulares < 1000000000000000 and meta_ventas_celulares = trunc(meta_ventas_celulares)),
  add column meta_ventas_accesorios numeric check (meta_ventas_accesorios >= 0 and meta_ventas_accesorios < 1000000000000000 and meta_ventas_accesorios = trunc(meta_ventas_accesorios));

create function presupuestos_control_private.guardar_b2b_metas_pesos(
  p_mes date,p_meta_ventas numeric,p_meta_celulares numeric,p_meta_accesorios numeric,
  p_meta_ventas_celulares numeric,p_meta_ventas_accesorios numeric,p_notas text,p_revision integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare anterior public.b2b_presupuestos%rowtype; nuevo public.b2b_presupuestos%rowtype;
begin
  if auth.uid() is null or not exists(select 1 from public.perfiles p where p.id=auth.uid() and p.activo and p.rol='gerencia')
    then raise exception 'Solo Gerencia activa puede guardar presupuestos B2B'; end if;
  if p_mes is null or not isfinite(p_mes) or extract(day from p_mes)<>1 or p_revision is null or p_revision<0
    or p_meta_ventas is null or not(p_meta_ventas>=0 and p_meta_ventas<1000000000000000) or p_meta_ventas<>trunc(p_meta_ventas)
    or (p_meta_celulares is not null and (not(p_meta_celulares>=0 and p_meta_celulares<=2147483647) or p_meta_celulares<>trunc(p_meta_celulares)))
    or (p_meta_accesorios is not null and (not(p_meta_accesorios>=0 and p_meta_accesorios<=2147483647) or p_meta_accesorios<>trunc(p_meta_accesorios)))
    or (p_meta_ventas_celulares is not null and (not(p_meta_ventas_celulares>=0 and p_meta_ventas_celulares<1000000000000000) or p_meta_ventas_celulares<>trunc(p_meta_ventas_celulares)))
    or (p_meta_ventas_accesorios is not null and (not(p_meta_ventas_accesorios>=0 and p_meta_ventas_accesorios<1000000000000000) or p_meta_ventas_accesorios<>trunc(p_meta_ventas_accesorios)))
    or length(coalesce(p_notas,''))>1000 then raise exception 'Revisa el mes, los pesos enteros y las unidades'; end if;
  perform pg_advisory_xact_lock(hashtextextended('presupuesto-b2b:'||p_mes::text,0));
  select * into anterior from public.b2b_presupuestos where mes=p_mes for update;
  if found and anterior.actualizado_por=auth.uid() and anterior.revision in (p_revision,p_revision+1)
    and anterior.meta_ventas=p_meta_ventas and anterior.meta_celulares is not distinct from p_meta_celulares
    and anterior.meta_accesorios is not distinct from p_meta_accesorios
    and anterior.meta_ventas_celulares is not distinct from p_meta_ventas_celulares
    and anterior.meta_ventas_accesorios is not distinct from p_meta_ventas_accesorios and anterior.notas=btrim(coalesce(p_notas,''))
    then return to_jsonb(anterior); end if;
  if coalesce(anterior.revision,0)<>p_revision then raise exception 'El presupuesto cambió. Actualiza antes de guardar'; end if;
  insert into public.b2b_presupuestos(mes,meta_ventas,meta_celulares,meta_accesorios,meta_ventas_celulares,meta_ventas_accesorios,notas,revision,creado_por,actualizado_por)
  values(p_mes,p_meta_ventas,p_meta_celulares::integer,p_meta_accesorios::integer,p_meta_ventas_celulares,p_meta_ventas_accesorios,btrim(coalesce(p_notas,'')),1,auth.uid(),auth.uid())
  on conflict(mes) do update set meta_ventas=excluded.meta_ventas,meta_celulares=excluded.meta_celulares,meta_accesorios=excluded.meta_accesorios,
    meta_ventas_celulares=excluded.meta_ventas_celulares,meta_ventas_accesorios=excluded.meta_ventas_accesorios,notas=excluded.notas,
    revision=b2b_presupuestos.revision+1,actualizado_por=auth.uid(),actualizado_at=now() returning * into nuevo;
  insert into public.audit_log(usuario,accion,tabla,registro_id,detalle) values(auth.uid()::text,'presupuesto_b2b_guardado','b2b_presupuestos',p_mes::text,
    jsonb_build_object('anterior',case when anterior.mes is not null then to_jsonb(anterior) else null end,'nuevo',to_jsonb(nuevo)));
  return to_jsonb(nuevo);
end $$;
create function public.guardar_presupuesto_b2b_metas_pesos(p_mes date,p_meta_ventas numeric,p_meta_celulares numeric,p_meta_accesorios numeric,p_meta_ventas_celulares numeric,p_meta_ventas_accesorios numeric,p_notas text,p_revision integer)
returns jsonb language sql security invoker set search_path='' as $$
  select presupuestos_control_private.guardar_b2b_metas_pesos(p_mes,p_meta_ventas,p_meta_celulares,p_meta_accesorios,p_meta_ventas_celulares,p_meta_ventas_accesorios,p_notas,p_revision);
$$;
revoke all on function presupuestos_control_private.guardar_b2b_metas_pesos(date,numeric,numeric,numeric,numeric,numeric,text,integer), public.guardar_presupuesto_b2b_metas_pesos(date,numeric,numeric,numeric,numeric,numeric,text,integer) from public,anon,authenticated;
grant execute on function presupuestos_control_private.guardar_b2b_metas_pesos(date,numeric,numeric,numeric,numeric,numeric,text,integer), public.guardar_presupuesto_b2b_metas_pesos(date,numeric,numeric,numeric,numeric,numeric,text,integer) to authenticated;
notify pgrst, 'reload schema';
