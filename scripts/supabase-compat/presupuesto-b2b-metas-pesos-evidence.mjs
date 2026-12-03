import {PGlite} from '@electric-sql/pglite';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {checkPermissionContract} from './check-permission-contract.mjs';
const folder='tests/fixtures/supabase-compat/presupuesto-b2b-metas-pesos';
const migrations=['supabase/migrations/20261203203232_presupuesto_b2b_categorias.sql','supabase/migrations/20261203210757_presupuesto_b2b_metas_pesos.sql'];
const testPath='tests/security/supabase-compatibility-presupuesto-b2b-metas-pesos.test.mjs';
const read=p=>readFileSync(p,'utf8'),hash=s=>createHash('sha256').update(s).digest('hex');
export async function capture(scenario){
 const db=await PGlite.create();
 try{
  if(scenario==='rebuild')await db.exec('alter default privileges revoke execute on functions from public');
  await db.exec(read(folder+'/baseline.sql'));
  const query=read('scripts/supabase-compat/catalog-query.sql');
  const catalog=async()=>{const c=Object.values((await db.query(query)).rows[0])[0];delete c.captured_at;return c;};
  const before=await catalog();for(const m of migrations)await db.exec(read(m));const after=await catalog();
  const funcs=after.functions.filter(f=>['guardar_b2b_categorias','guardar_presupuesto_b2b_categorias','guardar_b2b_metas_pesos','guardar_presupuesto_b2b_metas_pesos'].includes(f.name));assert.equal(funcs.length,4);
  const table=after.relations.find(r=>r.schema==='public'&&r.name==='b2b_presupuestos');assert.ok(table);
  await db.exec("select set_config('test.uid','00000000-0000-0000-0000-000000000001',false)");
  await db.query("select public.guardar_presupuesto_b2b_metas_pesos('2026-10-01',140000000,25,400,100000000,40000000,'original',1)");
  const row=(await db.query('select meta_unidades,meta_celulares,meta_accesorios,meta_ventas_celulares,meta_ventas_accesorios,revision from public.b2b_presupuestos')).rows[0];
  assert.equal(row.meta_unidades,100);assert.equal(row.meta_celulares,25);assert.equal(row.meta_accesorios,400);assert.equal(Number(row.meta_ventas_celulares),100000000);assert.equal(Number(row.meta_ventas_accesorios),40000000);assert.equal(row.revision,2);
  await db.query("select public.guardar_presupuesto_b2b_metas_pesos('2026-10-01',140000000,25,400,100000000,40000000,'original',1)");
  assert.equal((await db.query('select count(*)::int n from public.audit_log')).rows[0].n,1);
  await assert.rejects(db.query("select public.guardar_presupuesto_b2b_metas_pesos('2026-10-01',140000000,25,400,1,40000000,'original',1)"));
  await assert.rejects(db.query("select public.guardar_presupuesto_b2b_metas_pesos('2026-11-01',10,1,4,1.2,4,'',0)"));
  await db.exec("select set_config('test.uid','00000000-0000-0000-0000-000000000002',false)");
  await assert.rejects(db.query("select public.guardar_presupuesto_b2b_metas_pesos('2026-11-01',10,1,4,5,5,'',0)"));
  await db.exec('set role anon');await assert.rejects(db.query('select public.guardar_presupuesto_b2b_metas_pesos(null,null,null,null,null,null,null,null)'),{code:'42501'});await db.exec('reset role');
  const objects=[table,...funcs.map(f=>({...f,kind:'function'}))];
  const contract={schema_version:1,project:'kora',objects:objects.map(o=>({...o,grants:o.grants.filter(g=>g.grantee!==o.owner),column_acls:{},isolation_test:testPath,justification:'Dos metas en pesos; guardado restringido a Gerencia activa con auditoría, control de revisión y conservación histórica.'}))};
  const created=funcs.map(f=>({schema:f.schema,name:f.name,kind:'function',identity:f.identity}));
  const checked=checkPermissionContract({before,after,contract,created});assert.ok(checked.ok,checked.errors.join('\n'));
  return {before,after,contract,created};
 }finally{await db.close();}
}
if(process.argv.includes('--emit')){
 mkdirSync(folder,{recursive:true});
 const pin=(path,value)=>{const s=JSON.stringify(value,null,2)+'\n';writeFileSync(path,s);return{path,sha256:hash(s)};};
 const config='config/kora-permission-release.json',root=JSON.parse(read(config));
 const prior=root.additional_releases.find(x=>x.path==='tests/fixtures/supabase-compat/presupuesto-b2b-categorias/release.json');assert.ok(prior);
 const release={schema_version:1,project:'kora',scope:'Pruebas combinadas aisladas con datos ficticios; no reproduce toda la base productiva.',supersedes:[prior],migration_sha256:Object.fromEntries(migrations.map(m=>[m,hash(read(m))])),isolation_tests:[{path:testPath,sha256:hash(read(testPath))}],test_runner_sha256:hash(read('scripts/run-kora-local-tests.mjs'))};
 for(const scenario of ['upgrade','rebuild']){release[scenario]={};for(const[k,v] of Object.entries(await capture(scenario)))release[scenario][k]=pin(folder+'/'+scenario+'-'+k+'.json',v);}
 const ref=pin(folder+'/release.json',release);root.additional_releases=root.additional_releases.filter(x=>x.path!==ref.path);root.additional_releases.push(ref);pin(config,root);
 console.log('Evidencia combinada aislada preparada.');
}
