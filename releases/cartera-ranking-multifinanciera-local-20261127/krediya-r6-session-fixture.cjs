'use strict';
// Synthetic fixture assembly only; no live database or production seals.
const fs=require('node:fs'),path=require('node:path'),{sql:base}=require('./krediya-r6-transition-fixture.cjs');
const read=fs.readFileSync(path.join(__dirname,'krediya-independent-session-read-fixture.sql'),'utf8');
const rewrite=`
do $rewrite$
declare d text;old text;replacement text;
begin
 d:=pg_get_functiondef('kora_private.cartera_assert_session_surface()'::regprocedure);
 old:=$a$'kora_confirmacion_deuda_pre_request')$a$;
 replacement:=$a$'kora_confirmacion_deuda_pre_request','cartera_operador_krediya_experiment')$a$;
 if (length(d)-length(replace(d,old,'')))/length(old)<>1 then raise exception 'krediya_allow_anchor_changed';end if;
 d:=replace(d,old,replacement);
 old:=$a$('cartera_operador_solicitar_provision','public.cartera_operador_solicitar_provision(uuid,jsonb)',null)$a$;
 replacement:=$a$('cartera_operador_solicitar_provision','public.cartera_operador_solicitar_provision(uuid,jsonb)',null),
 ('cartera_operador_krediya_experiment','public.cartera_operador_krediya_experiment(text,uuid,text,integer)',null)$a$;
 if (length(d)-length(replace(d,old,'')))/length(old)<>1 then raise exception 'krediya_shape_anchor_changed';end if;
 execute replace(d,old,replacement);
 d:=pg_get_functiondef('kora_private.cartera_api_pre_request()'::regprocedure);
 old:=$a$'rpc/cartera_operador_solicitar_provision')$a$;
 replacement:=$a$'rpc/cartera_operador_solicitar_provision','rpc/cartera_operador_krediya_experiment')$a$;
 if (length(d)-length(replace(d,old,'')))/length(old)<>1 then raise exception 'krediya_route_anchor_changed';end if;
 execute replace(d,old,replacement);
end $rewrite$;
`;
const anchor='\ncreate table kora_private.krediya_contract_history_fixture';
if(base.split(anchor).length!==2)throw Error('Fixture anchor changed');
module.exports={sql:base.replace(anchor,()=>read+rewrite+anchor)};
