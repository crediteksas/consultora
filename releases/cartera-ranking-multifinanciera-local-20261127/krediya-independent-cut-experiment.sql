-- LOCAL EXPERIMENT ONLY: no API, grants or production migration.
-- Source observations only: no joins or writes to stores, operations, liquidations,
-- payments or provisions. Client-supplied hash does not certify file provenance.
-- Match ECMAScript String.trim at both ends, without altering inner spaces.
create function kora_private.krediya_independent_trim_experiment(p text) returns text language sql immutable strict set search_path='' as $$
 select btrim(p,chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(32)||chr(160)||chr(5760)||chr(8192)||chr(8193)||chr(8194)||chr(8195)||chr(8196)||chr(8197)||chr(8198)||chr(8199)||chr(8200)||chr(8201)||chr(8202)||chr(8232)||chr(8233)||chr(8239)||chr(8287)||chr(12288)||chr(65279))
$$;
revoke all on function kora_private.krediya_independent_trim_experiment(text) from public,anon,authenticated,service_role;
create table kora_private.krediya_independent_cut_experiment(
 id uuid primary key default gen_random_uuid(), request_id uuid not null unique,
 cohort date not null check(extract(day from cohort)=1), cutoff date not null,
 file_sha256 text not null check(file_sha256 ~ '^[0-9a-f]{64}$'),
 payload_sha256 text not null check(payload_sha256 ~ '^[0-9a-f]{64}$'),
 row_count integer not null check(row_count between 1 and 10000),
 received_at timestamptz not null default clock_timestamp()
);
create table kora_private.krediya_independent_retired_experiment(
 cut_id uuid primary key references kora_private.krediya_independent_cut_experiment(id),
 request_id uuid not null unique,actor_id uuid not null,reason text not null,
 retired_at timestamptz not null default clock_timestamp()
);
create table kora_private.krediya_independent_row_experiment(
 cut_id uuid not null references kora_private.krediya_independent_cut_experiment(id),
 credit text collate "C" not null,
 observation jsonb not null,
 primary key(cut_id,credit)
);
alter table kora_private.krediya_independent_cut_experiment enable row level security;
alter table kora_private.krediya_independent_cut_experiment force row level security;
alter table kora_private.krediya_independent_row_experiment enable row level security;
alter table kora_private.krediya_independent_row_experiment force row level security;
alter table kora_private.krediya_independent_retired_experiment enable row level security;
alter table kora_private.krediya_independent_retired_experiment force row level security;
revoke all on kora_private.krediya_independent_cut_experiment,kora_private.krediya_independent_row_experiment,kora_private.krediya_independent_retired_experiment from public,anon,authenticated,service_role;
create function kora_private.krediya_independent_immutable_experiment() returns trigger language plpgsql set search_path='' as $$begin raise exception 'krediya_cut_immutable';end$$;
revoke all on function kora_private.krediya_independent_immutable_experiment() from public,anon,authenticated,service_role;
create trigger krediya_cut_immutable before update or delete on kora_private.krediya_independent_cut_experiment for each row execute function kora_private.krediya_independent_immutable_experiment();
create trigger krediya_cut_no_truncate before truncate on kora_private.krediya_independent_cut_experiment for each statement execute function kora_private.krediya_independent_immutable_experiment();
create trigger krediya_row_immutable before update or delete on kora_private.krediya_independent_row_experiment for each row execute function kora_private.krediya_independent_immutable_experiment();
create trigger krediya_row_no_truncate before truncate on kora_private.krediya_independent_row_experiment for each statement execute function kora_private.krediya_independent_immutable_experiment();
create trigger krediya_retired_immutable before update or delete on kora_private.krediya_independent_retired_experiment for each row execute function kora_private.krediya_independent_immutable_experiment();
create trigger krediya_retired_no_truncate before truncate on kora_private.krediya_independent_retired_experiment for each statement execute function kora_private.krediya_independent_immutable_experiment();

