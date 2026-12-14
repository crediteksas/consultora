begin;
set local lock_timeout='5s';
select kora_private.cartera_assert_ready();

-- Read the source in place. Never create a second balance, payment or consent.
create view kora_private.cartera_fuente_liquidada with (security_invoker=true) as
with base as (
 select l.id,lower(trim(l.plataforma)) financiera,
 case when lower(trim(l.plataforma)) in ('payjoy','krediya') then lower(trim(l.external_id)) else trim(l.external_id) end contrato,
 l.operation_at fecha,l.establishment_name tienda,l.origen_codigo origen,l.tipo_establecimiento tipo,
 coalesce(nullif(trim(l.cliente_nombre),''),cl.nombre_completo) cliente,
 nullif(trim(l.normalized_data->>'vendedorNombre'),'') vendedor,l.monto_credito monto,b.estado lote,o.status estado,o.id obligacion,
 case when v.anulada or o.status='cancelled' then 'Anulado'
      when b.estado not in ('aprobada','conciliada','cerrada') then 'Liquidación por confirmar'
      when l.reconocida is not true or l.tipo_establecimiento not in ('propia','aliado')
        or l.tipo_establecimiento is null or l.origen_codigo is null or coalesce(l.monto_credito,0)<=0
        or nullif(trim(l.external_id),'') is null or nullif(trim(l.plataforma),'') is null
        or (o.cliente_id is not null and cl.id is not null and o.cliente_id<>cl.id)
        or (v.cliente_id is not null and cl.id is not null and v.cliente_id<>cl.id)
        or (cr.venta_id is not null and l.venta_id is not null and cr.venta_id<>l.venta_id)
        or (nullif(trim(cr.contrato_ref),'') is not null and lower(trim(cr.contrato_ref))<>lower(trim(l.external_id)))
        then 'Revisar datos'
      when o.status in ('paid','loss','refinanced') or o.outstanding_amount<=0 then 'Sin gestión activa'
 end motivo
 from public.liquidation_operations l join public.liquidations b on b.id=l.liquidation_id
 left join public.credit_portfolio_obligations o on o.operation_id=l.id
 left join public.creditos cr on cr.id=l.credito_id
 left join public.ventas v on v.id=coalesce(l.venta_id,cr.venta_id)
 left join public.clientes cl on cl.cedula=l.cliente_documento
 where b.estado in ('aprobada','conciliada','cerrada','revisada','con_novedades')
)
select base.*,case when count(*) filter(where motivo is null) over(partition by financiera,contrato)>1 and motivo is null
 then 'Contrato repetido' else motivo end revision from base;
revoke all on kora_private.cartera_fuente_liquidada from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;

create table kora_private.cartera_notas_liquidacion(
 solicitud uuid primary key,operacion uuid not null,financiera text not null,contrato text not null,
 actor uuid not null,nota text not null,proxima date,creada timestamptz not null default clock_timestamp()
);
create index cartera_notas_operacion on kora_private.cartera_notas_liquidacion(operacion,creada desc);
alter table kora_private.cartera_notas_liquidacion enable row level security;
revoke all on kora_private.cartera_notas_liquidacion from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;

create function public.cartera_ventas_liquidadas(p_id uuid default null,p_solicitud uuid default null,
 p_nota text default null,p_proxima date default null,p_financiera text default null,p_contrato text default null)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
 actor_id uuid:=kora_private.cartera_importador_actual();
 hoy date:=(now() at time zone 'America/Bogota')::date;
 resultado jsonb;
begin
 if actor_id is null then raise insufficient_privilege; end if;
 if p_solicitud is not null then
  if p_id is null or coalesce(length(trim(p_nota)),0) not between 1 and 600 or p_nota !~ '[^[:space:]]'
     or p_proxima<hoy or not exists(select from kora_private.cartera_fuente_liquidada f
       where f.id=p_id and f.revision is null and f.financiera=p_financiera and f.contrato=p_contrato)
  then raise sqlstate 'PT409' using message='revisar_operacion'; end if;
  insert into kora_private.cartera_notas_liquidacion(solicitud,operacion,financiera,contrato,actor,nota,proxima)
   values(p_solicitud,p_id,p_financiera,p_contrato,actor_id,trim(p_nota),p_proxima) on conflict do nothing;
  if not exists(select from kora_private.cartera_notas_liquidacion n where n.solicitud=p_solicitud
   and (n.operacion,n.financiera,n.contrato,n.actor,n.nota,n.proxima) is not distinct from
       (p_id,p_financiera,p_contrato,actor_id,trim(p_nota),p_proxima))
   then raise sqlstate 'PT409' using message='solicitud_distinta'; end if;
 elsif p_nota is not null or p_proxima is not null or p_financiera is not null or p_contrato is not null then
  raise sqlstate 'PT400' using message='solicitud_requerida';
 end if;
 select coalesce(jsonb_agg((to_jsonb(f)-'motivo')||jsonb_build_object(
  'proxima',n.proxima,'historial',case when p_id is not null then
   (select coalesce(jsonb_agg(jsonb_build_object('nota',h.nota,'creada',h.creada,'proxima',h.proxima,
      'solicitud',h.solicitud) order by h.creada desc,h.solicitud),'[]'::jsonb)
    from kora_private.cartera_notas_liquidacion h where h.operacion=f.id and h.contrato=f.contrato and h.financiera=f.financiera)
   end) order by n.proxima nulls last,f.fecha desc,f.id),'[]'::jsonb) into resultado
 from kora_private.cartera_fuente_liquidada f
 left join lateral (select proxima from kora_private.cartera_notas_liquidacion t where t.operacion=f.id
  and t.contrato=f.contrato and t.financiera=f.financiera order by creada desc,solicitud limit 1) n on true
 where p_id is null or f.id=p_id;
 return jsonb_build_object('hoy',hoy,'ventas',resultado);
end $fn$;
revoke all on function public.cartera_ventas_liquidadas(uuid,uuid,text,date,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cartera_ventas_liquidadas(uuid,uuid,text,date,text,text) to authenticated;
do $route$
declare
 old_guard text := pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure);
 old_check text := pg_get_functiondef('kora_private.cartera_assert_ready()'::regprocedure);
 prior constant text := 'e6e570ec37b28131435fe95f1e2a5e9b';
 anchor constant text := $a$'/rpc/cartera_mis_tareas','rpc/cartera_mis_tareas'$a$;
 addition constant text := $a$,'/rpc/cartera_ventas_liquidadas','rpc/cartera_ventas_liquidadas'$a$;
 new_guard text;
begin
 if md5(old_guard)<>prior or md5(old_check)<>'4d331b0412eb4e7bdf5e6c8162916994'
 or position(prior in old_check)=0 or position(anchor in old_guard)=0 then
   raise exception 'cartera_version_inesperada';
 end if;
 new_guard:=replace(old_guard,anchor,anchor||addition);
 execute new_guard;
 if pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure)<>new_guard then
   raise exception 'cartera_ruta_inesperada';
 end if;
 execute replace(old_check,prior,md5(new_guard));
 perform kora_private.cartera_assert_ready();
end $route$;
notify pgrst,'reload schema';

commit;
