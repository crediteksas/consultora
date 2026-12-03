begin;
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
commit;
