begin;
-- Solo una excepción previamente habilitada por administración. Sin permisos de escritura desde la aplicación.
create table brilla_priv.excepciones (
 voucher text primary key, cliente uuid not null, tienda text not null, responsable uuid not null,
 entrega date not null, financiado numeric not null, plazo int not null,
 solicitud uuid unique references public.ventas_autorizaciones(id), creada timestamptz not null default now()
);
alter table brilla_priv.excepciones enable row level security;
revoke all on brilla_priv.excepciones from public,anon,authenticated;
alter table brilla_priv.operaciones alter column fuente_nova drop not null;

create function brilla_priv.habilitada(c jsonb, cli uuid, tienda_codigo text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from brilla_priv.excepciones e join public.clientes cl on cl.id=e.cliente
 where e.voucher=upper(btrim(c->>'voucher')) and e.cliente=cli and e.tienda=tienda_codigo
 and e.responsable=auth.uid() and e.solicitud is null and cl.autorizacion_datos is true
 and e.entrega=(c->>'fecha_entrega')::date and e.financiado=(c->>'valor_esperado')::numeric
 and (c->>'cuota_inicial')::numeric=0 and e.plazo=(c->>'plazo_meses')::int)
$$;
revoke all on function brilla_priv.habilitada from public,anon,authenticated;

do $patch$
declare fn regprocedure; d text; a text; b text;
begin
 fn:='public.registrar_venta_con_autorizacion(uuid,text,text,uuid,jsonb,jsonb,text)'::regprocedure;
 d:=pg_get_functiondef(fn);
 a:=$old$and (p_credito->>'fecha_entrega')::date < (now() at time zone 'America/Bogota')::date) then$old$;
 b:=$new$and ((p_credito->>'fecha_entrega')::date < (now() at time zone 'America/Bogota')::date
     or brilla_priv.habilitada(p_credito,p_cliente_id,p_tienda_codigo))) then$new$;
 if length(d)-length(replace(d,a,''))<>length(a) then raise exception 'Revisar registro'; end if;
 execute replace(d,a,b);
 fn:='brilla_priv.registrar()'::regprocedure;
 d:=pg_get_functiondef(fn);
 a:=$old$then raise exception 'Completa el registro de NOVA, la autorización de datos y las referencias'; end if;$old$;
 b:=$new$then
    if new.estado is distinct from 'pendiente' or not brilla_priv.habilitada(c,new.cliente_id,new.tienda_codigo)
    then raise exception 'Completa el registro de NOVA, la autorización de datos y las referencias'; end if;
    update brilla_priv.excepciones set solicitud=new.id
      where voucher=upper(btrim(c->>'voucher')) and solicitud is null;
    if not found then raise exception 'Excepción ya registrada'; end if;
    n:=null;
  end if;$new$;
 if length(d)-length(replace(d,a,''))<>length(a) then raise exception 'Revisar Brilla'; end if;
 execute replace(d,a,b);
end $patch$;

create function brilla_priv.solo_gerencia() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from brilla_priv.excepciones where solicitud=old.id)
 and not exists(select from public.perfiles where id=auth.uid() and activo and rol='gerencia')
 then raise exception 'Esta excepción Brilla solo puede resolverla Gerencia'; end if;
 return new;
end $$;
revoke all on function brilla_priv.solo_gerencia from public,anon,authenticated;
create trigger brilla_gerencia before update of estado on public.ventas_autorizaciones
 for each row when (old.estado='pendiente' and new.estado is distinct from old.estado)
 execute function brilla_priv.solo_gerencia();

create function public.brilla_tareas_registro() returns jsonb language sql stable security definer set search_path='' as $$
 with tareas as (
 select a.id, a.consecutivo_venta numero, a.estado,
    (n.source_id is null or public.nova_retail_consent_current(n.source_id) is not true) nova,
    not exists(select from public.referencias where cliente_id=e.cliente and btrim(nombre)<>'' and btrim(telefono)<>'') referencias
 from brilla_priv.excepciones e join public.ventas_autorizaciones a on a.id=e.solicitud
 join public.perfiles p on p.id=auth.uid() and p.activo
 left join lateral (select source_id from public.nova_retail_cases where cliente_id=e.cliente
 and store_code=e.tienda order by updated_at desc nulls last,source_id limit 1) n on true
 where a.estado in ('pendiente','aprobada') and
 ((p.id=e.responsable and p.tienda_codigo=e.tienda) or public.puede_autorizar_venta_excepcional())
 )
 select jsonb_build_object('excepciones',coalesce(jsonb_agg(t) filter(where estado='pendiente'),'[]'),
 'pendientes',coalesce(jsonb_agg(t) filter(where nova or referencias),'[]')) from tareas t
$$;
revoke all on function public.brilla_tareas_registro from public,anon;
grant execute on function public.brilla_tareas_registro to authenticated;
commit;
