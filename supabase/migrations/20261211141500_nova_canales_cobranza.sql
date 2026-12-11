begin;
-- Record the client's independent choice of collection channels. No messaging or payment writes.
-- Fail before DDL if the installed delivery contract or its permission checks have changed.
set local lock_timeout='5s';
do $preflight$
begin
 if md5(pg_get_functiondef('public.nova_retail_confirm_delivery(uuid,uuid,integer)'::regprocedure)) <> 'b5fdacb9b0a1d38656f75afb16c91d76' then
   raise exception 'nova_delivery_version_changed';
 end if;
end $preflight$;
-- Existing service-only invoker functions remain unchanged. These wrappers commit
-- source registration/recovery and the distinct collection evidence atomically.
create schema if not exists kora_private;
-- The evidence writer cannot log in.
create role nova_collection_evidence_writer nologin noinherit;
grant usage on schema public,kora_private to nova_collection_evidence_writer;
grant select(solicitud_id,cliente_id,otp_id,registration,revoked_at)
 on public.kora_nova_sources to nova_collection_evidence_writer;
grant select(id,cedula,celular,enlace_registro_id,verificado,envio_aceptado_at,envio_fallido_at,created_at)
 on public.otp_codigos to nova_collection_evidence_writer;
-- Preserve the pre-launch boundary even if an old registration or recovery is retried.
-- The migration runs in one transaction. New inserts resume after the snapshot commits.
lock table public.kora_nova_sources in share mode;
create table kora_private.nova_collection_prelaunch_sources (source_id uuid primary key);
revoke all on kora_private.nova_collection_prelaunch_sources from public, anon, authenticated, service_role;
insert into kora_private.nova_collection_prelaunch_sources(source_id)
 select solicitud_id from public.kora_nova_sources;
grant select on kora_private.nova_collection_prelaunch_sources to nova_collection_evidence_writer;
create table kora_private.nova_collection_evidence (
  source_id uuid primary key,
  customer_id uuid not null,
  otp_id uuid not null unique,
  policy_version text not null,
  policy_hash text not null,
  channels text[] not null,
  verified_document text not null check(verified_document ~ '^[0-9]{5,15}$'),
  verified_phone text not null check(verified_phone ~ '^3[0-9]{9}$'),
  accepted_at timestamptz not null default now()
);
create function kora_private.nova_evidence_immutable() returns trigger language plpgsql set search_path='' as $f$
begin raise exception 'COLLECTION_EVIDENCE_IMMUTABLE';end $f$;
revoke all on function kora_private.nova_evidence_immutable() from public,anon,authenticated,service_role;
create trigger nova_evidence_immutable before update or delete on kora_private.nova_collection_evidence for each row execute function kora_private.nova_evidence_immutable();
create function kora_private.nova_evidence_protect_truncate() returns trigger language plpgsql set search_path='' as $f$
begin raise exception 'HISTORICAL_TRUNCATE_DENIED';end $f$;
revoke all on function kora_private.nova_evidence_protect_truncate() from public,anon,authenticated,service_role;
create trigger nova_evidence_protect_truncate before truncate on kora_private.nova_collection_evidence for each statement execute function kora_private.nova_evidence_protect_truncate();
revoke all on kora_private.nova_collection_evidence from public, anon, authenticated, service_role;
grant usage on schema kora_private to service_role;
grant select,insert on kora_private.nova_collection_evidence to nova_collection_evidence_writer;

