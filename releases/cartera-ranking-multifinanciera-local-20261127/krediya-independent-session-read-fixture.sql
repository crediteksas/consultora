-- SYNTHETIC FIXTURE ONLY. No production migration. Requires the R6 transition.
-- The dedicated session has no direct table access; no import or payment endpoint.
grant select(id,cohort,cutoff,row_count,received_at,file_sha256) on kora_private.krediya_independent_cut_experiment to kora_cartera_operator;
grant select(cut_id,credit,observation) on kora_private.krediya_independent_row_experiment to kora_cartera_operator;
create policy krediya_cut_fixture_allow on kora_private.krediya_independent_cut_experiment for select to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy krediya_cut_fixture_bound on kora_private.krediya_independent_cut_experiment as restrictive for select to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy krediya_row_fixture_allow on kora_private.krediya_independent_row_experiment for select to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
create policy krediya_row_fixture_bound on kora_private.krediya_independent_row_experiment as restrictive for select to kora_cartera_operator using((select kora_cartera_policy.cartera_principal_restringido()) and (select public.cobra_quality_operator()));
grant execute on function kora_private.krediya_independent_read_experiment(uuid,text,integer) to kora_cartera_operator;
grant create on schema public to kora_cartera_operator;
create function public.cartera_operador_krediya_experiment(p_dataset text,p_id uuid default null,p_after text default null,p_limit integer default 100)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor jsonb; result jsonb; after_uuid uuid;
begin
 if current_setting('role',true) is distinct from 'kora_cartera_session' or not coalesce(kora_cartera_policy.cartera_principal_restringido(),false) then return kora_private.cartera_error('PT403','cartera_dedicated_actor_required');end if;
 if not coalesce(kora_private.cartera_take_budget(),false) then return kora_private.cartera_error('PT429','cartera_request_limit');end if;
 begin
  actor:=kora_private.cartera_actor();perform kora_private.cartera_require_contract();
  if not coalesce((actor->>'manage')::boolean,false) then raise sqlstate 'PT403' using message='cartera_quality_capability_required';end if;
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'krediya_invalid_page';end if;
  if p_dataset='krediya_cuts' then
   if p_id is not null or (p_after is not null and p_after !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then raise exception 'krediya_invalid_cursor';end if;
   after_uuid=p_after::uuid;
   with page as materialized (select id,cohort,cutoff,row_count,received_at,file_sha256 from kora_private.krediya_independent_cut_experiment where after_uuid is null or id>after_uuid order by id limit p_limit+1),
   numbered as (select *,row_number() over(order by id) seq from page)
   select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',id,'cohort',cohort,'cutoff',cutoff,'row_count',row_count,'received_at',received_at,'file_sha256',file_sha256) order by id) filter(where seq<=p_limit),'[]'::jsonb),'has_more',count(*)>p_limit,'next_after',case when count(*)>p_limit then max(id::text) filter(where seq<=p_limit) else null end) into result from numbered;
   return result;
  elsif p_dataset='krediya_cut' then
   return kora_private.krediya_independent_read_experiment(p_id,p_after,p_limit);
  else raise exception 'krediya_dataset_denied';end if;
 exception when others then return kora_private.cartera_error(sqlstate,sqlerrm);end;
end$$;
revoke all on function public.cartera_operador_krediya_experiment(text,uuid,text,integer) from public,anon,authenticated,service_role,kora_cartera_session;
alter function public.cartera_operador_krediya_experiment(text,uuid,text,integer) owner to kora_cartera_operator;
set local role kora_cartera_operator;
grant execute on function public.cartera_operador_krediya_experiment(text,uuid,text,integer) to kora_cartera_session;
reset role;
revoke create on schema public from kora_cartera_operator;
