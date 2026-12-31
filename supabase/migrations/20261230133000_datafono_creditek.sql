begin;
-- Un cobro por venta. La referencia es el identificador único del adquirente.
-- Sin movimientos de banco hasta la conciliación del extracto.
alter table public.ventas add column datafono_ref text, add column datafono_monto numeric,
  add constraint ventas_datafono_valido check (
    (datafono_ref is null and datafono_monto is null) or
    (datafono_ref is not null and datafono_ref ~ '^[A-Z0-9._/-]{4,100}$'
     and datafono_monto is not null and datafono_monto>0 and datafono_monto<=total
     and datafono_monto<'Infinity'::numeric and (tipo='credito' or datafono_monto=total)));
create unique index ventas_datafono_unico on public.ventas(datafono_ref) where datafono_ref is not null;
alter table public.creditos drop constraint creditos_medio_pago_complementario_check,
  add constraint creditos_medio_pago_complementario_check check
  (medio_pago_complementario in ('efectivo','transferencia','tarjeta','otro','datafono'));

-- Evita devoluciones ficticias por caja y recálculos posteriores del voucher.
create function kora_private.proteger_datafono() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.datafono_ref is not null and
     (new.anulada is distinct from old.anulada or new.total is distinct from old.total
      or new.efectivo_devuelto_registrado is distinct from old.efectivo_devuelto_registrado
      or new.datafono_ref is distinct from old.datafono_ref or new.datafono_monto is distinct from old.datafono_monto)
  then raise exception 'Pago por datáfono de Creditek. Revisa la reversión con Tesorería antes de ajustar la venta.'; end if;
  if old.datafono_ref is null and new.datafono_ref is not null and old.total<>0 then
    raise exception 'No se admite convertir una venta existente en un pago por datáfono';
  end if;
  return new;
end $$;
revoke all on function kora_private.proteger_datafono() from public;
create trigger datafono_proteger before update on public.ventas for each row execute function kora_private.proteger_datafono();

-- Conserva las versiones instaladas y falla de forma atómica si cambió la lógica.
do $patch$
declare f record; d text; orig text; n integer:=0;
begin
 for f in select p.oid,p.proname from pg_proc p join pg_namespace s on s.oid=p.pronamespace
 where (s.nspname='public' and p.proname in ('obtener_cuadre_caja','cerrar_caja','caja_componentes_rango'))
 or (s.nspname='kora_private' and p.proname in ('contabilizar_venta_registrada','registrar_venta_autorizada_interno'))
 or (s.nspname='brilla_priv' and p.proname='registrar')
 or (s.nspname='cobros_private' and p.proname='sincronizar_venta_addi')
 or (s.nspname='ecredit_private' and p.proname='ecredit_validar_credito')
 loop
  orig:=pg_get_functiondef(f.oid);
  if f.proname in ('contabilizar_venta_registrada','registrar_venta_autorizada_interno') then
    d:=replace(orig,'update ventas set total = v_total where id = v_venta_id;', $body$
    if p_credito->>'medio_pago_complementario'='datafono' then
      if coalesce(upper(btrim(p_credito->>'referencia_pago_complementario')),'') !~ '^[A-Z0-9._/-]{4,100}$'
        then raise exception 'Ingresa el identificador único de la transacción del datáfono'; end if;
      begin
        update ventas set total=v_total,
          datafono_ref=upper(btrim(p_credito->>'referencia_pago_complementario')),
          datafono_monto=case when p_tipo='contado' then v_total else (p_credito->>'cuota_inicial')::numeric end
        where id=v_venta_id;
      exception when unique_violation then
        raise exception 'Transacción de datáfono ya registrada. Revisa la venta original.';
      end;
    else
      update ventas set total = v_total where id = v_venta_id;
    end if;
    $body$);
  elsif f.proname in ('obtener_cuadre_caja','cerrar_caja','caja_componentes_rango') then
    if regexp_count(orig,'''contado''',1,'i')<>1 then
      raise exception 'Cambió la estructura de contado en %',f.proname;
    end if;
    d:=regexp_replace(orig,'v[.]tipo *= *''contado''','v.tipo=''contado'' and v.datafono_ref is null','g');
    if replace(d,'v.tipo=''contado'' and v.datafono_ref is null','') ~* '''contado''' then
      raise exception 'Revisar exclusión de datáfono en %',f.proname;
    end if;
    if d=orig then raise exception 'Revisar contado %',f.proname; end if;
    orig:=d;
    d:=replace(orig,'case when lower(coalesce(c.financiera','case when v.datafono_ref is not null then 0 when lower(coalesce(c.financiera');
  elsif f.proname='ecredit_validar_credito' then
    d:=replace(orig,$a$coalesce(new.medio_pago_complementario,'efectivo')<>'efectivo'$a$,
      $a$coalesce(new.medio_pago_complementario,'efectivo') not in ('efectivo','datafono')$a$);
    d:=replace(d,'La inicial en efectivo','La inicial');
  else
    d:=replace(orig,'''tarjeta'',''otro''','''tarjeta'',''otro'',''datafono''');
  end if;
  if d=orig then raise exception 'Revisar función %',f.proname; end if;
  execute d;
  n:=n+1;
 end loop;
 if n<>8 then raise exception 'Faltan funciones de venta o caja'; end if;
