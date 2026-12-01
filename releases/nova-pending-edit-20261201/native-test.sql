begin;
set local statement_timeout='30s';
create temp table clientes (like public.clientes including all);
create temp table kora_nova_sources (like public.kora_nova_sources including all);
create temp table otp_codigos (like public.otp_codigos including all);
create temp table enlaces_registro (like public.enlaces_registro including all);
create temp table nova_retail_cases (like public.nova_retail_cases including all);
create temp table documentos_solicitud (like public.documentos_solicitud including all);
create temp table nova_retail_photo_reviews (like public.nova_retail_photo_reviews including all);
create temp table nova_photo_quality_consents (like public.nova_photo_quality_consents including all);
create temp table nova_retail_photo_events (like public.nova_retail_photo_events including all);
create temp table nova_retail_case_events (like public.nova_retail_case_events including all);
create temp table nova_retail_notifications (like public.nova_retail_notifications including all);
create temp table nova_retail_reviewers (like public.nova_retail_reviewers including all);
create temp table kora_nova_outbox (like public.kora_nova_outbox including all);
create temp table perfiles (like public.perfiles including all);

-- Replace copied serial defaults so no production sequence can advance.
do $setup$ declare x record;seqname text;begin
 for x in select c.relname,a.attname from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum where c.relnamespace=pg_my_temp_schema() and pg_get_expr(d.adbin,d.adrelid) like 'nextval(%' loop
  seqname:='fixture_'||x.relname||'_'||x.attname;execute format('create temp sequence %I',seqname);execute format('alter table pg_temp.%I alter column %I set default nextval(%L)',x.relname,x.attname,'pg_temp.'||seqname);
 end loop;
