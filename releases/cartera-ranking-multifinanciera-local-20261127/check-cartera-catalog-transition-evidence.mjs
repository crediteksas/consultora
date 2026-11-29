import {checkPermissionContract} from '../../scripts/supabase-compat/check-permission-contract.mjs';

const identity={schema:'kora_private',name:'cartera_assert_ready',identity:'',kind:'function'};
const matches=f=>f.schema===identity.schema&&f.name===identity.name&&f.identity===identity.identity;
const isolationTest='tests/security/supabase-compatibility-cartera-catalog-transition.test.mjs';

export function checkTransitionEvidence({before,after,reviewedDefinition,scenario}){
 if(!['upgrade','rebuild'].includes(scenario)||typeof reviewedDefinition!=='string'||!/^[a-f0-9]{32}$/.test(reviewedDefinition)){
  throw Error('Expected a reviewed definition and a supported transition scenario');
 }
 const prior=before?.functions?.filter(matches)??[];
 const current=after?.functions?.filter(matches)??[];
 if(prior.length!==1||current.length!==1||prior[0].definition_md5===reviewedDefinition){
  throw Error('Expected exactly one readiness function before and after the transition');
 }
 const expected={
  ...identity,owner:'postgres',security_definer:true,config:['search_path=""'],
  definition_md5:reviewedDefinition,grants:[],column_acls:{},
  justification:'Replace only the reviewed readiness definition while preserving DBA ownership and private execution.',
  isolation_test:isolationTest
 };
 const contract={schema_version:1,project:'kora',objects:[expected]};
 const created=[identity];
 const previous={...contract,objects:[{...expected,definition_md5:prior[0].definition_md5}]};
 const baseline=checkPermissionContract({before,after:before,contract:previous,created:[]});
 const candidate=checkPermissionContract({before,after,contract,created});
 const errors=[...baseline.errors.map(x=>'before: '+x),...candidate.errors.map(x=>'after: '+x)];
 return {ok:errors.length===0,errors,scenario,scope:candidate.scope,contract,created};
}
