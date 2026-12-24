import test, {before, after, beforeEach, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {unaccent} from '@electric-sql/pglite/contrib/unaccent';
import {setupSQL, id, actor, motorola, honor} from './fixtures/krediya-pagamos-archivo.mjs';

const migration = name => readFileSync(new URL('../../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8');
const importer = migration('20261125215257_liquidaciones_alo_payjoy_pesos_enteros');
const recognition = migration('20260917153644_reconocer_krediya_al_vincular_comercio');
let db;
const rows = async (sql, args=[]) => (await db.query(sql,args)).rows;
const scalar = async (...args) => Object.values((await rows(...args))[0])[0];
const orders = () => rows('select * from payment_orders order by id');
const snapshot = async () => {
  const state = {};
  for (const table of ['liquidations','liquidation_operations','liquidation_incidents','liquidation_approvals',
    'liquidation_calculations','liquidation_bonuses','payment_orders','payment_items','liquidation_imported_files',
    'liquidation_source_rows','krediya_price_rules','liquidation_domain_events']) {
    state[table] = await rows('select * from public.' + table + ' order by id');
  }
  return state;
};

before(async () => {
  db = await PGlite.create({extensions:{unaccent}});
  await db.exec(setupSQL);
  // Completar las columnas del modelo local que necesita el importador real.
  await db.exec(`
    alter table liquidation_imported_files alter column id set default gen_random_uuid(),
      add column storage_path text, add column size_bytes bigint, add column mime_type text;
    alter table liquidation_source_rows add column movement_type text;
    alter table liquidation_operations alter column policy_snapshot set default '{}'::jsonb;
    ${importer.slice(0,importer.indexOf('CREATE OR REPLACE FUNCTION liquidaciones_api_private.'))}
    ${migration('20260907155104_liquidaciones_vincular_comercio')}
    ${recognition.slice(0,recognition.indexOf('execute function kora_private.reconocer_krediya_al_vincular_comercio();'))}
    execute function kora_private.reconocer_krediya_al_vincular_comercio();
    ${migration('20261214163714_krediya_separar_comercios')}
    ${migration('20261223190000_krediya_tarifa_complementaria')}
    ${migration('20261224230000_krediya_pagamos_archivo')}
  `);
  const historical = await snapshot();
  assert.equal(historical.payment_orders.length,12);
  assert.equal(historical.liquidations.length,6);
  await db.exec(migration('20261224234500_krediya_importacion_un_lote'));
  assert.deepEqual(await snapshot(),historical,'la instalación conserva documentos, decisiones y órdenes previas');
});
after(async () => db?.close());
beforeEach(async () => db.exec('begin'));
afterEach(async () => db.exec('rollback'));

function report() {
  const incidents = [
    {sourceKey:'10',tipo:'comercio_ambiguo'},
    {sourceKey:'11',tipo:'comercio_no_reconocido'}
  ];
  const operations = Array.from({length:15},(_,i) => {
    const number = i+1, sourceKey = String(number);
    const reconocida = !incidents.some(item => item.sourceKey===sourceKey);
    const valorComercial = number===6 ? motorola.price : number===10 ? honor.price : 900000;
    return {
      sourceKey, externalId:'nueva-venta-'+sourceKey, fecha:'2026-12-21T18:00:00Z', reconocida,
      establecimientoNombre:reconocida ? 'Comercio Prueba' : 'Local por confirmar '+number,
      tipoEstablecimiento:reconocida ? 'aliado' : 'no_reconocido',
      establecimiento:reconocida ? {codigo:'TEST'} : null, ejecutivo:reconocida ? {id:actor} : null,
      referencia:number===6 ? 'Equipo A' : number===10 ? 'Equipo B' : 'Equipo Base',
      valorComercial, montoCredito:valorComercial-100000, montoBase:valorComercial-100000, inicial:100000,
      movimientos:[{original:{'estado del contrato':'firmado','estado del pago':'pagado'}}]
    };
  });
  const source = operations.map(op => ({
    row_number:Number(op.sourceKey),source_key:op.sourceKey,original:{precio:op.valorComercial}
  }));
  return {source,operations,incidents};
}

const importSales = ({source,operations,incidents},key=id(40)) => scalar(`
 select public.aliados_importar_liquidacion('krediya','nuevo.xlsx',repeat('b',64),'prueba',100,
   'application/xlsx','2026-12-21','2026-12-21','2026-12-21',$1,$2,$3,$4)`,
 [JSON.stringify(source),JSON.stringify(operations),JSON.stringify(incidents),key]);
const pending = lot => rows(`select o.source_key::int as n,i.tipo from liquidation_incidents i
 join liquidation_operations o on o.id=i.operation_id and o.liquidation_id=i.liquidation_id
 where i.liquidation_id=$1 and i.estado='abierta' and i.bloquea_aprobacion order by n,i.tipo`,[lot]);
const context = sale => scalar('select public.aliados_contexto_precio_krediya($1)',[sale]);
const save = async (sale,paid) => {
  const {pvp_recibido} = await context(sale);
  return scalar(`select (public.aliados_resolver_precio_krediya(
    p_operation_id=>$1,p_decision=>'editar_operacion',p_precio_venta=>$2,p_pagamos=>$3,
    p_justificacion=>'Corrección individual de PVP y PAGAMOS')).liquidation_id`,[sale,pvp_recibido,paid]);
};
const calculate = lot => scalar('select (krediya_private.calcular_y_enviar_aprobacion($1)).estado',[lot]);
const missing = n => ({n,tipo:'krediya_regla_precio_ausente'});
async function rejected(run, expected) {
  await db.exec('savepoint intento');
  await assert.rejects(run, error => {
    assert.equal(error.code,'P0001',error.message+' '+error.where);
    assert.match(error.message,expected);
    return true;
  });
  await db.exec('rollback to savepoint intento');
}

test('un archivo con 15 ventas conserva origen, dos comercios y dos PAGAMOS en el lote hasta el cálculo', async () => {
  const previous = await snapshot();
  const input = report();
  const lot = await importSales(input);
  assert.equal(await importSales(input),lot,'el reintento regresa al mismo lote');
  await rejected(() => importSales(input,id(42)),/archivo_duplicado/);
  assert.equal(await scalar('select count(*)::int from liquidations'),7);
  const links = () => rows(`select o.id,o.source_key::int as n,r.id as row_id,f.id as file_id
    from liquidation_operations o join liquidation_source_rows r
      on r.liquidation_id=o.liquidation_id and r.source_key=o.source_key
    join liquidation_imported_files f on f.id=r.file_id and f.liquidation_id=o.liquidation_id
    where o.liquidation_id=$1 order by n`,[lot]);
  const original = await links();
  assert.equal(original.length,15);
  assert.equal(new Set(original.map(x=>x.file_id)).size,1);
  assert.deepEqual(await pending(lot),[missing(6),{n:10,tipo:'comercio_ambiguo'},missing(10),
    {n:11,tipo:'comercio_no_reconocido'}]);
  const a = original[5].id, b = original[9].id;
  for (const [sale,price] of [[a,motorola.price],[b,honor.price]]) {
    const c = await context(sale);
    assert.equal(c.pvp_recibido,price);
    assert.equal(c.pagamos_aplicado,null);
  }
  assert.equal((await context(original[0].id)).pagamos_aplicado,630000);
  await rejected(() => save(b,honor.paid),/no reconocida/);
  for (const sale of [b,original[10].id]) {
    const result = await scalar("select public.aliados_vincular_comercio($1,'TEST',null)",[sale]);
    assert.equal(result.ok,true);
  }
  assert.deepEqual(await pending(lot),[missing(6),missing(10)]);
  assert.equal(await save(a,motorola.paid),lot);
  assert.deepEqual(await pending(lot),[missing(10)]);
  await rejected(() => calculate(lot),/Falta PAGAMOS/);
  assert.deepEqual(await orders(),previous.payment_orders);
  assert.equal(await save(b,honor.paid),lot);
  assert.deepEqual(await pending(lot),[]);
  assert.deepEqual(await orders(),previous.payment_orders,'el editor no genera órdenes');
  for (const [sale,expected] of [[a,motorola],[b,honor]]) {
    const c = await context(sale);
    assert.equal(c.pvp_aplicado,expected.price);
    assert.equal(c.pagamos_aplicado,expected.paid);
    assert.equal(c.correccion_venta.ambito,'venta_v1');
    assert.equal(c.correccion_venta.decision,'editar_operacion');
  }
  assert.equal(await calculate(lot),'calculada');
  assert.equal(await scalar('select count(*)::int from liquidation_calculations where liquidation_id=$1',[lot]),15);
  const principal = await rows(`select i.operation_id from payment_items i join payment_orders p on p.id=i.payment_order_id
      where p.liquidation_id=$1 and i.bonus_id is null and p.estado='pendiente' and p.authorized_at is null`,[lot]);
  assert.deepEqual(principal.map(x=>x.operation_id).sort(),original.map(x=>x.id).sort());
  // Los tres beneficiarios de bonos y el comercio reciben una sola orden cada uno.
  const payouts = await rows(`select p.beneficiary_id,p.valor::int as amount,
      sum(i.valor)::int as subtotal,count(*)::int as items,count(distinct i.operation_id)::int as sales,
      count(distinct i.bonus_id)::int as bonuses
    from payment_orders p join payment_items i on i.payment_order_id=p.id
    where p.liquidation_id=$1 group by p.id order by p.beneficiary_id`,[lot]);
  const partner = 13*(630000-100000) + (motorola.paid-100000) + (honor.paid-100000);
  assert.deepEqual(payouts,[15*30000,15*5000,15*15000,partner].map((amount,i)=>({
    beneficiary_id:id(11+i),amount,subtotal:amount,items:15,sales:15,bonuses:i===3 ? 0 : 15
  })));
  assert.deepEqual(await rows(`select operaciones_aliados,total_operaciones::int as pvp,total_bonos::int as bonos,
      total_pago_aliados::int as giro,total_pagar::int as total from liquidations where id=$1`,[lot]),[{
    operaciones_aliados:15,pvp:13*900000+motorola.price+honor.price,bonos:750000,giro:partner,total:partner+750000
  }]);
  const calculated = await snapshot();
  const drafts = calculated.payment_orders.filter(p=>p.liquidation_id===lot);
  assert.equal(drafts.length,4);
  assert.ok(drafts.every(p=>p.estado==='pendiente' && !p.authorized_at && !p.fecha_pagada));
  assert.equal(calculated.liquidations.length,7);
  assert.deepEqual(await links(),original);
  for (const [table,records] of Object.entries(previous)) {
    const old = new Set(records.map(x=>x.id));
    assert.deepEqual(calculated[table].filter(x=>old.has(x.id)),records,'histórico intacto en '+table);
  }
  await rejected(() => calculate(lot),/ya tiene órdenes/);
  assert.deepEqual(await snapshot(),calculated,'un segundo cálculo no duplica ni sustituye las órdenes');
});

test('una tarifa faltante con todos los comercios identificados conserva una única novedad aunque se repita el evento', async () => {
  const input = report();
  input.operations = input.operations.slice(0,6);
  input.source = input.source.slice(0,6);
  input.incidents = [];
  const lot = await importSales(input);
  assert.equal(await scalar('select estado from liquidations where id=$1',[lot]),'con_novedades');
  await db.query(`insert into liquidation_domain_events(event_type,aggregate_type,aggregate_id,payload)
   values ('liquidation.imported','liquidation',$1,'{"platform":"krediya"}')`,[lot]);
  assert.deepEqual(await pending(lot),[missing(6)]);
  assert.equal(await scalar('select count(*)::int from liquidation_operations where liquidation_id=$1',[lot]),6);
});

test('los vínculos de origen incompletos revierten la importación sin afectar el histórico', async () => {
  const start = await snapshot();
  for (const n of [6,11]) {
    const input = report();
    input.source = input.source.filter(x=>x.row_number!==n);
    await rejected(() => importSales(input),/vínculo inequívoco|Archivo de origen inconsistente/);
    assert.deepEqual(await snapshot(),start);
  }
});
