import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
// Include the Treasury regressions while preserving the runner pinned by native permission evidence.
import './kora-tesoreria-tercerizacion.test.mjs';
import { PGlite } from '@electric-sql/pglite';

const require = createRequire(import.meta.url);
const UX = require('../../creditek/erp/aliados-liquidaciones-ux.js');
const Treasury = require('../../creditek/erp/aliados-tesoreria-domain.js');
const Unified = require('../../creditek/erp/tesoreria-pagos-unificados.js');
const migration = 'supabase/migrations/20260902160256_aliados_ordenes_pago_informe.sql';
const businessMigration = 'supabase/migrations/20260911023737_pagos_negocio_snapshot_informacion_exogena.sql';

test('una fecha de pago nula nunca se convierte en 1969', () => {
  assert.equal(UX.fechaCorta(null), '—');
  assert.equal(UX.fechaCorta(undefined), '—');
  assert.equal(UX.fechaCorta(''), '—');
});

test('la programación usa fecha de Colombia y separa aprobación, soporte y conciliación', async () => {
  const sql = await readFile(migration, 'utf8');
  assert.match(sql, /America\/Bogota/);
  assert.match(sql, /p_estado='programado'[\s\S]{0,180}tiene_capacidad_aliados\('aprobador'\)/);
  assert.match(sql, /p_estado='pagado'[\s\S]{0,260}No se puede marcar Pagado sin soporte/);
  assert.match(sql, /p_estado='conciliado'[\s\S]{0,180}tiene_capacidad_aliados\('aprobador'\)/);
  assert.match(sql, /payment_items_refresh_treasury_order/);
  assert.match(sql, /bank_snapshot=coalesce/);
});

