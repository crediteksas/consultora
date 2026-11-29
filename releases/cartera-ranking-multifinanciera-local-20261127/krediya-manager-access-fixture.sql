-- SYNTHETIC FIXTURE ONLY. No production migration or actual provider verification.
-- One explicit identity at a time; no broad Auditoria or store access. Roles are
-- not changed. Synthetic owner must have BYPASSRLS for the private allowlist.
create sequence kora_private.krediya_access_event_seq_fixture;
create table kora_private.krediya_ordinary_access_fixture(event_id bigint primary key,user_id uuid not null,active boolean not null,can_manage boolean not null,changed_by uuid not null,reason text not null check(length(btrim(reason)) between 3 and 200),recorded_at timestamptz not null default clock_timestamp());
create index krediya_access_user_event_fixture on kora_private.krediya_ordinary_access_fixture(user_id,event_id desc);
alter table kora_private.krediya_ordinary_access_fixture enable row level security;
alter table kora_private.krediya_ordinary_access_fixture force row level security;
revoke all on kora_private.krediya_ordinary_access_fixture from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
revoke all on sequence kora_private.krediya_access_event_seq_fixture from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
create function kora_private.krediya_access_assign_fixture() returns trigger language plpgsql security invoker set search_path='' as $$
begin perform pg_advisory_xact_lock(hashtextextended('krediya-access:'||new.user_id::text,0));new.event_id:=nextval('kora_private.krediya_access_event_seq_fixture'::regclass);return new;end$$;
revoke all on function kora_private.krediya_access_assign_fixture() from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
create trigger krediya_access_assign before insert on kora_private.krediya_ordinary_access_fixture for each row execute function kora_private.krediya_access_assign_fixture();
create trigger krediya_access_immutable before update or delete on kora_private.krediya_ordinary_access_fixture for each row execute function kora_private.krediya_independent_immutable_experiment();
create trigger krediya_access_no_truncate before truncate on kora_private.krediya_ordinary_access_fixture for each statement execute function kora_private.krediya_independent_immutable_experiment();
create function kora_private.krediya_manager_allowed_fixture() returns boolean language sql stable security definer set search_path='' as $$
 select current_setting('role',true)='authenticated' and (select public.cartera_subject()) is not null
  and coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'role'='authenticated'
  and coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'sub'=(select public.cartera_subject())::text
  and coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'is_anonymous' is distinct from 'true'
  and not coalesce(kora_cartera_policy.cartera_principal_restringido(),true)
  and exists(select 1 from public.perfiles p where p.id=(select public.cartera_subject()) and p.activo
   and coalesce((select a.active and a.can_manage from kora_private.krediya_ordinary_access_fixture a where a.user_id=p.id order by a.event_id desc limit 1),false));
$$;
revoke all on function kora_private.krediya_manager_allowed_fixture() from public,anon,authenticated,service_role,kora_cartera_session;
grant execute on function kora_private.krediya_manager_allowed_fixture() to kora_cartera_operator;
-- Extend ONLY the synthetic internal role's policies; the dedicated caller has
-- no direct table privileges, and all public entry points recheck the actor.
drop policy krediya_cut_fixture_allow on kora_private.krediya_independent_cut_experiment;
drop policy krediya_cut_fixture_bound on kora_private.krediya_independent_cut_experiment;
drop policy krediya_cut_insert_fixture on kora_private.krediya_independent_cut_experiment;
drop policy krediya_cut_insert_bound_fixture on kora_private.krediya_independent_cut_experiment;
drop policy krediya_row_fixture_allow on kora_private.krediya_independent_row_experiment;
drop policy krediya_row_fixture_bound on kora_private.krediya_independent_row_experiment;
drop policy krediya_row_insert_fixture on kora_private.krediya_independent_row_experiment;
drop policy krediya_row_insert_bound_fixture on kora_private.krediya_independent_row_experiment;
drop policy krediya_receipt_allow_fixture on kora_private.krediya_import_receipt_fixture;
drop policy krediya_receipt_bound_fixture on kora_private.krediya_import_receipt_fixture;
do $pol$
declare t text;
begin
 foreach t in array array['krediya_independent_cut_experiment','krediya_independent_row_experiment','krediya_import_receipt_fixture'] loop
  execute format('create policy fixture_allow on kora_private.%I to kora_cartera_operator using (((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator())) or (select kora_private.krediya_manager_allowed_fixture())) with check (((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator())) or (select kora_private.krediya_manager_allowed_fixture()))',t);
  execute format('create policy fixture_bound on kora_private.%I as restrictive to kora_cartera_operator using (((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator())) or (select kora_private.krediya_manager_allowed_fixture())) with check (((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator())) or (select kora_private.krediya_manager_allowed_fixture()))',t);
 end loop;
end $pol$;

alter policy krediya_retired_read_fixture on kora_private.krediya_independent_retired_experiment
 using (((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator())) or (select kora_private.krediya_manager_allowed_fixture()));