create function kora_private.nova_collection_capture(p_source uuid, p_customer uuid, p_otp uuid, p_collection jsonb)
returns void language plpgsql security definer set search_path='' as $f$
declare old kora_private.nova_collection_evidence; channels text[]; verified_document text; verified_phone text;
begin
 if exists(select 1 from kora_private.nova_collection_prelaunch_sources where source_id=p_source) then
  return;
 end if;
 if p_source is null or p_customer is null or p_otp is null or jsonb_typeof(p_collection) is distinct from 'object' or octet_length(p_collection::text)>1024
 or p_collection - array['version','hash','channels']::text[] <> '{}'::jsonb
 or p_collection->>'version' is distinct from 'nova-cobranza-v1'
 or p_collection->>'hash' is distinct from '6580feb2c006ce1d6700981113131e16e29434987c48c583a1e06556f782c9cc'
 or jsonb_typeof(p_collection->'channels') is distinct from 'array'
 or jsonb_array_length(p_collection->'channels') not between 0 and 2 then raise exception 'INVALID_COLLECTION_CONSENT';end if;
 if exists(select 1 from jsonb_array_elements(p_collection->'channels') x where x not in ('"whatsapp"'::jsonb,'"call"'::jsonb))
 or (select count(distinct x) from jsonb_array_elements(p_collection->'channels') x)<>jsonb_array_length(p_collection->'channels') then raise exception 'INVALID_COLLECTION_CHANNELS';end if;
 select coalesce(array_agg(v order by v),'{}') into channels from jsonb_array_elements_text(p_collection->'channels') x(v);
 perform pg_advisory_xact_lock(hashtextextended('nova-collection-customer:'||p_customer::text,0));
 perform pg_advisory_xact_lock(hashtextextended('nova-collection-otp:'||p_otp::text,0));
 select * into old from kora_private.nova_collection_evidence where source_id=p_source or otp_id=p_otp;
 if found then
  if old.source_id<>p_source or old.customer_id<>p_customer or old.otp_id<>p_otp
  or old.policy_version<>p_collection->>'version' or old.policy_hash<>p_collection->>'hash' or old.channels<>channels
  then raise exception 'COLLECTION_CONFLICT';end if;
  return;
 end if;
 -- OTP and source are checked independently of client-supplied claims. The
 -- enclosing original registration/recovery functions still enforce their guards.
 perform set_config('nova_collection.source_id',p_source::text,true);
 perform set_config('nova_collection.otp_id',p_otp::text,true);
 select o.cedula,o.celular into verified_document,verified_phone from public.kora_nova_sources s join public.otp_codigos o on o.id=s.otp_id
 where s.solicitud_id=p_source and s.cliente_id=p_customer and s.otp_id=p_otp and s.revoked_at is null
 and o.verificado=true and o.envio_aceptado_at is not null and o.envio_fallido_at is null
 and o.created_at > now()-interval '30 minutes' and o.created_at<=now()
 and s.registration->>'p_cedula'=o.cedula and s.registration->>'p_celular'=o.celular
 and o.cedula ~ '^[0-9]{5,15}$' and o.celular ~ '^3[0-9]{9}$'
 and s.registration->>'p_enlace_registro_id'=o.enlace_registro_id::text;
 if not found then raise exception 'COLLECTION_SOURCE_UNAVAILABLE';end if;
 insert into kora_private.nova_collection_evidence(source_id,customer_id,otp_id,policy_version,policy_hash,channels,verified_document,verified_phone)
 values(p_source,p_customer,p_otp,p_collection->>'version',p_collection->>'hash',channels,verified_document,verified_phone);
