begin;
set local lock_timeout='3s';
do $preflight$
begin
 if not exists(select 1 from kora_private.cartera_contract where singleton and not enabled and fingerprint='376660330a59ae15b7bfe43e175ecf73e1d7492859a59dd6414955b9e445e4f8' for update)
 or kora_private.cartera_catalog_fingerprint() is distinct from '0d55c7f962241256cc38005fcd515112d3cfa4d26200d2851e0b7b997f2264db'
 then raise exception 'cartera_catalogo_pendiente_de_revision';end if;
 perform kora_private.cartera_assert_ready();
end $preflight$;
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
create table kora_private.payjoy_independent_cut(
 id uuid primary key default gen_random_uuid(), request_id uuid not null unique,
 cutoff date not null, file_sha256 text not null check(file_sha256 ~ '^[0-9a-f]{64}$'),
 payload_sha256 text not null check(payload_sha256 ~ '^[0-9a-f]{64}$'),
 received_at timestamptz not null default clock_timestamp(), observations jsonb not null,
 row_count integer not null check(row_count between 1 and 10000),
 unique(cutoff),
 recorded_by uuid not null, source_name text not null check(length(btrim(source_name)) between 1 and 180)
);
alter table kora_private.payjoy_independent_cut enable row level security;
alter table kora_private.payjoy_independent_cut force row level security;
revoke all on kora_private.payjoy_independent_cut from public,anon,authenticated,service_role;
create function kora_private.payjoy_independent_immutable() returns trigger language plpgsql set search_path='' as $$begin raise exception 'independent_cut_immutable';end$$;
revoke all on function kora_private.payjoy_independent_immutable() from public,anon,authenticated,service_role;
create trigger independent_immutable before update or delete on kora_private.payjoy_independent_cut for each row execute function kora_private.payjoy_independent_immutable();
create trigger independent_no_truncate before truncate on kora_private.payjoy_independent_cut for each statement execute function kora_private.payjoy_independent_immutable();
create function kora_private.payjoy_independent_save(p_request uuid,p_hash text,p_cutoff date,p_rows jsonb,p_source_name text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r jsonb; d date; sale date; prev date; n int; canonical jsonb:='[]'::jsonb; p_digest text; c kora_private.payjoy_independent_cut; other_id uuid; fresh uuid;
begin
 if kora_private.cartera_importador_actual() is null then raise insufficient_privilege;end if;
 if p_source_name is null or length(btrim(p_source_name)) not between 1 and 180 or p_source_name ~ '[[:cntrl:]]' then raise exception 'payjoy_invalid_filename';end if;
 if p_request is null or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_cutoff is null or p_cutoff>(clock_timestamp() at time zone 'America/Bogota')::date or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'independent_invalid_request';end if;
 if jsonb_array_length(p_rows) not between 1 and 10000 or octet_length(p_rows::text)>8000000 then raise exception 'independent_invalid_size';end if;
 if exists(select 1 from jsonb_array_elements(p_rows) x group by lower(btrim(x->>'device')) having count(*)>1) or exists(select 1 from jsonb_array_elements(p_rows) x group by lower(btrim(x->>'financeOrder')) having count(*)>1) or exists(select 1 from jsonb_array_elements(p_rows) x group by x->>'sourceRow' having count(*)>1) then raise exception 'independent_duplicate_identifier';end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  if jsonb_typeof(r)<>'object' or (select count(*) from jsonb_object_keys(r))<>9 or not r ?& array['device','financeOrder','store','saleDate','dueDates','installmentPesos','reportedScheduled','reportedMissing','sourceRow'] then raise exception 'independent_invalid_row';end if;
  if jsonb_typeof(r->'device')<>'string' or lower(btrim(r->>'device')) !~ '^[a-z0-9_-]{3,80}$' or jsonb_typeof(r->'financeOrder')<>'string' or lower(btrim(r->>'financeOrder')) !~ '^[a-z0-9_-]{1,100}$' or jsonb_typeof(r->'store')<>'string' or length(btrim(r->>'store')) not between 1 and 160 then raise exception 'independent_invalid_identifier';end if;
  if jsonb_typeof(r->'saleDate')<>'string' or r->>'saleDate' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'independent_invalid_date';end if;
  sale:=(r->>'saleDate')::date;if to_char(sale,'YYYY-MM-DD')<>r->>'saleDate' or sale>p_cutoff then raise exception 'independent_invalid_date';end if;
  if jsonb_typeof(r->'dueDates') is distinct from 'array' or jsonb_array_length(r->'dueDates')<>4 then raise exception 'independent_invalid_due_dates';end if;
  prev:=sale;for n in 0..3 loop
   if jsonb_typeof(r->'dueDates'->n) is distinct from 'string' or r->'dueDates'->>n !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'independent_invalid_due_date';end if;
   d:=(r->'dueDates'->>n)::date;if to_char(d,'YYYY-MM-DD')<>r->'dueDates'->>n or d<sale or (n>0 and d<=prev) then raise exception 'independent_invalid_due_date';end if;prev:=d;
  end loop;
  if jsonb_typeof(r->'sourceRow')<>'number' or r->>'sourceRow' !~ '^[0-9]{1,6}$' or (r->>'sourceRow')::int not between 2 and 100000 or jsonb_typeof(r->'installmentPesos')<>'number' or r->>'installmentPesos' !~ '^[0-9]{1,15}$' or (r->>'installmentPesos')::numeric>9007199254740991 or jsonb_typeof(r->'reportedScheduled')<>'number' or r->>'reportedScheduled' !~ '^[0-9]{1,4}$' or jsonb_typeof(r->'reportedMissing') not in ('number','null') or (r->>'reportedMissing' is not null and r->>'reportedMissing' !~ '^[0-9]{1,4}$') or (r->>'reportedScheduled')::int>1000 or (r->>'reportedMissing')::int>(r->>'reportedScheduled')::int then raise exception 'independent_invalid_amount_or_count';end if;
  canonical:=canonical||jsonb_build_array(jsonb_build_object('device',lower(btrim(r->>'device')),'finance_order',lower(btrim(r->>'financeOrder')),'store_as_reported',btrim(r->>'store'),'sale_date',sale,'due_dates',r->'dueDates','installment_pesos',(r->>'installmentPesos')::bigint,'reported_scheduled',(r->>'reportedScheduled')::int,'reported_missing',(r->>'reportedMissing')::int,'source_row',(r->>'sourceRow')::int,'payment_state','no_confirmado','arrears_state','no_confirmada'));
 end loop;
 p_digest:=encode(sha256(convert_to(p_rows::text,'UTF8')),'hex');
 insert into kora_private.payjoy_independent_cut(request_id,file_sha256,payload_sha256,cutoff,observations,row_count,recorded_by,source_name)
 values(p_request,p_hash,p_digest,p_cutoff,canonical,jsonb_array_length(p_rows),kora_private.cartera_importador_actual(),btrim(p_source_name)) on conflict do nothing returning id into fresh;
 select * into c from kora_private.payjoy_independent_cut where request_id=p_request;
 select id into other_id from kora_private.payjoy_independent_cut where file_sha256=p_hash and cutoff=p_cutoff;
 if c.id is null then select * into c from kora_private.payjoy_independent_cut where id=other_id;end if;
 if c.id is null or (other_id is not null and c.id<>other_id) or c.file_sha256<>p_hash or c.payload_sha256<>p_digest or c.cutoff<>p_cutoff then raise exception 'independent_idempotency_conflict';end if;
 return jsonb_build_object('id',c.id,'row_count',c.row_count,'cutoff',c.cutoff,'duplicate',fresh is null,'status','observations_recorded','payment_confirmed',false);
end$$;
revoke all on function kora_private.payjoy_independent_save(uuid,text,date,jsonb,text) from public,anon,authenticated,service_role;

create policy cartera_payjoy_importador on kora_private.payjoy_independent_cut to kora_cortes_importador
 using ((select kora_private.cartera_importador_actual()) is not null)
 with check (recorded_by=(select kora_private.cartera_importador_actual()));
grant select,insert on kora_private.payjoy_independent_cut to kora_cortes_importador;
grant execute on function kora_private.payjoy_independent_save(uuid,text,date,jsonb,text) to kora_cortes_importador;
grant kora_cortes_importador to postgres with inherit false, set true;
grant create on schema public to kora_cortes_importador;
set local role kora_cortes_importador;
create function public.cartera_payjoy_guardar(p_request uuid,p_hash text,p_cutoff date,p_rows jsonb,p_source_name text)
returns jsonb language sql volatile security definer set search_path='' as $$
 select kora_private.payjoy_independent_save(p_request,p_hash,p_cutoff,p_rows,p_source_name)
$$;
create function public.cartera_payjoy_leer(p_cutoff date,p_offset integer default 0,p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if kora_private.cartera_importador_actual() is null then raise insufficient_privilege;end if;
 if p_offset is null or p_offset not between 0 and 10000 or p_limit is null or p_limit not between 1 and 100 then raise exception 'payjoy_invalid_page';end if;
 select jsonb_build_object('id',c.id,'cutoff',c.cutoff,'file_sha256',c.file_sha256,'row_count',c.row_count,
  'observations',coalesce((select jsonb_agg(c.observations->i order by i) from generate_series(p_offset,least(c.row_count,p_offset+p_limit)-1) i),'[]'::jsonb))
 into result from kora_private.payjoy_independent_cut c where c.cutoff=p_cutoff;
 return result;
end$$;
revoke all on function public.cartera_payjoy_guardar(uuid,text,date,jsonb,text),public.cartera_payjoy_leer(date,integer,integer) from public,anon,authenticated,service_role,kora_cartera_session;
grant execute on function public.cartera_payjoy_guardar(uuid,text,date,jsonb,text),public.cartera_payjoy_leer(date,integer,integer) to authenticated;
reset role;
revoke create on schema public from kora_cortes_importador;
revoke kora_cortes_importador from postgres;
do $migration$
declare
 guard text := pg_catalog.pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure);
 checker text := pg_catalog.pg_get_functiondef('kora_private.cartera_assert_ready()'::regprocedure);
 anchor constant text := ' perform kora_private.exigir_confirmacion_deuda_api();';
 new_routes constant text := $routes$ if current_setting('role',true)='authenticated' and current_setting('request.method',true)='POST'
 and current_setting('request.path',true) in (
  '/rpc/cobra_krediya_independent_save','rpc/cobra_krediya_independent_save',
  '/rpc/cobra_krediya_independent_read','rpc/cobra_krediya_independent_read',
  '/rpc/cartera_payjoy_guardar','rpc/cartera_payjoy_guardar',
  '/rpc/cartera_payjoy_leer','rpc/cartera_payjoy_leer'
 ) and kora_private.cartera_importador_actual() is not null then
  perform kora_private.cartera_api_pre_request();return;
 end if;
$routes$;
begin
 if md5(guard) <> '9bed256af7305c4752bdde1a865bcb6e'
 or md5(checker) <> '83af5b44598970830fab283ed13c5b39' then
  raise exception 'cartera_rutas_version_inesperada';
 end if;
 perform kora_private.cartera_assert_ready();
 execute replace(guard,anchor,new_routes||anchor);
 if md5(pg_catalog.pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure)) <> '722dcbd838b294cadca94f5588135395' then
  raise exception 'cartera_rutas_no_verificadas';
 end if;
 execute replace(checker,'9bed256af7305c4752bdde1a865bcb6e','722dcbd838b294cadca94f5588135395');
 perform kora_private.cartera_assert_ready();
end $migration$;
do $postflight$
begin
 if exists (select 1 from pg_auth_members where roleid='kora_cortes_importador'::regrole and (set_option or inherit_option))
 or has_schema_privilege('kora_cortes_importador','public','CREATE')
 or exists (select 1 from pg_roles where rolname='kora_cortes_importador' and (rolsuper or rolcanlogin or rolinherit or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication))
 then raise exception 'cartera_privilegios_importador_inesperados';end if;
end $postflight$;
notify pgrst,'reload schema';
commit;
