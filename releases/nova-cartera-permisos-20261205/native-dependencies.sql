alter table public.clientes add column if not exists cedula text;
alter table public.clientes add column if not exists celular text;
alter table public.clientes add column if not exists created_at timestamp with time zone;
alter table public.clientes add column if not exists id uuid;
alter table public.kora_nova_sources add column if not exists cliente_id uuid;
alter table public.kora_nova_sources add column if not exists consent jsonb;
alter table public.kora_nova_sources add column if not exists otp_id uuid;
alter table public.kora_nova_sources add column if not exists registration jsonb;
alter table public.kora_nova_sources add column if not exists revoked_at timestamp with time zone;
alter table public.kora_nova_sources add column if not exists solicitud_id uuid;
alter table public.nova_authorizations add column if not exists cliente_id uuid;
alter table public.nova_authorizations add column if not exists decision text;
alter table public.nova_authorizations add column if not exists id uuid;
alter table public.nova_authorizations add column if not exists plataforma text;
alter table public.nova_authorizations add column if not exists solicitud_id uuid;
alter table public.otp_codigos add column if not exists cedula text;
alter table public.otp_codigos add column if not exists celular text;
alter table public.otp_codigos add column if not exists created_at timestamp with time zone;
alter table public.otp_codigos add column if not exists enlace_registro_id uuid;
alter table public.otp_codigos add column if not exists envio_aceptado_at timestamp with time zone;
alter table public.otp_codigos add column if not exists envio_fallido_at timestamp with time zone;
alter table public.otp_codigos add column if not exists expira_at timestamp with time zone;
alter table public.otp_codigos add column if not exists id uuid;
alter table public.otp_codigos add column if not exists registro_consumido_at timestamp with time zone;
alter table public.otp_codigos add column if not exists verificado boolean;
-- Assign synthetic application identifiers to the historical fixture's placeholder rows.
update public.kora_nova_sources set solicitud_id=md5('fixture-nova-source:'||id::text)::uuid where solicitud_id is null;
alter table public.kora_nova_sources alter column solicitud_id set not null;

alter table public.kora_nova_sources add unique(solicitud_id);
alter table public.nova_retail_cases add column if not exists source_id uuid, add column if not exists cliente_id uuid,
 add column if not exists delivered_at timestamptz, add column if not exists state text;
-- Only the disposable database has integer placeholder identifiers.
alter table public.otp_codigos alter column id type uuid using md5('fictional-otp:'||id::text)::uuid;
alter table public.credit_portfolio_obligations add column if not exists cliente_id uuid,
 add column if not exists plataforma text, add column if not exists external_credit_id text,
 add column if not exists cliente_documento_snapshot text, add column if not exists status text,
 add column if not exists outstanding_amount numeric, add column if not exists ally_paid_at timestamptz;

alter table public.nova_retail_cases add column store_code text,add column revision integer default 1,add column valid_until timestamptz default now()+interval '1 hour',
 add column delivery_requested boolean default true,add column query_requested_at timestamptz default now(),add column summary jsonb default '{"queriesMadeForDelivery":true}',
 add column rejected_at timestamptz,add column updated_at timestamptz,add column fingerprint text;
alter table public.nova_retail_reviewers add column actor_id uuid;
alter table public.nova_retail_case_events add column source_id uuid,add column revision integer,add column actor_id uuid,add column actor_name text,add column action text,add column payload jsonb;
-- Simulated application availability, not a production consent check.
create function public.nova_retail_consent_current(uuid) returns boolean language sql as $$ select exists(select from public.kora_nova_sources where solicitud_id=$1 and revoked_at is null) $$;
revoke all on function public.nova_retail_consent_current(uuid) from public,anon,authenticated;
CREATE OR REPLACE FUNCTION public.nova_retail_confirm_delivery(p_source uuid, p_actor uuid, p_revision integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare r public.nova_retail_cases;p public.perfiles;
begin
 select * into strict p from public.perfiles where id=p_actor and activo;
 if public.nova_retail_consent_current(p_source) is not true then raise exception 'CONSENT_REVOKED' using errcode='P0001';end if;
 perform pg_advisory_xact_lock(hashtextextended('nova-retail-customer:'||(select cliente_id from public.kora_nova_sources where solicitud_id=p_source)::text,0));
 select * into strict r from public.nova_retail_cases where source_id=p_source for update;
 if not exists(select 1 from public.nova_retail_reviewers where actor_id=p_actor) and (p.rol<>'admin_tienda' or p.tienda_codigo<>r.store_code) then raise exception 'FORBIDDEN';end if;
 if r.state<>'authorized' or r.revision<>p_revision or (r.valid_until>now() and r.delivery_requested and r.query_requested_at>now()-interval '15 minutes' and r.summary->'queriesMadeForDelivery'='true'::jsonb) is not true then raise exception 'FRESH_VALIDATION_REQUIRED';end if;
 if exists(select 1 from public.nova_retail_cases where cliente_id=r.cliente_id and rejected_at>now()-interval '15 days') then raise exception 'REJECTED';end if;
 update public.nova_retail_cases set delivered_at=now(),revision=revision+1,updated_at=now() where source_id=p_source returning * into r;
 insert into public.nova_retail_case_events(source_id,revision,actor_id,actor_name,action,payload) values(p_source,r.revision,p.id,p.nombre,'delivery_confirmed',jsonb_build_object('fingerprint',r.fingerprint));return true;
end $function$
;
revoke all on function public.nova_retail_confirm_delivery(uuid,uuid,integer) from public,anon,authenticated;
