import {PGlite} from '@electric-sql/pglite';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {checkPermissionContract} from './check-permission-contract.mjs';
const folder='tests/fixtures/supabase-compat/presupuesto-b2b-categorias';
const migration='supabase/migrations/20261203203232_presupuesto_b2b_categorias.sql';
const testPath='tests/security/supabase-compatibility-presupuesto-b2b-categorias.test.mjs';
const read=p=>readFileSync(p,'utf8'),hash=s=>createHash('sha256').update(s).digest('hex');
export async function capture(scenario){
 const db=await PGlite.create();
 try{
  if(scenario==='rebuild')await db.exec('alter default privileges revoke execute on functions from public');
  await db.exec(read(folder+'/baseline.sql'));
  const query=read('scripts/supabase-compat/catalog-query.sql');
  const catalog=async()=>{const c=Object.values((await db.query(query)).rows[0])[0];delete c.captured_at;return c;};
  const before=await catalog();await db.exec(read(migration));const after=await catalog();
  const funcs=after.functions.filter(f=>['guardar_b2b_categorias','guardar_presupuesto_b2b_categorias'].includes(f.name));
  assert.equal(funcs.length,2);
  const table=after.relations.find(r=>r.schema==='public'&&r.name==='b2b_presupuestos');assert.ok(table);
  await db.exec("select set_config('test.uid','00000000-0000-0000-0000-000000000001',false)");
  await db.query("select public.guardar_presupuesto_b2b_categorias('2026-10-01',140000000,25,400,'original',1)");
  const row=(await db.query('select meta_unidades,meta_celulares,meta_accesorios,revision from public.b2b_presupuestos')).rows[0];
  assert.deepEqual(row,{meta_unidades:100,meta_celulares:25,meta_accesorios:400,revision:2});
  await db.query("select public.guardar_presupuesto_b2b_categorias('2026-10-01',140000000,25,400,'original',1)");
  assert.equal((await db.query('select count(*)::int n from public.audit_log')).rows[0].n,1);
  await assert.rejects(db.query("select public.guardar_presupuesto_b2b_categorias('2026-10-01',140000000,26,400,'original',1)"));
  await assert.rejects(db.query("select public.guardar_presupuesto_b2b_categorias('2026-11-01',10,-1,4,'',0)"));
  await db.exec("select set_config('test.uid','00000000-0000-0000-0000-000000000002',false)");
  await assert.rejects(db.query("select public.guardar_presupuesto_b2b_categorias('2026-11-01',10,1,4,'',0)"));
  await db.exec('set role anon');await assert.rejects(db.query('select public.guardar_presupuesto_b2b_categorias(null,null,null,null,null,null)'),{code:'42501'});await db.exec('reset role');
  const objects=[table,...funcs.map(f=>({...f,kind:'function'}))];
  const contract={schema_version:1,project:'kora',objects:objects.map(o=>({...o,grants:o.grants.filter(g=>g.grantee!==o.owner),column_acls:{},isolation_test:testPath,justification:'Separación de metas; acceso de lectura existente y guardado limitado a Gerencia activa con auditoría y control de revisión.'}))};
  const created=funcs.map(f=>({schema:f.schema,name:f.name,kind:'function',identity:f.identity}));
  const checked=checkPermissionContract({before,after,contract,created});assert.ok(checked.ok,checked.errors.join('\n'));
  return {before,after,contract,created};
 }finally{await db.close();}
}
if(process.argv.includes('--emit')){
 mkdirSync(folder,{recursive:true});
 const pin=(path,value)=>{const s=JSON.stringify(value,null,2)+'\n';writeFileSync(path,s);return{path,sha256:hash(s)};};
 const release={schema_version:1,project:'kora',scope:'Pruebas aisladas con datos ficticios; no reproduce toda la base productiva.',migration_sha256:{[migration]:hash(read(migration))},isolation_tests:[{path:testPath,sha256:hash(read(testPath))}],test_runner_sha256:hash(read('scripts/run-kora-local-tests.mjs'))};
 for(const scenario of ['upgrade','rebuild']){release[scenario]={};for(const[k,v] of Object.entries(await capture(scenario)))release[scenario][k]=pin(folder+'/'+scenario+'-'+k+'.json',v);}
 const ref=pin(folder+'/release.json',release),path='config/kora-permission-release.json',root=JSON.parse(read(path));
 root.additional_releases=root.additional_releases.filter(x=>x.path!==ref.path);root.additional_releases.push(ref);pin(path,root);
 console.log('Evidencia aislada preparada para revisión.');
}
