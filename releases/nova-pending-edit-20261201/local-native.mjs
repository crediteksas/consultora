import fs from'node:fs';import path from'node:path';import assert from'node:assert/strict';import {createRequire}from'node:module';
const require=createRequire('/private/tmp/nova-edit-pg-tools/package.json'),{Client}=require('pg'),r=new URL('.',import.meta.url).pathname,read=p=>fs.readFileSync(r+p,'utf8');
const config={host:'127.0.0.1',port:57736,user:'postgres',database:'postgres'};
const quote=v=>'"'+v.replaceAll('"','""')+'"';
function tableSql(){
 let s='';for(const t of [...JSON.parse(read('table-shapes.json')),...JSON.parse(read('previous-table-shapes.json'))]){
  const cols=t.columns.map(c=>{let x=quote(c.name)+' '+c.type;if(c.identity)x+=' generated '+(c.identity==='a'?'always':'by default')+' as identity';else if(c.default){if(c.default.startsWith('nextval(')){const seq=t.table_name+'_'+c.name+'_seq';s+='create sequence public.'+quote(seq)+';\n';x+=" default nextval('public."+seq+"')";}else x+=' default '+c.default;}if(c.notnull)x+=' not null';return x;});
  cols.push(...(t.constraints||[]).map(c=>'constraint '+quote(c.name)+' '+c.definition));s+='create table public.'+quote(t.table_name)+'('+cols.join(',')+');\n';
 }return s;
}
const metadata=[...JSON.parse(read('sql-before.json')),...JSON.parse(read('writers-before.json')),...JSON.parse(read('query-writer-before.json'))];
const functions=new Map(metadata.map(x=>[x.proname,x.definition]));
async function baseline(c){
 await c.query("create schema kora_private;create schema extensions;create schema storage;create extension pgcrypto with schema extensions;grant usage on schema kora_private,extensions,storage to service_role;create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));grant select on storage.objects to service_role;");
 await c.query(tableSql());
 await c.query("create function public.nova_retail_consent_current(p_source uuid) returns boolean language sql set search_path='' as $$ select coalesce((select revoked_at is null and consent->>'granted'='true' and consent->>'revoked'='false' from public.kora_nova_sources where solicitud_id=p_source),false) $$;");
 await c.query("create function public.kora_nova_snapshot(p_source uuid,p_ready timestamptz) returns jsonb language sql set search_path='' as $$select '{}'::jsonb$$;");
 for(const name of ['nova_retail_save','nova_retail_review','nova_retail_confirm_delivery','nova_retail_request_queries','kora_nova_finalize'])await c.query(functions.get(name));
 for(const f of JSON.parse(read('previous-release-functions.json')))await c.query(f.definition);
 const noticeSql=fs.readFileSync(path.resolve(r,'../../supabase/migrations/20261201163501_nova_claim_only_routable_notifications.sql'),'utf8');const oldClaim=noticeSql.split('$expected_nova$')[1];await c.query(oldClaim);
 await c.query('revoke all on all functions in schema public from public,anon,authenticated;grant execute on all functions in schema public to service_role;grant select,insert,update on all tables in schema public to service_role;grant usage,select on all sequences in schema public to service_role;');
}
async function run(){const admin=new Client(config);await admin.connect();
 try{
  assert.match((await admin.query('show server_version')).rows[0].server_version,/^17\.6/);
  for(const role of ['anon','authenticated','service_role']){const exists=(await admin.query('select 1 from pg_roles where rolname=$1',[role])).rowCount;if(!exists)await admin.query('create role '+role+' nologin'+(role==='service_role'?' bypassrls':''));}
  const report={engine:'PostgreSQL 17.6 native ARM64',scope:'Isolated reconstruction of captured table columns/checks/keys and exact target function definitions; fixture dependencies for consent/snapshot, not full ERP reconstruction or live customer test',scenarios:{}};
  for(const scenario of ['upgrade','rebuild']){
   const db='nova_pending_edit_'+scenario+'_'+Date.now().toString(36);
   const active=(await admin.query('select 1 from pg_database where datname=$1',[db])).rowCount;if(active)throw Error('Test database already exists; preserve it and choose fresh run suffix');
   await admin.query('create database '+db);const c=new Client({...config,database:db});await c.connect();
   try{
    await baseline(c);
    if(scenario==='upgrade')await c.query('alter default privileges in schema public grant execute on functions to anon,authenticated;');
    else await c.query('alter default privileges revoke execute on functions from public;');
    const catalog=fs.readFileSync(path.resolve(r,'../../scripts/supabase-compat/catalog-query.sql'),'utf8');
    const before=Object.values((await c.query(catalog)).rows[0])[0];delete before.captured_at;
    await c.query(fs.readFileSync(path.resolve(r,'../../supabase/migrations/20261201163501_nova_claim_only_routable_notifications.sql'),'utf8'));
    await c.query(read('migration.sql'));
    const after=Object.values((await c.query(catalog)).rows[0])[0];delete after.captured_at;
    for(const name of ['nova_retail_notification_claim','nova_retail_save','nova_retail_review','nova_retail_confirm_delivery','nova_retail_request_queries','kora_nova_finalize']){const a=before.functions.find(f=>f.name===name),b=after.functions.find(f=>f.name===name);assert.deepEqual(b.grants,a.grants,name+' ACL changed');assert.equal(b.owner,a.owner);assert.equal(b.security_definer,a.security_definer);assert.deepEqual(b.config,a.config);}
    const rs=await c.query(read('native-test.sql'));const last=rs.filter(x=>x.rows?.length).at(-1).rows[0];const checks=Object.values(last)[0];assert.equal(checks.status,'PASS');assert.ok(checks.tests>=25);
    report.scenarios[scenario]=checks;
    for(const [suffix,value]of Object.entries({before,after}))fs.writeFileSync(r+'native-'+scenario+'-'+suffix+'.json',JSON.stringify(value,null,2)+'\n');
   }finally{await c.end();}
  }
  fs.writeFileSync(r+'native-receipt.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
 }finally{await admin.end();}}
await run();
