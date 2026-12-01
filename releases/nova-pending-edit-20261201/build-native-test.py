from pathlib import Path
import json,re
r=Path(__file__).resolve().parent
rows=json.loads((r/'sql-before.json').read_text())+json.loads((r/'writers-before.json').read_text())+json.loads((r/'query-writer-before.json').read_text())
original={x['proname']:x['definition']+';\n' for x in rows}
def iso(s):return s.replace('kora_private.','pg_temp.').replace('public.','pg_temp.').replace('storage.objects','pg_temp.storage_objects')
tables=['clientes','kora_nova_sources','otp_codigos','enlaces_registro','nova_retail_cases','documentos_solicitud','nova_retail_photo_reviews','nova_photo_quality_consents','nova_retail_photo_events','nova_retail_case_events','nova_retail_notifications','nova_retail_reviewers','kora_nova_outbox','perfiles']
s='begin;\nset local statement_timeout=\'30s\';\n'
for t in tables:s+=f'create temp table {t} (like public.{t} including all);\n'
s+='''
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
'''
# Original and edited decision/finalize function bodies compile against isolated real table shapes.
for name in ['nova_retail_save','nova_retail_review','nova_retail_confirm_delivery','nova_retail_request_queries','kora_nova_finalize']:s+=iso(original[name])
s+=iso((r/'schema.sql').read_text())
s+='\n'+iso('\n'.join(json.loads((r/'replacement-functions.json').read_text()).values()))
s+='''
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
'''
for t in tables+['storage_objects','fixture_snapshots','fixture_receipt']:s+=f'grant select,insert,update on pg_temp.{t} to service_role;\n'
s+='''
do $roles$ declare x record;begin
 execute format('grant usage on schema %I to service_role',(select nspname from pg_namespace where oid=pg_my_temp_schema()));
 execute format('grant execute on all functions in schema %I to service_role',(select nspname from pg_namespace where oid=pg_my_temp_schema()));
 for x in select relname from pg_class where relnamespace=pg_my_temp_schema() and relkind='S' loop execute format('grant usage,select on sequence pg_temp.%I to service_role',x.relname);end loop;
end $roles$;
'''
s+=(r/'native-cases.sql').read_text() if (r/'native-cases.sql').exists() else ''
s+='\nselect jsonb_build_object(\'status\',\'PASS\',\'tests\',(select count(*) from pg_temp.fixture_receipt),\'checks\',(select jsonb_agg(check_name order by check_name) from pg_temp.fixture_receipt));\nrollback;\n'
(r/'native-test.sql').write_text(s)
print('Prepared native isolated transaction fixture, no production row/sequence writes')
