import fs from 'node:fs';
import assert from 'node:assert/strict';
import pg from '/private/tmp/nova-edit-pg-tools/node_modules/pg/lib/index.js';
const root=new URL('.',import.meta.url),baseline=fs.readFileSync(new URL('baseline.sql',root),'utf8'),candidate=fs.readFileSync(new URL('candidate.sql',root),'utf8');
const migration=fs.readFileSync(new URL('aura-migrations/20261201223556_nova_family_reference_replacement.sql',root),'utf8');
assert.equal(migration.slice(migration.lastIndexOf('CREATE OR REPLACE FUNCTION')).trim(),candidate.trim());
const cfg={host:'/private/tmp/nova-edit-pg-tools/socket',port:55439,user:'postgres'};
const admin=new pg.Client({...cfg,database:'postgres'});await admin.connect();
const db='nova_family_replacement_test';
try{await admin.query('create database '+db);}catch(e){if(e.code!=='42P04')throw e;}finally{await admin.end();}
const c=new pg.Client({...cfg,database:db});await c.connect();
const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),hash=n=>String(n).repeat(64);
try{
 await c.query(`begin;
 create table public.nova_reference_verifications(id uuid primary key,application_id uuid,reference_type text,contact_hash text,consent_status text,verification_status text,attempts int,superseded_at timestamptz,updated_at timestamptz);
 create table public.nova_reference_dialogues(reference_id uuid,contact_hash text,state jsonb,status text,outcome text,updated_at timestamptz);
 create table public.nova_retail_reference_dispatch(reference_id uuid,state text,attempts int,delivered_at timestamptz,updated_at timestamptz);
 create table public.nova_registration_receipts(application_id uuid,source_application_id uuid);
 create table public.nova_credit_applications(id uuid,store_code text);`);
 await c.query(baseline);
 const fixture=async({type='family',relationship='coworker',knows=true,confirmed=true,contact=hash(1),store='CK-05',status='completed',outcome='response_collected',superseded=false}={})=>{
  await c.query('truncate nova_reference_verifications,nova_reference_dialogues,nova_retail_reference_dispatch,nova_registration_receipts,nova_credit_applications');
  await c.query('insert into nova_credit_applications values($1,$2)',[u(1),store]);
  await c.query('insert into nova_registration_receipts values($1,$2)',[u(1),u(2)]);
  await c.query(`insert into nova_reference_verifications(id,application_id,reference_type,contact_hash,superseded_at) values($1,$2,$3,$4,$5)`,[u(3),u(1),type,hash(1),superseded?new Date():null]);
  await c.query('insert into nova_reference_dialogues(reference_id,contact_hash,state,status,outcome) values($1,$2,$3,$4,$5)',[u(3),contact,{answers:{relationship,knows,contact_confirmed:confirmed}},status,outcome]);
  await c.query("insert into nova_retail_reference_dispatch values($1,'delivered',1,now()-interval '1 minute',now())",[u(3)]);
 };
 const invoke=async(newHash=hash(2),source=u(2))=>c.query('select nova_retail_replace_reference($1,$2,$3,$4,$5)',[source,u(3),u(4),newHash,hash(3)]);
 const denied=async(label,opts,expected,newHash,source)=>{await fixture(opts);await c.query('savepoint attempt');let caught;try{await invoke(newHash,source);}catch(e){caught=e;await c.query('rollback to attempt');}assert.ok(caught,label);assert.match(caught.message,new RegExp(expected),label);assert.equal((await c.query('select count(*)::int n from nova_reference_verifications where id=$1',[u(4)])).rows[0].n,0);console.log('PASS',label);};
 await denied('baseline reproduces completed family coworker failure',{},'REVIEW_REQUIRED');
 await c.query(migration);
 await c.query('savepoint drift');let drift;try{await c.query(migration);}catch(e){drift=e;await c.query('rollback to drift');}assert.match(drift?.message||'',/NOVA_REFERENCE_FUNCTION_DRIFT/);console.log('PASS exact migration and repeated-apply drift protection');
 for(const relationship of ['friend','coworker','other']){await fixture({relationship});await invoke();assert.equal((await c.query('select count(*)::int n from nova_reference_verifications where superseded_at is null')).rows[0].n,1);assert.equal((await c.query('select reference_type from nova_reference_verifications where id=$1',[u(4)])).rows[0].reference_type,'family');console.log('PASS family',relationship);}
 await fixture({type:'personal',relationship:'family'});await invoke();console.log('PASS existing personal-family replacement');
 await denied('personal coworker stays unchanged',{type:'personal'},'REVIEW_REQUIRED');
 await denied('valid family answer preserved',{relationship:'family'},'REVIEW_REQUIRED');
 await denied('unknown relation requires review',{relationship:'unknown'},'REVIEW_REQUIRED');
 await denied('unconfirmed contact remains blocked',{confirmed:false},'REVIEW_REQUIRED');
 await denied('unknown customer remains blocked',{knows:false},'REVIEW_REQUIRED');
 await denied('mismatched contact remains blocked',{contact:hash(4)},'REVIEW_REQUIRED');
 await denied('wrong source remains blocked',{},'OUT_OF_SCOPE',undefined,u(9));
 await denied('wrong store remains blocked',{store:'UNAUTHORIZED'},'OUT_OF_SCOPE');
 await denied('same contact remains blocked',{},'INVALID_REPLACEMENT',hash(1));
 await denied('customer number remains blocked',{},'INVALID_REPLACEMENT',hash(3));
 await denied('superseded reference remains blocked',{superseded:true},'INVALID_REPLACEMENT');
 await denied('unanswered young reference remains waiting',{status:'active',outcome:null},'WAIT_FOR_REFERENCE');
 await c.query('rollback');console.log('19 isolated checks passed (migration equality, drift protection, 17 native behavior checks); no production rows touched');
}finally{await c.end();}
