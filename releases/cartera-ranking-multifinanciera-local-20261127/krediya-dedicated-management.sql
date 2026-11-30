create table kora_private.cartera_krediya_events(
 event_no bigint generated always as identity primary key,
 request_id uuid not null unique,
 cut_id uuid not null,
 credit text collate "C" not null,
 actor_id uuid not null,
 event_type text not null,
 channel text not null,
 note text not null,
 promise_date date,
 promise_amount bigint,
 created_at timestamptz not null default clock_timestamp(),
 foreign key(cut_id,credit) references kora_private.cartera_krediya_independent_row(cut_id,credit)
);
alter table kora_private.cartera_krediya_events enable row level security;
alter table kora_private.cartera_krediya_events force row level security;
revoke all on kora_private.cartera_krediya_events from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
revoke all on sequence kora_private.cartera_krediya_events_event_no_seq from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
create index cartera_krediya_events_history_idx on kora_private.cartera_krediya_events(credit,event_no);
create trigger cartera_krediya_events_immutable before update or delete on kora_private.cartera_krediya_events
 for each row execute function kora_private.cartera_krediya_independent_immutable();
create trigger cartera_krediya_events_no_truncate before truncate on kora_private.cartera_krediya_events
 for each statement execute function kora_private.cartera_krediya_independent_immutable();

create function kora_private.cartera_krediya_gestion(
 p_cut_id uuid,p_credit text,p_request uuid,p_type text,p_channel text,p_note text,
 p_promise_date date,p_promise_amount bigint,p_after bigint,p_limit integer)
returns jsonb language plpgsql volatile security definer set search_path='' as $management$
declare retired_row kora_private.cartera_krediya_independent_retired; cohort_date date;cut_date date;credit_status text;v_actor uuid;e kora_private.cartera_krediya_events;fresh bigint;items jsonb;more boolean;cursor_id bigint;
begin
 if current_setting('role',true) is distinct from 'kora_cartera_session'
 or not coalesce(kora_cartera_policy.cartera_principal_restringido(),false)
 or not coalesce(public.cobra_quality_operator(),false) then
  raise sqlstate 'PT403' using message='cartera_quality_capability_required';
 end if;
 perform kora_private.cartera_require_contract();
 v_actor:=public.cartera_subject();
 if p_type='retire_cut' then
  if v_actor is null or p_cut_id is null or p_request is null or p_credit is not null or p_channel is not null
   or p_promise_date is not null or p_promise_amount is not null or p_after is not null or p_limit is not null
   or p_note is null or length(btrim(p_note)) not between 5 and 600 then
   raise sqlstate 'PT400' using message='cartera_invalid_retirement';
  end if;
  select c.cohort into cohort_date from kora_private.cartera_krediya_independent_cut c where c.id=p_cut_id;
  if not found then raise sqlstate 'PT404' using message='cartera_cut_unavailable';end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cartera:krediya:'||cohort_date::text,0));
  insert into kora_private.cartera_krediya_independent_retired(cut_id,request_id,actor_id,reason)
  values(p_cut_id,p_request,v_actor,btrim(p_note)) on conflict do nothing returning * into retired_row;
  if found then
   return jsonb_build_object('cut_id',p_cut_id,'retired',true,'duplicate',false,
    'payments_changed',false,'stores_changed',false,'liquidations_changed',false);
  end if;
  select * into retired_row from kora_private.cartera_krediya_independent_retired where request_id=p_request;
  if not found or (retired_row.cut_id,retired_row.actor_id,retired_row.reason) is distinct from (p_cut_id,v_actor,btrim(p_note)) then
   raise sqlstate '23505' using message='cartera_retirement_request_conflict';
  end if;
  return jsonb_build_object('cut_id',p_cut_id,'retired',true,'duplicate',true,
   'payments_changed',false,'stores_changed',false,'liquidations_changed',false);
 end if;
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

 if p_after is not null or p_limit is not null or p_type is null or p_type not in ('contact_attempt','contacted','note','promise')
  or p_channel is null or p_channel not in ('call','whatsapp','email','platform','internal')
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
end $management$;
revoke all on function kora_private.cartera_krediya_gestion(uuid,text,uuid,text,text,text,date,bigint,bigint,integer)
 from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
grant execute on function kora_private.cartera_krediya_gestion(uuid,text,uuid,text,text,text,date,bigint,bigint,integer) to kora_cartera_operator;

grant create on schema public to kora_cartera_operator;
create function public.cartera_operador_krediya_gestion(
 p_cut_id uuid,p_credit text,p_request uuid default null,p_type text default null,p_channel text default null,
 p_note text default null,p_promise_date date default null,p_promise_amount bigint default null,
 p_after bigint default null,p_limit integer default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $gateway$
begin
 if current_setting('role',true) is distinct from 'kora_cartera_session'
 or not coalesce(kora_cartera_policy.cartera_principal_restringido(),false) then
  return kora_private.cartera_error('PT403','cartera_dedicated_actor_required');
 end if;
 if not coalesce(kora_private.cartera_take_budget(),false) then
  return kora_private.cartera_error('PT429','cartera_request_limit');
 end if;
 begin
  return kora_private.cartera_krediya_gestion(p_cut_id,p_credit,p_request,p_type,p_channel,p_note,
   p_promise_date,p_promise_amount,p_after,p_limit);
 exception when others then return kora_private.cartera_error(sqlstate,sqlerrm);end;
end $gateway$;
revoke all on function public.cartera_operador_krediya_gestion(uuid,text,uuid,text,text,text,date,bigint,bigint,integer)
 from public,anon,authenticated,service_role,kora_cartera_session;
alter function public.cartera_operador_krediya_gestion(uuid,text,uuid,text,text,text,date,bigint,bigint,integer) owner to kora_cartera_operator;
set local role kora_cartera_operator;
grant execute on function public.cartera_operador_krediya_gestion(uuid,text,uuid,text,text,text,date,bigint,bigint,integer) to kora_cartera_session;
reset role;
revoke create on schema public from kora_cartera_operator;
