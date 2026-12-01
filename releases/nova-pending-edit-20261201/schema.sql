-- Additive, private correction evidence. Original signed source/outbox and old objects are retained.
create table kora_private.nova_pending_edits (
 id uuid primary key,
 seq bigint generated always as identity unique,
 source_id uuid not null references public.kora_nova_sources(solicitud_id),
 cliente_id uuid not null references public.clientes(id),
 actor_otp uuid not null references public.otp_codigos(id),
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
create index nova_pending_edits_source_idx on kora_private.nova_pending_edits(source_id,seq desc);
alter table kora_private.nova_pending_edits enable row level security;
revoke all on kora_private.nova_pending_edits from public,anon,authenticated,service_role;
grant select,insert on kora_private.nova_pending_edits to service_role;
revoke all on sequence kora_private.nova_pending_edits_seq_seq from public,anon,authenticated,service_role;
grant usage,select on sequence kora_private.nova_pending_edits_seq_seq to service_role;
create function kora_private.nova_pending_edits_immutable() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'EDIT_EVIDENCE_IMMUTABLE';end $$;
revoke all on function kora_private.nova_pending_edits_immutable() from public,anon,authenticated,service_role;
create trigger immutable_nova_pending_edits before update or delete on kora_private.nova_pending_edits for each row execute function kora_private.nova_pending_edits_immutable();

-- Internal effective registration projection. Never exposed to browser roles.
create function public.nova_pending_edit_effective(p_source uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce((select jsonb_build_object('version',e.id,'data',e.after_data) from kora_private.nova_pending_edits e where e.source_id=p_source order by e.seq desc limit 1),'{"version":null}'::jsonb)
$$;
revoke all on function public.nova_pending_edit_effective(uuid) from public,anon,authenticated;
grant execute on function public.nova_pending_edit_effective(uuid) to service_role;

create function public.nova_pending_edit_context(p_source uuid,p_client uuid,p_otp uuid,p_enlace uuid) returns jsonb language plpgsql set search_path='' as $$
declare s public.kora_nova_sources;c public.nova_retail_cases;q public.nova_retail_photo_reviews;v_data jsonb;v_edit jsonb;v_docs jsonb;v_review jsonb;v_base text;v_received boolean;
begin
 select * into s from public.kora_nova_sources where solicitud_id=p_source and cliente_id=p_client;
 if not found or s.revoked_at is not null or public.nova_retail_consent_current(p_source) is not true then raise exception 'EDIT_SCOPE_UNAVAILABLE';end if;
 perform 1 from public.otp_codigos o join public.enlaces_registro l on l.id=o.enlace_registro_id
 where o.id=p_otp and l.id=p_enlace and o.verificado and o.envio_aceptado_at is not null and o.envio_fallido_at is null
 and o.created_at>now()-interval '30 minutes' and o.created_at<=now() and l.activo and l.revoked_at is null
 and o.cedula=s.registration->>'p_cedula' and o.celular=s.registration->>'p_celular' and l.origen_codigo=s.registration->>'p_origen_codigo';
 if not found then raise exception 'EDIT_VERIFICATION_REQUIRED';end if;
 select * into c from public.nova_retail_cases where source_id=p_source and cliente_id=p_client;
 v_received:=found;
 if c.state in ('authorized','rejected') or c.delivered_at is not null or exists(select 1 from public.nova_retail_case_events e where e.source_id=p_source and (e.action in ('review_approve','review_reject','delivery_confirmed') or (e.action='automatic_validation' and e.payload->'decision'->>'state' in ('authorized','rejected')))) then return jsonb_build_object('editable',false,'reason','EDIT_CLOSED','state',c.state);end if;
 v_edit:=public.nova_pending_edit_effective(p_source);
 v_data:=coalesce(v_edit->'data',jsonb_build_object('name',s.registration->>'p_nombre_completo','email',s.registration->>'p_email','city',s.registration->>'p_ciudad','address',s.registration->>'p_direccion','product',s.registration->>'p_producto_interes'));
 select coalesce(jsonb_agg(jsonb_build_object('type',d.tipo,'hash',d.sha256,'path',d.storage_path,'mime',d.mime,'bytes',d.tamano_bytes) order by d.tipo),'[]'::jsonb) into v_docs from public.documentos_solicitud d where d.solicitud_id=p_source and d.cliente_id=p_client;
 select * into q from public.nova_retail_photo_reviews where otp_id=s.otp_id;
 v_review:=jsonb_build_object('subject',q.subject_hash,'hashes',coalesce(q.hashes,'{}'::jsonb),'results',coalesce(q.results,'{}'::jsonb),'failures',coalesce(q.failures,'{}'::jsonb));
 v_base:=encode(extensions.digest(convert_to(jsonb_build_object('edit',v_edit->'version','documents',v_docs,'data',v_data)::text,'UTF8'),'sha256'),'hex');
 return jsonb_build_object('editable',true,'sourceId',s.solicitud_id,'clientId',s.cliente_id,'sourceOtp',s.otp_id,'source',s.registration,'version',v_edit->'version','received',v_received,'revision',c.revision,'data',v_data,'documents',v_docs,'review',v_review,'base',v_base);
end $$;
revoke all on function public.nova_pending_edit_context(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.nova_pending_edit_context(uuid,uuid,uuid,uuid) to service_role;

create function public.nova_pending_edit_commit(p_id uuid,p_source uuid,p_client uuid,p_otp uuid,p_enlace uuid,p_base text,p_data jsonb,p_documents jsonb,p_results jsonb,p_subject text,p_quality_consent uuid,p_input_hash text) returns jsonb language plpgsql set search_path='' as $$
declare s public.kora_nova_sources;c public.nova_retail_cases;q public.nova_retail_photo_reviews;v_ctx jsonb;v_hash text;v_existing kora_private.nova_pending_edits;v_changed boolean;v_hashes jsonb;v_docs jsonb;v_doc jsonb;v_before jsonb;v_review jsonb;v_revision integer;v_summary jsonb;v_received boolean;
begin
 -- Same customer lock and ordering as the authoritative decision writer.
 perform pg_advisory_xact_lock(hashtextextended('nova-retail-customer:'||p_client::text,0));
 perform pg_advisory_xact_lock(hashtextextended('kora-nova-source:'||p_source::text,0));
 select * into c from public.nova_retail_cases where source_id=p_source and cliente_id=p_client for update;
 v_received:=found;
 if p_input_hash !~ '^[a-f0-9]{64}$' then raise exception 'EDIT_INVALID_INPUT_HASH';end if;
 v_hash:=encode(extensions.digest(convert_to(jsonb_build_object('base',p_base,'data',p_data,'documents',p_documents,'results',p_results,'subject',p_subject)::text,'UTF8'),'sha256'),'hex');
 select * into v_existing from kora_private.nova_pending_edits where id=p_id;
 if found then
  if v_existing.source_id is distinct from p_source or v_existing.cliente_id is distinct from p_client or v_existing.actor_otp is distinct from p_otp or v_existing.input_hash is distinct from p_input_hash or v_existing.payload_hash is distinct from v_hash then raise exception 'EDIT_IDEMPOTENCY_CONFLICT';end if;
  return jsonb_build_object('saved',true,'id',p_id,'duplicate',true);
 end if;
 v_ctx:=public.nova_pending_edit_context(p_source,p_client,p_otp,p_enlace);
 if v_ctx->>'editable' is distinct from 'true' then raise exception 'EDIT_CLOSED_OR_PENDING';end if;
 if v_ctx->>'base' is distinct from p_base then raise exception 'EDIT_CHANGED';end if;
 select * into strict s from public.kora_nova_sources where solicitud_id=p_source and cliente_id=p_client;
 perform pg_advisory_xact_lock(hashtextextended('nova-photo:'||s.otp_id::text,0));
 select * into q from public.nova_retail_photo_reviews where otp_id=s.otp_id for update;
 if q.lease_until>now() then raise exception 'EDIT_PHOTO_BUSY';end if;
 -- Refresh context after the photo lock, including races with automatic photo retry.
 v_ctx:=public.nova_pending_edit_context(p_source,p_client,p_otp,p_enlace);
 if v_ctx->>'base' is distinct from p_base then raise exception 'EDIT_CHANGED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or (select array_agg(k order by k) from jsonb_object_keys(p_data) k) is distinct from array['address','city','email','name','product']::text[]
 or jsonb_typeof(p_data->'name') is distinct from 'string' or length(btrim(p_data->>'name')) not between 3 and 200
 or exists(select 1 from jsonb_each(p_data) x where jsonb_typeof(x.value) not in ('string','null') or length(x.value#>>'{}')>500 or (x.value#>>'{}') ~ '[[:cntrl:]]') then raise exception 'EDIT_INVALID_DATA';end if;
 if jsonb_typeof(p_documents) is distinct from 'array' or jsonb_array_length(p_documents)<>3 then raise exception 'EDIT_INVALID_PHOTOS';end if;
 if (select count(distinct x->>'type')=3 and bool_and((x->>'type') in ('frente','reverso','selfie') and (x->>'hash') ~ '^[a-f0-9]{64}$' and (x->>'mime') in ('image/jpeg','image/png') and (x->>'bytes') ~ '^[0-9]{1,7}$') from jsonb_array_elements(p_documents) x) is not true then raise exception 'EDIT_INVALID_PHOTOS';end if;
 for v_doc in select value from jsonb_array_elements(p_documents) loop
  if not exists(select 1 from jsonb_array_elements(v_ctx->'documents') original where original=v_doc) and ((v_doc->>'bytes')::integer not between 1 and 4194304 or v_doc->>'path' is distinct from p_client::text||'/'||p_source::text||'/'||(v_doc->>'type')||'-'||(v_doc->>'hash')||(case v_doc->>'mime' when 'image/png' then '.png' else '.jpg' end)) then raise exception 'EDIT_INVALID_PHOTO_PATH';end if;
  if not exists(select 1 from storage.objects where bucket_id='cedulas' and name=v_doc->>'path') then raise exception 'EDIT_PHOTO_STORAGE_MISSING';end if;
 end loop;
 select jsonb_agg(x order by x->>'type'),jsonb_object_agg(x->>'type',x->'hash') into v_docs,v_hashes from jsonb_array_elements(p_documents) x;
 v_before:=v_ctx->'review';
 v_changed:=(v_ctx->'data'->>'name') is distinct from (p_data->>'name') or (v_ctx->'documents') is distinct from v_docs;
 if p_data=v_ctx->'data' and v_docs=v_ctx->'documents' then raise exception 'EDIT_NO_CHANGES';end if;
 if v_changed then
  if p_subject !~ '^[a-f0-9]{64}$' or p_quality_consent is null or jsonb_typeof(p_results) is distinct from 'object' or (select array_agg(k order by k) from jsonb_object_keys(p_results) k) is distinct from array['frente','reverso','selfie']::text[] then raise exception 'EDIT_REVIEW_REQUIRED';end if;
  if exists(select 1 from jsonb_each(p_results) x where x.value->>'status' is distinct from 'auto_approved' or x.value->'issues' is distinct from '[]'::jsonb) then raise exception 'EDIT_REVIEW_REQUIRED';end if;
  perform 1 from public.nova_photo_quality_consents where id=p_quality_consent and otp_id=s.otp_id and subject_hash=p_subject and photo_hashes=v_hashes and accepted_at>now()-interval '15 minutes';
  if not found then raise exception 'EDIT_REVIEW_CONSENT_REQUIRED';end if;
  v_review:=jsonb_build_object('subject',p_subject,'hashes',v_hashes,'results',p_results,'failures','{}'::jsonb);
 else
  v_review:=v_before;
 end if;
 insert into kora_private.nova_pending_edits(id,source_id,cliente_id,actor_otp,base_snapshot,before_data,after_data,before_documents,after_documents,before_review,after_review,quality_consent_id,payload_hash,input_hash)
 values(p_id,p_source,p_client,p_otp,p_base,v_ctx->'data',p_data,v_ctx->'documents',v_docs,v_before,v_review,p_quality_consent,v_hash,p_input_hash);
 if v_changed then
  for v_doc in select value from jsonb_array_elements(v_docs) loop
   insert into public.documentos_solicitud(solicitud_id,cliente_id,tipo,storage_path,sha256,mime,tamano_bytes) values(p_source,p_client,v_doc->>'type',v_doc->>'path',v_doc->>'hash',v_doc->>'mime',(v_doc->>'bytes')::integer)
   on conflict(solicitud_id,tipo) do update set storage_path=excluded.storage_path,sha256=excluded.sha256,mime=excluded.mime,tamano_bytes=excluded.tamano_bytes;
  end loop;
  insert into public.nova_retail_photo_reviews(otp_id,subject_hash,hashes,results,failures) values(s.otp_id,p_subject,v_hashes,p_results,'{}'::jsonb)
   on conflict(otp_id) do update set subject_hash=excluded.subject_hash,hashes=excluded.hashes,results=excluded.results,failures=excluded.failures,lease_id=null,lease_until=null,pending_hashes=null,pending_subject=null,updated_at=now();
  insert into public.nova_retail_photo_events(otp_id,results,failures,hashes) values(s.otp_id,p_results,'{}'::jsonb,v_hashes);
 end if;
 if v_received then
 v_revision:=c.revision+1;
 v_summary:=c.summary||jsonb_build_object('name',p_data->'name','editVersion',p_id);
 update public.nova_retail_cases set state='waiting',decision=jsonb_build_object('state','waiting','canProcess',false,'requiresAndrea',false,'reasons',jsonb_build_array('customer_correction_pending')),summary=v_summary,revision=v_revision,manual_actor=null,valid_until=null,fingerprint=encode(extensions.digest(convert_to('customer-edit:'||p_id::text,'UTF8'),'sha256'),'hex'),updated_at=now() where source_id=p_source;
 insert into public.nova_retail_case_events(source_id,revision,actor_name,action,payload) values(p_source,v_revision,'Solicitante verificado','customer_correction',jsonb_build_object('editVersion',p_id,'photoChanged',v_changed));
 end if;
 return jsonb_build_object('saved',true,'id',p_id,'duplicate',false);
end $$;
revoke all on function public.nova_pending_edit_commit(uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb,text,uuid,text) from public,anon,authenticated;
grant execute on function public.nova_pending_edit_commit(uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb,text,uuid,text) to service_role;

-- A bounded receipt read prevents duplicate uploads/AI after a response is lost.
create function public.nova_pending_edit_receipt(p_id uuid,p_source uuid,p_client uuid,p_otp uuid,p_input_hash text) returns jsonb language plpgsql set search_path='' as $$
declare e kora_private.nova_pending_edits;
begin
 select * into e from kora_private.nova_pending_edits where id=p_id;
 if not found then return jsonb_build_object('saved',false);end if;
 if e.source_id is distinct from p_source or e.cliente_id is distinct from p_client or e.actor_otp is distinct from p_otp or e.input_hash is distinct from p_input_hash then raise exception 'EDIT_IDEMPOTENCY_CONFLICT';end if;
 if public.nova_retail_consent_current(p_source) is not true then raise exception 'EDIT_SCOPE_UNAVAILABLE';end if;
 return jsonb_build_object('saved',true,'id',p_id,'duplicate',true);
end $$;
revoke all on function public.nova_pending_edit_receipt(uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.nova_pending_edit_receipt(uuid,uuid,uuid,uuid,text) to service_role;

-- Only the document descriptor whitelist is normalized for immutable intake comparison.
create function kora_private.nova_pending_snapshot_documents(p_snapshot jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_agg(jsonb_build_object('type',x->>'type','hash',x->>'sha256','path',x->>'path','mime',x->>'mime','bytes',x->'bytes') order by x->>'type') from jsonb_array_elements(p_snapshot->'documents') x
$$;
revoke all on function kora_private.nova_pending_snapshot_documents(jsonb) from public,anon,authenticated;
grant execute on function kora_private.nova_pending_snapshot_documents(jsonb) to service_role;