create table kora_private.krediya_manager_budget_fixture(actor_id uuid not null, minute_start timestamptz not null,calls integer not null,primary key(actor_id,minute_start));
alter table kora_private.krediya_manager_budget_fixture enable row level security;
alter table kora_private.krediya_manager_budget_fixture force row level security;
revoke all on kora_private.krediya_manager_budget_fixture from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
create function kora_private.krediya_manager_take_budget_fixture() returns boolean language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=(select public.cartera_subject());m timestamptz:=date_trunc('minute',clock_timestamp());n integer;
begin
 if not coalesce(kora_private.krediya_manager_allowed_fixture(),false) or a is null then return false;end if;
 insert into kora_private.krediya_manager_budget_fixture(actor_id,minute_start,calls) values(a,m,1)
 on conflict(actor_id,minute_start) do update set calls=least(121,krediya_manager_budget_fixture.calls+1) returning calls into n;
 return n<=120;
end$$;
revoke all on function kora_private.krediya_manager_take_budget_fixture() from public,anon,authenticated,service_role,kora_cartera_session;
grant execute on function kora_private.krediya_manager_take_budget_fixture() to kora_cartera_operator;

grant create on schema public to kora_cartera_operator;
create function public.krediya_gerencia_import_fixture(p_request uuid,p_hash text,p_cohort date,p_cutoff date,p_source_name text,p_rows jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor_id uuid; saved jsonb; receipt kora_private.krediya_import_receipt_fixture;
begin
 if not coalesce(kora_private.krediya_manager_allowed_fixture(),false) then return kora_private.cartera_error('PT403','gerencia_required');end if;
 if not coalesce(kora_private.krediya_manager_take_budget_fixture(),false) then return kora_private.cartera_error('PT429','cartera_request_limit');end if;
 begin
  actor_id:=(select public.cartera_subject());
  if p_source_name is null or length(btrim(p_source_name)) not between 1 and 180 or p_source_name ~ '[[:cntrl:]]' then raise exception 'krediya_invalid_source_name';end if;
  saved:=kora_private.krediya_independent_save_experiment(p_request,p_hash,p_cohort,p_cutoff,p_rows);
  insert into kora_private.krediya_import_receipt_fixture(request_id,cut_id,actor_id,source_name,file_sha256)
   values(p_request,(saved->>'id')::uuid,actor_id,btrim(p_source_name),p_hash) on conflict do nothing;
  select * into receipt from kora_private.krediya_import_receipt_fixture where request_id=p_request;
  if receipt.request_id is null or receipt.cut_id is distinct from (saved->>'id')::uuid or receipt.actor_id is distinct from actor_id or receipt.source_name is distinct from btrim(p_source_name) or receipt.file_sha256 is distinct from p_hash then raise exception 'krediya_receipt_conflict';end if;
  return saved||jsonb_build_object('provider_verified',false,'source','user_supplied');
 exception when others then return kora_private.cartera_error(sqlstate,sqlerrm);end;
end$$;
create function public.krediya_gerencia_read_fixture(p_dataset text,p_id uuid default null,p_after text default null,p_limit integer default 100)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare result jsonb;after_uuid uuid;
begin
 if not coalesce(kora_private.krediya_manager_allowed_fixture(),false) then return kora_private.cartera_error('PT403','gerencia_required');end if;
 if not coalesce(kora_private.krediya_manager_take_budget_fixture(),false) then return kora_private.cartera_error('PT429','cartera_request_limit');end if;
 begin
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'krediya_invalid_page';end if;
  if p_dataset='krediya_cuts' then
   if p_id is not null or (p_after is not null and p_after !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then raise exception 'krediya_invalid_cursor';end if;
   after_uuid=p_after::uuid;
   with page as materialized (select id,cohort,cutoff,row_count,received_at,file_sha256 from kora_private.krediya_independent_cut_experiment where after_uuid is null or id>after_uuid order by id limit p_limit+1),
   numbered as (select *,row_number() over(order by id) seq from page)
   select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',id,'cohort',cohort,'cutoff',cutoff,'row_count',row_count,'received_at',received_at,'file_sha256',file_sha256) order by id) filter(where seq<=p_limit),'[]'::jsonb),'has_more',count(*)>p_limit,'next_after',case when count(*)>p_limit then max(id::text) filter(where seq<=p_limit) else null end) into result from numbered;
   return result;
  elsif p_dataset='krediya_cut' then return kora_private.krediya_independent_read_experiment(p_id,p_after,p_limit);
  else raise exception 'krediya_dataset_denied';end if;
 exception when others then return kora_private.cartera_error(sqlstate,sqlerrm);end;
end$$;
revoke all on function public.krediya_gerencia_import_fixture(uuid,text,date,date,text,jsonb) from public,anon,authenticated,service_role,kora_cartera_session;
revoke all on function public.krediya_gerencia_read_fixture(text,uuid,text,integer) from public,anon,authenticated,service_role,kora_cartera_session;
alter function public.krediya_gerencia_import_fixture(uuid,text,date,date,text,jsonb) owner to kora_cartera_operator;
alter function public.krediya_gerencia_read_fixture(text,uuid,text,integer) owner to kora_cartera_operator;
set local role kora_cartera_operator;
grant execute on function public.krediya_gerencia_import_fixture(uuid,text,date,date,text,jsonb) to authenticated;
grant execute on function public.krediya_gerencia_read_fixture(text,uuid,text,integer) to authenticated;
reset role;
revoke create on schema public from kora_cartera_operator;