end $patch$;
-- El extracto ya contiene el ingreso. La conciliación solo enlaza las ventas.
create table public.datafono_conciliaciones (
  id uuid primary key default gen_random_uuid(),
  extracto_id uuid not null references public.ingresos_plataformas_extractos(id),
  clave text not null unique,
  fecha date not null,
  neto numeric not null check(neto>0 and neto=round(neto,2) and neto<'Infinity'::numeric),
  ventas uuid[] not null check(cardinality(ventas) between 1 and 500),
  bruto numeric not null check(bruto>=neto and bruto<'Infinity'::numeric),
  actor uuid not null default auth.uid(),
  registrado timestamptz not null default now()
);
create table kora_private.datafono_aplicaciones(
  venta uuid primary key references public.ventas(id),
  conciliacion uuid not null references public.datafono_conciliaciones(id)
);
revoke all on kora_private.datafono_aplicaciones from public,anon,authenticated;
alter table kora_private.datafono_aplicaciones enable row level security;
alter table public.datafono_conciliaciones enable row level security;
create policy cartera_dedicated_deny on public.datafono_conciliaciones as restrictive for all to authenticated
 using (not (select kora_cartera_policy.cartera_principal_restringido()))
 with check (not (select kora_cartera_policy.cartera_principal_restringido()));
revoke all on public.datafono_conciliaciones from public,anon,authenticated;
grant select,insert(extracto_id,clave,fecha,neto,ventas,bruto) on public.datafono_conciliaciones to authenticated;
-- Usa la autorización vigente de Banco y la visibilidad del extracto, sin replicar usuarios.
create policy datafono_lectura on public.datafono_conciliaciones for select to authenticated
using (exists(select 1 from public.banco_creditek_cuentas));
create policy datafono_confirmacion on public.datafono_conciliaciones for insert to authenticated
with check (actor=auth.uid() and public.rol_actual()='gerencia' and exists(select 1 from public.banco_creditek_cuentas)
  and exists(select 1 from public.ingresos_plataformas_extractos e where e.id=extracto_id));

create function kora_private.confirmar_datafono() returns trigger
language plpgsql security definer set search_path='' as $$
declare suma numeric; ultima date; n int;
begin
  if (select count(*) from public.ingresos_plataformas_extractos e
      cross join lateral jsonb_array_elements(e.abonos) a
      where e.id=new.extracto_id and a->>'key'=new.clave
        and e.mes=date_trunc('month',new.fecha)::date
        and a->>'date'=to_char(new.fecha,'YYYY-MM-DD')
        and (a->>'amount')::numeric=new.neto)<>1
  then raise exception 'El abono neto no coincide con el extracto'; end if;
  select count(*),sum(v.datafono_monto),max(v.fecha) into n,suma,ultima
    from public.ventas v where v.id=any(new.ventas) and not v.anulada and v.datafono_ref is not null;
  if n<>cardinality(new.ventas) or suma is distinct from new.bruto or ultima>new.fecha
    then raise exception 'Revisa las ventas, la fecha y el importe del datáfono'; end if;
  insert into kora_private.datafono_aplicaciones(venta,conciliacion)
    select v,new.id from unnest(new.ventas) v order by v;
  return new;
end $$;
revoke all on function kora_private.confirmar_datafono() from public,anon,authenticated;
create trigger datafono_conciliar after insert on public.datafono_conciliaciones
for each row execute function kora_private.confirmar_datafono();
notify pgrst, 'reload schema';
commit;
