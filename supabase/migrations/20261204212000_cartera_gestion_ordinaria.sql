begin;

-- Gestión de los créditos de cortes independientes para el operador ordinario autorizado.
-- Usa el mismo historial y las mismas claves de reintento que la sesión dedicada.
create function kora_private.cartera_gestion_ordinaria(
 p_cut_id uuid,p_credit text,p_request uuid,p_type text,p_channel text,p_note text,
 p_promise_date date,p_promise_amount bigint,p_after bigint,p_limit integer)
returns jsonb language plpgsql volatile security definer set search_path='' as $gestion$
declare
 v_actor uuid := kora_private.cartera_importador_actual();
 cohort_date date; cut_date date; credit_status text;
 e kora_private.cartera_krediya_events; fresh bigint; items jsonb; more boolean; cursor_id bigint;
begin
 if v_actor is null then raise insufficient_privilege; end if;
 if v_actor is null or p_cut_id is null or p_credit is null or p_credit !~ '^[a-z0-9_-]{3,80}$' then
  raise sqlstate 'PT400' using message='cartera_invalid_credit';
 end if;
 select c.cohort,c.cutoff,r.observation->>'status' into cohort_date,cut_date,credit_status
 from kora_private.cartera_krediya_independent_cut c
 join kora_private.cartera_krediya_independent_row r on r.cut_id=c.id
 where c.id=p_cut_id and r.credit=p_credit;
 if not found then raise sqlstate 'PT404' using message='cartera_credit_unavailable';end if;

 if p_request is null then
  if p_type is not null or p_channel is not null or p_note is not null or p_promise_date is not null or p_promise_amount is not null
   or p_limit is null or p_limit not between 1 and 100 or p_after<1 then
   raise sqlstate 'PT400' using message='cartera_invalid_history';
  end if;
  with page as materialized (
   select q.* from kora_private.cartera_krediya_events q
   join kora_private.cartera_krediya_independent_cut c on c.id=q.cut_id
   where c.cohort=cohort_date and q.credit=p_credit and (p_after is null or q.event_no>p_after)
   order by q.event_no limit p_limit+1
  ), numbered as (select *,row_number() over(order by event_no) as seq from page)
  select coalesce(jsonb_agg(jsonb_build_object('id',event_no,'request_id',request_id,'cut_id',cut_id,
   'event_type',event_type,'channel',channel,'note',note,'promise_date',promise_date,
   'promise_amount',promise_amount,'created_at',created_at) order by event_no) filter(where seq<=p_limit),'[]'::jsonb),
   count(*)>p_limit,max(event_no) filter(where seq=p_limit)
  into items,more,cursor_id from numbered;
  return jsonb_build_object('items',items,'has_more',more,'next_after',case when more then cursor_id end);
 end if;

 if p_after is not null or p_limit is not null or p_type is null or p_type not in ('contact_attempt','contacted','note','promise','promise_kept','promise_broken','holder_unreachable','ref1_unreachable','ref2_unreachable','ref1_reached','ref2_reached','contact_review')
  or p_channel is null or p_channel not in ('call','whatsapp','email','platform','internal')
  or (p_type in ('ref1_unreachable','ref2_unreachable','ref1_reached','ref2_reached') and p_channel<>'internal')
  or p_note is null or length(btrim(p_note)) not between 1 and 600
  or (p_type='promise' and (p_promise_date is null or p_promise_amount is null or p_promise_amount not between 1 and 90071992547409))
  or (p_type<>'promise' and (p_promise_date is not null or p_promise_amount is not null)) then
  raise sqlstate 'PT400' using message='cartera_invalid_management';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cartera:krediya:'||cohort_date::text,0));
 select * into e from kora_private.cartera_krediya_events where request_id=p_request;
 if not found then
  if p_type='promise' and p_promise_date<(clock_timestamp() at time zone 'America/Bogota')::date then
   raise sqlstate 'PT400' using message='cartera_invalid_management';
  end if;
  if p_type in ('promise_kept','promise_broken') and (
   select q.event_type from kora_private.cartera_krediya_events q
   join kora_private.cartera_krediya_independent_cut k on k.id=q.cut_id
   where k.cohort=cohort_date and q.credit=p_credit and q.event_type in ('promise','promise_kept','promise_broken')
   order by q.event_no desc limit 1
  ) is distinct from 'promise' then raise exception 'cartera_no_open_promise';end if;
  lock table public.cobra_krediya_cuts in share mode;
  if credit_status is distinct from 'signed_approved'
   or exists(select 1 from kora_private.cartera_krediya_independent_retired where cut_id=p_cut_id)
   or exists(select 1 from kora_private.cartera_krediya_independent_cut where cohort=cohort_date and cutoff>cut_date)
   or exists(select 1 from public.cobra_krediya_cuts where cohort_month=cohort_date and cutoff>=cut_date) then
   raise sqlstate 'PT400' using message='cartera_credit_unavailable';
  end if;
  insert into kora_private.cartera_krediya_events(request_id,cut_id,credit,actor_id,event_type,channel,note,promise_date,promise_amount)
  values(p_request,p_cut_id,p_credit,v_actor,p_type,p_channel,btrim(p_note),p_promise_date,p_promise_amount)
  on conflict(request_id) do nothing returning event_no into fresh;
  select * into e from kora_private.cartera_krediya_events where request_id=p_request;
 end if;
 if (e.cut_id,e.credit,e.actor_id,e.event_type,e.channel,e.note,e.promise_date,e.promise_amount)
  is distinct from (p_cut_id,p_credit,v_actor,p_type,p_channel,btrim(p_note),p_promise_date,p_promise_amount) then
  raise sqlstate '23505' using message='cartera_management_request_conflict';
 end if;
 return jsonb_build_object('id',e.event_no,'request_id',e.request_id,'cut_id',e.cut_id,'credit',e.credit,
  'event_type',e.event_type,'duplicate',fresh is null,'payment_created',false,'message_sent',false);
