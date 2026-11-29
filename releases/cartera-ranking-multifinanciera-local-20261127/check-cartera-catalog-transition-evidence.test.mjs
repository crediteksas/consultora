import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkTransitionEvidence} from './check-cartera-catalog-transition-evidence.mjs';

for(const scenario of ['upgrade','rebuild']){
 test(`the ${scenario} transition proof rejects grants and unrelated changes`,()=>{
  const before=JSON.parse(readFileSync(new URL(`../../tests/fixtures/supabase-compat/cartera-access/${scenario}-after.json`,import.meta.url)));
  const after=structuredClone(before);
  const find=s=>s.functions.find(f=>f.schema==='kora_private'&&f.name==='cartera_assert_ready');
  const reviewedDefinition='a'.repeat(32);
  find(after).definition_md5=reviewedDefinition;
  const args={before,after,reviewedDefinition,scenario};
  assert.equal(checkTransitionEvidence(args).ok,true);
  for(const change of [
   s=>find(s).grants.push({grantee:'authenticated',privilege:'EXECUTE',grantable:false,grantor:'postgres'}),
   s=>{find(s).definition_md5='b'.repeat(32);},
   s=>{find(s).security_definer=false;},
   s=>{s.functions.find(f=>f.name==='cartera_operador_datos').definition_md5='c'.repeat(32);}
  ]){
   const modified=structuredClone(after);
   change(modified);
   assert.equal(checkTransitionEvidence({...args,after:modified}).ok,false);
  }
 });
}
