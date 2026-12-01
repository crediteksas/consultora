begin;
create temporary table nova_retail_cases(source_id uuid primary key,revision integer,state text,store_code text);
create temporary table nova_retail_store_contacts(store_code text primary key,recipient text);
create temporary table nova_retail_reviewers(can_review boolean,recipient text);
create temporary table nova_retail_notifications(id uuid primary key default gen_random_uuid(),source_id uuid,revision integer,audience text,state text default 'queued',attempts integer default 0,attempted_at timestamptz,next_attempt_at timestamptz default now(),created_at timestamptz default now(),attempt_id uuid);
CREATE OR REPLACE FUNCTION pg_temp.nova_retail_notification_claim()
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_notice pg_temp.nova_retail_notifications;v_case pg_temp.nova_retail_cases;v_attempt uuid:=gen_random_uuid();
begin
 update pg_temp.nova_retail_notifications set state='uncertain' where state='sending' and attempted_at<now()-interval '2 minutes';
 update pg_temp.nova_retail_notifications notice set state='cancelled' from pg_temp.nova_retail_cases current_case where current_case.source_id=notice.source_id and current_case.revision<>notice.revision and notice.state in ('queued','failed');
 select * into v_notice from pg_temp.nova_retail_notifications where state in ('queued','failed') and attempts<5 and next_attempt_at<=now() and ((audience='store' and exists(select 1 from pg_temp.nova_retail_cases eligible_case join pg_temp.nova_retail_store_contacts contact on contact.store_code=eligible_case.store_code where eligible_case.source_id=nova_retail_notifications.source_id and contact.recipient ~ '^573[0-9]{9}$')) or (audience='andrea' and (select count(*) from pg_temp.nova_retail_reviewers where can_review=true)=1 and exists(select 1 from pg_temp.nova_retail_reviewers where can_review=true and recipient ~ '^573[0-9]{9}$'))) order by created_at limit 1 for update skip locked;
 if not found then return null;end if;
 select * into strict v_case from pg_temp.nova_retail_cases where source_id=v_notice.source_id;
 if v_case.revision<>v_notice.revision then return null;end if;
 update pg_temp.nova_retail_notifications set state='sending',attempted_at=now(),attempts=attempts+1,attempt_id=v_attempt where id=v_notice.id returning * into v_notice;
 return to_jsonb(v_notice)||jsonb_build_object('case_state',v_case.state,'store_code',v_case.store_code);
end $function$;

insert into pg_temp.nova_retail_cases values ('00000000-0000-4000-8000-000000000001',1,'correct','unroutable'),('00000000-0000-4000-8000-000000000002',1,'correct','routable'),('00000000-0000-4000-8000-000000000003',1,'review','review-store');
insert into pg_temp.nova_retail_notifications(source_id,revision,audience,created_at) values ('00000000-0000-4000-8000-000000000001',1,'store',now()-interval '3 days'),('00000000-0000-4000-8000-000000000002',1,'store',now()-interval '2 days'),('00000000-0000-4000-8000-000000000003',1,'andrea',now()-interval '1 day');
insert into pg_temp.nova_retail_store_contacts values ('routable','573000000000');
insert into pg_temp.nova_retail_reviewers values(true,'573000000001');
do $test$ declare j jsonb; begin
 j:=pg_temp.nova_retail_notification_claim();if j->>'source_id' is distinct from '00000000-0000-4000-8000-000000000002' then raise exception 'ROUTABLE_STORE_NOT_FIRST';end if;
 j:=pg_temp.nova_retail_notification_claim();if j->>'source_id' is distinct from '00000000-0000-4000-8000-000000000003' then raise exception 'REVIEWER_NOT_CLAIMED';end if;
 j:=pg_temp.nova_retail_notification_claim();if j is not null then raise exception 'UNROUTABLE_CLAIMED';end if;
 if not exists(select 1 from pg_temp.nova_retail_notifications where source_id='00000000-0000-4000-8000-000000000001' and state='queued' and attempts=0) then raise exception 'PENDING_UNROUTABLE_CHANGED';end if;
 insert into pg_temp.nova_retail_store_contacts values('unroutable','573000000002');
 j:=pg_temp.nova_retail_notification_claim();if j->>'source_id' is distinct from '00000000-0000-4000-8000-000000000001' then raise exception 'CONTACT_ACTIVATION_NOT_AUTOMATIC';end if;
 if (j->>'attempts')::integer is distinct from 1 or j->>'state' is distinct from 'sending' then raise exception 'CLAIM_STATE_NOT_PRESERVED';end if;
end $test$;
select jsonb_build_object('status','PASS','checks',6,'scope','temporary fictional tables; entire transaction rolled back') as native_test;
rollback;