end $gestion$;
revoke all on function kora_private.cartera_gestion_ordinaria(uuid,text,uuid,text,text,text,date,bigint,bigint,integer) from public,anon,authenticated,service_role;

create function public.cobra_krediya_independent_event_save(p_cut_id uuid,p_credit text,p_request uuid,
 p_type text,p_channel text,p_note text,p_promise_date date,p_promise_amount bigint)
returns jsonb language sql volatile security definer set search_path='' as $$
 select kora_private.cartera_gestion_ordinaria(p_cut_id,p_credit,p_request,p_type,p_channel,p_note,
 p_promise_date,p_promise_amount,null,null)
$$;

create function public.cobra_krediya_independent_event_history(p_cut_id uuid,p_credit text,p_after bigint,p_limit integer)
returns jsonb language sql volatile security definer set search_path='' as $$
 select kora_private.cartera_gestion_ordinaria(p_cut_id,p_credit,null,null,null,null,null,null,p_after,p_limit)
$$;

revoke all on function public.cobra_krediya_independent_event_save(uuid,text,uuid,text,text,text,date,bigint),
 public.cobra_krediya_independent_event_history(uuid,text,bigint,integer) from public,anon,authenticated,service_role;
grant execute on function public.cobra_krediya_independent_event_save(uuid,text,uuid,text,text,text,date,bigint),
 public.cobra_krediya_independent_event_history(uuid,text,bigint,integer) to authenticated;

