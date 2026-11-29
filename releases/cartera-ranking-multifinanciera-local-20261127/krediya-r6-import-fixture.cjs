'use strict';
// Assemble fixture only. Neither execution nor production authorization occurs.
const fs=require('node:fs'),path=require('node:path'),{sql:base}=require('./krediya-r6-session-fixture.cjs');
const imported=fs.readFileSync(path.join(__dirname,'krediya-independent-session-import-fixture.sql'),'utf8');
function once(text,from,to){if(text.split(from).length!==2)throw Error('Fixture import anchor changed');return text.replace(from,()=>to);}
let sql=once(base,'\ndo $rewrite$',imported+'\ndo $rewrite$');
sql=once(sql,"'kora_confirmacion_deuda_pre_request','cartera_operador_krediya_experiment')","'kora_confirmacion_deuda_pre_request','cartera_operador_krediya_experiment','cartera_operador_krediya_import_fixture')");
sql=once(sql,"('cartera_operador_krediya_experiment','public.cartera_operador_krediya_experiment(text,uuid,text,integer)',null)$a$", "('cartera_operador_krediya_experiment','public.cartera_operador_krediya_experiment(text,uuid,text,integer)',null),\n ('cartera_operador_krediya_import_fixture','public.cartera_operador_krediya_import_fixture(uuid,text,date,date,text,jsonb)',null)$a$");
sql=once(sql,"'rpc/cartera_operador_solicitar_provision','rpc/cartera_operador_krediya_experiment')","'rpc/cartera_operador_solicitar_provision','rpc/cartera_operador_krediya_experiment','rpc/cartera_operador_krediya_import_fixture')");
const cutFields='id,request_id,file_sha256,payload_sha256,cohort,cutoff,row_count';
sql=once(sql,'c kora_private.krediya_independent_cut_experiment; fresh uuid;', 'c record; fresh uuid;');
const selectByRequest='select * into c from kora_private.krediya_independent_cut_experiment where request_id=p_request;';
if(sql.split(selectByRequest).length!==3)throw Error('Fixture cut lookup changed');
sql=sql.replaceAll(selectByRequest,selectByRequest.replace('select *','select '+cutFields));
sql=once(sql,'select q.* into c', 'select '+cutFields.split(',').map(field=>'q.'+field).join(',')+' into c');
module.exports={sql};
