'use strict';

const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const {original,scopedReadiness}=require('./cartera-readiness-guard-draft.cjs');
const source=readFileSync(path.join(__dirname,'../../supabase/migrations/20261127025816_cartera_dedicated_session_access.sql'),'utf8');

function body(sql){
 const match=sql.match(/ as \$\$([\s\S]+)\$\$;$/);
 if(!match)throw Error('Unexpected SQL function body');
 return match[1];
}
const originalDigest=createHash('md5').update(body(original)).digest('hex');
const newBody=body(scopedReadiness);
const delimiter='$projected_body$';
if(newBody.includes(delimiter))throw Error('Unexpected SQL projection delimiter');
const fingerprint=source.match(/create function kora_private\.cartera_catalog_fingerprint\(\)[^\n]+ as \$\$([\s\S]+?)\n\$\$;/)?.[1].trim();
const definition="case when p.prokind in('f','p') then pg_catalog.pg_get_functiondef(p.oid) end";
if(!fingerprint?.startsWith('select ')||!fingerprint.endsWith(';')||fingerprint.split(definition).length!==2)throw Error('Unexpected fingerprint source');
const installed=fingerprint.slice(0,-1);
const target="'kora_private.cartera_assert_ready()'::regprocedure";
const projected=installed.replace(definition,()=>`case when p.oid=${target}
 then pg_catalog.replace(pg_catalog.pg_get_functiondef(p.oid),p.prosrc,${delimiter}${newBody}${delimiter})
 when p.prokind in('f','p') then pg_catalog.pg_get_functiondef(p.oid) end`);
const sql=`begin read only;
set local search_path=pg_catalog;
with base as materialized (
 select fingerprint as recorded, enabled,
        kora_private.cartera_catalog_fingerprint() as actual,
        (${installed}) as reproduced,
        (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid=${target}) as readiness_md5
 from kora_private.cartera_contract where singleton
), projection as materialized (
 select (${projected}) as after_fingerprint
 from base where not enabled and readiness_md5='${originalDigest}' and actual=reproduced
)
select recorded as recorded_fingerprint, actual as before_fingerprint,
       (select after_fingerprint from projection) as after_fingerprint,
       enabled as contract_enabled, readiness_md5='${originalDigest}' as readiness_matches,
       actual=reproduced as algorithm_matches
from base;
rollback;
`;
module.exports={sql};
