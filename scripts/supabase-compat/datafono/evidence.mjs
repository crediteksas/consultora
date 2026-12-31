import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, mkdirSync, readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {checkPermissionContract} from '../check-permission-contract.mjs';
import {verifySupabasePermissionRelease} from '../release-gate.mjs';

const captureDir=process.argv[2];
if(!captureDir) throw new Error('Indica el directorio de capturas de native.py');
const read=path=>readFileSync(path,'utf8');
const json=path=>JSON.parse(read(path));
const hash=text=>createHash('sha256').update(text).digest('hex');
const folder='tests/fixtures/supabase-compat/datafono';
const previous='tests/fixtures/supabase-compat/brilla-extemporanea/release.json';
const prior=json(previous);
const ecPath='tests/fixtures/supabase-compat/ecredit/release.json';
const ec=json(ecPath);
const configPath='config/kora-permission-release.json';
const config=json(configPath);
const testPath='tests/security/supabase-compatibility-datafono.test.mjs';
const pin=path=>({path,sha256:hash(read(path))});
function save(path,data){
  writeFileSync(path,JSON.stringify(data,null,2)+'\n');
  return pin(path);
}
const key=o=>JSON.stringify([o.schema,o.name,o.identity]);
const objects=c=>[...c.relations,...c.functions.map(f=>({...f,kind:'function'}))];
const stable=obj=>JSON.stringify(obj,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const manifest={schema_version:1,project:'kora',scope:'PostgreSQL 17 aislado. Reproduce las migraciones de anulaciones y proveedores y Brilla, eCredit y devolución de inicial y Brilla extemporánea y Datáfono con datos ficticios.',
  supersedes:[...prior.supersedes,pin(ecPath)], prior_combined:pin(previous),
  refund_sources:['tests/erp/ventas-devolucion-inicial.test.mjs','tests/erp/fixtures/devolucion-inicial-caja.sql','scripts/supabase-compat/datafono/native.py','scripts/supabase-compat/datafono/previas.sql','tests/erp/datafono.test.mjs'].map(pin), migration_sha256:{...prior.migration_sha256,...ec.migration_sha256},
  isolation_tests:[...prior.isolation_tests,...ec.isolation_tests,pin(testPath)],test_runner_sha256:hash(read('scripts/run-kora-local-tests.mjs'))};
for(const suffix of ['datafono_creditek']){
  const found=readdirSync('supabase/migrations').filter(n=>n.endsWith('_'+suffix+'.sql'));
  assert.equal(found.length,1);
  const path='supabase/migrations/'+found[0];
  manifest.migration_sha256[path]=hash(read(path));
}
mkdirSync(folder,{recursive:true});
for(const scenario of ['upgrade','rebuild']){
  const before=json(resolve(captureDir,scenario+'-before.json')),after=json(resolve(captureDir,scenario+'-after.json'));
  assert.deepEqual(after.schema_grants.filter(g=>!['brilla_priv','ecredit_private'].includes(g.schema)),before.schema_grants);
  assert.equal(after.schema_grants.find(g=>g.schema==='brilla_priv').acl,'{postgres=UC/postgres}');
  const previousObjects=new Map(objects(before).map(o=>[key(o),o]));
  const inherited=new Map(json(prior[scenario].contract.path).objects.map(o=>[key(o),o]));
  const changed=objects(after).filter(o=>inherited.has(key(o))||stable(o)!==stable(previousObjects.get(key(o))));
  const created=changed.map(({schema,name,kind,identity})=>({schema,name,kind,identity}));
  const contract={schema_version:1,project:'kora',objects:changed.map(o=>({...o,grants:o.grants.filter(g=>g.grantee!==o.owner),column_acls:Object.fromEntries((o.columns||[]).filter(c=>c.acl).map(c=>[c.name,c.acl])),
    isolation_test:stable(o)!==stable(previousObjects.get(key(o))) ? testPath : inherited.get(key(o))?.isolation_test || testPath,
    justification:inherited.get(key(o))?.justification || 'Datáfono fuera de caja, conciliación restringida en Banco.'})),
    allow_catalog_changes:Object.fromEntries(['policies','triggers','schema_grants'].map(k=>[k,stable(after[k])]))};
  const res=checkPermissionContract({before,after,contract,created});assert.ok(res.ok,res.errors.join('\n'));
  manifest[scenario]=Object.fromEntries(Object.entries({before,after,contract,created}).map(([k,v])=>[k,save(folder+'/'+scenario+'-'+k+'.json',v)]));
}
const ref=save(folder+'/release.json',manifest);
config.additional_releases=config.additional_releases.filter(r=>r.path!==previous && r.path!==ref.path);
config.additional_releases.push(ref);
save(configPath,config);
const gate=await verifySupabasePermissionRelease({root:process.cwd()});
assert.ok(gate.ok);console.log('Permisos verificados en ambos escenarios.');