-- Keep commitments attached to the contract as newer cuts arrive. A missing,
-- superseded or cancelled observation requires checking the source before calling.
create function public.cartera_krediya_agenda_promesas(p_after bigint,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path='' as $agenda$
declare result jsonb;
begin
 if kora_private.cartera_importador_actual() is null then raise insufficient_privilege;end if;
 if p_limit is null or p_limit not between 1 and 200 or p_after<0 then raise exception 'cartera_invalid_page';end if;
 with latest as (
  select distinct on (c.cohort,e.credit) c.cohort,e.*
  from kora_private.cartera_krediya_events e join kora_private.cartera_krediya_independent_cut c on c.id=e.cut_id
  where e.event_type in ('promise','promise_kept','promise_broken')
  order by c.cohort,e.credit,e.event_no desc
 ), pending as (
  select e.event_no,e.credit,e.promise_date,e.promise_amount,
   r.observation->>'customer' as customer,r.observation->>'store' as store,c.id as cut_id,
   case when r.observation->>'status'='signed_approved' and not exists (
    select from kora_private.cartera_krediya_independent_cut k where k.cohort=e.cohort and k.cutoff=c.cutoff and k.id<>c.id
     and not exists(select from kora_private.cartera_krediya_independent_retired x where x.cut_id=k.id)
   ) and not exists (
    select from public.cobra_krediya_cuts l where l.cohort_month=e.cohort and l.cutoff>=c.cutoff
   ) then true else false end as active
  from latest e left join lateral (
   select k.id,k.cutoff from kora_private.cartera_krediya_independent_cut k
   where k.cohort=e.cohort and not exists(select from kora_private.cartera_krediya_independent_retired x where x.cut_id=k.id)
   order by k.cutoff desc,k.id limit 1
  ) c on true left join kora_private.cartera_krediya_independent_row r on r.cut_id=c.id and r.credit=e.credit
  where e.event_type='promise' and e.promise_date<=(now() at time zone 'America/Bogota')::date
    and e.event_no>coalesce(p_after,0) order by e.event_no limit p_limit+1
 ), numbered as (select p.*,row_number() over(order by event_no) as seq from pending p)
 select jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(n)-'seq' order by event_no) filter(where seq<=p_limit),'[]'::jsonb),
  'has_more',count(*)>p_limit) into result from numbered n;
 return result;
end $agenda$;
revoke all on function public.cartera_krediya_agenda_promesas(bigint,integer) from public,anon,authenticated,service_role;
grant execute on function public.cartera_krediya_agenda_promesas(bigint,integer) to authenticated;

