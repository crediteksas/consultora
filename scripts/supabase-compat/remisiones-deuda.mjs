import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {checkPermissionContract} from './check-permission-contract.mjs';
const migration='supabase/migrations/20261215170418_remisiones_proveedor_deuda.sql';
const testPath='tests/security/supabase-compatibility-remisiones-deuda.test.mjs';
const dir='tests/fixtures/supabase-compat/remisiones-deuda';
const read=p=>readFileSync(p,'utf8');
import {PGlite} from '@electric-sql/pglite';
const archivo=name=>read('supabase/migrations/'+name);
export async function model(scenario){
 const db=await PGlite.create();
 await db.exec(read('tests/fixtures/supabase-compat/retenciones-automaticas/baseline.sql'));
 for(const name of ['20261110180316_registro_retenciones_proveedor.sql','20261124164506_proveedores_retencion_automatica.sql'])await db.exec(archivo(name));
  await db.exec(`create table public.origenes(codigo text primary key);
    create table public.productos(id uuid primary key);
    create table public.remisiones(id uuid primary key default gen_random_uuid(), tienda_codigo text, estado text, nota text, creada_por uuid);
    create table public.remision_items(remision_id uuid,producto_id uuid,cantidad int,precio_remision numeric,factura_proveedor_id uuid);
    alter table perfiles add column tienda_codigo text;`);
  const b2b=await archivo('20260903195442_flujo_pedidos_compras_b2b_kora.sql');
  await db.exec(b2b.slice(0,b2b.indexOf('alter table public.pedidos_b2b enable row level security'))+'commit;');
  for(const file of ['20261204220500_retefuente_compras_minimo_uvt.sql','20261204222000_iva_factura_compra.sql','20261205031145_documento_proveedor_recepcion_b2b.sql'])await db.exec(await archivo(file));

 if(scenario==='upgrade')await db.exec(`insert into facturas_proveedor(proveedor_id,numero,fecha,total,saldo,origen_registro,valor_remision_definitiva,huella_remision_definitiva)
 select id,'REM',current_date,0,0,'remision_definitiva',800,'ficticio' from proveedores where nombre='OTRO FICTICIO';
 insert into facturas_proveedor(proveedor_id,numero,fecha,total,saldo,origen_registro)
 select id,'ANT',current_date,0,-300,'anticipo_proveedor' from proveedores;`);
 return db;
}
export async function migrate(db,synthetic=false){
 let sql=read(migration);
 if(synthetic){
  const scope=sql.split('select h.huella into huella from (')[1].split(') h;')[0];
  const [{huella}]=(await db.query(scope)).rows;
  sql=sql.replace(/distinct from '[0-9a-f]{32}'/,"distinct from '"+huella+"'");
 }
 await db.exec('begin;'+sql+'commit;');
}
const hash=v=>createHash('sha256').update(v).digest('hex');
const save=(p,v)=>{const body=JSON.stringify(v,null,2)+'\n';writeFileSync(p,body);return {path:p,sha256:hash(body)}};
if(process.argv.includes('--emit')){
 mkdirSync(dir,{recursive:true});
 const release={schema_version:1,project:'kora',scope:'Remisiones y anticipos de proveedor. Modelo ficticio local.',migration_sha256:{[migration]:hash(read(migration))},isolation_tests:[{path:testPath,sha256:hash(read(testPath))}],test_runner_sha256:hash(read('scripts/run-kora-local-tests.mjs'))};
 for(const scenario of ['upgrade','rebuild']){
 const db=await model(scenario);
 try{
 const catalog=async()=>{const v=Object.values((await db.query(read('scripts/supabase-compat/catalog-query.sql'))).rows[0])[0];delete v.captured_at;return v};
 const before=await catalog();await migrate(db,scenario==='upgrade');const after=await catalog();
 assert.deepEqual(before.relations,after.relations);
 assert.equal(after.triggers.length,before.triggers.length+1);
 const stable=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
 const objects=after.functions.filter(fn=>['compensar_remision','reconocer_remision_proveedor'].includes(fn.name)).map(fn=>{
 const old=before.functions.find(b=>b.name===fn.name&&b.schema===fn.schema);
 if(old)assert.deepEqual(fn.grants,old.grants);
 else {assert.ok(['compensar_remision','reconocer_remision_proveedor'].includes(fn.name));assert.equal(fn.security_definer,false);assert.deepEqual(fn.grants.filter(g=>g.grantee!==fn.owner),[])}
 return {...fn,kind:'function',grants:fn.grants.filter(g=>g.grantee!==fn.owner),column_acls:{},isolation_test:testPath,justification:'Mantiene permisos existentes para recepción y retenciones. Compensación interna sin acceso directo.'}
 });
 assert.equal(objects.length,2);
 const created=objects.map(({schema,name,kind,identity})=>({schema,name,kind,identity}));
 const contract={schema_version:1,project:'kora',objects,allow_catalog_changes:{triggers:stable(after.triggers)}};
 const result=checkPermissionContract({before,after,contract,created});assert.ok(result.ok,result.errors.join('\n'));
 release[scenario]=Object.fromEntries(Object.entries({before,after,contract,created}).map(([key,v])=>[key,save(dir+'/'+scenario+'-'+key+'.json',v)]));
 }finally{await db.close()}
 }
 const ref=save(dir+'/release.json',release);
 const path='config/kora-permission-release.json',config=JSON.parse(read(path));
 config.additional_releases=config.additional_releases.filter(o=>o.path!==ref.path).concat(ref);
 save(path,config);
}
