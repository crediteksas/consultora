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