-- Evidence of a payment already seen on the lender platform. It never posts a repayment.
create function public.cartera_krediya_verificar_pago(p_cut_id uuid,p_credit text,p_reference text,p_date date,p_amount bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $payment$
declare
 actor uuid:=kora_private.cartera_importador_actual(); receipt text:=lower(btrim(p_reference));
 token uuid; details text; existing kora_private.cartera_krediya_events; inserted bigint;
begin
 if actor is null then raise insufficient_privilege;end if;
 if p_cut_id is null or p_credit is null or receipt is null or receipt !~ '^[a-z0-9][-a-z0-9_./]{2,95}$'
  or p_date is null or p_amount is null or p_amount not between 1 and 90071992547409
  or p_date>(now() at time zone 'America/Bogota')::date then raise exception 'cartera_invalid_payment_evidence';end if;
 if not exists(select from kora_private.cartera_krediya_independent_row r where r.cut_id=p_cut_id and r.credit=p_credit
  and (r.observation->>'created')::date<=p_date) then raise exception 'cartera_credit_unavailable';end if;
 token:=md5('KORA/KrediYA/payment-evidence/'||receipt)::uuid;
 details:=jsonb_build_object('referencia',receipt,'fecha',p_date,'pesos',p_amount)::text;
 insert into kora_private.cartera_krediya_events(request_id,cut_id,credit,actor_id,event_type,channel,note)
 values(token,p_cut_id,p_credit,actor,'payment_verified','platform',details)
 on conflict(request_id) do nothing returning event_no into inserted;
 select * into strict existing from kora_private.cartera_krediya_events where request_id=token;
 if (existing.credit,existing.event_type,existing.note) is distinct from (p_credit,'payment_verified'::text,details)
 or not exists(select from kora_private.cartera_krediya_independent_cut a join kora_private.cartera_krediya_independent_cut b
 on a.cohort=b.cohort where a.id=existing.cut_id and b.id=p_cut_id) then raise exception 'cartera_payment_reference_conflict';end if;
 return jsonb_build_object('id',existing.event_no,'duplicate',inserted is null,'payment_created',false);
end $payment$;
revoke all on function public.cartera_krediya_verificar_pago(uuid,text,text,date,bigint) from public,anon,authenticated,service_role;
grant execute on function public.cartera_krediya_verificar_pago(uuid,text,text,date,bigint) to authenticated;
-- Match the restrictive policy already required on every public business table.
create policy cartera_dedicated_deny on public.factura_proveedor_evidencia
 as restrictive for all to authenticated
 using (not (select kora_cartera_policy.cartera_principal_restringido()))
 with check (not (select kora_cartera_policy.cartera_principal_restringido()));
create policy cartera_dedicated_deny on public.facturas_recibidas_documentales
 as restrictive for all to authenticated
 using (not (select kora_cartera_policy.cartera_principal_restringido()))
 with check (not (select kora_cartera_policy.cartera_principal_restringido()));

-- Extend only the existing POST allowlist for explicitly enrolled Cartera managers.
do $routes$
declare
 guard_before text:=pg_catalog.pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure);
 check_before text:=pg_catalog.pg_get_functiondef('kora_private.cartera_assert_ready()'::regprocedure);
 prior constant text:='722dcbd838b294cadca94f5588135395';
 anchor constant text:=$path$'/rpc/cartera_payjoy_leer','rpc/cartera_payjoy_leer'$path$;
 additions constant text:=$path$,
  '/rpc/cobra_krediya_independent_event_history','rpc/cobra_krediya_independent_event_history',
  '/rpc/cobra_krediya_independent_event_save','rpc/cobra_krediya_independent_event_save',
  '/rpc/cartera_krediya_agenda_promesas','rpc/cartera_krediya_agenda_promesas',
  '/rpc/cartera_krediya_verificar_pago','rpc/cartera_krediya_verificar_pago'$path$;
 expected text;
 invoice_anchor constant text:=$names$'facturas_proveedor'$names$;
 invoice_list constant text:=$names$'factura_proveedor_evidencia','facturas_proveedor','facturas_recibidas_documentales'$names$;
begin
 -- Register exactly the two previously deployed invoice relations. The readiness
 -- check still rejects every missing/extra table, wrong owner or missing RLS.
 if md5(check_before)<>'1aa33278e21a4d732470bc8a5dd60769' or md5(guard_before)<>prior then
  raise exception 'cartera_gestion_version_inesperada';end if;
 if exists(select from pg_catalog.pg_roles r cross join unnest(array['public.factura_proveedor_evidencia'::regclass,'public.facturas_recibidas_documentales'::regclass]) t(id)
  where r.rolname in ('kora_cartera_session','kora_cartera_operator') and (
  has_table_privilege(r.oid,t.id,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or
  has_any_column_privilege(r.oid,t.id,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'cartera_facturas_con_acceso';end if;
 check_before:=replace(check_before,invoice_anchor,invoice_list);
 execute check_before;
 perform kora_private.cartera_assert_ready();
 if md5(guard_before)<>prior or position(anchor in guard_before)=0 or position(prior in check_before)=0 then
  raise exception 'cartera_gestion_version_inesperada';
 end if;
 expected:=replace(guard_before,anchor,anchor||additions);
 execute expected;
 if pg_catalog.pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure)<>expected then
  raise exception 'cartera_gestion_rutas_inesperadas';
 end if;
 execute replace(check_before,prior,md5(expected));
 perform kora_private.cartera_assert_ready();
end $routes$;
notify pgrst,'reload schema';
commit;
