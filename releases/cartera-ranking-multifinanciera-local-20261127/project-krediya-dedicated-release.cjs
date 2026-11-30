'use strict';

const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const path=require('node:path');
const source=readFileSync(path.join(__dirname,'../../supabase/migrations/20261127025816_cartera_dedicated_session_access.sql'),'utf8');
const definition=source.match(/create function kora_private\.cartera_catalog_fingerprint\(\)[^\n]+ as \$\$([\s\S]+?)\n\$\$;/)?.[1].trim();
const prefix="select encode(sha256(convert_to(";
const suffix="::text,'UTF8')),'hex');";
if(!definition?.startsWith(prefix)||!definition.endsWith(suffix))throw Error('Unexpected catalog fingerprint source');
const preimage=definition.slice(prefix.length,-suffix.length);
const captureSql='select '+preimage+' as catalog';
const key=row=>JSON.stringify([row.schema,row.name,row.arguments??null]);
const changedFunctions=new Set([
 'kora_private.cartera_api_pre_request','kora_private.cartera_assert_ready',
 'kora_private.cartera_assert_session_surface','public.cartera_operador_inicio'
]);

function delta({before,after,roleNames,fixtureGuards}){
 for(const field of Object.keys(before)){
  if(!['relations','functions'].includes(field)&&!isDeepStrictEqual(before[field],after[field])){
   throw Error('Unexpected KrediYA catalog change: '+field);
  }
 }
 const role=oid=>{
  if(!Object.hasOwn(roleNames,String(oid)))throw Error('Unmapped KrediYA role');
  return roleNames[String(oid)];
 };
 const relations=new Map(after.relations.map(row=>[key(row),row]));
 for(const row of before.relations){
  if(!isDeepStrictEqual(relations.get(key(row)),row))throw Error('Existing relation changed: '+key(row));
  relations.delete(key(row));
 }
 const addedRelations=[...relations.values()].map(row=>({
  ...row,owner:role(row.owner),
  policies:row.policies?.map(policy=>({...policy,roles:policy.roles.map(role)}))??null
 }));
 if(!addedRelations.length||addedRelations.some(row=>row.schema!=='kora_private'||!row.name.startsWith('cartera_krediya_')))throw Error('Unexpected KrediYA relations');

 const functions=new Map(after.functions.map(row=>[key(row),row]));
 const prior=[];
 const updated=[];
 for(const row of before.functions){
  const next=functions.get(key(row));
  if(!next)throw Error('Existing function removed: '+key(row));
  functions.delete(key(row));
  if(isDeepStrictEqual(row,next))continue;
  if(!changedFunctions.has(row.schema+'.'+row.name)||!isDeepStrictEqual({...row,definition:null},{...next,definition:null})){
   throw Error('Unexpected function change: '+key(row));
  }
  prior.push({schema:row.schema,name:row.name,arguments:row.arguments,definition_md5:createHash('md5').update(row.definition).digest('hex')});
  updated.push({...next,owner:role(next.owner),definition:next.name==='cartera_assert_ready'
   ?next.definition.replaceAll(fixtureGuards.entry,'9bed256af7305c4752bdde1a865bcb6e').replaceAll(fixtureGuards.debt,'a8aad0e67f70551625e9ede1937b92cd')
   :next.definition});
 }
 if(prior.length!==changedFunctions.size)throw Error('Incomplete KrediYA function changes');
 const addedFunctions=[...functions.values()].map(row=>({...row,owner:role(row.owner)}));
 if(!addedFunctions.length||addedFunctions.some(row=>!((row.schema==='kora_private'&&row.name.startsWith('cartera_krediya_'))||(row.schema==='public'&&row.name.startsWith('cartera_operador_krediya_')))))throw Error('Unexpected KrediYA functions');
 return {prior,updated,addedRelations,addedFunctions};
}

function renderProjection(model){
 const packed=JSON.stringify(model);
 if(packed.includes('$cartera_delta$'))throw Error('Unexpected catalog projection delimiter');
 return `begin read only;
 set local search_path=pg_catalog;
 with base as materialized (
  select ${preimage} as content
 ), changes as materialized (
  select $cartera_delta$${packed}$cartera_delta$::jsonb as data
 ), raw_relations as (
  select x.* from changes cross join lateral jsonb_array_elements(data->'addedRelations') r(j)
  cross join lateral (select r.j as object) x
 ), new_relations as (
  select jsonb_set(jsonb_set(object,'{owner}',to_jsonb(to_regrole(object->>'owner')::oid)),
   '{policies}',case when jsonb_typeof(object->'policies')='array' then
    (select coalesce(jsonb_agg(jsonb_set(policy,'{roles}',
     (select jsonb_agg(to_regrole(r)::oid order by seq) from jsonb_array_elements_text(policy->'roles') with ordinality p(r,seq)))
     order by seq),'[]'::jsonb) from jsonb_array_elements(object->'policies') with ordinality p(policy,seq))
    else 'null'::jsonb end) as object from raw_relations
 ), new_functions as (
  select jsonb_set(f,'{owner}',to_jsonb(to_regrole(f->>'owner')::oid)) as object
  from changes cross join lateral jsonb_array_elements((data->'updated')||(data->'addedFunctions')) f
 ), blockers as (
  select coalesce(jsonb_agg(e->>'name' order by e->>'name'),'[]'::jsonb) as unmatched
  from changes cross join base cross join lateral jsonb_array_elements(data->'prior') e
  where not exists(select 1 from jsonb_array_elements(content->'functions') f
   where f->>'schema'=e->>'schema' and f->>'name'=e->>'name' and f->>'arguments'=e->>'arguments'
    and md5(f->>'definition')=e->>'definition_md5')
 ), collisions as (
  select (select count(*) from new_relations n cross join lateral jsonb_array_elements(content->'relations') r
    where r->>'schema'=n.object->>'schema' and r->>'name'=n.object->>'name')
   +(select count(*) from new_functions n cross join lateral jsonb_array_elements(content->'functions') f
    where f->>'schema'=n.object->>'schema' and f->>'name'=n.object->>'name' and f->>'arguments'=n.object->>'arguments'
    and not exists(select 1 from jsonb_array_elements(data->'prior') e
     where e->>'schema'=f->>'schema' and e->>'name'=f->>'name' and e->>'arguments'=f->>'arguments')) as hits
  from base cross join changes
 ), projected as (
  select jsonb_set(jsonb_set(content,'{relations}',
   (select jsonb_agg(r order by r->>'schema',r->>'name')
    from (select jsonb_array_elements(content->'relations') r union all select object from new_relations) q)),
   '{functions}',(select jsonb_agg(f order by f->>'schema',f->>'name',f->>'arguments')
    from (select f from jsonb_array_elements(content->'functions') f where not exists(
     select 1 from new_functions n where n.object->>'schema'=f->>'schema' and n.object->>'name'=f->>'name' and n.object->>'arguments'=f->>'arguments'
    ) union all select object from new_functions) q)) as content
  from base
 )
 select blockers.unmatched as unmatched_functions, collisions.hits,
  encode(sha256(convert_to(base.content::text,'UTF8')),'hex')=kora_private.cartera_catalog_fingerprint() as algorithm_matches,
  case when blockers.unmatched='[]'::jsonb and collisions.hits=0 and
   encode(sha256(convert_to(base.content::text,'UTF8')),'hex')=kora_private.cartera_catalog_fingerprint()
   then encode(sha256(convert_to(projected.content::text,'UTF8')),'hex') end as projected_fingerprint
 from base cross join blockers cross join collisions cross join projected;
 rollback;`;
}
module.exports={captureSql,delta,renderProjection};
