'use strict';
// Assemble only a LOCAL R6 fixture transaction. No database access or live seals.
const fs=require('node:fs'),path=require('node:path');
const candidate=fs.readFileSync(path.join(__dirname,'krediya-independent-cut-experiment.sql'),'utf8');
const pre=`begin;
do $pre$
declare old_seal text:=nullif(current_setting('fixture.expected_old',true),'');next_seal text:=nullif(current_setting('fixture.expected_next',true),'');c record;
begin
 if old_seal is null or next_seal is null or old_seal !~ '^[0-9a-f]{64}$' or next_seal !~ '^[0-9a-f]{64}$' or old_seal=next_seal then raise exception 'krediya_fixture_seals_required';end if;
 select fingerprint,enabled into c from kora_private.cartera_contract where singleton for update;
 if c.enabled is distinct from true or c.fingerprint is distinct from old_seal or kora_private.cartera_catalog_fingerprint() is distinct from old_seal then raise exception 'krediya_prior_contract_mismatch';end if;
 perform kora_private.cartera_assert_ready();
 if to_regclass('kora_private.krediya_independent_cut_experiment') is not null or to_regclass('kora_private.krediya_contract_history_fixture') is not null then raise exception 'krediya_candidate_already_installed';end if;
end $pre$;
`;
const post=`
create table kora_private.krediya_contract_history_fixture(previous_fingerprint text primary key,next_fingerprint text not null unique,transitioned_at timestamptz not null default clock_timestamp());
alter table kora_private.krediya_contract_history_fixture enable row level security;
alter table kora_private.krediya_contract_history_fixture force row level security;
revoke all on kora_private.krediya_contract_history_fixture from public,anon,authenticated,service_role,kora_cartera_operator,kora_cartera_session;
create function kora_private.krediya_history_immutable_fixture() returns trigger language plpgsql security invoker set search_path='' as $$begin raise exception 'krediya_history_immutable';end$$;
revoke all on function kora_private.krediya_history_immutable_fixture() from public,anon,authenticated,service_role,kora_cartera_operator,kora_cartera_session;
create trigger krediya_history_immutable before update or delete on kora_private.krediya_contract_history_fixture for each row execute function kora_private.krediya_history_immutable_fixture();
create trigger krediya_history_no_truncate before truncate on kora_private.krediya_contract_history_fixture for each statement execute function kora_private.krediya_history_immutable_fixture();
do $post$
declare old_seal text:=current_setting('fixture.expected_old',true);next_seal text:=current_setting('fixture.expected_next',true);actual text;
begin
 perform kora_private.cartera_assert_ready();actual:=kora_private.cartera_catalog_fingerprint();
 if actual is distinct from next_seal then raise exception 'krediya_next_seal_mismatch' using detail='fixture_candidate='||actual;end if;
 insert into kora_private.krediya_contract_history_fixture(previous_fingerprint,next_fingerprint) values(old_seal,next_seal);
 update kora_private.cartera_contract set fingerprint=next_seal where singleton and enabled and fingerprint=old_seal;
 if not found then raise exception 'krediya_prior_contract_changed';end if;
 perform kora_private.cartera_require_contract();
end $post$;
commit;`;
module.exports={sql:pre+candidate+post};
