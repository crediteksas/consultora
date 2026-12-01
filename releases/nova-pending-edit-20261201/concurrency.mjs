import fs from'node:fs';import assert from'node:assert/strict';import{createRequire}from'node:module';const require=createRequire('/private/tmp/nova-edit-pg-tools/package.json'),{Client}=require('pg');
const r=new URL('.',import.meta.url).pathname,sql=fs.readFileSync(r+'native-test.sql','utf8'),prefix=sql.slice(0,sql.indexOf('-- All IDs, contacts'));
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const conf={host:'127.0.0.1',port:57736,user:'postgres',database:'nova_pending_edit_upgrade'};
// Use the persistent disposable database created by the successful native run, never production.
const admin=new Client({...conf,database:'postgres'});await admin.connect();const db=(await admin.query("select datname from pg_database where datname like 'nova_pending_edit_upgrade_%' order by oid desc limit 1")).rows[0].datname;conf.database=db;
function fixtureSql(schema){return 'create schema '+schema+';\n'+prefix.replace(/^begin;\n/,'').replace("set local statement_timeout='30s';",'').replaceAll('pg_temp.',schema+'.').replace(/create temp table ([a-z_]+)/g,(_,n)=>'create table '+schema+'.'+n).replace("create temp sequence %I","create sequence "+schema+".%I").replaceAll('pg_my_temp_schema()',"'"+schema+"'::regnamespace");}
const result={engine:'native PostgreSQL 17.6',checks:[]};
async function clients(schema){const a=new Client(conf),b=new Client(conf);await a.connect();await b.connect();await a.query(fixtureSql(schema));return{a,b};}
async function commitArgs(a,schema,source=1,client=2,otp=3){const x=(await a.query('select '+schema+'.nova_pending_edit_context($1,$2,$3,$4) x',[id(source),id(client),id(otp),id(4)])).rows[0].x;return[id(60+source),id(source),id(client),id(otp),id(4),x.base,JSON.stringify({...x.data,address:'Corrección concurrente'}),JSON.stringify(x.documents),JSON.stringify(x.review.results),x.review.subject,null,'e'.repeat(64)];}
const call=(schema)=>'select '+schema+'.nova_pending_edit_commit('+Array.from({length:12},(_,i)=>'$'+(i+1)).join(',')+')';
async function waitBlocked(done){await new Promise(r=>setTimeout(r,100));assert.equal(done(),false,'second transaction must wait on shared customer advisory lock');}
try{
 for(const scenario of ['terminal_first','edit_first','create_first']){
  const schema='race_'+scenario+'_'+Date.now().toString(36),{a,b}=await clients(schema);let pending;
  try{
   if(scenario!=='create_first')await a.query('update '+schema+".nova_retail_cases set state='review',decision='{\"state\":\"review\",\"canProcess\":false,\"reasons\":[]}',summary='{\"photos\":[{\"status\":\"auto_approved\"},{\"status\":\"auto_approved\"},{\"status\":\"auto_approved\"}],\"references\":[{\"status\":\"approved\",\"responded\":true},{\"status\":\"approved\",\"responded\":true}]}' where source_id=$1",[id(1)]);
   const source=scenario==='create_first'?11:1,client=scenario==='create_first'?12:2,otp=scenario==='create_first'?13:3,args=await commitArgs(a,schema,source,client,otp);
   await a.query('begin');await a.query("select pg_advisory_xact_lock(hashtextextended('nova-retail-customer:'||$1::text,0))",[id(client)]);
   let done=false;
   if(scenario==='terminal_first'){
    pending=b.query(call(schema),args).then(x=>({ok:true,x}),error=>({ok:false,error})).finally(()=>done=true);await waitBlocked(()=>done);
    await a.query('select '+schema+'.nova_retail_review($1,1,$2,$3,$4)',[id(1),id(5),'approve','Fixture native lock test']);await a.query('commit');
    const r=await pending;assert.equal(r.ok,false);assert.equal(r.error.message,'EDIT_CLOSED_OR_PENDING');assert.equal((await a.query('select count(*) n from '+schema+'.nova_pending_edits')).rows[0].n,'0');result.checks.push('terminal writer wins: blocked edit rejected without changes');
   }else{
    await a.query(call(schema),args);
    if(scenario==='edit_first')pending=b.query('select '+schema+'.nova_retail_review($1,1,$2,$3,$4)',[id(1),id(5),'approve','Fixture stale review']).then(x=>({ok:true,x}),error=>({ok:false,error})).finally(()=>done=true);
    else pending=b.query('select '+schema+'.nova_retail_save($1,$2,$3,$4)',[id(11),'f'.repeat(64),{state:'authorized',canProcess:true},{}]).then(x=>({ok:true,x}),error=>({ok:false,error})).finally(()=>done=true);
    await waitBlocked(()=>done);await a.query('commit');const r=await pending;assert.equal(r.ok,false);assert.equal(r.error.message,scenario==='edit_first'?'REVISION_CHANGED':'EDIT_EVIDENCE_CHANGED');
    if(scenario==='create_first')assert.equal((await a.query('select 1 from '+schema+'.nova_retail_cases where source_id=$1',[id(11)])).rowCount,0);
    result.checks.push(scenario==='edit_first'?'edit wins: concurrent old manual approval rejected':'pre-intake edit wins: concurrent stale first authorization rejected');
   }
  }catch(e){try{await a.query('rollback');}catch{}throw e;}finally{await a.end();await b.end();}
 }
 result.status='PASS';fs.writeFileSync(r+'concurrency-receipt.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
}finally{await admin.end();}