test('Tesorería produce una orden imprimible con la cuenta completa y el total', async () => {
  const [html, app] = await Promise.all([
    readFile('creditek/erp/aliados-tesoreria.html', 'utf8'),
    readFile('creditek/erp/aliados-tesoreria-app.js', 'utf8'),
  ]);
  assert.match(html, /Generar orden de pagos/);
  for (const field of ['Beneficiario','Identificación','Banco','Número de cuenta','TOTAL DE LA ORDEN']) assert.match(app, new RegExp(field));
  assert.match(app, /window\.print/);
  assert.match(app, /p\.estado\s*===\s*["']programado["']/);
  assert.match(app, /payment_kind\s*:\s*p\.payment_kind/);
  assert.match(app, /shared\/branding\/creditek-logo\.png/);
  assert.match(app, /Trazabilidad KORA/);
  assert.match(app, /esc\(p.report_ref\)/);
  assert.match(app, /LQ-\$\{shortId\(p\.liquidation_id\)\}/);
  assert.match(app, /SUPORTE|soporte/i);
  assert.match(app, /<th>Beneficiario<\/th>/);
  assert.match(app, /<th>Cuenta destino<\/th>/);
  assert.match(html, /Pagos realizados/);
  assert.match(app, /Histórico de giros por persona/);
  assert.match(html, /Fecha desde/);
  assert.match(html, /Fecha hasta/);
  assert.match(html, /Descargar informe/);
});

test('la orden impresa numera los pagos y abrevia solo las referencias internas', async () => {
  const app = await readFile('creditek/erp/aliados-tesoreria-app.js', 'utf8');
  const template = app.match(/report\.document\.write\(\s*(`<!doctype html>[\s\S]*?`),\s*\);/)[1];
  const rows = ['PO', 'FIN', 'TM'].map((prefix, i) => ({
    report_ref: `${prefix}-12345678-1234-1234-1234-12345678ab0${i}`,
    report_business: 'Tienda de prueba', report_kind: 'Gasto', report_date: '2026-09-17',
    beneficiary_name: 'Titular de prueba', beneficiary_identification: '109876543210',
    bank_snapshot: {holder: 'Titular de prueba', bank: 'Banco de prueba', account_type: 'Ahorros', account_number: '00123456789012345678'},
    concept: 'Pago autorizado', valor: 1000000 + i,
  }));
  const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const cop = value => `$ ${Number(value).toLocaleString('es-CO')}`;
  const context = {dispatch:{consecutive:7,issued_by_name:'Prueba'},amendment:Unified.dispatchAmendment({}),rows, total: 3000003, reportId: 'OP-20260917-120000', generated: '17 de septiembre de 2026', logo: 'logo.png', profile: {nombre: 'Prueba'}, grouped:false, files:new Set(), liquidationRefs: [], esc, cop, paymentBusinessName: () => '', platformName: x => x, date: x => x, shortId: x => String(x).slice(0, 8)};
  const html = new Function(...Object.keys(context), `return ${template};`)(...Object.values(context));
  context.dispatch.payment_dispatch_items=[{reported_paid:true}];
  const paidHtml=new Function(...Object.keys(context), `return ${template};`)(...Object.values(context));
  assert.match(paidHtml,/GIROS YA REALIZADOS · NO VOLVER A PAGAR/);
  assert.match(paidHtml,/TOTAL GIRADO INFORMADO/);
  const table = html.match(/<table>[\s\S]*?<\/table>/)[0];
  for (const [i, row] of rows.entries()) {
    assert.ok(table.includes(`<span class="payment-number">${i + 1}</span>`));
    assert.ok(table.includes(`Ref. AB0${i}</span>`));
    assert.ok(table.includes(`<span class="account">${row.bank_snapshot.account_number}</span>`));
    assert.ok(table.includes(`<span class="muted">${row.beneficiary_identification}</span>`));
    assert.ok(table.includes(cop(row.valor)));
    // The full identifier remains in the screen tooltip, never in printed text.
    assert.ok(table.includes(`title="${row.report_ref}"`));
    assert.ok(!table.replace(/<[^>]*>/g, '').includes(row.report_ref));
  }
  assert.ok(html.includes(cop(context.total)));
  assert.match(html, /<details class="no-print"><summary>Trazabilidad KORA/);
  assert.match(html, /@media print\{\.no-print\{display:none!important\}\}/);
  assert.match(html, /table\{[^}]*font-size:11\.5px/);
  assert.match(html, /\.account\{font-size:12px/);
  assert.match(html, /\.total td\{font-size:14px/);
  assert.match(html, /@page\{size:A4 portrait;margin:10mm\}/);
  assert.equal((table.match(/<th(?:\s|>)/g) || []).length, 5);
  const render = row => {
    const result = new Function(...Object.keys(context), `return ${template};`)(...Object.values({...context, rows:[{...rows[0], liquidation_id:'liquidacion-1', platform_snapshot:'PayJoy', cutoff_snapshot:'2026-09-16', ...row}]}));
    return result.match(/<table>[\s\S]*?<\/table>/)[0];
  };
  for (const [concept, label] of [
    ['Pago de 1 créditos PayJoy — corte 2026-09-16', '1 crédito PayJoy'],
    ['Pago de 3 créditos PayJoy — corte 2026-09-16', '3 créditos PayJoy'],
    ['Bonos y comisiones / payjoy / corte 2026-09-16', 'Bonos y comisiones'],
  ]) {
    const compact = render({concept});
    assert.ok(compact.includes(`<td>${label}<span`));
    assert.ok(!compact.includes('corte 2026-09-16'));
    assert.ok(compact.includes('2026-09-16'));
  }
  for (const concept of ['Nómina del 1 al 15 / Ajuste pendiente', 'Pago de 3 créditos Krediya — corte 2026-09-16', 'Pago de 3 créditos PayJoy — corte 2026-08-16', 'Reembolso <script>alert(1)</script>']) {
    assert.ok(render({concept}).includes(esc(concept)), 'El concepto no estándar o discrepante no se recorta');
  }
  assert.ok(!render({concept:'Pago', report_business:'No aplica'}).includes('No aplica'));
  const sameName = render({concept:'Pago', report_business:'Titular de prueba'});
  assert.equal((sameName.match(/Titular de prueba/g) || []).length, 1);
});

test('la hoja de pagos agrupa alfabéticamente por aliado o beneficiario sin cambiar importes ni referencias', () => {
  const rows=[
    {report_ref:'PO-1',liquidation_id:'L1',payment_kind:'aliado',beneficiary_name:'Titular Z ficticio',bank_snapshot:{holder:'Titular Z ficticio',account_number:'22'},valor:10125},
    {report_ref:'FIN-1',beneficiary_name:'Persona M ficticia',bank_snapshot:{holder:'Persona M ficticia',account_number:'33'},valor:20250},
    {report_ref:'PO-2',liquidation_id:'L2',payment_kind:'aliado',beneficiary_name:'Titular B ficticio',bank_snapshot:{holder:'Titular B ficticio',account_number:'44'},valor:30375},
    {report_ref:'PO-3',liquidation_id:'L3',payment_kind:'aliado',beneficiary_name:'Titular Z ficticio',bank_snapshot:{holder:'Titular Z ficticio',account_number:'22'},valor:40400},
    {report_ref:'FIN-2',beneficiary_name:'Persona L ficticia',bank_snapshot:{holder:'Persona L ficticia',account_number:'55'},valor:50550},
  ];
  const businessName=p=>({'PO-1':'Comercio Alfa ficticio','PO-2':'Comercio Beta ficticio','PO-3':'Comercio Alfa ficticio'})[p.report_ref];
  const ordered=Unified.orderPaymentReportRows(rows,businessName);
  assert.deepEqual(ordered.map(p=>p.report_ref),['PO-1','PO-3','PO-2','FIN-2','FIN-1']);
  assert.deepEqual(rows.map(p=>p.report_ref),['PO-1','FIN-1','PO-2','PO-3','FIN-2']);
  assert.equal(ordered.reduce((sum,p)=>sum+p.valor,0),rows.reduce((sum,p)=>sum+p.valor,0));
});

test('la ordenación conserva objetos, destinos y empates sin mutar una orden congelada',()=>{
  const make=(ref,holder,account,extra={})=>Object.freeze({report_ref:ref,beneficiary_name:'Beneficiario de prueba',bank_snapshot:Object.freeze({holder,account_number:account,bank:'Banco ficticio'}),valor:125.75,...extra});
  const a=make('A','Álvaro ficticio','10'),b=make('B','alvaro ficticio','2'),c=make('C','ALVARO FICTICIO','2'),rows=Object.freeze([a,b,c]);
  const before=JSON.stringify(rows),ordered=Unified.orderPaymentReportRows(rows);
  assert.deepEqual(ordered.map(p=>p.report_ref),['B','C','A']);assert.equal(JSON.stringify(rows),before);assert.equal(ordered[0],b);assert.equal(ordered[1],c);assert.equal(ordered[2],a);
  assert.deepEqual(Unified.orderPaymentReportRows([]),[]);
});
test('sin nombre de aliado usa beneficiario/titular/concepto y el HTML carga ambas versiones nuevas',async()=>{
  const rows=[{report_ref:'C',concept:'Zeta ficticia',bank_snapshot:{},valor:1},{report_ref:'B',bank_snapshot:{holder:'Beta ficticia'},valor:2},{report_ref:'A',liquidation_id:'L-ficticia',beneficiary_name:'Alfa ficticia',bank_snapshot:{},valor:3}];
  assert.deepEqual(Unified.orderPaymentReportRows(rows,()=> 'No aplica').map(p=>p.report_ref),['A','B','C']);
  const html=await readFile('creditek/erp/aliados-tesoreria.html','utf8');
  assert.match(html,/tesoreria-pagos-unificados\.js\?v=20261224\.2\.0/);
  assert.match(html,/aliados-tesoreria-app\.js\?v=20261224\.2\.0/);
});

test('el informe de giros se obtiene por cualquier rango y consolida por persona', () => {
  const base = {
    estado:'pagado', fecha_pagada:'2026-09-10T18:00:00Z',
    beneficiary_name:'Argemiro Romero', beneficiary_identification:'12345678',
    bank_snapshot:{holder:'Argemiro Romero',holder_identification:'12345678',bank:'Bancolombia',account_type:'ahorros',account_number:'1234567890'},
    business_snapshot:{code:'DM-GRANJA',name:'DIGI MOVIL GRANJA',city:'Montería'},
    platform_snapshot:'krediya',cutoff_snapshot:'2026-09-09',concept:'Pago aliados',
    liquidation_id:'liquidacion-1',soporte_path:'aliados/pagos/soporte.pdf',
  };
  const rows = Treasury.paymentHistoryRows([
    {...base,id:'pago-1',valor:500000},
    {...base,id:'pago-2',valor:250000,fecha_pagada:'2026-09-20T18:00:00Z'},
    {...base,id:'pago-fuera',valor:900000,fecha_pagada:'2026-08-31T18:00:00Z'},
  ],{from:'2026-09-01',to:'2026-09-30'});
  assert.equal(rows.length,2);
  assert.equal(rows[0].business,'DIGI MOVIL GRANJA');
  assert.deepEqual(Treasury.paymentHistorySummary(rows).map(x=>({holder:x.holder,amount:x.amount,payments:x.payments})),[
    {holder:'Argemiro Romero',amount:750000,payments:2},
  ]);
  const csv=Treasury.paymentHistoryCsv(rows);
  for(const value of ['Negocio relacionado','Titular o razón social','DIGI MOVIL GRANJA','Argemiro Romero','12345678','500000']) assert.match(csv,new RegExp(value));
  assert.equal(Treasury.paymentHistoryRows([base],{from:'2026-10-01',to:'2026-09-01'}).length,0);
});

test('el negocio queda congelado en cada orden al autorizarse y no se puede reescribir', async () => {
  const sql = await readFile(businessMigration,'utf8');
  const db = await PGlite.create();
  try {
    await db.exec(`create role anon; create role authenticated;
      create table public.origenes(codigo text primary key,nombre text,ciudad text);
      create table public.liquidation_beneficiaries(id uuid primary key,nombre text,tipo text,origen_codigo text);
      create table public.payment_orders(id uuid primary key,beneficiary_id uuid,estado text,fecha_pagada timestamptz);
      insert into public.origenes values('DM-GRANJA','DIGI MOVIL GRANJA','Montería');
      insert into public.liquidation_beneficiaries values('00000000-0000-4000-8000-000000000001','Argemiro Romero','aliado','DM-GRANJA');
      insert into public.payment_orders values('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','pendiente',null);`);
    await db.exec(sql);
    assert.equal((await db.query(`select business_snapshot->>'name' name from payment_orders`)).rows[0].name,'DIGI MOVIL GRANJA');
    await db.exec(`update origenes set nombre='DIGI MOVIL GRANJA ACTUALIZADO'; update payment_orders set estado='programado';`);
    assert.equal((await db.query(`select business_snapshot->>'name' name from payment_orders`)).rows[0].name,'DIGI MOVIL GRANJA ACTUALIZADO');
    await assert.rejects(db.query(`update payment_orders set business_snapshot='{"name":"OTRO"}'::jsonb`),/no se puede editar/);
  } finally {
    await db.close();
  }
});
