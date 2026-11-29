'use strict';

// Assemble the exact client-facing signatures on fictional R6 databases only.
const {sql: fixture}=require('./krediya-r6-import-fixture.cjs');
const endpoints=fixture
 .replaceAll('cartera_operador_krediya_import_fixture','cartera_operador_krediya_importar')
 .replaceAll('cartera_operador_krediya_experiment','cartera_operador_krediya_leer');

const activation=`
grant create on schema public to kora_cartera_operator;
set local role kora_cartera_operator;
do $krediya_bootstrap$
declare source text; anchor text:=$return$return actor||jsonb_build_object('restricted',true);$return$;
begin
 source:=pg_catalog.pg_get_functiondef('public.cartera_operador_inicio()'::regprocedure);
 if pg_catalog.length(source)-pg_catalog.length(pg_catalog.replace(source,anchor,''))<>pg_catalog.length(anchor) then
  raise exception 'krediya_fixture_bootstrap_anchor_changed';
 end if;
 execute pg_catalog.replace(source,anchor,$return$return actor||jsonb_build_object('restricted',true,'krediya_independent',true);$return$);
end $krediya_bootstrap$;
reset role;
revoke create on schema public from kora_cartera_operator;
`;
const sealAnchor='\ncreate table kora_private.krediya_contract_history_fixture';
if(endpoints.split(sealAnchor).length!==2)throw Error('Fixture seal anchor changed');
const sql=endpoints.replace(sealAnchor,activation+sealAnchor);
module.exports={sql};
