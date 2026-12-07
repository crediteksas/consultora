import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { fullSetup } from '../../releases/cartera-access-20261126/compatibility-session-role/full-fixture.mjs';
import { checkPermissionContract } from '../../scripts/supabase-compat/check-permission-contract.mjs';

export const migration = 'supabase/migrations/20261207130000_proveedor_folios_documentales.sql';
export const source = 'tests/security/supabase-compatibility-proveedor-folios-documentales.test.mjs';
const read = name => readFile(new URL('../../' + name, import.meta.url), 'utf8');
const readMigration = name => read('supabase/migrations/' + name);
const actor = '10000000-0000-4000-8000-000000000001';
const supplier = '20000000-0000-4000-8000-000000000002';
const archive = '30000000-0000-4000-8000-000000000003';
const bucket = 'proveedores-soportes-privados';
const checksum = '4'.repeat(64);
const cufe = 'a'.repeat(96);
const doc = 'public.proveedor_folios_documentales';
const rpc = 'public.registrar_folio_documental_proveedor';
const fields = 'id, proveedor_id, cufe, folio, fecha_emision, total, retefuente_documental, retefuente_calculada, fuente, pdf_path, pdf_sha256, archivo_historico_id, registrado_por, documentado_por';

// Catalog replay uses the existing, fictional Cartera fixture, including its
// four real RPCs, session role and policies on all managed tables. The separate
// behavioral fixture below exercises the document workflow with sample bytes.
export async function capture(scenario) {
  assert.ok(['upgrade','rebuild'].includes(scenario));
  const {db} = await fullSetup({install:false});
  try {
    const sessionMigration = await readMigration('20261127025816_cartera_dedicated_session_access.sql');
    const grant = 'grant kora_cartera_session to authenticator with admin false,inherit false,set true;';
    assert.equal(sessionMigration.split(grant).length,2);
    // The local PostgreSQL bootstrap user needs the explicit admin membership
    // that the hosted database grants to its non-bootstrap migration role.
    await db.exec(sessionMigration.replace(grant, 'grant kora_cartera_session to postgres with admin true,inherit false,set false;\n' + grant));
    // Extend the original fixture's money-free placeholder tables in place,
    // retaining the existing simulated grants, RLS and Cartera protection.
    for (const table of ['public.proveedores','public.facturas_proveedor']) {
      await db.exec(`alter table ${table} alter column id type uuid using ('00000000-0000-4000-8000-' || lpad(id::text,12,'0'))::uuid;
        alter table ${table} add primary key(id)`);
    }
    await db.exec(`
      alter table public.proveedores add column nit text;
      alter table public.facturas_proveedor add column proveedor_id uuid, add column numero text,
        add column total numeric, add column saldo numeric, add column origen_registro text;
      alter table storage.objects add column name text, add column bucket_id text, add column owner_id text, add column metadata jsonb;
      create function public.es_central() returns boolean language sql stable as $$select current_setting('test.central',true)='yes'$$;
    `);
    if (scenario === 'upgrade') {
      await db.exec('alter default privileges in schema public grant all on tables to anon, authenticated, service_role');
      await db.exec('alter default privileges in schema public grant all on functions to anon, authenticated, service_role');
    } else {
      await db.exec('alter default privileges revoke execute on functions from public');
    }
    for (const old of ['20261127120333_proveedores_soportes_privados.sql', '20261203213857_factura_proveedor_evidencia.sql',
      '20261204012359_facturas_recibidas_documentales.sql']) await db.exec(await readMigration(old));
    // Replay the two exact dedicated-role policies from the subsequent release.
    const ordinary = await readMigration('20261204212000_cartera_gestion_ordinaria.sql');
    const policies = ordinary.match(/create policy cartera_dedicated_deny on public\.factura(?:_proveedor_evidencia|s_recibidas_documentales)\b[^;]+;/gi);
    assert.equal(policies?.length,2);
    for (const policy of policies) await db.exec(policy);
    const query = await read('scripts/supabase-compat/catalog-query.sql');
    const snapshot = async () => {
      const entry = (await db.query(query)).rows[0].snapshot;
      delete entry.captured_at;
      return entry;
    };
    const before = await snapshot();
    await db.exec(await read(migration));
    const after = await snapshot();
    const stable = x => JSON.stringify(x, (_,v) => v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v);
    const table = after.relations.find(r => r.schema === 'public' && r.name === 'proveedor_folios_documentales');
    const fn = after.functions.find(f => f.schema === 'public' && f.name === 'registrar_folio_documental_proveedor');
    assert.equal(table.policy_count,2);
    assert.deepEqual(fn.config,['search_path=""']);
    assert.ok(fn.security_definer);
    const reviewed = (object, privilege, justification) => {
      const grants = object.grants.filter(g => g.grantee !== object.owner);
      assert.deepEqual(grants.map(g => [g.grantee,g.privilege,g.grantable]),[['authenticated',privilege,false]]);
      return {...object,grants,column_acls:{},isolation_test:source,justification};
    };
    const objects = [reviewed(table,'SELECT','La tabla documental es de lectura para central y excluye los perfiles dedicados.'),
      reviewed({...fn,kind:'function'},'EXECUTE','El alta idempotente verifica actor, identidad y soporte en el archivo privado.')];
    const contract = {schema_version:1,project:'kora',allow_catalog_changes:{policies:stable(after.policies)},objects};
    const created = objects.map(({schema,name,kind,identity}) => ({schema,name,kind,...(identity === undefined ? {} : {identity})}));
    const result = checkPermissionContract({before,after,contract,created});
    assert.ok(result.ok, result.errors.join('; '));
    return {before,after,contract,created};
  } finally { await db.close(); }
}

