'use strict';
// Synthetic fixture assembly only. Never install in production.
const fs=require('node:fs'),path=require('node:path'),{sql:base}=require('./krediya-r6-import-fixture.cjs');
const extra=fs.readFileSync(path.join(__dirname,'krediya-manager-access-fixture.sql'),'utf8'),anchor='\ncreate table kora_private.krediya_contract_history_fixture';
if(base.split(anchor).length!==2)throw Error('Fixture manager anchor changed');
module.exports={sql:base.replace(anchor,()=>extra+anchor)};
