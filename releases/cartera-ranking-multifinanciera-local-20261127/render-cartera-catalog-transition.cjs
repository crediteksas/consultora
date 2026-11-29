'use strict';

// Offline migration candidate. The three digests must come from a reviewed
// transition. The renderer does not inspect a database or activate Cartera.
const {sql:guardDraft,replacement,scopedReadiness}=require('./cartera-readiness-guard-draft.cjs');
const fingerprint=/^[a-f0-9]{64}$/;

function render({recordedFingerprint,beforeFingerprint,afterFingerprint}={}){
 const values=[recordedFingerprint,beforeFingerprint,afterFingerprint];
 if(values.some(value=>typeof value!=='string'||!fingerprint.test(value))||beforeFingerprint===afterFingerprint){
  throw Error('Expected reviewed recorded, before and after catalog fingerprints.');
 }
 const readiness=guardDraft.replace(replacement,()=>scopedReadiness);
 if(readiness===guardDraft)throw Error('Readiness transition anchor changed.');
 return `begin;
select pg_catalog.set_config('kora.reviewed_cartera_catalog','${beforeFingerprint}',true);
${readiness}
do $cartera_reviewed_transition$
begin
 if kora_private.cartera_catalog_fingerprint() is distinct from '${afterFingerprint}' then
  raise exception 'cartera_transition_after_catalog_mismatch';
 end if;
 update kora_private.cartera_contract
 set fingerprint='${afterFingerprint}'
 where singleton and not enabled and fingerprint='${recordedFingerprint}';
 if not found then raise exception 'cartera_transition_recorded_catalog_mismatch';end if;
end $cartera_reviewed_transition$;
commit;`;
}

module.exports={render};