create function kora_private.krediya_independent_save_experiment(p_request uuid,p_hash text,p_cohort date,p_cutoff date,p_rows jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r jsonb; c kora_private.krediya_independent_cut_experiment; fresh uuid; active_count integer;
 credit text; status text; created date; k text; fee bigint; total integer; cycled integer; paid integer; overdue integer; digest text; canonical_rows jsonb;
begin
 if p_request is null or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_cohort is null or extract(day from p_cohort)<>1 or p_cutoff is null or p_cutoff<p_cohort or p_cutoff>(clock_timestamp() at time zone 'America/Bogota')::date or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'krediya_invalid_request';end if;
 if jsonb_array_length(p_rows) not between 1 and 10000 or octet_length(p_rows::text)>8000000 then raise exception 'krediya_invalid_size';end if;
 if exists(select 1 from jsonb_array_elements(p_rows) x group by lower(kora_private.krediya_independent_trim_experiment(x->>'credit')) having count(*)>1) then raise exception 'krediya_duplicate_credit';end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  if jsonb_typeof(r) is distinct from 'object' or (select count(*) from jsonb_object_keys(r))<>12 or not r ?& array['credit','store','created','customer','document','financed_cents','fee_cents','total','cycled','paid','overdue','status'] then raise exception 'krediya_invalid_row';end if;
  foreach k in array array['credit','store','created','customer','document','status'] loop if jsonb_typeof(r->k) is distinct from 'string' then raise exception 'krediya_invalid_text';end if;end loop;
  if kora_private.krediya_independent_trim_experiment(r->>'credit') !~ '^[A-Za-z0-9_-]{3,80}$' then raise exception 'krediya_invalid_identity_or_status';end if;
  credit=lower(kora_private.krediya_independent_trim_experiment(r->>'credit') collate "C");status=r->>'status';
  if credit !~ '^[a-z0-9_-]{3,80}$' or status not in ('signed_approved','cancelled_approved') or r->>'store' ~ '[[:cntrl:]]' or r->>'customer' ~ '[[:cntrl:]]' or r->>'document' ~ '[[:cntrl:]]' or length(kora_private.krediya_independent_trim_experiment(r->>'store')) not between 1 and 160 or length(kora_private.krediya_independent_trim_experiment(r->>'customer')) not between 1 and 240 or length(kora_private.krediya_independent_trim_experiment(r->>'document')) not between 3 and 40 then raise exception 'krediya_invalid_identity_or_status';end if;
  if r->>'created' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'krediya_invalid_date';end if;
  created=(r->>'created')::date;
  if to_char(created,'YYYY-MM-DD')<>r->>'created' or date_trunc('month',created)::date<>p_cohort or created>p_cutoff then raise exception 'krediya_wrong_cohort';end if;
  foreach k in array array['financed_cents','fee_cents','total','cycled','paid','overdue'] loop
   if jsonb_typeof(r->k) is distinct from 'number' or r->>k !~ '^[0-9]{1,16}$' or (r->>k)::numeric>9007199254740991 then raise exception 'krediya_invalid_amount';end if;
  end loop;
  fee=(r->>'fee_cents')::bigint;total=(r->>'total')::integer;cycled=(r->>'cycled')::integer;paid=(r->>'paid')::integer;overdue=(r->>'overdue')::integer;
  if (r->>'financed_cents')::bigint<=0 or fee<=0 or total not between 1 and 1000 or cycled>total or paid>total or overdue<>greatest(0,cycled-paid) or fee::numeric*total>9007199254740991 then raise exception 'krediya_invalid_installments';end if;
 end loop;
 select jsonb_agg(x||jsonb_build_object('credit',lower(kora_private.krediya_independent_trim_experiment(x->>'credit')),'store',kora_private.krediya_independent_trim_experiment(x->>'store'),'customer',kora_private.krediya_independent_trim_experiment(x->>'customer'),'document',kora_private.krediya_independent_trim_experiment(x->>'document')) order by lower(kora_private.krediya_independent_trim_experiment(x->>'credit')) collate "C") into canonical_rows from jsonb_array_elements(p_rows) x;
 digest=encode(sha256(convert_to(canonical_rows::text,'UTF8')),'hex');
 select * into c from kora_private.krediya_independent_cut_experiment where request_id=p_request;
 if c.id is not null and exists(select 1 from kora_private.krediya_independent_retired_experiment where cut_id=c.id) then raise exception 'krediya_retired_request';end if;
 if c.id is null then
  select count(*) into active_count from kora_private.krediya_independent_cut_experiment q where q.cohort=p_cohort and q.cutoff=p_cutoff and not exists(select 1 from kora_private.krediya_independent_retired_experiment z where z.cut_id=q.id);
  if active_count>1 then raise exception 'krediya_idempotency_conflict';end if;
  select q.* into c from kora_private.krediya_independent_cut_experiment q where q.cohort=p_cohort and q.cutoff=p_cutoff and not exists(select 1 from kora_private.krediya_independent_retired_experiment z where z.cut_id=q.id);
 end if;
 if c.id is null then
  insert into kora_private.krediya_independent_cut_experiment(request_id,file_sha256,payload_sha256,cohort,cutoff,row_count)
  values(p_request,p_hash,digest,p_cohort,p_cutoff,jsonb_array_length(p_rows)) on conflict do nothing returning id into fresh;
  select * into c from kora_private.krediya_independent_cut_experiment where request_id=p_request;
 end if;
 if c.id is null or (c.request_id=p_request and c.file_sha256<>p_hash) or c.payload_sha256<>digest or c.cohort<>p_cohort or c.cutoff<>p_cutoff then raise exception 'krediya_idempotency_conflict';end if;
 if fresh is not null then
  insert into kora_private.krediya_independent_row_experiment(cut_id,credit,observation)
  select fresh,lower(btrim(x->>'credit')),x||jsonb_build_object('credit',lower(btrim(x->>'credit')),'active_overdue',case when x->>'status'='cancelled_approved' then 0 else (x->>'overdue')::integer end)
  from jsonb_array_elements(canonical_rows) x;
 end if;
 return jsonb_build_object('id',c.id,'row_count',c.row_count,'file_sha256',c.file_sha256,'duplicate',fresh is null,'status','observations_recorded','payments_registered',false);
end $$;
revoke all on function kora_private.krediya_independent_save_experiment(uuid,text,date,date,jsonb) from public,anon,authenticated,service_role;

-- Narrow local projection. This is not an endpoint and has no grants.
create function kora_private.krediya_independent_read_experiment(p_id uuid,p_after text default null,p_limit integer default 100)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
 if p_id is null or p_limit is null or p_limit not between 1 and 100 or (p_after is not null and p_after !~ '^[a-z0-9_-]{3,80}$') then raise exception 'krediya_invalid_page';end if;
 select jsonb_build_object('id',c.id,'cohort',c.cohort,'cutoff',c.cutoff,'row_count',c.row_count,'file_sha256',c.file_sha256,
 'observations',p.items,'has_more',p.total>p_limit,'next_after',case when p.total>p_limit then p.last_credit else null end)
 into result from kora_private.krediya_independent_cut_experiment c cross join lateral (
  select coalesce(jsonb_agg(jsonb_build_object('credit',x.credit,'store',x.observation->>'store',
   'customer',x.observation->>'customer','created',x.observation->>'created','status',x.observation->>'status',
   'total',x.observation->'total','cycled',x.observation->'cycled','paid',x.observation->'paid',
   'reported_overdue',x.observation->'overdue','active_overdue',x.observation->'active_overdue',
   'fee_cents',x.observation->'fee_cents','financed_cents',x.observation->'financed_cents') order by x.credit)
   filter(where x.seq<=p_limit),'[]'::jsonb) items,count(*) total,max(x.credit) filter(where x.seq<=p_limit) last_credit
  from (select credit,observation,row_number() over(order by credit) seq
   from kora_private.krediya_independent_row_experiment where cut_id=p_id and (p_after is null or credit>p_after collate "C")
   order by credit limit p_limit+1) x
 ) p where c.id=p_id;
 if result is null then raise exception 'krediya_cut_not_found';end if;
 return result;
end $$;
revoke all on function kora_private.krediya_independent_read_experiment(uuid,text,integer) from public,anon,authenticated,service_role;
