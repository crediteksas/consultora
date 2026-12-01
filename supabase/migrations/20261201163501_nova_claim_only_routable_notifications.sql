do $guard_nova$ begin
 if pg_get_functiondef('public.nova_retail_notification_claim()'::regprocedure) is distinct from $expected_nova$CREATE OR REPLACE FUNCTION public.nova_retail_notification_claim()
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_notice public.nova_retail_notifications;v_case public.nova_retail_cases;v_attempt uuid:=gen_random_uuid();
begin
 update public.nova_retail_notifications set state='uncertain' where state='sending' and attempted_at<now()-interval '2 minutes';
 update public.nova_retail_notifications notice set state='cancelled' from public.nova_retail_cases current_case where current_case.source_id=notice.source_id and current_case.revision<>notice.revision and notice.state in ('queued','failed');
 select * into v_notice from public.nova_retail_notifications where state in ('queued','failed') and attempts<5 and next_attempt_at<=now() order by created_at limit 1 for update skip locked;
 if not found then return null;end if;
 select * into strict v_case from public.nova_retail_cases where source_id=v_notice.source_id;
 if v_case.revision<>v_notice.revision then return null;end if;
 update public.nova_retail_notifications set state='sending',attempted_at=now(),attempts=attempts+1,attempt_id=v_attempt where id=v_notice.id returning * into v_notice;
 return to_jsonb(v_notice)||jsonb_build_object('case_state',v_case.state,'store_code',v_case.store_code);
end $function$
$expected_nova$ then raise exception 'CONCURRENT_CLAIM_CHANGE';end if;
 if not exists(select 1 from pg_proc where oid='public.nova_retail_notification_claim()'::regprocedure and pg_get_userbyid(proowner)='postgres' and proacl::text='{postgres=X/postgres,service_role=X/postgres}' and prosecdef=false and proconfig=ARRAY['search_path=""']::text[]) then raise exception 'CLAIM_SECURITY_BASELINE_CHANGED';end if;
end $guard_nova$;
CREATE OR REPLACE FUNCTION public.nova_retail_notification_claim()
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_notice public.nova_retail_notifications;v_case public.nova_retail_cases;v_attempt uuid:=gen_random_uuid();
begin
 update public.nova_retail_notifications set state='uncertain' where state='sending' and attempted_at<now()-interval '2 minutes';
 update public.nova_retail_notifications notice set state='cancelled' from public.nova_retail_cases current_case where current_case.source_id=notice.source_id and current_case.revision<>notice.revision and notice.state in ('queued','failed');
 select * into v_notice from public.nova_retail_notifications where state in ('queued','failed') and attempts<5 and next_attempt_at<=now() and ((audience='store' and exists(select 1 from public.nova_retail_cases eligible_case join public.nova_retail_store_contacts contact on contact.store_code=eligible_case.store_code where eligible_case.source_id=nova_retail_notifications.source_id and contact.recipient ~ '^573[0-9]{9}$')) or (audience='andrea' and (select count(*) from public.nova_retail_reviewers where can_review=true)=1 and exists(select 1 from public.nova_retail_reviewers where can_review=true and recipient ~ '^573[0-9]{9}$'))) order by created_at limit 1 for update skip locked;
 if not found then return null;end if;
 select * into strict v_case from public.nova_retail_cases where source_id=v_notice.source_id;
 if v_case.revision<>v_notice.revision then return null;end if;
 update public.nova_retail_notifications set state='sending',attempted_at=now(),attempts=attempts+1,attempt_id=v_attempt where id=v_notice.id returning * into v_notice;
 return to_jsonb(v_notice)||jsonb_build_object('case_state',v_case.state,'store_code',v_case.store_code);
end $function$;

do $guard_nova$ begin
 if not exists(select 1 from pg_proc where oid='public.nova_retail_notification_claim()'::regprocedure and pg_get_userbyid(proowner)='postgres' and proacl::text='{postgres=X/postgres,service_role=X/postgres}' and prosecdef=false and proconfig=ARRAY['search_path=""']::text[]) then raise exception 'CLAIM_SECURITY_NOT_PRESERVED';end if;
end $guard_nova$;
