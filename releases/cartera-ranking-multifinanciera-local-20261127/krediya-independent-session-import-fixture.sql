-- SYNTHETIC FIXTURE ONLY: no production migration, verified origin or real API.
-- Values and file hash are user-supplied; no payment, store or liquidation writes.
grant select(request_id,file_sha256,payload_sha256) on kora_private.krediya_independent_cut_experiment to kora_cartera_operator;
grant insert(request_id,file_sha256,payload_sha256,cohort,cutoff,row_count) on kora_private.krediya_independent_cut_experiment to kora_cartera_operator;
grant insert(cut_id,credit,observation) on kora_private.krediya_independent_row_experiment to kora_cartera_operator;
create policy krediya_cut_insert_fixture on kora_private.krediya_independent_cut_experiment for insert to kora_cartera_operator with check((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy krediya_cut_insert_bound_fixture on kora_private.krediya_independent_cut_experiment as restrictive for insert to kora_cartera_operator with check((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy krediya_row_insert_fixture on kora_private.krediya_independent_row_experiment for insert to kora_cartera_operator with check((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy krediya_row_insert_bound_fixture on kora_private.krediya_independent_row_experiment as restrictive for insert to kora_cartera_operator with check((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
grant execute on function kora_private.krediya_independent_trim_experiment(text) to kora_cartera_operator;
grant select(cut_id) on kora_private.krediya_independent_retired_experiment to kora_cartera_operator;
create policy krediya_retired_read_fixture on kora_private.krediya_independent_retired_experiment for select to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
grant execute on function kora_private.krediya_independent_save_experiment(uuid,text,date,date,jsonb) to kora_cartera_operator;

create table kora_private.krediya_import_receipt_fixture(
 request_id uuid primary key,cut_id uuid not null references kora_private.krediya_independent_cut_experiment(id),
 actor_id uuid not null,source_name text not null check(length(source_name) between 1 and 180),
 file_sha256 text not null check(file_sha256 ~ '^[0-9a-f]{64}$'),provider_verified boolean not null default false check(provider_verified=false),
 recorded_at timestamptz not null default clock_timestamp()
);
alter table kora_private.krediya_import_receipt_fixture enable row level security;
alter table kora_private.krediya_import_receipt_fixture force row level security;
revoke all on kora_private.krediya_import_receipt_fixture from public,anon,authenticated,service_role,kora_cartera_operator,kora_cartera_session;
grant select,insert on kora_private.krediya_import_receipt_fixture to kora_cartera_operator;
create policy krediya_receipt_allow_fixture on kora_private.krediya_import_receipt_fixture to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator())) with check((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy krediya_receipt_bound_fixture on kora_private.krediya_import_receipt_fixture as restrictive to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator())) with check((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create trigger krediya_receipt_immutable before update or delete on kora_private.krediya_import_receipt_fixture for each row execute function kora_private.krediya_independent_immutable_experiment();
create trigger krediya_receipt_no_truncate before truncate on kora_private.krediya_import_receipt_fixture for each statement execute function kora_private.krediya_independent_immutable_experiment();

grant create on schema public to kora_cartera_operator;
create function public.cartera_operador_krediya_import_fixture(p_request uuid,p_hash text,p_cohort date,p_cutoff date,p_source_name text,p_rows jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor jsonb; actor_id uuid; saved jsonb; receipt kora_private.krediya_import_receipt_fixture;
begin
 if current_setting('role',true) is distinct from 'kora_cartera_session' or not coalesce(kora_cartera_policy.cartera_principal_restringido(),false) then return kora_private.cartera_error('PT403','cartera_dedicated_actor_required');end if;
 if not coalesce(kora_private.cartera_take_budget(),false) then return kora_private.cartera_error('PT429','cartera_request_limit');end if;
 begin
  actor:=kora_private.cartera_actor();perform kora_private.cartera_require_contract();
  if not coalesce((actor->>'manage')::boolean,false) then raise sqlstate 'PT403' using message='cartera_quality_capability_required';end if;
  actor_id:=(actor->'profile'->>'id')::uuid;
  if p_source_name is null or length(btrim(p_source_name)) not between 1 and 180 or p_source_name ~ '[[:cntrl:]]' then raise exception 'krediya_invalid_source_name';end if;
  saved:=kora_private.krediya_independent_save_experiment(p_request,p_hash,p_cohort,p_cutoff,p_rows);
  insert into kora_private.krediya_import_receipt_fixture(request_id,cut_id,actor_id,source_name,file_sha256)
   values(p_request,(saved->>'id')::uuid,actor_id,btrim(p_source_name),p_hash) on conflict do nothing;
  select * into receipt from kora_private.krediya_import_receipt_fixture where request_id=p_request;
  if receipt.request_id is null or receipt.cut_id is distinct from (saved->>'id')::uuid or receipt.actor_id is distinct from actor_id or receipt.source_name is distinct from btrim(p_source_name) or receipt.file_sha256 is distinct from p_hash then raise exception 'krediya_receipt_conflict';end if;
  return saved||jsonb_build_object('provider_verified',false,'source','user_supplied');
 exception when others then return kora_private.cartera_error(sqlstate,sqlerrm);end;
end$$;
revoke all on function public.cartera_operador_krediya_import_fixture(uuid,text,date,date,text,jsonb) from public,anon,authenticated,service_role,kora_cartera_session;
alter function public.cartera_operador_krediya_import_fixture(uuid,text,date,date,text,jsonb) owner to kora_cartera_operator;
set local role kora_cartera_operator;
grant execute on function public.cartera_operador_krediya_import_fixture(uuid,text,date,date,text,jsonb) to kora_cartera_session;
reset role;
revoke create on schema public from kora_cartera_operator;
