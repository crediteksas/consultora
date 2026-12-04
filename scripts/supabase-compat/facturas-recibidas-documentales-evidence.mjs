import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { capture, migration, source } from '../../tests/security/supabase-compatibility-facturas-recibidas-documentales.test.mjs';
import { verifySupabasePermissionRelease } from './release-gate.mjs';

const folder = 'tests/fixtures/supabase-compat/facturas-recibidas-documentales';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const pin = (path, object) => {
  const bytes = JSON.stringify(object, null, 2) + '\n';
  writeFileSync(path, bytes);
  return {path, sha256:hash(bytes)};
};
mkdirSync(folder,{recursive:true});
const release = {
  schema_version:1,project:'kora',
  scope:'Isolated fictional upgrade and rebuild for immutable supplier documentary archive.',
  migration_sha256:{[migration]:hash(readFileSync(migration))},
  isolation_tests:[{path:source,sha256:hash(readFileSync(source))}],
  test_runner_sha256:hash(readFileSync('scripts/run-kora-local-tests.mjs')),
};
for (const scenario of ['upgrade','rebuild']) {
  release[scenario] = Object.fromEntries(Object.entries(await capture(scenario)).map(
    ([key,value]) => [key,pin(`${folder}/${scenario}-${key}.json`,value)]));
}
const ref = pin(folder + '/release.json',release);
const entry = 'config/kora-permission-release.json';
const root = JSON.parse(readFileSync(entry,'utf8'));
root.additional_releases = [...root.additional_releases.filter(item => item.path !== ref.path),ref];
pin(entry,root);
await verifySupabasePermissionRelease({root:process.cwd()});
console.log('Permission evidence release gate PASS');
