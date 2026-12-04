import {PGlite} from '/Users/oscarm/Creditek/baseline/consultora/node_modules/@electric-sql/pglite/dist/index.js';
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const root='/Users/oscarm/.codex/worktrees/ventas-anulacion-cierre/consultora';
const out=root+'/releases/ventas-anulacion-cierre-20261204';
const read=p=>readFileSync(root+'/'+p,'utf8');
const {sqlStatements}=await import(pathToFileURL(root+'/scripts/supabase-compat/sql-statements.mjs'));
const {fullSetup}=await import(pathToFileURL(root+'/releases/cartera-access-20261126/compatibility-session-role/full-fixture.mjs'));
const calls=[];const original=PGlite.create.bind(PGlite);
PGlite.create=async(...args)=>{const db=await original(...args),exec=db.exec.bind(db),query=db.query.bind(db);db.exec=async(q,...a)=>{calls.push(q);return exec(q,...a)};db.query=async(q,...a)=>{if(/^select public\.cobra_krediya_save_cut\(/.test(q))calls.push(q);return query(q,...a)};return db};
const {db}=await fullSetup({install:false});
const shared=new Set(['public.perfiles','public.origenes','public.liquidation_operations','public.credit_portfolio_obligations']);
const dropped=[];
try{
 await db.exec("alter table public.origenes add column tipo text default 'propia',add column activo boolean default true;alter table public.liquidation_operations add column imei text,add column credito_id uuid;");
 for(const st of sqlStatements(read('releases/ventas-anulacion-cierre-20261204/native-fixture.sql'))){
  let q=st.raw;
  if(/^create role /i.test(q)||/^create schema (auth|kora_private)\b/i.test(q)||/^create function auth\.uid/i.test(q)||/^alter table public\.perfiles add column tienda_codigo/i.test(q))continue;
  const table=q.match(/^create table ([a-z_][a-z_0-9]*\.[a-z_][a-z_0-9]*)\(/i)?.[1];
  if(table){
   if(shared.has(table))continue;
   const [{present}]=(await db.query('select to_regclass($1)::text present',[table])).rows;
   if(present){
    const shape=(await db.query('select attname from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped order by attnum',[table])).rows.map(r=>r.attname);
    if(JSON.stringify(shape)!=='["id","secret"]')throw Error('Refuse replace non-placeholder '+table);
    await db.exec('drop table '+table);dropped.push(table);
   }
  }
  q=q.replace('insert into public.origenes values','insert into public.origenes(codigo,tipo,activo) values');
  // The historical full fixture already uses the exact rol_actual definition.
  if(/^CREATE OR REPLACE FUNCTION public\.rol_actual\(/i.test(q))continue;
  await db.exec(q);
 }
 await db.exec('reset role;');
 for(const table of dropped)await db.exec(`alter table ${table} enable row level security;grant select,insert,update,delete on ${table} to authenticated;create policy existing_authenticated_access on ${table} for all to authenticated using(true) with check(true);`);
 const result=calls.map(s=>s.replace(/set session authorization postgres;/g,'reset session authorization;').trim().replace(/;?$/,';')).join('\n');
 writeFileSync(out+'/cartera-cash-fixture.sql',result+'\nreset session authorization;reset role;\n');
 writeFileSync(out+'/cartera-cash-fixture-manifest.json',JSON.stringify({scope:'Fictional full Cartera dependency model plus bounded cash tables; not production clone',calls:calls.length,replaced_placeholder_tables:dropped,shared_preserved:[...shared]},null,2)+'\n');
 console.log(JSON.stringify({ok:true,calls:calls.length,tables:dropped.length}));
}catch(e){console.error(JSON.stringify({error:e.message,query:e.query}));process.exitCode=1}finally{await db.close()}
