import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { checkPermissionContract } from '../../scripts/supabase-compat/check-permission-contract.mjs';

export const migration = 'supabase/migrations/20261203213857_factura_proveedor_evidencia.sql';
export const source = 'tests/security/supabase-compatibility-factura-evidencia.test.mjs';
const read = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const uid = '11111111-1111-4111-8111-111111111111';
const invoice = '22222222-2222-4222-8222-222222222222';
const batch = '33333333-3333-4333-8333-333333333333';
const bucket = 'proveedores-soportes-privados';
const stable = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a],[b]) => a.localeCompare(b))) : item);

export async function capture(scenario) {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      grant usage on schema auth, storage to anon, authenticated;
      create function auth.uid() returns uuid language sql stable as $$select '${uid}'::uuid$$;
      create function public.es_central() returns boolean language sql stable as $$select current_setting('test.central',true)='yes'$$;
      create table public.facturas_proveedor(id uuid primary key, total numeric, saldo numeric, origen_registro text);
      create table storage.objects(bucket_id text, name text, owner_id text);
      alter table storage.objects enable row level security;
      grant select,insert,update,delete on storage.objects to authenticated,anon;
      grant select on public.facturas_proveedor to authenticated;
      create policy storage_owner_mutation_fixture on storage.objects for all to authenticated
        using (owner_id=auth.uid()::text) with check (owner_id=auth.uid()::text);
    `);
    if (scenario === 'upgrade') {
      await db.exec(`alter default privileges in schema public grant all on tables to anon, authenticated, service_role;`);
    } else {
      await db.exec(`alter default privileges revoke execute on functions from public;`);
    }
    await db.exec(read('supabase/migrations/20261127120333_proveedores_soportes_privados.sql'));
    const snap = async () => {
      const result = Object.values((await db.query(read('scripts/supabase-compat/catalog-query.sql'))).rows[0])[0];
      delete result.captured_at;
      return result;
    };
    const before = await snap();
    await db.exec(read(migration));
    const after = await snap();
    const table = after.relations.find(x => x.schema === 'public' && x.name === 'factura_proveedor_evidencia');
    assert.ok(table.rls);
    assert.equal(table.policy_count, 2);
    const grants = table.grants.filter(x => x.grantee !== table.owner);
    assert.deepEqual(grants.filter(x => x.grantee !== 'service_role').map(x => [x.grantee,x.privilege]), [['authenticated','SELECT']]);
    const columnAcl = Object.fromEntries(table.columns.filter(column => column.acl).map(column => [column.name, column.acl]));
    assert.deepEqual(Object.keys(columnAcl).sort(), ['carga_id','cufe','factura_id']);
    const fields = {schema: table.schema, name: table.name, kind: table.kind};
    const contract = {schema_version:1,project:'kora',allow_catalog_changes:{policies:stable(after.policies)},objects:[{
      ...table, grants, column_acls:columnAcl, isolation_test:source,
      justification:'Central-only read and append; the invoice remains immutable in this workflow.',
    }]};
    const created = [fields];
    const checked = checkPermissionContract({before,after,contract,created});
    assert.ok(checked.ok, checked.errors.join('; '));

    await db.query('insert into public.facturas_proveedor values ($1,12345,345,null)', [invoice]);
    await db.exec("set role anon");
    await assert.rejects(db.query('select * from factura_proveedor_evidencia'), {code:'42501'});
    await db.exec("reset role; set role authenticated; set test.central='yes'");
    const insert = 'insert into factura_proveedor_evidencia(factura_id,carga_id,cufe) values ($1,$2,$3)';
    const args = [invoice,batch,'a'.repeat(96)];
    await assert.rejects(db.query(insert,args), {code:'42501'});
    for (const ext of ['pdf','xml']) {
      await db.query('insert into storage.objects values ($1,$2,$3)', [bucket,`compras/evidencia/${invoice}/${batch}.${ext}`,uid]);
    }
    await db.exec("set test.central='no'");
    await assert.rejects(db.query(insert,args), {code:'42501'});
    await db.exec("set test.central='yes'");
    await db.query(insert,args);
    await assert.rejects(db.query(insert,args), {code:'23505'});
    assert.equal((await db.query('delete from storage.objects returning name')).rows.length,0);
    assert.equal((await db.query('update storage.objects set name=name returning name')).rows.length,0);
    assert.equal((await db.query('select count(*)::int n from storage.objects')).rows[0].n,2);
    assert.deepEqual((await db.query('select total,saldo from public.facturas_proveedor')).rows,[{total:'12345',saldo:'345'}]);
    return {before,after,contract,created};
  } finally {
    await db.close();
  }
}

for (const scenario of ['upgrade','rebuild']) {
  test('evidencia ficticia de factura en ' + scenario, () => capture(scenario));
}