end $setup$;
create temp table storage_objects(bucket_id text,name text,primary key(bucket_id,name));
create temp table fixture_snapshots(source_id uuid primary key,snapshot jsonb);
create temp table fixture_receipt(check_name text primary key,passed boolean not null);
create function pg_temp.nova_retail_consent_current(p_source uuid) returns boolean language sql set search_path='' as $$select coalesce((select revoked_at is null and consent->>'granted'='true' and consent->>'revoked'='false' from pg_temp.kora_nova_sources where solicitud_id=p_source),false)$$;
create function pg_temp.kora_nova_snapshot(p_source uuid,p_ready timestamptz) returns jsonb language sql set search_path='' as $$select snapshot from pg_temp.fixture_snapshots where source_id=p_source$$;
CREATE OR REPLACE FUNCTION pg_temp.nova_retail_save(p_source uuid, p_fingerprint text, p_decision jsonb, p_summary jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s pg_temp.kora_nova_sources; r pg_temp.nova_retail_cases; v_state text:=p_decision->>'state'; v_rejected timestamptz; v_revision integer; v_until timestamptz; v_previous_state text; v_consent_active boolean; v_old_summary jsonb; v_old_decision jsonb; v_old_revision integer; v_notice pg_temp.nova_retail_notifications; v_tasks jsonb; v_gains boolean:=false; v_andrea pg_temp.nova_retail_notifications; v_store pg_temp.nova_retail_notifications; v_forwarded jsonb:='[]'::jsonb;
begin
 if p_fingerprint !~ '^[a-f0-9]{64}$' or v_state not in ('authorized','rejected','review','waiting','correct') or octet_length(p_summary::text)>65536 then raise exception 'INVALID_DECISION';end if;
 select * into strict s from pg_temp.kora_nova_sources where solicitud_id=p_source;
 if (s.registration->>'p_origen_codigo' ~ '^(CK-0[1-9]|distritoys|club-seven|ALIADO-D7750CF7-6CBE-4F64-A2DC-D319941AAD3C|ALIADO-5D608D3F-BDE6-45FB-B736-F5040577C63B)$') is not true then raise exception 'OUT_OF_SCOPE';end if;
 v_consent_active:=pg_temp.nova_retail_consent_current(p_source);
 perform pg_advisory_xact_lock(hashtextextended('nova-retail-customer:'||s.cliente_id::text,0));
 select * into r from pg_temp.nova_retail_cases where source_id=p_source for update;
 if found and r.fingerprint=p_fingerprint and (r.valid_until is null or r.valid_until>now()) and (v_consent_active or r.decision->'reasons' ? 'consent_revoked') then return to_jsonb(r);end if;
 v_previous_state:=r.state;v_old_summary:=r.summary;v_old_decision:=r.decision;v_old_revision:=r.revision;
 v_revision:=coalesce(r.revision,0)+1;
 select max(rejected_at) into v_rejected from pg_temp.nova_retail_cases where cliente_id=s.cliente_id and rejected_at>now()-interval '15 days';
 if v_rejected is not null then
  v_state:='rejected';p_decision:=p_decision||jsonb_build_object('state','rejected','canProcess',false,'requiresAndrea',false,'reasons',jsonb_build_array('rejection_cooldown'),'overrideAllowed',false);
 elsif v_state='rejected' then v_rejected:=now();end if;
 if s.revoked_at is not null or v_consent_active is not true then
  v_state:='review';p_decision:=jsonb_build_object('state','review','canProcess',false,'requiresAndrea',true,'reasons',jsonb_build_array('consent_revoked'));
 end if;
 v_until:=case when v_state='authorized' then coalesce(r.renewed_at,s.submitted_at)+interval '15 days' else null end;
 if v_until<=now() then v_state:='review';p_decision:=p_decision||jsonb_build_object('state','review','canProcess',false,'requiresAndrea',true,'reasons',jsonb_build_array('renewal_required'));v_until:=null;end if;
 -- Only newly actionable evidence alerts; removing a reviewed item is not a new task.
 if v_state='review' and v_previous_state='review' and v_consent_active then
  select jsonb_object_agg(q.version,q.tasks) into v_tasks from (
   select i.version,coalesce((select jsonb_agg(distinct t.task order by t.task) from (
    select jsonb_build_object('kind','reason','value',x.value) task
    from jsonb_array_elements(case when jsonb_typeof(i.d->'reasons')='array' and jsonb_typeof(v_old_decision->'reasons')='array' then i.d->'reasons' else '[]'::jsonb end) x
    where jsonb_typeof(x.value)='string'
    union all
    select jsonb_build_object('kind','photo','type',x.value->>'type','status',x.value->>'status','hash',x.value->>'hash')
    from jsonb_array_elements(case when jsonb_typeof(i.s->'photos')='array' and jsonb_typeof(v_old_summary->'photos')='array' then i.s->'photos' else '[]'::jsonb end) x
    where x.value->>'type' in ('frente','reverso','selfie') and coalesce(x.value->>'status','') not in ('auto_approved','andrea_approved')
    union all
    select jsonb_build_object('kind','photo_issue','type',x.value->>'type','status',x.value->>'status','hash',x.value->>'hash','issue',z.value)
    from jsonb_array_elements(case when jsonb_typeof(i.s->'photos')='array' and jsonb_typeof(v_old_summary->'photos')='array' then i.s->'photos' else '[]'::jsonb end) x
    cross join lateral jsonb_array_elements(case when jsonb_typeof(x.value->'issues')='array' then x.value->'issues' else '[]'::jsonb end) z
    where x.value->>'type' in ('frente','reverso','selfie') and coalesce(x.value->>'status','') not in ('auto_approved','andrea_approved') and jsonb_typeof(z.value)='string'
    union all
    select jsonb_build_object('kind','reference','id',x.value->>'id','type',x.value->>'type','status',x.value->>'status','responded',x.value->'responded','knowsCustomer',x.value->'knowsCustomer','reportedRelationship',x.value->>'reportedRelationship')
    from jsonb_array_elements(case when jsonb_typeof(i.s->'references')='array' and jsonb_typeof(v_old_summary->'references')='array' then i.s->'references' else '[]'::jsonb end) x
    where x.value->>'type' in ('family','personal') and x.value->>'status' in ('review','replace')
    union all
    select jsonb_build_object('kind','platform','platform',x.value->>'platform','task',f.task)
    from jsonb_array_elements(case when jsonb_typeof(i.d->'platformVerification')='array' and jsonb_typeof(v_old_decision->'platformVerification')='array' then i.d->'platformVerification' else '[]'::jsonb end) x
    cross join lateral (values ('identity',x.value->'identityRequired'='true'::jsonb),('history',x.value->'historyRequired'='true'::jsonb)) f(task,required)
    where x.value->>'platform' in ('ALO','KREDIYA','PAYJOY') and f.required
   ) t),'[]'::jsonb) tasks from (values ('before',v_old_decision,v_old_summary),('after',p_decision,p_summary)) i(version,d,s)
  ) q;
  v_gains:=exists(select 1 from jsonb_array_elements(v_tasks->'after') x where not exists(select 1 from jsonb_array_elements(v_tasks->'before') old_task where old_task.value=x.value));
 end if;
 -- Lock the latest row per audience in a fixed audience order, without state filters.
 if v_state in ('review','authorized','rejected') and v_previous_state=v_state then
  for v_notice in select n.* from pg_temp.nova_retail_notifications n
   where n.source_id=p_source and n.id in (
    select distinct on(audience) id from pg_temp.nova_retail_notifications where source_id=p_source and audience in ('andrea','store') order by audience,revision desc
   ) order by n.audience for update of n loop
   if v_notice.audience='andrea' then v_andrea:=v_notice;else v_store:=v_notice;end if;
  end loop;
 end if;
 insert into pg_temp.nova_retail_cases(source_id,cliente_id,store_code,fingerprint,revision,state,decision,summary,rejected_at,valid_until)
 values(p_source,s.cliente_id,s.registration->>'p_origen_codigo',p_fingerprint,v_revision,v_state,p_decision,p_summary,v_rejected,v_until)
 on conflict(source_id) do update set fingerprint=excluded.fingerprint,revision=excluded.revision,state=excluded.state,decision=excluded.decision,summary=excluded.summary,rejected_at=excluded.rejected_at,valid_until=excluded.valid_until,manual_actor=null,manual_note=null,updated_at=now()
 returning * into r;
 if v_state in ('review','authorized','rejected') then
  if v_previous_state is distinct from v_state or v_gains then
   insert into pg_temp.nova_retail_notifications(source_id,revision,audience) values(p_source,r.revision,'andrea') on conflict do nothing;
  elsif v_andrea.revision=v_old_revision and (v_andrea.state='sending' or (v_andrea.state in ('queued','failed') and v_andrea.attempts<5)) then
   -- Forward the SAME transport event, retaining its lease, retry count and backoff.
   update pg_temp.nova_retail_notifications set revision=r.revision where id=v_andrea.id;
   v_forwarded:=v_forwarded||jsonb_build_array(jsonb_build_object('id',v_andrea.id,'audience','andrea','fromRevision',v_andrea.revision,'state',v_andrea.state));
  end if;
  if v_state<>'review' then
   if v_previous_state is distinct from v_state then
    insert into pg_temp.nova_retail_notifications(source_id,revision,audience) values(p_source,r.revision,'store') on conflict do nothing;
   elsif v_store.revision=v_old_revision and (v_store.state='sending' or (v_store.state in ('queued','failed') and v_store.attempts<5)) then
    update pg_temp.nova_retail_notifications set revision=r.revision where id=v_store.id;
    v_forwarded:=v_forwarded||jsonb_build_array(jsonb_build_object('id',v_store.id,'audience','store','fromRevision',v_store.revision,'state',v_store.state));
   end if;
  end if;
 end if;
 insert into pg_temp.nova_retail_case_events(source_id,revision,actor_name,action,payload) values(p_source,r.revision,'NOVA','automatic_validation',jsonb_build_object('decision',p_decision,'summary',p_summary)||case when jsonb_array_length(v_forwarded)>0 then jsonb_build_object('noticeForwarded',v_forwarded) else '{}'::jsonb end);
 return to_jsonb(r);
end $function$
;
CREATE OR REPLACE FUNCTION pg_temp.nova_retail_review(p_source uuid, p_revision integer, p_actor uuid, p_action text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare r pg_temp.nova_retail_cases; p pg_temp.perfiles; s pg_temp.kora_nova_sources;
begin
 select * into strict p from pg_temp.perfiles where id=p_actor and activo;
 if not exists(select 1 from pg_temp.nova_retail_reviewers where actor_id=p.id and can_review) then raise exception 'NOT_REVIEWER';end if;
 if p_action not in ('approve','reject') or length(btrim(coalesce(p_note,''))) not between 3 and 2000 then raise exception 'NOTE_REQUIRED';end if;
 if pg_temp.nova_retail_consent_current(p_source) is not true then raise exception 'CONSENT_REVOKED' using errcode='P0001';end if;
 select * into strict r from pg_temp.nova_retail_cases where source_id=p_source for update;
 select * into strict s from pg_temp.kora_nova_sources where solicitud_id=p_source;
 if r.revision<>p_revision then raise exception 'REVISION_CHANGED';end if;
 if r.state<>'review' or r.decision->'reasons' ?| array['zero_payments','rejection_cooldown','consent_revoked','renewal_required','delivery_requery_required'] or s.revoked_at is not null then raise exception 'REVIEW_NOT_ALLOWED';end if;
 if p_action='approve' and coalesce(r.decision->'reasons','[]'::jsonb) ?| array['zero_payments','more_than_two_overdue','overdue_with_less_than_four_paid'] then raise exception 'RESTRICTED_CONDITIONS';end if;
 if p_action='approve' and r.decision->'platformsReady' = 'false'::jsonb then raise exception 'THREE_PLATFORM_RESULTS_REQUIRED'; end if;
 if p_action='approve' and (jsonb_array_length(coalesce(r.summary->'references','[]'::jsonb))<>2 or exists(select 1 from jsonb_array_elements(r.summary->'references') x where (x->>'status' not in ('approved','review') or x->'responded' is distinct from 'true'::jsonb)) or jsonb_array_length(coalesce(r.summary->'photos','[]'::jsonb))<>3 or exists(select 1 from jsonb_array_elements(r.summary->'photos') x where x->>'status' not in ('auto_approved','manual_pending','andrea_approved'))) then raise exception 'CORRECTIONS_OR_REFERENCES_PENDING';end if;
 if exists(select 1 from pg_temp.nova_retail_cases where cliente_id=r.cliente_id and rejected_at>now()-interval '15 days') then raise exception 'REJECTION_COOLDOWN';end if;
 update pg_temp.nova_retail_cases set revision=revision+1,state=case when p_action='approve' then 'authorized' else 'rejected' end,decision=decision||jsonb_build_object('state',case when p_action='approve' then 'authorized' else 'rejected' end,'canProcess',p_action='approve','requiresAndrea',false),manual_actor=p.id,manual_note=btrim(p_note),valid_until=case when p_action='approve' then now()+interval '15 days' else null end,rejected_at=case when p_action='reject' then now() else null end,updated_at=now() where source_id=p_source returning * into r;
 insert into pg_temp.nova_retail_case_events(source_id,revision,actor_id,actor_name,action,payload) values(p_source,r.revision,p.id,p.nombre,'review_'||p_action,jsonb_build_object('note',btrim(p_note),'fingerprint',r.fingerprint));
 insert into pg_temp.nova_retail_notifications(source_id,revision,audience) values(p_source,r.revision,'andrea'),(p_source,r.revision,'store') on conflict do nothing;
 return to_jsonb(r);
end $function$
;
CREATE OR REPLACE FUNCTION pg_temp.nova_retail_confirm_delivery(p_source uuid, p_actor uuid, p_revision integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare r pg_temp.nova_retail_cases;p pg_temp.perfiles;
begin
 select * into strict p from pg_temp.perfiles where id=p_actor and activo;
 if pg_temp.nova_retail_consent_current(p_source) is not true then raise exception 'CONSENT_REVOKED' using errcode='P0001';end if;
 select * into strict r from pg_temp.nova_retail_cases where source_id=p_source for update;
 if not exists(select 1 from pg_temp.nova_retail_reviewers where actor_id=p_actor) and (p.rol<>'admin_tienda' or p.tienda_codigo<>r.store_code) then raise exception 'FORBIDDEN';end if;
 if r.state<>'authorized' or r.revision<>p_revision or (r.valid_until>now() and r.delivery_requested and r.query_requested_at>now()-interval '15 minutes' and r.summary->'queriesMadeForDelivery'='true'::jsonb) is not true then raise exception 'FRESH_VALIDATION_REQUIRED';end if;
 if exists(select 1 from pg_temp.nova_retail_cases where cliente_id=r.cliente_id and rejected_at>now()-interval '15 days') then raise exception 'REJECTED';end if;
 update pg_temp.nova_retail_cases set delivered_at=now(),revision=revision+1,updated_at=now() where source_id=p_source returning * into r;
 insert into pg_temp.nova_retail_case_events(source_id,revision,actor_id,actor_name,action,payload) values(p_source,r.revision,p.id,p.nombre,'delivery_confirmed',jsonb_build_object('fingerprint',r.fingerprint));return true;
end $function$
;
CREATE OR REPLACE FUNCTION pg_temp.nova_retail_request_queries(p_source uuid, p_actor uuid, p_delivery boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare r pg_temp.nova_retail_cases;p pg_temp.perfiles;
begin
 select * into strict p from pg_temp.perfiles where id=p_actor and activo;
 if pg_temp.nova_retail_consent_current(p_source) is not true then raise exception 'CONSENT_REVOKED' using errcode='P0001';end if;
 select * into strict r from pg_temp.nova_retail_cases where source_id=p_source for update;
 if not exists(select 1 from pg_temp.nova_retail_reviewers where actor_id=p_actor) and (p.rol<>'admin_tienda' or p.tienda_codigo<>r.store_code) then raise exception 'FORBIDDEN';end if;
 if r.delivered_at is not null or r.rejected_at>now()-interval '15 days' then raise exception 'CANNOT_RENEW';end if;
 update pg_temp.nova_retail_cases set query_request_id=gen_random_uuid(),query_requested_at=now(),delivery_requested=p_delivery,renewed_at=case when valid_until<=now() or valid_until is null then now() else renewed_at end,state='waiting',decision=jsonb_build_object('state','waiting','canProcess',false,'requiresAndrea',false,'reasons',jsonb_build_array('platform_queries_in_progress')),valid_until=null,manual_actor=null,manual_note=null,revision=revision+1,updated_at=now() where source_id=p_source returning * into r;
 insert into pg_temp.nova_retail_case_events(source_id,revision,actor_id,actor_name,action,payload) values(p_source,r.revision,p.id,p.nombre,case when p_delivery then 'delivery_queries_requested' else 'renewal_requested' end,jsonb_build_object('query_request_id',r.query_request_id));
 return to_jsonb(r);
end $function$
;
CREATE OR REPLACE FUNCTION pg_temp.kora_nova_finalize(p_solicitud_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare e pg_temp.kora_nova_outbox; snap jsonb; ready timestamptz;
begin
  if not exists(select 1 from pg_temp.kora_nova_sources where solicitud_id=p_solicitud_id) then
    return jsonb_build_object('queued',false,'reason','legacy_registration');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('kora-nova-source:'||p_solicitud_id::text,0));
  select * into e from pg_temp.kora_nova_outbox where solicitud_id=p_solicitud_id for update;
  ready:=coalesce((e.snapshot->>'ready_at')::timestamptz,now());
  snap:=pg_temp.kora_nova_snapshot(p_solicitud_id,ready);
  if snap is null then return jsonb_build_object('queued',false,'reason','source_incomplete_or_unavailable');end if;
  if e.solicitud_id is not null then
    if snap is distinct from e.snapshot then return jsonb_build_object('queued',false,'reason','source_changed');end if;
    return jsonb_build_object('queued',true,'state',e.state);
  end if;
  insert into pg_temp.kora_nova_outbox(solicitud_id,snapshot,snapshot_hash) values(p_solicitud_id,snap,encode(sha256(convert_to(snap::text,'UTF8')),'hex'));
  return jsonb_build_object('queued',true,'state','pending');
end;$function$
;
-- Additive, private correction evidence. Original signed source/outbox and old objects are retained.
create table pg_temp.nova_pending_edits (
 id uuid primary key,
 seq bigint generated always as identity unique,
 source_id uuid not null references pg_temp.kora_nova_sources(solicitud_id),
 cliente_id uuid not null references pg_temp.clientes(id),
 actor_otp uuid not null references pg_temp.otp_codigos(id),
 base_snapshot text not null check(base_snapshot ~ '^[a-f0-9]{64}$'),
 before_data jsonb not null,
 after_data jsonb not null,
 before_documents jsonb not null,
 after_documents jsonb not null,
 before_review jsonb not null,
 after_review jsonb not null,
 quality_consent_id uuid,
 payload_hash text not null check(payload_hash ~ '^[a-f0-9]{64}$'),
 input_hash text not null check(input_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default now()
);
create index nova_pending_edits_source_idx on pg_temp.nova_pending_edits(source_id,seq desc);
alter table pg_temp.nova_pending_edits enable row level security;
revoke all on pg_temp.nova_pending_edits from public,anon,authenticated,service_role;
grant select,insert on pg_temp.nova_pending_edits to service_role;
revoke all on sequence pg_temp.nova_pending_edits_seq_seq from public,anon,authenticated,service_role;
grant usage,select on sequence pg_temp.nova_pending_edits_seq_seq to service_role;
create function pg_temp.nova_pending_edits_immutable() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'EDIT_EVIDENCE_IMMUTABLE';end $$;
revoke all on function pg_temp.nova_pending_edits_immutable() from public,anon,authenticated,service_role;
create trigger immutable_nova_pending_edits before update or delete on pg_temp.nova_pending_edits for each row execute function pg_temp.nova_pending_edits_immutable();

-- Internal effective registration projection. Never exposed to browser roles.
create function pg_temp.nova_pending_edit_effective(p_source uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce((select jsonb_build_object('version',e.id,'data',e.after_data) from pg_temp.nova_pending_edits e where e.source_id=p_source order by e.seq desc limit 1),'{"version":null}'::jsonb)
$$;
revoke all on function pg_temp.nova_pending_edit_effective(uuid) from public,anon,authenticated;
grant execute on function pg_temp.nova_pending_edit_effective(uuid) to service_role;

create function pg_temp.nova_pending_edit_context(p_source uuid,p_client uuid,p_otp uuid,p_enlace uuid) returns jsonb language plpgsql set search_path='' as $$
declare s pg_temp.kora_nova_sources;c pg_temp.nova_retail_cases;q pg_temp.nova_retail_photo_reviews;v_data jsonb;v_edit jsonb;v_docs jsonb;v_review jsonb;v_base text;v_received boolean;
begin
 select * into s from pg_temp.kora_nova_sources where solicitud_id=p_source and cliente_id=p_client;
 if not found or s.revoked_at is not null or pg_temp.nova_retail_consent_current(p_source) is not true then raise exception 'EDIT_SCOPE_UNAVAILABLE';end if;
 perform 1 from pg_temp.otp_codigos o join pg_temp.enlaces_registro l on l.id=o.enlace_registro_id
 where o.id=p_otp and l.id=p_enlace and o.verificado and o.envio_aceptado_at is not null and o.envio_fallido_at is null
 and o.created_at>now()-interval '30 minutes' and o.created_at<=now() and l.activo and l.revoked_at is null
 and o.cedula=s.registration->>'p_cedula' and o.celular=s.registration->>'p_celular' and l.origen_codigo=s.registration->>'p_origen_codigo';
 if not found then raise exception 'EDIT_VERIFICATION_REQUIRED';end if;
 select * into c from pg_temp.nova_retail_cases where source_id=p_source and cliente_id=p_client;
 v_received:=found;
 if c.state in ('authorized','rejected') or c.delivered_at is not null or exists(select 1 from pg_temp.nova_retail_case_events e where e.source_id=p_source and (e.action in ('review_approve','review_reject','delivery_confirmed') or (e.action='automatic_validation' and e.payload->'decision'->>'state' in ('authorized','rejected')))) then return jsonb_build_object('editable',false,'reason','EDIT_CLOSED','state',c.state);end if;
 v_edit:=pg_temp.nova_pending_edit_effective(p_source);
 v_data:=coalesce(v_edit->'data',jsonb_build_object('name',s.registration->>'p_nombre_completo','email',s.registration->>'p_email','city',s.registration->>'p_ciudad','address',s.registration->>'p_direccion','product',s.registration->>'p_producto_interes'));
 select coalesce(jsonb_agg(jsonb_build_object('type',d.tipo,'hash',d.sha256,'path',d.storage_path,'mime',d.mime,'bytes',d.tamano_bytes) order by d.tipo),'[]'::jsonb) into v_docs from pg_temp.documentos_solicitud d where d.solicitud_id=p_source and d.cliente_id=p_client;
 select * into q from pg_temp.nova_retail_photo_reviews where otp_id=s.otp_id;
 v_review:=jsonb_build_object('subject',q.subject_hash,'hashes',coalesce(q.hashes,'{}'::jsonb),'results',coalesce(q.results,'{}'::jsonb),'failures',coalesce(q.failures,'{}'::jsonb));
 v_base:=encode(extensions.digest(convert_to(jsonb_build_object('edit',v_edit->'version','documents',v_docs,'data',v_data)::text,'UTF8'),'sha256'),'hex');
 return jsonb_build_object('editable',true,'sourceId',s.solicitud_id,'clientId',s.cliente_id,'sourceOtp',s.otp_id,'source',s.registration,'version',v_edit->'version','received',v_received,'revision',c.revision,'data',v_data,'documents',v_docs,'review',v_review,'base',v_base);
end $$;
revoke all on function pg_temp.nova_pending_edit_context(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function pg_temp.nova_pending_edit_context(uuid,uuid,uuid,uuid) to service_role;

create function pg_temp.nova_pending_edit_commit(p_id uuid,p_source uuid,p_client uuid,p_otp uuid,p_enlace uuid,p_base text,p_data jsonb,p_documents jsonb,p_results jsonb,p_subject text,p_quality_consent uuid,p_input_hash text) returns jsonb language plpgsql set search_path='' as $$
declare s pg_temp.kora_nova_sources;c pg_temp.nova_retail_cases;q pg_temp.nova_retail_photo_reviews;v_ctx jsonb;v_hash text;v_existing pg_temp.nova_pending_edits;v_changed boolean;v_hashes jsonb;v_docs jsonb;v_doc jsonb;v_before jsonb;v_review jsonb;v_revision integer;v_summary jsonb;v_received boolean;
begin
 -- Same customer lock and ordering as the authoritative decision writer.
 perform pg_advisory_xact_lock(hashtextextended('nova-retail-customer:'||p_client::text,0));
 perform pg_advisory_xact_lock(hashtextextended('kora-nova-source:'||p_source::text,0));
 select * into c from pg_temp.nova_retail_cases where source_id=p_source and cliente_id=p_client for update;
 v_received:=found;
 if p_input_hash !~ '^[a-f0-9]{64}$' then raise exception 'EDIT_INVALID_INPUT_HASH';end if;
 v_hash:=encode(extensions.digest(convert_to(jsonb_build_object('base',p_base,'data',p_data,'documents',p_documents,'results',p_results,'subject',p_subject)::text,'UTF8'),'sha256'),'hex');
 select * into v_existing from pg_temp.nova_pending_edits where id=p_id;
 if found then
  if v_existing.source_id is distinct from p_source or v_existing.cliente_id is distinct from p_client or v_existing.actor_otp is distinct from p_otp or v_existing.input_hash is distinct from p_input_hash or v_existing.payload_hash is distinct from v_hash then raise exception 'EDIT_IDEMPOTENCY_CONFLICT';end if;
  return jsonb_build_object('saved',true,'id',p_id,'duplicate',true);
 end if;
 v_ctx:=pg_temp.nova_pending_edit_context(p_source,p_client,p_otp,p_enlace);
 if v_ctx->>'editable' is distinct from 'true' then raise exception 'EDIT_CLOSED_OR_PENDING';end if;
 if v_ctx->>'base' is distinct from p_base then raise exception 'EDIT_CHANGED';end if;
 select * into strict s from pg_temp.kora_nova_sources where solicitud_id=p_source and cliente_id=p_client;
 perform pg_advisory_xact_lock(hashtextextended('nova-photo:'||s.otp_id::text,0));
 select * into q from pg_temp.nova_retail_photo_reviews where otp_id=s.otp_id for update;
 if q.lease_until>now() then raise exception 'EDIT_PHOTO_BUSY';end if;
 -- Refresh context after the photo lock, including races with automatic photo retry.
 v_ctx:=pg_temp.nova_pending_edit_context(p_source,p_client,p_otp,p_enlace);
 if v_ctx->>'base' is distinct from p_base then raise exception 'EDIT_CHANGED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or (select array_agg(k order by k) from jsonb_object_keys(p_data) k) is distinct from array['address','city','email','name','product']::text[]
 or jsonb_typeof(p_data->'name') is distinct from 'string' or length(btrim(p_data->>'name')) not between 3 and 200
 or exists(select 1 from jsonb_each(p_data) x where jsonb_typeof(x.value) not in ('string','null') or length(x.value#>>'{}')>500 or (x.value#>>'{}') ~ '[[:cntrl:]]') then raise exception 'EDIT_INVALID_DATA';end if;
 if jsonb_typeof(p_documents) is distinct from 'array' or jsonb_array_length(p_documents)<>3 then raise exception 'EDIT_INVALID_PHOTOS';end if;
 if (select count(distinct x->>'type')=3 and bool_and((x->>'type') in ('frente','reverso','selfie') and (x->>'hash') ~ '^[a-f0-9]{64}$' and (x->>'mime') in ('image/jpeg','image/png') and (x->>'bytes') ~ '^[0-9]{1,7}$') from jsonb_array_elements(p_documents) x) is not true then raise exception 'EDIT_INVALID_PHOTOS';end if;
 for v_doc in select value from jsonb_array_elements(p_documents) loop
  if not exists(select 1 from jsonb_array_elements(v_ctx->'documents') original where original=v_doc) and ((v_doc->>'bytes')::integer not between 1 and 4194304 or v_doc->>'path' is distinct from p_client::text||'/'||p_source::text||'/'||(v_doc->>'type')||'-'||(v_doc->>'hash')||(case v_doc->>'mime' when 'image/png' then '.png' else '.jpg' end)) then raise exception 'EDIT_INVALID_PHOTO_PATH';end if;
  if not exists(select 1 from pg_temp.storage_objects where bucket_id='cedulas' and name=v_doc->>'path') then raise exception 'EDIT_PHOTO_STORAGE_MISSING';end if;
 end loop;
 select jsonb_agg(x order by x->>'type'),jsonb_object_agg(x->>'type',x->'hash') into v_docs,v_hashes from jsonb_array_elements(p_documents) x;
 v_before:=v_ctx->'review';
 v_changed:=(v_ctx->'data'->>'name') is distinct from (p_data->>'name') or (v_ctx->'documents') is distinct from v_docs;
 if p_data=v_ctx->'data' and v_docs=v_ctx->'documents' then raise exception 'EDIT_NO_CHANGES';end if;
 if v_changed then
  if p_subject !~ '^[a-f0-9]{64}$' or p_quality_consent is null or jsonb_typeof(p_results) is distinct from 'object' or (select array_agg(k order by k) from jsonb_object_keys(p_results) k) is distinct from array['frente','reverso','selfie']::text[] then raise exception 'EDIT_REVIEW_REQUIRED';end if;
  if exists(select 1 from jsonb_each(p_results) x where x.value->>'status' is distinct from 'auto_approved' or x.value->'issues' is distinct from '[]'::jsonb) then raise exception 'EDIT_REVIEW_REQUIRED';end if;
  perform 1 from pg_temp.nova_photo_quality_consents where id=p_quality_consent and otp_id=s.otp_id and subject_hash=p_subject and photo_hashes=v_hashes and accepted_at>now()-interval '15 minutes';
  if not found then raise exception 'EDIT_REVIEW_CONSENT_REQUIRED';end if;
  v_review:=jsonb_build_object('subject',p_subject,'hashes',v_hashes,'results',p_results,'failures','{}'::jsonb);
 else
  v_review:=v_before;
 end if;
 insert into pg_temp.nova_pending_edits(id,source_id,cliente_id,actor_otp,base_snapshot,before_data,after_data,before_documents,after_documents,before_review,after_review,quality_consent_id,payload_hash,input_hash)
 values(p_id,p_source,p_client,p_otp,p_base,v_ctx->'data',p_data,v_ctx->'documents',v_docs,v_before,v_review,p_quality_consent,v_hash,p_input_hash);
 if v_changed then
  for v_doc in select value from jsonb_array_elements(v_docs) loop
   insert into pg_temp.documentos_solicitud(solicitud_id,cliente_id,tipo,storage_path,sha256,mime,tamano_bytes) values(p_source,p_client,v_doc->>'type',v_doc->>'path',v_doc->>'hash',v_doc->>'mime',(v_doc->>'bytes')::integer)
   on conflict(solicitud_id,tipo) do update set storage_path=excluded.storage_path,sha256=excluded.sha256,mime=excluded.mime,tamano_bytes=excluded.tamano_bytes;
  end loop;
  insert into pg_temp.nova_retail_photo_reviews(otp_id,subject_hash,hashes,results,failures) values(s.otp_id,p_subject,v_hashes,p_results,'{}'::jsonb)
   on conflict(otp_id) do update set subject_hash=excluded.subject_hash,hashes=excluded.hashes,results=excluded.results,failures=excluded.failures,lease_id=null,lease_until=null,pending_hashes=null,pending_subject=null,updated_at=now();
  insert into pg_temp.nova_retail_photo_events(otp_id,results,failures,hashes) values(s.otp_id,p_results,'{}'::jsonb,v_hashes);
 end if;
 if v_received then
 v_revision:=c.revision+1;
 v_summary:=c.summary||jsonb_build_object('name',p_data->'name','editVersion',p_id);
 update pg_temp.nova_retail_cases set state='waiting',decision=jsonb_build_object('state','waiting','canProcess',false,'requiresAndrea',false,'reasons',jsonb_build_array('customer_correction_pending')),summary=v_summary,revision=v_revision,manual_actor=null,valid_until=null,fingerprint=encode(extensions.digest(convert_to('customer-edit:'||p_id::text,'UTF8'),'sha256'),'hex'),updated_at=now() where source_id=p_source;
 insert into pg_temp.nova_retail_case_events(source_id,revision,actor_name,action,payload) values(p_source,v_revision,'Solicitante verificado','customer_correction',jsonb_build_object('editVersion',p_id,'photoChanged',v_changed));
 end if;
 return jsonb_build_object('saved',true,'id',p_id,'duplicate',false);
end $$;
revoke all on function pg_temp.nova_pending_edit_commit(uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb,text,uuid,text) from public,anon,authenticated;
grant execute on function pg_temp.nova_pending_edit_commit(uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb,text,uuid,text) to service_role;

-- A bounded receipt read prevents duplicate uploads/AI after a response is lost.
create function pg_temp.nova_pending_edit_receipt(p_id uuid,p_source uuid,p_client uuid,p_otp uuid,p_input_hash text) returns jsonb language plpgsql set search_path='' as $$
declare e pg_temp.nova_pending_edits;
begin
 select * into e from pg_temp.nova_pending_edits where id=p_id;
 if not found then return jsonb_build_object('saved',false);end if;
 if e.source_id is distinct from p_source or e.cliente_id is distinct from p_client or e.actor_otp is distinct from p_otp or e.input_hash is distinct from p_input_hash then raise exception 'EDIT_IDEMPOTENCY_CONFLICT';end if;
 if pg_temp.nova_retail_consent_current(p_source) is not true then raise exception 'EDIT_SCOPE_UNAVAILABLE';end if;
 return jsonb_build_object('saved',true,'id',p_id,'duplicate',true);
end $$;
revoke all on function pg_temp.nova_pending_edit_receipt(uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function pg_temp.nova_pending_edit_receipt(uuid,uuid,uuid,uuid,text) to service_role;

-- Only the document descriptor whitelist is normalized for immutable intake comparison.
create function pg_temp.nova_pending_snapshot_documents(p_snapshot jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_agg(jsonb_build_object('type',x->>'type','hash',x->>'sha256','path',x->>'path','mime',x->>'mime','bytes',x->'bytes') order by x->>'type') from jsonb_array_elements(p_snapshot->'documents') x
$$;
revoke all on function pg_temp.nova_pending_snapshot_documents(jsonb) from public,anon,authenticated;
grant execute on function pg_temp.nova_pending_snapshot_documents(jsonb) to service_role;

CREATE OR REPLACE FUNCTION pg_temp.nova_retail_save(p_source uuid, p_fingerprint text, p_decision jsonb, p_summary jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s pg_temp.kora_nova_sources; r pg_temp.nova_retail_cases; v_state text:=p_decision->>'state'; v_rejected timestamptz; v_revision integer; v_until timestamptz; v_previous_state text; v_consent_active boolean; v_old_summary jsonb; v_old_decision jsonb; v_old_revision integer; v_notice pg_temp.nova_retail_notifications; v_tasks jsonb; v_gains boolean:=false; v_andrea pg_temp.nova_retail_notifications; v_store pg_temp.nova_retail_notifications; v_forwarded jsonb:='[]'::jsonb;
begin
 if p_fingerprint !~ '^[a-f0-9]{64}$' or v_state not in ('authorized','rejected','review','waiting','correct') or octet_length(p_summary::text)>65536 then raise exception 'INVALID_DECISION';end if;
 select * into strict s from pg_temp.kora_nova_sources where solicitud_id=p_source;
 if (s.registration->>'p_origen_codigo' ~ '^(CK-0[1-9]|distritoys|club-seven|ALIADO-D7750CF7-6CBE-4F64-A2DC-D319941AAD3C|ALIADO-5D608D3F-BDE6-45FB-B736-F5040577C63B)$') is not true then raise exception 'OUT_OF_SCOPE';end if;
 v_consent_active:=pg_temp.nova_retail_consent_current(p_source);
 perform pg_advisory_xact_lock(hashtextextended('nova-retail-customer:'||s.cliente_id::text,0));
 select * into r from pg_temp.nova_retail_cases where source_id=p_source for update;
 if (p_summary->>'editVersion') is distinct from (pg_temp.nova_pending_edit_effective(p_source)->>'version') then raise exception 'EDIT_EVIDENCE_CHANGED';end if;
 if found and r.fingerprint=p_fingerprint and (r.valid_until is null or r.valid_until>now()) and (v_consent_active or r.decision->'reasons' ? 'consent_revoked') then return to_jsonb(r);end if;
 v_previous_state:=r.state;v_old_summary:=r.summary;v_old_decision:=r.decision;v_old_revision:=r.revision;
 v_revision:=coalesce(r.revision,0)+1;
 select max(rejected_at) into v_rejected from pg_temp.nova_retail_cases where cliente_id=s.cliente_id and rejected_at>now()-interval '15 days';
 if v_rejected is not null then
  v_state:='rejected';p_decision:=p_decision||jsonb_build_object('state','rejected','canProcess',false,'requiresAndrea',false,'reasons',jsonb_build_array('rejection_cooldown'),'overrideAllowed',false);
 elsif v_state='rejected' then v_rejected:=now();end if;
 if s.revoked_at is not null or v_consent_active is not true then
  v_state:='review';p_decision:=jsonb_build_object('state','review','canProcess',false,'requiresAndrea',true,'reasons',jsonb_build_array('consent_revoked'));
 end if;
 v_until:=case when v_state='authorized' then coalesce(r.renewed_at,s.submitted_at)+interval '15 days' else null end;
 if v_until<=now() then v_state:='review';p_decision:=p_decision||jsonb_build_object('state','review','canProcess',false,'requiresAndrea',true,'reasons',jsonb_build_array('renewal_required'));v_until:=null;end if;
 -- Only newly actionable evidence alerts; removing a reviewed item is not a new task.
 if v_state='review' and v_previous_state='review' and v_consent_active then
  select jsonb_object_agg(q.version,q.tasks) into v_tasks from (
   select i.version,coalesce((select jsonb_agg(distinct t.task order by t.task) from (
    select jsonb_build_object('kind','reason','value',x.value) task
    from jsonb_array_elements(case when jsonb_typeof(i.d->'reasons')='array' and jsonb_typeof(v_old_decision->'reasons')='array' then i.d->'reasons' else '[]'::jsonb end) x
    where jsonb_typeof(x.value)='string'
    union all
    select jsonb_build_object('kind','photo','type',x.value->>'type','status',x.value->>'status','hash',x.value->>'hash')
    from jsonb_array_elements(case when jsonb_typeof(i.s->'photos')='array' and jsonb_typeof(v_old_summary->'photos')='array' then i.s->'photos' else '[]'::jsonb end) x
    where x.value->>'type' in ('frente','reverso','selfie') and coalesce(x.value->>'status','') not in ('auto_approved','andrea_approved')
    union all
    select jsonb_build_object('kind','photo_issue','type',x.value->>'type','status',x.value->>'status','hash',x.value->>'hash','issue',z.value)
    from jsonb_array_elements(case when jsonb_typeof(i.s->'photos')='array' and jsonb_typeof(v_old_summary->'photos')='array' then i.s->'photos' else '[]'::jsonb end) x
    cross join lateral jsonb_array_elements(case when jsonb_typeof(x.value->'issues')='array' then x.value->'issues' else '[]'::jsonb end) z
    where x.value->>'type' in ('frente','reverso','selfie') and coalesce(x.value->>'status','') not in ('auto_approved','andrea_approved') and jsonb_typeof(z.value)='string'
    union all
    select jsonb_build_object('kind','reference','id',x.value->>'id','type',x.value->>'type','status',x.value->>'status','responded',x.value->'responded','knowsCustomer',x.value->'knowsCustomer','reportedRelationship',x.value->>'reportedRelationship')
    from jsonb_array_elements(case when jsonb_typeof(i.s->'references')='array' and jsonb_typeof(v_old_summary->'references')='array' then i.s->'references' else '[]'::jsonb end) x
    where x.value->>'type' in ('family','personal') and x.value->>'status' in ('review','replace')
    union all
    select jsonb_build_object('kind','platform','platform',x.value->>'platform','task',f.task)
    from jsonb_array_elements(case when jsonb_typeof(i.d->'platformVerification')='array' and jsonb_typeof(v_old_decision->'platformVerification')='array' then i.d->'platformVerification' else '[]'::jsonb end) x
    cross join lateral (values ('identity',x.value->'identityRequired'='true'::jsonb),('history',x.value->'historyRequired'='true'::jsonb)) f(task,required)
    where x.value->>'platform' in ('ALO','KREDIYA','PAYJOY') and f.required
   ) t),'[]'::jsonb) tasks from (values ('before',v_old_decision,v_old_summary),('after',p_decision,p_summary)) i(version,d,s)
  ) q;
  v_gains:=exists(select 1 from jsonb_array_elements(v_tasks->'after') x where not exists(select 1 from jsonb_array_elements(v_tasks->'before') old_task where old_task.value=x.value));
 end if;
 -- Lock the latest row per audience in a fixed audience order, without state filters.
 if v_state in ('review','authorized','rejected') and v_previous_state=v_state then
  for v_notice in select n.* from pg_temp.nova_retail_notifications n
   where n.source_id=p_source and n.id in (
    select distinct on(audience) id from pg_temp.nova_retail_notifications where source_id=p_source and audience in ('andrea','store') order by audience,revision desc
   ) order by n.audience for update of n loop
   if v_notice.audience='andrea' then v_andrea:=v_notice;else v_store:=v_notice;end if;
  end loop;
 end if;
 insert into pg_temp.nova_retail_cases(source_id,cliente_id,store_code,fingerprint,revision,state,decision,summary,rejected_at,valid_until)
 values(p_source,s.cliente_id,s.registration->>'p_origen_codigo',p_fingerprint,v_revision,v_state,p_decision,p_summary,v_rejected,v_until)
 on conflict(source_id) do update set fingerprint=excluded.fingerprint,revision=excluded.revision,state=excluded.state,decision=excluded.decision,summary=excluded.summary,rejected_at=excluded.rejected_at,valid_until=excluded.valid_until,manual_actor=null,manual_note=null,updated_at=now()
 returning * into r;
 if v_state in ('review','authorized','rejected') then
  if v_previous_state is distinct from v_state or v_gains then
   insert into pg_temp.nova_retail_notifications(source_id,revision,audience) values(p_source,r.revision,'andrea') on conflict do nothing;
  elsif v_andrea.revision=v_old_revision and (v_andrea.state='sending' or (v_andrea.state in ('queued','failed') and v_andrea.attempts<5)) then
   -- Forward the SAME transport event, retaining its lease, retry count and backoff.
   update pg_temp.nova_retail_notifications set revision=r.revision where id=v_andrea.id;
   v_forwarded:=v_forwarded||jsonb_build_array(jsonb_build_object('id',v_andrea.id,'audience','andrea','fromRevision',v_andrea.revision,'state',v_andrea.state));
  end if;
  if v_state<>'review' then
   if v_previous_state is distinct from v_state then
    insert into pg_temp.nova_retail_notifications(source_id,revision,audience) values(p_source,r.revision,'store') on conflict do nothing;
   elsif v_store.revision=v_old_revision and (v_store.state='sending' or (v_store.state in ('queued','failed') and v_store.attempts<5)) then
    update pg_temp.nova_retail_notifications set revision=r.revision where id=v_store.id;
    v_forwarded:=v_forwarded||jsonb_build_array(jsonb_build_object('id',v_store.id,'audience','store','fromRevision',v_store.revision,'state',v_store.state));
   end if;
  end if;
 end if;
 insert into pg_temp.nova_retail_case_events(source_id,revision,actor_name,action,payload) values(p_source,r.revision,'NOVA','automatic_validation',jsonb_build_object('decision',p_decision,'summary',p_summary)||case when jsonb_array_length(v_forwarded)>0 then jsonb_build_object('noticeForwarded',v_forwarded) else '{}'::jsonb end);
 return to_jsonb(r);
end $function$
;

CREATE OR REPLACE FUNCTION pg_temp.nova_retail_review(p_source uuid, p_revision integer, p_actor uuid, p_action text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare r pg_temp.nova_retail_cases; p pg_temp.perfiles; s pg_temp.kora_nova_sources;
begin
 select * into strict p from pg_temp.perfiles where id=p_actor and activo;
 if not exists(select 1 from pg_temp.nova_retail_reviewers where actor_id=p.id and can_review) then raise exception 'NOT_REVIEWER';end if;
 if p_action not in ('approve','reject') or length(btrim(coalesce(p_note,''))) not between 3 and 2000 then raise exception 'NOTE_REQUIRED';end if;
 if pg_temp.nova_retail_consent_current(p_source) is not true then raise exception 'CONSENT_REVOKED' using errcode='P0001';end if;
 perform pg_advisory_xact_lock(hashtextextended('nova-retail-customer:'||(select cliente_id from pg_temp.kora_nova_sources where solicitud_id=p_source)::text,0));
 select * into strict r from pg_temp.nova_retail_cases where source_id=p_source for update;
 select * into strict s from pg_temp.kora_nova_sources where solicitud_id=p_source;
 if r.revision<>p_revision then raise exception 'REVISION_CHANGED';end if;
 if r.state<>'review' or r.decision->'reasons' ?| array['zero_payments','rejection_cooldown','consent_revoked','renewal_required','delivery_requery_required'] or s.revoked_at is not null then raise exception 'REVIEW_NOT_ALLOWED';end if;
 if p_action='approve' and coalesce(r.decision->'reasons','[]'::jsonb) ?| array['zero_payments','more_than_two_overdue','overdue_with_less_than_four_paid'] then raise exception 'RESTRICTED_CONDITIONS';end if;
 if p_action='approve' and r.decision->'platformsReady' = 'false'::jsonb then raise exception 'THREE_PLATFORM_RESULTS_REQUIRED'; end if;
 if p_action='approve' and (jsonb_array_length(coalesce(r.summary->'references','[]'::jsonb))<>2 or exists(select 1 from jsonb_array_elements(r.summary->'references') x where (x->>'status' not in ('approved','review') or x->'responded' is distinct from 'true'::jsonb)) or jsonb_array_length(coalesce(r.summary->'photos','[]'::jsonb))<>3 or exists(select 1 from jsonb_array_elements(r.summary->'photos') x where x->>'status' not in ('auto_approved','manual_pending','andrea_approved'))) then raise exception 'CORRECTIONS_OR_REFERENCES_PENDING';end if;
 if exists(select 1 from pg_temp.nova_retail_cases where cliente_id=r.cliente_id and rejected_at>now()-interval '15 days') then raise exception 'REJECTION_COOLDOWN';end if;
 update pg_temp.nova_retail_cases set revision=revision+1,state=case when p_action='approve' then 'authorized' else 'rejected' end,decision=decision||jsonb_build_object('state',case when p_action='approve' then 'authorized' else 'rejected' end,'canProcess',p_action='approve','requiresAndrea',false),manual_actor=p.id,manual_note=btrim(p_note),valid_until=case when p_action='approve' then now()+interval '15 days' else null end,rejected_at=case when p_action='reject' then now() else null end,updated_at=now() where source_id=p_source returning * into r;
 insert into pg_temp.nova_retail_case_events(source_id,revision,actor_id,actor_name,action,payload) values(p_source,r.revision,p.id,p.nombre,'review_'||p_action,jsonb_build_object('note',btrim(p_note),'fingerprint',r.fingerprint));
 insert into pg_temp.nova_retail_notifications(source_id,revision,audience) values(p_source,r.revision,'andrea'),(p_source,r.revision,'store') on conflict do nothing;
 return to_jsonb(r);
end $function$
;

CREATE OR REPLACE FUNCTION pg_temp.nova_retail_confirm_delivery(p_source uuid, p_actor uuid, p_revision integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare r pg_temp.nova_retail_cases;p pg_temp.perfiles;
begin
 select * into strict p from pg_temp.perfiles where id=p_actor and activo;
 if pg_temp.nova_retail_consent_current(p_source) is not true then raise exception 'CONSENT_REVOKED' using errcode='P0001';end if;
 perform pg_advisory_xact_lock(hashtextextended('nova-retail-customer:'||(select cliente_id from pg_temp.kora_nova_sources where solicitud_id=p_source)::text,0));
 select * into strict r from pg_temp.nova_retail_cases where source_id=p_source for update;
 if not exists(select 1 from pg_temp.nova_retail_reviewers where actor_id=p_actor) and (p.rol<>'admin_tienda' or p.tienda_codigo<>r.store_code) then raise exception 'FORBIDDEN';end if;
 if r.state<>'authorized' or r.revision<>p_revision or (r.valid_until>now() and r.delivery_requested and r.query_requested_at>now()-interval '15 minutes' and r.summary->'queriesMadeForDelivery'='true'::jsonb) is not true then raise exception 'FRESH_VALIDATION_REQUIRED';end if;
 if exists(select 1 from pg_temp.nova_retail_cases where cliente_id=r.cliente_id and rejected_at>now()-interval '15 days') then raise exception 'REJECTED';end if;
 update pg_temp.nova_retail_cases set delivered_at=now(),revision=revision+1,updated_at=now() where source_id=p_source returning * into r;
 insert into pg_temp.nova_retail_case_events(source_id,revision,actor_id,actor_name,action,payload) values(p_source,r.revision,p.id,p.nombre,'delivery_confirmed',jsonb_build_object('fingerprint',r.fingerprint));return true;
end $function$
;

CREATE OR REPLACE FUNCTION pg_temp.nova_retail_request_queries(p_source uuid, p_actor uuid, p_delivery boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare r pg_temp.nova_retail_cases;p pg_temp.perfiles;
begin
 select * into strict p from pg_temp.perfiles where id=p_actor and activo;
 if pg_temp.nova_retail_consent_current(p_source) is not true then raise exception 'CONSENT_REVOKED' using errcode='P0001';end if;
 perform pg_advisory_xact_lock(hashtextextended('nova-retail-customer:'||(select cliente_id from pg_temp.kora_nova_sources where solicitud_id=p_source)::text,0));
 select * into strict r from pg_temp.nova_retail_cases where source_id=p_source for update;
 if not exists(select 1 from pg_temp.nova_retail_reviewers where actor_id=p_actor) and (p.rol<>'admin_tienda' or p.tienda_codigo<>r.store_code) then raise exception 'FORBIDDEN';end if;
 if r.delivered_at is not null or r.rejected_at>now()-interval '15 days' then raise exception 'CANNOT_RENEW';end if;
 update pg_temp.nova_retail_cases set query_request_id=gen_random_uuid(),query_requested_at=now(),delivery_requested=p_delivery,renewed_at=case when valid_until<=now() or valid_until is null then now() else renewed_at end,state='waiting',decision=jsonb_build_object('state','waiting','canProcess',false,'requiresAndrea',false,'reasons',jsonb_build_array('platform_queries_in_progress')),valid_until=null,manual_actor=null,manual_note=null,revision=revision+1,updated_at=now() where source_id=p_source returning * into r;
 insert into pg_temp.nova_retail_case_events(source_id,revision,actor_id,actor_name,action,payload) values(p_source,r.revision,p.id,p.nombre,case when p_delivery then 'delivery_queries_requested' else 'renewal_requested' end,jsonb_build_object('query_request_id',r.query_request_id));
 return to_jsonb(r);
end $function$
;

CREATE OR REPLACE FUNCTION pg_temp.kora_nova_finalize(p_solicitud_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare e pg_temp.kora_nova_outbox; snap jsonb; ready timestamptz;
begin
  if not exists(select 1 from pg_temp.kora_nova_sources where solicitud_id=p_solicitud_id) then
    return jsonb_build_object('queued',false,'reason','legacy_registration');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('kora-nova-source:'||p_solicitud_id::text,0));
  select * into e from pg_temp.kora_nova_outbox where solicitud_id=p_solicitud_id for update;
  ready:=coalesce((e.snapshot->>'ready_at')::timestamptz,now());
  snap:=pg_temp.kora_nova_snapshot(p_solicitud_id,ready);
  if snap is null then return jsonb_build_object('queued',false,'reason','source_incomplete_or_unavailable');end if;
  -- Existing dispatch keeps its immutable snapshot. Normalize only audited document pointers.
  -- With no existing outbox, corrected evidence enters the first and only initial dispatch.
  if e.solicitud_id is not null and snap is distinct from e.snapshot
   and pg_temp.nova_retail_consent_current(p_solicitud_id) is true
   and pg_temp.nova_pending_snapshot_documents(snap)=(select after_documents from pg_temp.nova_pending_edits where source_id=p_solicitud_id order by seq desc limit 1)
   and exists(select 1 from pg_temp.nova_pending_edits a where a.source_id=p_solicitud_id and pg_temp.nova_pending_snapshot_documents(e.snapshot) in (a.before_documents,a.after_documents))
  then snap:=jsonb_set(snap,'{documents}',e.snapshot->'documents');end if;
  if e.solicitud_id is not null then
    if snap is distinct from e.snapshot then return jsonb_build_object('queued',false,'reason','source_changed');end if;
    return jsonb_build_object('queued',true,'state',e.state);
  end if;
  insert into pg_temp.kora_nova_outbox(solicitud_id,snapshot,snapshot_hash) values(p_solicitud_id,snap,encode(sha256(convert_to(snap::text,'UTF8')),'hex'));
  return jsonb_build_object('queued',true,'state','pending');
end;$function$
;

create function pg_temp.check_it(n text,v boolean) returns void language plpgsql as $$begin if v is not true then raise exception 'FIXTURE FAILED: %',n;end if;insert into pg_temp.fixture_receipt values(n,true);end $$;
create function pg_temp.expected_error(n text,command text,wanted text) returns void language plpgsql as $$begin
 begin execute command;exception when others then if sqlerrm=wanted or sqlerrm like wanted||'%' then insert into pg_temp.fixture_receipt values(n,true);return;else raise exception 'FIXTURE WRONG ERROR %: %',n,sqlerrm;end if;end;
 raise exception 'FIXTURE MISSING ERROR %',n;
end $$;
insert into pg_temp.clientes(id,cedula,nombre_completo,celular) values
 ('00000000-0000-4000-8000-000000000002','10000001','CLIENTE PRUEBA','3000000001'),('00000000-0000-4000-8000-000000000012','10000002','OTRO FICTICIO','3000000002');
insert into pg_temp.enlaces_registro(id,token_hash,token_sufijo,origen_codigo) values('00000000-0000-4000-8000-000000000004',repeat('a',64),'ABCD','CK-01');
insert into pg_temp.otp_codigos(id,cedula,celular,codigo,codigo_hash,enlace_registro_id,verificado,envio_aceptado_at,expira_at,created_at) values
 ('00000000-0000-4000-8000-000000000003','10000001','3000000001','HASHED',repeat('A',43),'00000000-0000-4000-8000-000000000004',true,now(),now()+interval '5 minutes',now()),
 ('00000000-0000-4000-8000-000000000009','10000001','3000000001','HASHED',repeat('B',43),'00000000-0000-4000-8000-000000000004',true,now()-interval '2 hours',now()-interval '1 hour',now()-interval '2 hours'),
 ('00000000-0000-4000-8000-000000000019','10000002','3000000002','HASHED',repeat('D',43),'00000000-0000-4000-8000-000000000004',true,now()-interval '2 hours',now()-interval '1 hour',now()-interval '2 hours'),
 ('00000000-0000-4000-8000-000000000013','10000002','3000000002','HASHED',repeat('C',43),'00000000-0000-4000-8000-000000000004',true,now(),now()+interval '5 minutes',now());
insert into pg_temp.kora_nova_sources(solicitud_id,cliente_id,otp_id,input_hash,registration,consent)
 select x.source_id,x.client_id,(case when x.dni='10000001' then '00000000-0000-4000-8000-000000000009'::uuid else '00000000-0000-4000-8000-000000000019'::uuid end),repeat('a',64),jsonb_build_object('p_cedula',x.dni,'p_celular',x.phone,'p_origen_codigo','CK-01','p_nombre_completo','CLIENTE PRUEBA','p_email',null,'p_ciudad','Ciudad','p_direccion','Calle','p_producto_interes','Equipo'),'{"granted":true,"revoked":false}'
 from (values ('00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-4000-8000-000000000002'::uuid,'10000001','3000000001'),('00000000-0000-4000-8000-000000000011'::uuid,'00000000-0000-4000-8000-000000000012'::uuid,'10000002','3000000002')) x(source_id,client_id,dni,phone);
insert into pg_temp.documentos_solicitud(solicitud_id,cliente_id,tipo,sha256,storage_path,mime,tamano_bytes)
 select s.solicitud_id,s.cliente_id,t.type,repeat(t.h,64),s.cliente_id||'/'||s.solicitud_id||'/'||t.type||'-'||repeat(t.h,64)||'.jpg','image/jpeg',123 from pg_temp.kora_nova_sources s cross join(values('frente','1'),('reverso','2'),('selfie','3'))t(type,h);
insert into pg_temp.storage_objects select 'cedulas',storage_path from pg_temp.documentos_solicitud;
insert into pg_temp.storage_objects values('cedulas','00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000001/frente-'||repeat('4',64)||'.jpg');
insert into pg_temp.nova_retail_photo_reviews(otp_id,subject_hash,hashes,results,failures) values('00000000-0000-4000-8000-000000000009',repeat('b',64),jsonb_build_object('frente',repeat('1',64),'reverso',repeat('2',64),'selfie',repeat('3',64)),
 '{"frente":{"status":"needs_correction","issues":["name_mismatch"]},"reverso":{"status":"auto_approved","issues":[]},"selfie":{"status":"auto_approved","issues":[]}}','{"frente":2}');
insert into pg_temp.nova_retail_photo_reviews(otp_id,subject_hash,hashes,results,failures) select '00000000-0000-4000-8000-000000000019',subject_hash,hashes,results,failures from pg_temp.nova_retail_photo_reviews where otp_id='00000000-0000-4000-8000-000000000009';
insert into pg_temp.nova_retail_cases(source_id,cliente_id,store_code,fingerprint,state,decision,summary) values('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','CK-01',repeat('a',64),'correct','{"state":"correct","canProcess":false,"reasons":["photo_correction"]}','{"name":"CLIENTE PRUEBA","references":[{"type":"family","status":"approved"},{"type":"personal","status":"approved"}],"platforms":[{"platform":"ALO","validated":true},{"platform":"KREDIYA","validated":true},{"platform":"PAYJOY","validated":true}]}');
grant execute on function pg_temp.check_it(text,boolean),pg_temp.expected_error(text,text,text) to service_role;
insert into pg_temp.perfiles(id,nombre,rol,tienda_codigo) values('00000000-0000-4000-8000-000000000005','ASESOR FICTICIO','admin_tienda','CK-01');
insert into pg_temp.nova_retail_reviewers(actor_id,can_review) values('00000000-0000-4000-8000-000000000005',true);
-- Fixture table privileges only; no production grants are modified.
grant select,insert,update on pg_temp.clientes to service_role;
grant select,insert,update on pg_temp.kora_nova_sources to service_role;
grant select,insert,update on pg_temp.otp_codigos to service_role;
grant select,insert,update on pg_temp.enlaces_registro to service_role;
grant select,insert,update on pg_temp.nova_retail_cases to service_role;
grant select,insert,update on pg_temp.documentos_solicitud to service_role;
grant select,insert,update on pg_temp.nova_retail_photo_reviews to service_role;
grant select,insert,update on pg_temp.nova_photo_quality_consents to service_role;
grant select,insert,update on pg_temp.nova_retail_photo_events to service_role;
grant select,insert,update on pg_temp.nova_retail_case_events to service_role;
grant select,insert,update on pg_temp.nova_retail_notifications to service_role;
grant select,insert,update on pg_temp.nova_retail_reviewers to service_role;
grant select,insert,update on pg_temp.kora_nova_outbox to service_role;
grant select,insert,update on pg_temp.perfiles to service_role;
grant select,insert,update on pg_temp.storage_objects to service_role;
grant select,insert,update on pg_temp.fixture_snapshots to service_role;
grant select,insert,update on pg_temp.fixture_receipt to service_role;

do $roles$ declare x record;begin
 execute format('grant usage on schema %I to service_role',(select nspname from pg_namespace where oid=pg_my_temp_schema()));
 execute format('grant execute on all functions in schema %I to service_role',(select nspname from pg_namespace where oid=pg_my_temp_schema()));
 for x in select relname from pg_class where relnamespace=pg_my_temp_schema() and relkind='S' loop execute format('grant usage,select on sequence pg_temp.%I to service_role',x.relname);end loop;
end $roles$;
-- All IDs, contacts, names and descriptors in this transaction are fictional.
create temp table fixture_original as select (select jsonb_agg(to_jsonb(s)) from pg_temp.kora_nova_sources s) sources;
set local role service_role;
select pg_temp.check_it('invoker table has RLS', (select relrowsecurity from pg_class where oid='pg_temp.nova_pending_edits'::regclass));
select pg_temp.check_it('anon and authenticated cannot call editing',not has_function_privilege('anon','pg_temp.nova_pending_edit_context(uuid,uuid,uuid,uuid)','EXECUTE') and not has_function_privilege('authenticated','pg_temp.nova_pending_edit_commit(uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb,text,uuid,text)','EXECUTE'));
select pg_temp.check_it('service role cannot mutate audit',not has_table_privilege('service_role','pg_temp.nova_pending_edits','UPDATE') and not has_table_privilege('service_role','pg_temp.nova_pending_edits','DELETE'));
select pg_temp.check_it('new context is same source',pg_temp.nova_pending_edit_context('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004')->>'editable'='true');
select pg_temp.expected_error('expired original OTP denied',$cmd$select pg_temp.nova_pending_edit_context('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000004')$cmd$,'EDIT_VERIFICATION_REQUIRED');
select pg_temp.expected_error('cross customer OTP denied',$cmd$select pg_temp.nova_pending_edit_context('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000004')$cmd$,'EDIT_VERIFICATION_REQUIRED');
select pg_temp.expected_error('wrong client denied',$cmd$select pg_temp.nova_pending_edit_context('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004')$cmd$,'EDIT_SCOPE_UNAVAILABLE');
reset role;
create temp table fixture_edit_args as select
 '00000000-0000-4000-8000-000000000006'::uuid edit_id,ctx,
 (ctx->'data')||'{"name":"CLIENTE CORREGIDO"}'::jsonb data,
 ctx->'documents' docs,
 '{"frente":{"status":"auto_approved","issues":[]},"reverso":{"status":"auto_approved","issues":[]},"selfie":{"status":"auto_approved","issues":[]}}'::jsonb results
 from (select pg_temp.nova_pending_edit_context('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004') ctx) q;
grant select,update on pg_temp.fixture_edit_args to service_role;
insert into pg_temp.nova_photo_quality_consents(id,otp_id,enlace_id,subject_hash,text_version,consent_text,provider,model,photo_hashes)
 select '00000000-0000-4000-8000-000000000007','00000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000004',repeat('c',64),'nova-photo-quality-v3','Autorización ficticia para prueba de calidad','Cloudflare Workers AI','test-model',ctx->'review'->'hashes' from pg_temp.fixture_edit_args;
-- A helper calls the exact RPC body, with test data from this transaction only.
create function pg_temp.apply_fixture_edit() returns jsonb language sql as $$
 select pg_temp.nova_pending_edit_commit(edit_id,'00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004',ctx->>'base',data,docs,results,repeat('c',64),'00000000-0000-4000-8000-000000000007',repeat('d',64)) from pg_temp.fixture_edit_args
$$;
grant execute on function pg_temp.apply_fixture_edit() to service_role;
set local role service_role;
select pg_temp.check_it('name edit saved',pg_temp.apply_fixture_edit()->>'saved'='true');
select pg_temp.check_it('same id retry idempotent',pg_temp.apply_fixture_edit()->>'duplicate'='true' and (select count(*) from pg_temp.nova_pending_edits)=1);
select pg_temp.check_it('effective new name persisted',pg_temp.nova_pending_edit_effective('00000000-0000-4000-8000-000000000001')->'data'->>'name'='CLIENTE CORREGIDO');
select pg_temp.check_it('source OTP quality updated atomically',(select results->'frente'->>'status'='auto_approved' and failures='{}'::jsonb and subject_hash=repeat('c',64) from pg_temp.nova_retail_photo_reviews where otp_id='00000000-0000-4000-8000-000000000009'));
select pg_temp.check_it('new verified OTP not used as review row',not exists(select 1 from pg_temp.nova_retail_photo_reviews where otp_id='00000000-0000-4000-8000-000000000003'));
select pg_temp.check_it('edit history retains old failures',(select before_review->'failures'->>'frente'='2' from pg_temp.nova_pending_edits limit 1));
select pg_temp.check_it('case invalidated pending, not auto-approved',(select state='waiting' and decision->>'canProcess'='false' and summary->>'editVersion'='00000000-0000-4000-8000-000000000006' from pg_temp.nova_retail_cases where source_id='00000000-0000-4000-8000-000000000001'));
select pg_temp.expected_error('stale reconciliation cannot overwrite edit',$cmd$select pg_temp.nova_retail_save('00000000-0000-4000-8000-000000000001',repeat('f',64),'{"state":"authorized","canProcess":true}','{}')$cmd$,'EDIT_EVIDENCE_CHANGED');
select pg_temp.expected_error('old manual review cannot approve',$cmd$select pg_temp.nova_retail_review('00000000-0000-4000-8000-000000000001',1,'00000000-0000-4000-8000-000000000005','approve','Fixture approval')$cmd$,'REVISION_CHANGED');
reset role;
-- Photo replacement, keeping unselected hashes and historical pointers.
update pg_temp.fixture_edit_args set edit_id='00000000-0000-4000-8000-000000000016',ctx=pg_temp.nova_pending_edit_context('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004');
update pg_temp.fixture_edit_args set data=ctx->'data',docs=(select jsonb_agg(case when x->>'type'='frente' then x||jsonb_build_object('hash',repeat('4',64),'path','00000000-0000-4000-8000-000000000002/00000000-0000-4000-8000-000000000001/frente-'||repeat('4',64)||'.jpg') else x end order by x->>'type') from jsonb_array_elements(ctx->'documents') x);
update pg_temp.nova_photo_quality_consents set photo_hashes=jsonb_build_object('frente',repeat('4',64),'reverso',repeat('2',64),'selfie',repeat('3',64)) where id='00000000-0000-4000-8000-000000000007';
set local role service_role;
select pg_temp.apply_fixture_edit();
select pg_temp.check_it('selected photo pointer replaced',(select sha256=repeat('4',64) from pg_temp.documentos_solicitud where solicitud_id='00000000-0000-4000-8000-000000000001' and tipo='frente'));
select pg_temp.check_it('unselected photos retained',(select count(*)=2 from pg_temp.documentos_solicitud where solicitud_id='00000000-0000-4000-8000-000000000001' and ((tipo='reverso' and sha256=repeat('2',64)) or (tipo='selfie' and sha256=repeat('3',64)))));
select pg_temp.check_it('old pointer retained in immutable history',exists(select 1 from pg_temp.nova_pending_edits e cross join jsonb_array_elements(e.before_documents)d where e.id='00000000-0000-4000-8000-000000000016' and d->>'type'='frente' and d->>'hash'=repeat('1',64)));
reset role;
select pg_temp.expected_error('audit immutable even to owner',$cmd$update pg_temp.nova_pending_edits set after_data='{}'$cmd$,'EDIT_EVIDENCE_IMMUTABLE');
-- Finalize preserves only legitimate audited document differences, never an unrelated change.
insert into pg_temp.fixture_snapshots select '00000000-0000-4000-8000-000000000001',jsonb_build_object('ready_at',now(),'customer',jsonb_build_object('phone','3000000001'),'documents',jsonb_agg(jsonb_build_object('type',d->>'type','sha256',d->>'hash','path',d->>'path','mime',d->>'mime','bytes',d->'bytes') order by d->>'type')) from pg_temp.nova_pending_edits e cross join jsonb_array_elements(e.after_documents)d where e.id='00000000-0000-4000-8000-000000000016';
insert into pg_temp.kora_nova_outbox(solicitud_id,snapshot,snapshot_hash)
 select source_id,jsonb_set(snapshot,'{documents}',(select jsonb_agg(jsonb_build_object('type',d->>'type','sha256',d->>'hash','path',d->>'path','mime',d->>'mime','bytes',d->'bytes') order by d->>'type') from pg_temp.nova_pending_edits e cross join jsonb_array_elements(e.before_documents)d where e.id='00000000-0000-4000-8000-000000000006')),repeat('e',64) from pg_temp.fixture_snapshots;
select pg_temp.check_it('audited doc change keeps original outbox',pg_temp.kora_nova_finalize('00000000-0000-4000-8000-000000000001')->>'queued'='true' and (select pg_temp.nova_pending_snapshot_documents(snapshot)->0->>'hash'=repeat('1',64) from pg_temp.kora_nova_outbox where solicitud_id='00000000-0000-4000-8000-000000000001'));
update pg_temp.fixture_snapshots set snapshot=jsonb_set(snapshot,'{customer,phone}','"3999999999"');
select pg_temp.check_it('nonwhitelisted snapshot change still blocked',pg_temp.kora_nova_finalize('00000000-0000-4000-8000-000000000001')->>'reason'='source_changed');
update pg_temp.fixture_snapshots set snapshot=jsonb_set(snapshot,'{customer,phone}','"3000000001"');
update pg_temp.fixture_snapshots set snapshot=jsonb_set(snapshot,'{documents,0,sha256}',to_jsonb(repeat('5',64)));
select pg_temp.check_it('unaudited photo change still blocked',pg_temp.kora_nova_finalize('00000000-0000-4000-8000-000000000001')->>'reason'='source_changed');
-- Ever-terminal requests cannot become editable by entering delivery requery waiting state.
insert into pg_temp.nova_retail_case_events(source_id,revision,actor_name,action,payload) values('00000000-0000-4000-8000-000000000001',99,'Fixture','automatic_validation','{"decision":{"state":"authorized"}}');
update pg_temp.nova_retail_cases set state='authorized',valid_until=now()+interval '1 day' where source_id='00000000-0000-4000-8000-000000000001';
select pg_temp.nova_retail_request_queries('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000005',true);
select pg_temp.check_it('authorized then delivery query waiting stays closed',pg_temp.nova_pending_edit_context('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004')->>'reason'='EDIT_CLOSED');
-- A pre-intake edit also prevents stale first case creation.
update pg_temp.documentos_solicitud set storage_path=cliente_id||'/'||solicitud_id||'/'||tipo||'-legacy-photo.jpg' where solicitud_id='00000000-0000-4000-8000-000000000011';
insert into pg_temp.storage_objects select 'cedulas',storage_path from pg_temp.documentos_solicitud where solicitud_id='00000000-0000-4000-8000-000000000011';
do $pre$ declare x jsonb;r jsonb;begin
 x:=pg_temp.nova_pending_edit_context('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000004');
 r:=pg_temp.nova_pending_edit_commit('00000000-0000-4000-8000-000000000026','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000013','00000000-0000-4000-8000-000000000004',x->>'base',(x->'data')||'{"city":"Ciudad corregida"}',x->'documents',x->'review'->'results',x->'review'->>'subject',null,repeat('a',64));
 perform pg_temp.check_it('pre-intake edit persisted without creating decision',r->>'saved'='true' and not exists(select 1 from pg_temp.nova_retail_cases where source_id='00000000-0000-4000-8000-000000000011'));
end $pre$;
select pg_temp.check_it('data-only edit keeps legacy non-content-addressed paths',(select bool_and(storage_path like '%-legacy-photo.jpg') from pg_temp.documentos_solicitud where solicitud_id='00000000-0000-4000-8000-000000000011'));
select pg_temp.expected_error('stale first case creation rejected',$cmd$select pg_temp.nova_retail_save('00000000-0000-4000-8000-000000000011',repeat('f',64),'{"state":"authorized","canProcess":true}','{}')$cmd$,'EDIT_EVIDENCE_CHANGED');
select pg_temp.check_it('original source evidence unchanged',(select sources=(select jsonb_agg(to_jsonb(s)) from pg_temp.kora_nova_sources s) from pg_temp.fixture_original));

select jsonb_build_object('status','PASS','tests',(select count(*) from pg_temp.fixture_receipt),'checks',(select jsonb_agg(check_name order by check_name) from pg_temp.fixture_receipt));
rollback;