for (const scenario of ['upgrade', 'rebuild']) {
  test('compatibilidad del archivo de proveedores con el catálogo de Cartera · ' + scenario, () => capture(scenario));
  test('archivo complementario de proveedor · ' + scenario, async t => {
    const db = await PGlite.create();
    t.after(() => db.close());
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage; create schema kora_cartera_policy;
      grant usage on schema auth, storage, kora_cartera_policy to anon, authenticated;
      create function auth.uid() returns uuid language sql stable as
        $$select nullif(current_setting('test.actor',true),'')::uuid$$;
      create function public.es_central() returns boolean language sql stable as
        $$select current_setting('test.central',true)='yes'$$;
      create function kora_cartera_policy.cartera_principal_restringido() returns boolean language sql stable as
        $$select current_setting('test.dedicated',true)='yes'$$;
      create table public.proveedores(id uuid primary key, nit text);
      create table public.facturas_proveedor(id uuid primary key, proveedor_id uuid, numero text, total numeric, saldo numeric, origen_registro text);
      create table storage.objects(bucket_id text, name text, owner_id text, metadata jsonb, primary key(bucket_id,name));
      alter table storage.objects enable row level security;
      grant select, insert, update, delete on storage.objects to authenticated, anon;
      grant select on public.proveedores, public.facturas_proveedor to authenticated;
    `);
    if (scenario === 'upgrade') {
      await db.exec('alter default privileges in schema public grant all on tables to anon, authenticated, service_role');
      await db.exec('alter default privileges in schema public grant all on functions to anon, authenticated, service_role');
    } else {
      await db.exec('alter default privileges revoke execute on functions from public');
    }
    for (const script of [
      '20261127120333_proveedores_soportes_privados.sql',
      '20261203213857_factura_proveedor_evidencia.sql',
      '20261204012359_facturas_recibidas_documentales.sql',
      '20261207130000_proveedor_folios_documentales.sql'
    ]) await db.exec(await readMigration(script));
    await db.query('insert into proveedores values ($1,\'123456789\')', [supplier]);
    await db.query("insert into facturas_proveedor values ($1,$2,'FAKE-EXISTING',1000,690,null)", [archive, supplier]);
    await db.exec("set role authenticated; set test.central='yes'; set test.dedicated='no'");
    await db.query("select set_config('test.actor',$1,false)", [actor]);
    const save = async (overrides = {}) => {
      const args = { supplier, cufe, folio: 'FAKE-01', date: '2025-03-01', total: 1190,
        documented: 25, calculated: null, source: 'Registro ficticio', hash: checksum, archive: null,
        ...overrides };
      return (await db.query('select ' + rpc + '($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) id', Object.values(args))).rows[0].id;
    };
    const path = (key, hash = checksum) => 'compras/evidencia/complementario/' + supplier + '/' + key + '/' + hash + '.pdf';
    const upload = (name, mime = 'application/pdf', size = 100) => db.query(
      'insert into storage.objects values ($1,$2,auth.uid()::text,$3)',[bucket,name,JSON.stringify({mimetype:mime,size})]);
    const load = async id => (await db.query('select ' + fields + ' from ' + doc + ' where id=$1', [id])).rows[0];

    await t.test('distingue cero documentado y cálculo, comprueba archivo e identidad, y permite reintentos', async () => {
      for (const args of [
        {documented:0,hash:null}, {documented:0,calculated:0}, {documented:null,calculated:null,hash:null},
        {documented:null,calculated:10}, {folio:'---'}, {source:'   '}, {hash:'invalid'}, {cufe:'wrong'},
        {total:110.001}, {documented:45.001}, {documented:1190.01}, {date:'infinity'}
      ]) await assert.rejects(save(args), {code:'22023'});
      await assert.rejects(save(), {code:'22023'});
      await upload(path(cufe, 'f'.repeat(64)), 'text/plain');
      await assert.rejects(save({hash:'f'.repeat(64)}), {code:'22023'});
      await upload(path(cufe, 'e'.repeat(64)), 'application/pdf', 0);
      await assert.rejects(save({hash:'e'.repeat(64)}), {code:'22023'});
      await assert.rejects(upload('compras/evidencia/complementario/temporal.pdf'), {code:'42501'});
      await upload(path(cufe));
      const zero = await save({documented:0});
      assert.equal(await save({documented:0,folio:'fake01',cufe:cufe.toUpperCase()}), zero);
      const row = await load(zero);
      assert.deepEqual([row.pdf_path,row.pdf_sha256,row.retefuente_documental,row.retefuente_calculada,row.registrado_por,row.documentado_por],
        [path(cufe),checksum,'0.00',null,actor,actor]);
      for (const conflicting of [{documented:25}, {total:1500,documented:0}, {documented:0,source:'Otro soporte'}]) {
        await assert.rejects(save(conflicting), {code:'23505'});
      }
      const calculated = {cufe:'b'.repeat(96),folio:'FAKE-02',documented:null,calculated:19.98,hash:null};
      const id = await save(calculated);
      assert.equal(await save(calculated),id);
      assert.deepEqual([(await load(id)).retefuente_calculada,(await load(id)).retefuente_documental,(await load(id)).pdf_path],
        ['19.98',null,null]);
      await assert.rejects(save({...calculated,cufe:'d'.repeat(96),folio:'fake02'}), {code:'23505'});
      await assert.rejects(save({...calculated,calculated:21}), {code:'23505'});
      await upload(path(calculated.cufe));
      const verified = {...calculated,documented:20,calculated:null,hash:checksum,source:'Original ficticio'};
      assert.equal(await save(verified),id);
      assert.equal(await save(verified),id);
      const promoted = await load(id);
      assert.deepEqual([promoted.retefuente_documental,promoted.retefuente_calculada,promoted.pdf_path],['20.00',null,path(calculated.cufe)]);
      await assert.rejects(save(calculated), {code:'23505'});
    });

    await t.test('vincula solo el PDF histórico del mismo folio sin duplicar objetos', async () => {
      const key = 'c'.repeat(96);
      const pdf = 'compras/evidencia/historico/' + archive + '.pdf';
      await upload(pdf);
      await upload(pdf.replace('.pdf','.xml'), 'application/xml');
      // Original private PDF/XML relationship, registered through its original policy.
      await db.query(`insert into facturas_recibidas_documentales
        (id,proveedor_id,cufe,folio,fecha_emision,nit_emisor,nit_receptor,iva,total)
        values ($1,$2,$3,'FAKE-03','2025-03-01','123456789','901259859',190,1190)`,[archive,supplier,key]);
      const input = {cufe:key,folio:'FAKE-03',archive};
      for (const conflict of [{total:1900},{date:'2025-06-15'},{archive:null},{archive:supplier},{folio:'FAKE-99'},{supplier:actor}]) {
        await assert.rejects(save({...input,...conflict}),{code:'22023'});
      }
      await assert.rejects(save({...input,cufe:'8'.repeat(96)}),{code:'23505'});
      const before = (await db.query('select count(*) from storage.objects')).rows;
      const id = await save(input);
      assert.equal(await save(input),id);
      const row = await load(id);
      assert.equal(row.pdf_path,pdf);
      assert.equal(row.archivo_historico_id,archive);
      assert.deepEqual((await db.query('select count(*) from storage.objects')).rows,before);
    });

    await t.test('controla acceso, inmutabilidad, actor y ausencia de efectos operativos', async () => {
      const args = {cufe:'7'.repeat(96),folio:'FAKE-07',documented:null,calculated:10,hash:null};
      for (const command of ['insert into ' + doc + ' default values', 'update ' + doc + ' set fuente=fuente', 'delete from ' + doc]) {
        await assert.rejects(db.exec(command), {code:'42501'});
      }
      await db.exec("set test.dedicated='yes'");
      assert.equal((await db.query('select * from ' + doc)).rows.length,0);
      assert.equal((await db.query('select name from storage.objects where name=$1',[path(cufe)])).rows.length,0);
      await assert.rejects(upload(path(args.cufe)),{code:'42501'});
      await assert.rejects(save(args), {code:'42501'});
      await db.exec("set test.dedicated='no'; set test.central='no'");
      assert.equal((await db.query('select * from ' + doc)).rows.length,0);
      await assert.rejects(save(args), {code:'42501'});
      await db.exec("set test.central='yes'");
      await db.query("select set_config('test.actor',$1,false)", [archive]);
      await upload(path(args.cufe));
      await db.query("select set_config('test.actor',$1,false)", [actor]);
      await assert.rejects(save({cufe:args.cufe,folio:args.folio}),{code:'22023'});
      await db.exec("reset role; set role anon");
      await assert.rejects(db.query('select * from ' + doc),{code:'42501'});
      await assert.rejects(save(args),{code:'42501'});
      await db.exec('reset role; set role service_role');
      await assert.rejects(db.query('select * from ' + doc),{code:'42501'});
      await assert.rejects(save(args),{code:'42501'});
      await db.exec('reset role');
      assert.deepEqual((await db.query('select numero,total,saldo from facturas_proveedor')).rows,
        [{numero:'FAKE-EXISTING',total:'1000',saldo:'690'}]);
      assert.equal((await db.query('select count(*)::int n from ' + doc)).rows[0].n,3);
    });
  });
}
