import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {checkCarteraCoverage} from '../../scripts/supabase-compat/cartera-coverage-gate.mjs';

const snapshot=JSON.parse(readFileSync(new URL('../fixtures/supabase-compat/cartera-access/upgrade-after.json',import.meta.url)));
const readName='cartera_operador_krediya_leer';
const writeName='cartera_operador_krediya_importar';

test('Cartera accepts the exact KrediYA operations and rejects partial or broadened coverage',()=>{
 assert.deepEqual(checkCarteraCoverage(snapshot),[]);
 const after=structuredClone(snapshot);
 const contract=after.functions.find(f=>f.name==='cartera_operador_datos');
 const read={...structuredClone(contract),name:readName,identity:'p_dataset text, p_id uuid, p_after text, p_limit integer'};
 const write={...structuredClone(contract),name:writeName,identity:'p_request uuid, p_hash text, p_cohort date, p_cutoff date, p_source_name text, p_rows jsonb'};
 const management={...structuredClone(contract),name:'cartera_operador_krediya_gestion',
  identity:'p_cut_id uuid, p_credit text, p_request uuid, p_type text, p_channel text, p_note text, p_promise_date date, p_promise_amount bigint, p_after bigint, p_limit integer'};
 after.functions.push(read,write,management);
 after.cartera_coverage.rpc_returns.push(...[readName,writeName,management.name].map(name=>({name,returns:'jsonb',set:false})));
 assert.deepEqual(checkCarteraCoverage(after),[]);

 for(const mutate of [
  s=>{s.functions=s.functions.filter(f=>f.name!==writeName);s.cartera_coverage.rpc_returns.pop();},
  s=>s.functions.push({...read,identity:'p_dataset text'}),
  s=>{s.functions.at(-1).config=[];},
  s=>s.functions.at(-1).grants.push({grantee:'authenticated',privilege:'EXECUTE',grantable:false,grantor:'kora_cartera_operator'}),
  s=>{s.cartera_coverage.rpc_returns.at(-1).set=true;}
 ]){
  const modified=structuredClone(after);
  mutate(modified);
  assert.ok(checkCarteraCoverage(modified).length>0);
 }
});

test('Cartera accepts only verified Realtime partitions inaccessible to both roles',()=>{
 const after=structuredClone(snapshot);
 const partition={schema:'realtime',name:'messages_fictitious',kind:'r',safe_message_partition:true,session_privileged:false};
 after.cartera_coverage.tables.push(partition);
 const published={publication:'supabase_realtime_messages_publication',schema:'realtime',table:partition.name,
  all_tables:false,session_select:false,operator_select:false};
 after.cartera_coverage.publications.push(published);
 assert.deepEqual(checkCarteraCoverage(after),[]);
 for(const overrides of [
  {publication:'supabase_realtime'},{schema:'public'},{table:'unverified'},
  {all_tables:true},{session_select:true},{operator_select:true},{operator_select:undefined}
 ]){
  const changed=structuredClone(after);
  Object.assign(changed.cartera_coverage.publications[0],overrides);
  assert.ok(checkCarteraCoverage(changed).length>0);
 }
});
