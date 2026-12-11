begin;
set local lock_timeout='5s';
select kora_private.cartera_assert_ready();
create table kora_private.cartera_tareas_cobranza (
 id uuid primary key default gen_random_uuid(),
 responsable uuid not null references public.perfiles(id),
 cut_id uuid not null references kora_private.cartera_krediya_independent_cut(id),
 credit text not null,
 dia date not null,
 cerrada boolean not null default false,
 historial jsonb not null default '[]'::jsonb check(jsonb_typeof(historial)='array'),
 creada timestamptz not null default now(),
 unique (cut_id,credit)
);
alter table kora_private.cartera_tareas_cobranza enable row level security;
revoke all on kora_private.cartera_tareas_cobranza from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
-- Only an existing assignment can be acted on. No payments, customer outreach or promises.
create function public.cartera_mis_tareas(p_id uuid default null,p_revision integer default null,p_accion text default null,p_nota text default null,p_dia date default null)
returns jsonb language plpgsql security definer set search_path='' as $tasks$
declare
 actor uuid:=kora_private.cartera_importador_actual();
 hoy date:=(now() at time zone 'America/Bogota')::date;
 resultado jsonb;
begin
 if actor is null then raise insufficient_privilege; end if;
 if p_id is not null then
  if p_revision is null or p_revision<0 or p_accion is null or p_accion not in ('seguimiento','cerrar','reprogramar')
    or coalesce(length(btrim(p_nota)),0) not between 1 and 600
    or (p_accion='reprogramar' and (p_dia is null or p_dia<=hoy))
    or (p_accion<>'reprogramar' and p_dia is not null) then
   raise sqlstate 'PT400' using message='tarea_datos_invalidos';
  end if;
  update kora_private.cartera_tareas_cobranza t
   set historial=t.historial||jsonb_build_array(jsonb_build_object('accion',p_accion,'nota',btrim(p_nota),'fecha',now(),'proxima',p_dia)),
       cerrada=p_accion='cerrar',dia=coalesce(p_dia,t.dia)
   where t.id=p_id and t.responsable=actor and not t.cerrada and jsonb_array_length(t.historial)=p_revision
     and not exists(select 1 from kora_private.cartera_krediya_independent_retired x where x.cut_id=t.cut_id);
  if not found then raise sqlstate 'PT409' using message='tarea_no_disponible'; end if;
 elsif p_revision is not null or p_accion is not null or p_nota is not null or p_dia is not null then
  raise sqlstate 'PT400' using message='falta_tarea';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'credito',t.credit,'dia',t.dia,'cerrada',t.cerrada,
  'historial',t.historial,'corte',c.cutoff,'mes',c.cohort,'atrasadas',(r.observation->>'active_overdue')::integer,
  'pagadas',(r.observation->>'paid')::integer,'tienda',r.observation->>'store','cliente',r.observation->>'customer',
  'actualizar',exists(select 1 from kora_private.cartera_krediya_independent_cut n where n.cohort=c.cohort and n.cutoff>c.cutoff
     and not exists(select 1 from kora_private.cartera_krediya_independent_retired x where x.cut_id=n.id)))
  order by t.dia,(r.observation->>'active_overdue')::integer desc,(r.observation->>'paid')::integer,t.credit),'[]'::jsonb)
 into resultado from kora_private.cartera_tareas_cobranza t
 join kora_private.cartera_krediya_independent_cut c on c.id=t.cut_id
 join kora_private.cartera_krediya_independent_row r on r.cut_id=t.cut_id and r.credit=t.credit
 where t.responsable=actor and not exists(select 1 from kora_private.cartera_krediya_independent_retired x where x.cut_id=t.cut_id);
 return jsonb_build_object('hoy',hoy,'tareas',resultado);
end $tasks$;
revoke all on function public.cartera_mis_tareas(uuid,integer,text,text,date) from public,anon,authenticated,service_role;
grant execute on function public.cartera_mis_tareas(uuid,integer,text,text,date) to authenticated;
do $route$
declare
 old_guard text := pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure);
 old_check text := pg_get_functiondef('kora_private.cartera_assert_ready()'::regprocedure);
 prior constant text := 'e8e487d4211f76b2daf28479eb6faca7';
 anchor constant text := $a$'/rpc/cartera_consultar_canales_credito','rpc/cartera_consultar_canales_credito'$a$;
 addition constant text := $a$,'/rpc/cartera_mis_tareas','rpc/cartera_mis_tareas'$a$;
 new_guard text;
begin
 if md5(old_guard)<>prior or md5(old_check)<>'fa582e489d52df068cbe0918c9977b17'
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
