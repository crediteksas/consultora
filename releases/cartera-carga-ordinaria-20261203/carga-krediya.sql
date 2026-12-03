-- Carga desde una sesión ordinaria de KORA. El rol interno no admite login.
begin;
create role kora_cortes_importador nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant usage on schema kora_private, public to kora_cortes_importador;

create function kora_private.cartera_importador_actual() returns uuid
language sql stable security definer set search_path='' as $$
  select p.id from public.perfiles p
  join kora_private.cobra_cobertura_autorizados a on a.user_id=p.id
  where p.id=auth.uid() and p.activo
    and current_setting('role',true)='authenticated'
    and auth.jwt()->>'role'='authenticated'
    and coalesce(auth.jwt()->>'is_anonymous','false')='false'
    and not kora_cartera_policy.cartera_principal_restringido()
    and public.cobra_quality_operator()
$$;
revoke all on function kora_private.cartera_importador_actual() from public,anon,authenticated,service_role;
grant execute on function kora_private.cartera_importador_actual() to kora_cortes_importador;

grant select,insert on kora_private.cartera_krediya_independent_cut,
 kora_private.cartera_krediya_independent_row,kora_private.cartera_krediya_import_receipt to kora_cortes_importador;
grant select(cut_id) on kora_private.cartera_krediya_independent_retired to kora_cortes_importador;
create policy cortes_importador_cut on kora_private.cartera_krediya_independent_cut to kora_cortes_importador
 using ((select kora_private.cartera_importador_actual()) is not null);
create policy cortes_importador_row on kora_private.cartera_krediya_independent_row to kora_cortes_importador
 using ((select kora_private.cartera_importador_actual()) is not null);
create policy cortes_importador_receipt on kora_private.cartera_krediya_import_receipt to kora_cortes_importador
 using (actor_id=(select kora_private.cartera_importador_actual()));
create policy cortes_importador_retired on kora_private.cartera_krediya_independent_retired for select to kora_cortes_importador
 using ((select kora_private.cartera_importador_actual()) is not null);
grant execute on function kora_private.cartera_krediya_independent_trim(text),
 kora_private.cartera_krediya_independent_save(uuid,text,date,date,jsonb),
 kora_private.cartera_krediya_independent_read(uuid,text,integer) to kora_cortes_importador;

create function kora_private.cartera_existe_corte_anterior(p_cohort date,p_cutoff date) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.cobra_krediya_cuts where cohort_month=p_cohort and cutoff=p_cutoff)
$$;
revoke all on function kora_private.cartera_existe_corte_anterior(date,date) from public,anon,authenticated,service_role;
grant execute on function kora_private.cartera_existe_corte_anterior(date,date) to kora_cortes_importador;

