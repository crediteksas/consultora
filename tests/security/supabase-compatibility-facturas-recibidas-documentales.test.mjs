import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { checkPermissionContract } from '../../scripts/supabase-compat/check-permission-contract.mjs';

export const migration = 'supabase/migrations/20261204012359_facturas_recibidas_documentales.sql';
export const source = 'tests/security/supabase-compatibility-facturas-recibidas-documentales.test.mjs';
const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const uid = '11111111-1111-4111-8111-111111111111';
const proveedor = '22222222-2222-4222-8222-222222222222';
const factura = '33333333-3333-4333-8333-333333333333';
const lote = '44444444-4444-4444-8444-444444444444';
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
      create table public.proveedores(id uuid primary key, nit text);
      create table public.facturas_proveedor(id uuid primary key, proveedor_id uuid, numero text, total numeric, saldo numeric, origen_registro text);
      create table storage.objects(bucket_id text, name text, owner_id text);
      alter table storage.objects enable row level security;
      grant select,insert,update,delete on storage.objects to authenticated,anon;
      grant select on public.facturas_proveedor, public.proveedores to authenticated;
    `);
    if (scenario === 'upgrade') {
      await db.exec('alter default privileges in schema public grant all on tables to anon, authenticated, service_role');
    } else {
      await db.exec('alter default privileges revoke execute on functions from public');
      await db.exec('grant execute on function auth.uid(), public.es_central() to authenticated');
    }
    await db.exec(read('supabase/migrations/20261127120333_proveedores_soportes_privados.sql'));
    await db.exec(read('supabase/migrations/20261203213857_factura_proveedor_evidencia.sql'));
    const snapshot = async () => {
      const data = Object.values((await db.query(read('scripts/supabase-compat/catalog-query.sql'))).rows[0])[0];
      delete data.captured_at;
      return data;
    };
    const before = await snapshot();
    await db.exec(read(migration));
    const after = await snapshot();
    const table = after.relations.find(x => x.schema === 'public' && x.name === 'facturas_recibidas_documentales');
    assert.equal(table.rls,true);
    assert.equal(table.policy_count,2);
    const grants = table.grants.filter(x => x.grantee !== table.owner);
    assert.deepEqual(grants.filter(x => x.grantee !== 'service_role').map(x => [x.grantee,x.privilege]),[['authenticated','SELECT']]);
    const columnAcl = Object.fromEntries(table.columns.filter(c=>c.acl).map(c=>[c.name,c.acl]));
    assert.deepEqual(Object.keys(columnAcl).sort(),['cufe','fecha_emision','folio','id','iva','nit_emisor','nit_receptor','proveedor_id','total']);
    const contract = {schema_version:1,project:'kora',allow_catalog_changes:{policies:stable(after.policies)},objects:[{
      ...table,grants,column_acls:columnAcl,isolation_test:source,justification:'Central-only documentary inserts; original purchase and balances remain unchanged.',
    }]};
    const created = [{schema:table.schema,name:table.name,kind:table.kind}];
    const checked = checkPermissionContract({before,after,contract,created});
    assert.ok(checked.ok,checked.errors.join('; '));
    await db.query("insert into public.proveedores values ($1,'123456789-0')",[proveedor]);
    await db.query("insert into public.facturas_proveedor values ($1,$2,'FACT 777',500000,200000,null)",[factura,proveedor]);
    // Simulate legacy evidence with uppercase CUFE after recording the real schema snapshot.
    await db.exec('alter table public.factura_proveedor_evidencia drop constraint factura_proveedor_evidencia_cufe_check');
    await db.query('insert into public.factura_proveedor_evidencia(factura_id,carga_id,cufe) values ($1,$2,$3)',[factura,lote,'C'.repeat(96)]);
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from facturas_recibidas_documentales'),{code:'42501'});
    await db.exec("reset role; set role authenticated; set test.central='yes'");
    const insert = `insert into facturas_recibidas_documentales(id,proveedor_id,cufe,folio,fecha_emision,nit_emisor,nit_receptor,iva,total)
      values($1,$2,$3,$4,'2026-01-01',$5,'901259859',190,1190)`;
    const args = [lote,proveedor,'a'.repeat(96),'FE888','123456789'];
    await assert.rejects(db.query(insert,args),{code:'42501'});
    for (const ext of ['pdf','xml']) {
      await db.query('insert into storage.objects values ($1,$2,$3)',
        ['proveedores-soportes-privados',`compras/evidencia/historico/${lote}.${ext}`,uid]);
    }
    await db.exec("set test.central='no'");
    await assert.rejects(db.query(insert,args),{code:'42501'});
    await db.exec("set test.central='yes'");
    await assert.rejects(db.query(insert,[lote,proveedor,'b'.repeat(96),'FE777','123456789']),{code:'42501'});
    await assert.rejects(db.query(insert,[lote,proveedor,'b'.repeat(96),'FE888','999999999']),{code:'42501'});
    await assert.rejects(db.query(insert,[lote,proveedor,'c'.repeat(96),'FE888','123456789']),{code:'42501'});
    await db.query(insert,args);
    await assert.rejects(db.query(insert,args),{code:'23505'});
    await assert.rejects(db.query('delete from facturas_recibidas_documentales'),{code:'42501'});
    assert.deepEqual((await db.query('select total,saldo from facturas_proveedor')).rows,[{total:'500000',saldo:'200000'}]);
    assert.equal((await db.query('select count(*)::int n from facturas_recibidas_documentales')).rows[0].n,1);
    return {before,after,contract,created};
  } finally { await db.close(); }
}

for (const scenario of ['upgrade','rebuild']) {
  test('archivo fiscal ficticio sin movimientos: ' + scenario, () => capture(scenario));
}