end $f$;
grant nova_collection_evidence_writer to postgres with inherit false, set true;
grant create on schema kora_private to nova_collection_evidence_writer;
revoke all on function kora_private.nova_collection_capture(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
alter function kora_private.nova_collection_capture(uuid,uuid,uuid,jsonb) owner to nova_collection_evidence_writer;
revoke create on schema kora_private from nova_collection_evidence_writer;
revoke nova_collection_evidence_writer from postgres;

create function public.kora_nova_register_with_collection(p_registration jsonb, p_consent jsonb, p_collection jsonb)
returns table(cliente_id uuid, solicitud_id uuid) language plpgsql set search_path='' as $f$
declare v_cliente uuid; v_solicitud uuid;
begin
 select x.cliente_id,x.solicitud_id into v_cliente,v_solicitud from public.kora_nova_register(p_registration,p_consent) x;
 if v_cliente is null or v_solicitud is null then raise exception 'INVALID_REGISTRATION_RECEIPT';end if;
 if p_collection is not null then perform kora_private.nova_collection_capture(v_solicitud,v_cliente,(p_registration->>'p_otp_id')::uuid,p_collection);end if;
 return query select v_cliente,v_solicitud;
end $f$;
create function public.kora_nova_retail_register_with_collection(p_registration jsonb, p_consent jsonb, p_photo_subject text, p_photo_hashes jsonb, p_collection jsonb)
returns table(cliente_id uuid, solicitud_id uuid) language plpgsql set search_path='' as $f$
declare v_cliente uuid; v_solicitud uuid;
begin
 select x.cliente_id,x.solicitud_id into v_cliente,v_solicitud from public.kora_nova_retail_register(p_registration,p_consent,p_photo_subject,p_photo_hashes) x;
 if v_cliente is null or v_solicitud is null then raise exception 'INVALID_REGISTRATION_RECEIPT';end if;
 if p_collection is not null then perform kora_private.nova_collection_capture(v_solicitud,v_cliente,(p_registration->>'p_otp_id')::uuid,p_collection);end if;
 return query select v_cliente,v_solicitud;
end $f$;
create function public.kora_nova_recover_with_collection(p_otp_id uuid, p_cedula text, p_celular text, p_enlace_id uuid, p_commit jsonb)
returns jsonb language plpgsql set search_path='' as $f$
declare outcome jsonb; v_source uuid; v_customer uuid;
begin
 -- The collection field was not part of the historical recovery fingerprint;
 -- strip it before calling the original so that its idempotency stays intact.
 outcome:=public.kora_nova_recover(p_otp_id,p_cedula,p_celular,p_enlace_id,case when p_commit is null then null else p_commit-'collection' end);
 if p_commit is not null and p_commit ? 'collection' then
  if outcome->'recovered' is distinct from 'true'::jsonb then raise exception 'RECOVERY_NOT_COMMITTED';end if;
  v_source:=(outcome->>'solicitud_id')::uuid;
  select s.cliente_id into v_customer from public.kora_nova_sources s where s.solicitud_id=v_source and s.otp_id=p_otp_id;
  if not found then raise exception 'COLLECTION_SOURCE_UNAVAILABLE';end if;
  perform kora_private.nova_collection_capture(v_source,v_customer,p_otp_id,p_commit->'collection');
 end if;
 return outcome;
end $f$;
revoke all on function public.kora_nova_register_with_collection(jsonb,jsonb,jsonb),public.kora_nova_retail_register_with_collection(jsonb,jsonb,text,jsonb,jsonb),public.kora_nova_recover_with_collection(uuid,text,text,uuid,jsonb) from public,anon,authenticated,service_role;
-- Assign explicit service-only grants after configuring the writer policies.

-- The isolated writer may inspect only the OTP and application named by the capture transaction.
create policy nova_collection_read_source on public.kora_nova_sources for select to nova_collection_evidence_writer
 using (solicitud_id::text=current_setting('nova_collection.source_id',true) and otp_id::text=current_setting('nova_collection.otp_id',true));
create policy nova_collection_read_otp on public.otp_codigos for select to nova_collection_evidence_writer
 using (id::text=current_setting('nova_collection.otp_id',true));
grant nova_collection_evidence_writer to postgres with inherit false, set true;
set local role nova_collection_evidence_writer;
grant execute on function kora_private.nova_collection_capture(uuid,uuid,uuid,jsonb) to service_role;
reset role;
revoke nova_collection_evidence_writer from postgres;
grant execute on function public.kora_nova_register_with_collection(jsonb,jsonb,jsonb),
 public.kora_nova_retail_register_with_collection(jsonb,jsonb,text,jsonb,jsonb),
 public.kora_nova_recover_with_collection(uuid,text,text,uuid,jsonb) to service_role;
alter table kora_private.nova_collection_evidence enable row level security;
alter table kora_private.nova_collection_prelaunch_sources enable row level security;
create policy nova_read_prelaunch on kora_private.nova_collection_prelaunch_sources
 for select to nova_collection_evidence_writer using (true);
create policy nova_read_evidence on kora_private.nova_collection_evidence
 for select to nova_collection_evidence_writer using (true);
create policy nova_insert_evidence on kora_private.nova_collection_evidence
 for insert to nova_collection_evidence_writer with check (
 source_id::text=current_setting('nova_collection.source_id',true) and
 otp_id::text=current_setting('nova_collection.otp_id',true) and
 not exists(select 1 from kora_private.nova_collection_prelaunch_sources h where h.source_id=nova_collection_evidence.source_id));

-- Receipt for a newly confirmed delivery. Existing callers use the original RPC.
create table kora_private.nova_delivery_contract (
 source_id uuid primary key references public.kora_nova_sources(solicitud_id),
 lender text not null,
 contract text not null,
 actor_id uuid not null,
 recorded_at timestamptz not null default now(),
 unique (lender, contract)
);
alter table kora_private.nova_delivery_contract enable row level security;
revoke all on kora_private.nova_delivery_contract from public,anon,authenticated,service_role;

create function public.nova_retail_confirm_delivery_contract(
 p_source uuid, p_actor uuid, p_revision integer, p_lender text, p_contract text
) returns boolean language plpgsql security definer set search_path='' as $body$
declare
 lender_key text := case when lower(btrim(p_lender)) in ('aló','aló credit','alo credit') then 'alo' else lower(btrim(p_lender)) end;
 contract_key text := case when lender_key in ('krediya','payjoy') then lower(btrim(p_contract)) else btrim(p_contract) end;
 receipt kora_private.nova_delivery_contract;
begin
 if p_actor is null or p_source is null or p_revision is null or
    lender_key is null or length(lender_key) not between 1 and 80 or
    contract_key is null or length(contract_key) not between 1 and 150 or
    lender_key ~ '[[:cntrl:]]' or contract_key ~ '[[:cntrl:]]' then
  raise exception 'DELIVERY_CONTRACT_INVALID';
 end if;
 -- Match the existing delivery and review lock order before locking a case row.
 perform pg_advisory_xact_lock(hashtextextended('nova-retail-customer:'||(select cliente_id from public.kora_nova_sources where solicitud_id=p_source)::text,0));
 select * into receipt from kora_private.nova_delivery_contract where source_id=p_source;
 if found then
  if (receipt.actor_id, receipt.lender, receipt.contract) is distinct from
     (p_actor, lender_key, contract_key) then raise exception 'DELIVERY_CONTRACT_CONFLICT'; end if;
  return true;
 end if;
 -- A prior completed delivery cannot acquire a receipt retrospectively.
 perform 1 from public.nova_retail_cases where source_id=p_source and delivered_at is null for update;
 if not found then raise exception 'DELIVERY_NOT_OPEN'; end if;
 if public.nova_retail_confirm_delivery(p_source,p_actor,p_revision) is distinct from true then return false; end if;
 perform 1 from public.nova_retail_cases where source_id=p_source and delivered_at is not null;
 if not found then raise exception 'DELIVERY_NOT_CONFIRMED'; end if;
 insert into kora_private.nova_delivery_contract(source_id,lender,contract,actor_id)
 values(p_source,lender_key,contract_key,p_actor);
 return true;
end $body$;
revoke all on function public.nova_retail_confirm_delivery_contract(uuid,uuid,integer,text,text) from public,anon,authenticated,service_role;
grant execute on function public.nova_retail_confirm_delivery_contract(uuid,uuid,integer,text,text) to service_role;

create function public.cartera_consultar_canales_credito(p_financiera text,p_contrato text)
returns jsonb language plpgsql stable security definer set search_path='' as $lookup$
declare
 lender_key text := case when lower(btrim(p_financiera)) in ('aló','aló credit','alo credit') then 'alo' else lower(btrim(p_financiera)) end;
 contract_key text := case when lender_key in ('krediya','payjoy') then lower(btrim(p_contrato)) else btrim(p_contrato) end;
 pending constant jsonb := '{"status":"needs_review","channels":[]}';
 absent constant jsonb := '{"status":"no_current_authorization","channels":[]}';
 receipt kora_private.nova_delivery_contract;
 evidence kora_private.nova_collection_evidence;
 loan public.credit_portfolio_obligations;
 matched integer;
 file_rows integer := 0;
 file_ok boolean := false;
begin
 if kora_private.cartera_importador_actual() is null then raise insufficient_privilege; end if;
 if lender_key is null or length(lender_key) not between 1 and 80 or contract_key is null or length(contract_key) not between 1 and 150 then
  raise sqlstate 'PT400' using message='financiera_y_contrato_requeridos';
 end if;
 select * into receipt from kora_private.nova_delivery_contract d
 where d.lender=lender_key and d.contract=contract_key;
 if not found then return pending; end if;
 if exists(select 1 from kora_private.nova_collection_prelaunch_sources where source_id=receipt.source_id) then return absent; end if;
 select e.* into evidence from kora_private.nova_collection_evidence e
 join public.kora_nova_sources s on s.solicitud_id=e.source_id and s.cliente_id=e.customer_id and s.otp_id=e.otp_id
 join public.nova_retail_cases c on c.source_id=s.solicitud_id and c.cliente_id=s.cliente_id
 join public.clientes p on p.id=e.customer_id and p.cedula=e.verified_document and p.celular=e.verified_phone
 where e.source_id=receipt.source_id and s.revoked_at is null and s.consent->'granted'='true'::jsonb and s.consent->'revoked'='false'::jsonb
 and s.registration->>'p_cedula'=e.verified_document and s.registration->>'p_celular'=e.verified_phone
 and c.state='authorized' and c.delivered_at>=e.accepted_at and e.accepted_at<=receipt.recorded_at;
 if not found or cardinality(evidence.channels)=0 then return absent; end if;
 for loan in select * from public.credit_portfolio_obligations o
  where lower(btrim(o.plataforma))=lender_key and
  case when lender_key in ('krediya','payjoy') then lower(btrim(o.external_credit_id))=lower(contract_key)
       else btrim(o.external_credit_id)=contract_key end
 loop
  if matched is not null then return pending; end if;
  matched:=1;
  if loan.status is null or loan.status not in ('active','current','late','delinquent') or
    loan.outstanding_amount is null or loan.outstanding_amount<=0 then return absent; end if;
  if (loan.cliente_id is not null and loan.cliente_id<>evidence.customer_id) or
     (loan.cliente_documento_snapshot ~ '^[0-9]{5,15}$' and loan.cliente_documento_snapshot<>evidence.verified_document)
     or loan.ally_paid_at<evidence.accepted_at then return pending; end if;
  file_ok:=coalesce(loan.cliente_documento_snapshot=evidence.verified_document,false)
    or coalesce(loan.cliente_id=evidence.customer_id,false);
 end loop;
 if lender_key='krediya' then
  select count(*),coalesce(bool_and(coalesce(r.observation->>'document'=evidence.verified_document
   and r.observation->>'status'='signed_approved'
   and r.observation->>'created'=to_char(receipt.recorded_at at time zone 'America/Bogota','YYYY-MM-DD')
   and (r.observation->>'paid')::integer<(r.observation->>'total')::integer,false)),false)
   into file_rows,file_ok
   from kora_private.cartera_krediya_independent_row r
   where r.credit=lower(contract_key) and not exists(select 1 from kora_private.cartera_krediya_independent_retired t where t.cut_id=r.cut_id);
  if file_rows=0 or not file_ok then return pending; end if;
 elsif lender_key='payjoy' then
  if exists(select 1 from kora_private.payjoy_independent_cut c cross join lateral jsonb_array_elements(c.observations) r
    where r->>'finance_order'=lower(contract_key) and r->>'sale_date' is distinct from to_char(receipt.recorded_at at time zone 'America/Bogota','YYYY-MM-DD')) then return pending; end if;
 end if;
 if not file_ok then return pending; end if;
 return jsonb_build_object('status','verified','channels',evidence.channels);
end $lookup$;
revoke all on function public.cartera_consultar_canales_credito(text,text) from public,anon,authenticated,service_role;
grant execute on function public.cartera_consultar_canales_credito(text,text) to authenticated;

-- Extend the published operator-only Cartera route list for this read.
do $route$
declare
 old_guard text := pg_get_functiondef('public.kora_confirmacion_deuda_pre_request()'::regprocedure);
 old_check text := pg_get_functiondef('kora_private.cartera_assert_ready()'::regprocedure);
 prior constant text := '4f839899975ae2ffce674e083e476eff';
 anchor constant text := $a$'/rpc/cartera_krediya_verificar_pago','rpc/cartera_krediya_verificar_pago'$a$;
 addition constant text := $a$,'/rpc/cartera_consultar_canales_credito','rpc/cartera_consultar_canales_credito'$a$;
 new_guard text;
begin
 if md5(old_guard)<>prior or md5(old_check)<>'6a40d94324557012a9ec1896a94914f2'
 or position(prior in old_check)=0 or position(anchor in old_guard)=0 then
   raise exception 'cartera_version_inesperada';
 end if;
 -- Account for the already deployed supplier relation only if it is still isolated.
 if position('''proveedores''' in old_check)=0 or exists(
   select 1 from pg_roles r where r.rolname in ('kora_cartera_operator','kora_cartera_session')
   and (has_table_privilege(r.oid,'public.proveedor_folios_documentales','SELECT,INSERT,UPDATE,DELETE,REFERENCES,TRIGGER,TRUNCATE')
   or has_any_column_privilege(r.oid,'public.proveedor_folios_documentales','SELECT,INSERT,UPDATE,REFERENCES'))
 ) or not exists(select 1 from pg_policy where polrelid='public.proveedor_folios_documentales'::regclass
    and polname='cartera_dedicated_deny' and not polpermissive and polcmd='*') then
  raise exception 'cartera_folios_sin_aislamiento';
 end if;
 old_check:=replace(old_check,'''proveedores''','''proveedor_folios_documentales'',''proveedores''');
 execute old_check;
 perform kora_private.cartera_assert_ready();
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