create function kora_private.cartera_cortes_legacy(p_dataset text,p_id uuid,p_after text,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if kora_private.cartera_importador_actual() is null then raise insufficient_privilege;end if;
 if p_limit is null or p_limit not between 1 and 100 then raise exception 'krediya_invalid_page';end if;
 if p_dataset='legacy_cuts' then
   if p_id is not null or (p_after is not null and p_after !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') then
    raise exception 'krediya_invalid_cursor';
   end if;
   with page as (
    select id,cohort_month,cutoff,row_count,file_sha256 from public.cobra_krediya_cuts
    where p_after is null or id>p_after::uuid order by id limit p_limit
   )
   select coalesce(jsonb_agg(to_jsonb(page) order by id),'[]'::jsonb) into result from page;
   return result;
  elsif p_dataset='legacy_cut' then
   if p_id is null or (p_after is not null and p_after !~ '^[a-z0-9_-]{3,80}$') then raise exception 'krediya_invalid_cursor';end if;
   with cut as materialized (
    select id,cohort_month,cutoff,row_count,file_sha256,observations from public.cobra_krediya_cuts
    where id=p_id and row_count between 1 and 10000 and jsonb_typeof(observations)='array'
   ), page as materialized (
    select x,lower(btrim(x->>'contract')) collate "C" as credit
    from cut cross join lateral jsonb_array_elements(observations) x
    where p_after is null or lower(btrim(x->>'contract')) collate "C">p_after collate "C"
    order by credit limit p_limit+1
   ), numbered as (
    select *,row_number() over(order by credit) as seq from page
   ), projection as (
    select coalesce(jsonb_agg(jsonb_build_object('credit',credit,'store',btrim(x->>'store'),
     'customer',btrim(x->>'customer'),'operation_id',x->>'operation_id','financed_cents',x->'financed_cents',
     'status','signed_approved','reported_overdue',x->'overdue','fee_cents',x->'fee_cents')
     order by credit) filter(where seq<=p_limit),'[]'::jsonb) as observations,
     count(*)>p_limit as has_more,max(credit) filter(where seq=p_limit) as cursor
    from numbered
   )
   select jsonb_build_object('id',cut.id,'cohort',cut.cohort_month,'cutoff',cut.cutoff,
    'row_count',cut.row_count,'file_sha256',cut.file_sha256,'observations',projection.observations,
    'has_more',projection.has_more,'next_after',case when projection.has_more then projection.cursor end)
   into result from cut cross join projection where jsonb_array_length(cut.observations)=cut.row_count;
   if result is null then raise exception 'krediya_legacy_incomplete';end if;
   return result;
  else raise exception 'krediya_dataset_denied';end if;
end$$;
revoke all on function kora_private.cartera_cortes_legacy(text,uuid,text,integer) from public,anon,authenticated,service_role;
grant execute on function kora_private.cartera_cortes_legacy(text,uuid,text,integer) to kora_cortes_importador;

grant kora_cortes_importador to postgres with inherit false, set true;
grant create on schema public to kora_cortes_importador;
set local role kora_cortes_importador;
create function public.cobra_krediya_independent_save(p_request uuid,p_hash text,p_cohort date,p_cutoff date,p_source_name text,p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=kora_private.cartera_importador_actual(); saved jsonb;
begin
 if actor is null then raise insufficient_privilege; end if;
 if p_source_name is null or length(btrim(p_source_name)) not between 1 and 180 or p_source_name ~ '[[:cntrl:]]' then raise exception 'krediya_invalid_source_name';end if;
 perform pg_advisory_xact_lock(hashtextextended('cartera:krediya:'||p_cohort::text,0));
 if kora_private.cartera_existe_corte_anterior(p_cohort,p_cutoff) then raise exception 'cartera_legacy_cut_already_exists';end if;
 saved:=kora_private.cartera_krediya_independent_save(p_request,p_hash,p_cohort,p_cutoff,p_rows);
 insert into kora_private.cartera_krediya_import_receipt(request_id,cut_id,actor_id,source_name,file_sha256)
 values(p_request,(saved->>'id')::uuid,actor,btrim(p_source_name),p_hash) on conflict do nothing;
 if not exists(select from kora_private.cartera_krediya_import_receipt where request_id=p_request and cut_id=(saved->>'id')::uuid
   and actor_id=actor and file_sha256=p_hash and source_name=btrim(p_source_name)) then raise exception 'krediya_receipt_conflict';end if;
 return saved;
end$$;
create function public.cobra_krediya_independent_read(p_dataset text,p_id uuid default null,p_after text default null,p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare after_uuid uuid;result jsonb;
begin
  if kora_private.cartera_importador_actual() is null then raise insufficient_privilege;end if;
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'krediya_invalid_page';end if;
  if p_dataset='krediya_cuts' then
   if p_id is not null or (p_after is not null and p_after !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then raise exception 'krediya_invalid_cursor';end if;
   after_uuid=p_after::uuid;
   with page as materialized (select id,cohort,cutoff,row_count,received_at,file_sha256,exists(select 1 from kora_private.cartera_krediya_independent_retired t where t.cut_id=c.id) as retired from kora_private.cartera_krediya_independent_cut c where after_uuid is null or id>after_uuid order by id limit p_limit+1),
   numbered as (select *,row_number() over(order by id) seq from page)
   select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',id,'cohort',cohort,'cutoff',cutoff,'row_count',row_count,'received_at',received_at,'file_sha256',file_sha256,'retired',retired) order by id) filter(where seq<=p_limit),'[]'::jsonb),'has_more',count(*)>p_limit,'next_after',case when count(*)>p_limit then max(id::text) filter(where seq<=p_limit) else null end) into result from numbered;
   return result;
  elsif p_dataset='krediya_cut' then
   return kora_private.cartera_krediya_independent_read(p_id,p_after,p_limit);
  elsif p_dataset in ('legacy_cut','legacy_cuts') then
   return kora_private.cartera_cortes_legacy(p_dataset,p_id,p_after,p_limit);
  else raise exception 'krediya_dataset_denied';end if;
end$$;
revoke all on function public.cobra_krediya_independent_save(uuid,text,date,date,text,jsonb),
 public.cobra_krediya_independent_read(text,uuid,text,integer) from public,anon,authenticated,service_role,kora_cartera_session;
grant execute on function public.cobra_krediya_independent_save(uuid,text,date,date,text,jsonb),
 public.cobra_krediya_independent_read(text,uuid,text,integer) to authenticated;
reset role;
revoke create on schema public from kora_cortes_importador;
revoke kora_cortes_importador from postgres;
commit;
