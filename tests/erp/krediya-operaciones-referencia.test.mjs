import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const Review=createRequire(import.meta.url)('../../creditek/erp/krediya-review-ui.js');

const app = fs.readFileSync('creditek/erp/aliados-liquidaciones-app.js', 'utf8');
const contextsSql = fs.readFileSync('supabase/migrations/20260905004723_krediya_contextos_operaciones_lectura.sql', 'utf8');
const recoverySql = fs.readFileSync('supabase/migrations/20260905005401_krediya_recuperar_tarifas_manual.sql', 'utf8');
const start = app.indexOf('  function renderKrediyaOperations(');
const end = app.indexOf('  async function loadIncidents(', start);
assert.ok(start >= 0 && end > start, 'El renderizador Krediya debe existir');
const renderSource = app.slice(start, end);
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));

function operations(rows, contexts = [], incidents = [], selected = {}) {
  const nodes = new Map([
    ['detailHead', { innerHTML: '<tr><th>Cliente / IMEI</th><th>% aplicado</th></tr>' }],
    ['detailBody', { innerHTML: '' }]
  ]);
  const classes = new Set();
  const buttons = new Map();
  const calls = [];
  const $ = (id) => {if(!nodes.has(id))nodes.set(id,{innerHTML:'',classList:{add(){},remove(){}},focus(){},setSelectionRange(){},scrollIntoView(){}});return nodes.get(id);};
  const document = {
    querySelector(selector) {
      assert.equal(selector, '#detail > .table-wrap');
      return { classList: { add: (name) => classes.add(name) } };
    },
    querySelectorAll(selector) {
      const attribute = selector.match(/^\[(data-[\w-]+)\]$/)?.[1];
      assert.ok(attribute, `Selector de botones esperado: ${selector}`);
      const datasetKey = attribute.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      return [...$('detailBody').innerHTML.matchAll(new RegExp(`${attribute}="([^"]*)"`, 'g'))].map((match) => {
        const key = `${attribute}:${match[1]}`;
        if (!buttons.has(key)) buttons.set(key, { dataset: { [datasetKey]: match[1] } });
        return buttons.get(key);
      });
    }
  };
  const context = {
    $, document, operator:{capacidad:'aprobador'},gestionKrediya:{open:id=>calls.push(['instruction',id])},Review:{...Review,dialog:(title,html)=>{calls.push(['dialog',title]);calls.push(['dialogHtml',html]);return {close(){},querySelector:()=>({})};}},KREDIYA_FOLLOWUP_TYPES:new Set(['krediya_precio_venta_diferente']),selected: { id: 'batch', frozen_at: null, ...selected },
    esc: escapeHtml,
    // Null would format as zero, so a missing-value regression remains observable.
    money: (value) => `COP ${Number(value)}`,
    openPriceEditor: (id,options) => calls.push(['editor', id,options?.operationOnly]),
    tarifarioKrediya: {openTariff:()=>calls.push(['tarifario'])},
    loadTab: (...args) => calls.push(['tab', ...args])
  };
  const identitySource = app.slice(app.indexOf('  function executiveIdentity('), app.indexOf('  function renderStandardOperations('));
  vm.runInNewContext(`${identitySource}\n${renderSource};this.render = renderKrediyaOperations;`, context);
  context.render(rows, contexts, incidents);
  return { $, classes, calls, context, html: $('detailBody').innerHTML, buttons: (selector) => document.querySelectorAll(selector) };
}

test('al volver a dibujar el mismo lote conserva página y filtros para continuar trabajando',()=>{
  const rows=Array.from({length:18},(_,i)=>({id:'op-'+i,referencia:'Equipo '+i,establishment_name:'Tienda A',origen_codigo:'T1',tipo_establecimiento:'propia',reconocida:true,liquidation_calculations:[]}));
  const ui=operations(rows,[],[],{plataforma:'krediya'});
  ui.$('operationStore').onchange({target:{value:'T1'}});
  ui.$('operationsNext').onclick();
  assert.equal(ui.context.selected.krediyaOperationsView.page,1);
  ui.context.render(rows,[],[]);
  assert.equal(ui.context.selected.krediyaOperationsView.page,1);
  assert.equal(ui.context.selected.krediyaOperationsView.store,'T1');
  assert.match(ui.$('operationPaging').innerHTML,/Página 2 de 3/);
  assert.match(ui.$('detailBody').innerHTML,/Equipo 8/);
  assert.match(ui.$('detailBody').innerHTML,/Equipo 15/);
  assert.doesNotMatch(ui.$('detailBody').innerHTML,/Equipo 16/);
});

function metricHtml(html, label) {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp(`<dt>${escapedLabel}</dt><dd>([\\s\\S]*?)</dd>`));
  assert.ok(match, `Debe mostrar la métrica «${label}»`);
  return match[1];
}

function batchSummary(batch) {
  const nodes = new Map();
  const $ = (id) => {
    if (!nodes.has(id)) nodes.set(id, { value: '', innerHTML: '', querySelectorAll:()=>[] });
    return nodes.get(id);
  };
  const helpers = app.slice(app.indexOf('  const ownStoreUtility ='), app.indexOf('  function statesForMode('));
  const batchRenderer = app.slice(app.indexOf('  function renderBatches('), app.indexOf('  function updateActions('));
  const metricRenderer = app.slice(app.indexOf('  function renderMetrics('), app.indexOf('  async function openDetail('));
  const context = {
    $, batches: [batch], selected: batch, listMode: 'pending', esc: escapeHtml,
    monthlyExpenses: [], monthlyExpensesError: '',
    Summary:createRequire(import.meta.url)('../../creditek/erp/liquidaciones-resumen.js'),
    money: (value) => `COP ${Number(value)}`, state: String, platformName: String,
    UX: { fechaAuditoria: String, fechaCorta: String, traducirEstado: String },
    document: { querySelectorAll: () => [] }
  };
  vm.runInNewContext(`${helpers}\n${batchRenderer}\n${metricRenderer}\nrenderBatches();renderMetrics();`, context);
  return { list: $('batches').innerHTML, metrics: $('metrics').innerHTML };
}

const row = {
  id: 'credit-redmi',
  referencia: 'XIAOMI REDMI 15C 256GB 8 RAM',
  modelo: 'Redmi 15C',
  imei: '861234567890123',
  cliente_nombre: 'Cliente de prueba',
  cliente_documento: '123456789',
  external_id: 'CO12345',
  plataforma: 'krediya',
  establishment_name: 'Comercio de prueba',
  tipo_establecimiento: 'aliado',
  operation_at: '2026-08-28T14:30:00Z',
  reconocida: true,
  inicial: 70150,
  monto_credito: 631350,
  valor_comercial: 0,
  pagamos: 0,
  pago_neto_beneficiario: 0,
  pago_neto_tienda: 0,
  bonos_aplicados: 0,
  utilidad_creditek: 0,
  liquidation_calculations: []
};
const tariff = {
  operation_id: row.id,
  fecha: '2026-08-28',
  pvp_guardado: 646400,
  pvp_recibido: 701500,
  pagamos_guardado: 484800,
  diferencia_pvp: 55100,
  bonos: 20000
};
const priceIssue = { operation_id: row.id, tipo: 'krediya_precio_venta_diferente' };

test('cada operación identifica referencia completa e IMEI sin cabeceras de la tabla anterior', () => {
  const result = operations([row], [tariff]);
  assert.match(result.html, /<h3>XIAOMI REDMI 15C 256GB 8 RAM<\/h3>/);
  assert.match(result.html, /IMEI: 861234567890123/);
  assert.match(result.html, /Comprador del celular: Cliente de prueba/);
  assert.match(result.html, /Cédula del comprador: 123456789/);
  assert.match(result.html, /Identificador del crédito: CO12345/);
  assert.match(result.html, /Comercio de prueba · Aliado/);
  assert.equal(result.$('detailHead').innerHTML, '');
  assert.doesNotMatch(result.html, /<th\b|Cliente \/ IMEI|% aplicado|Estado \/ novedad/);
  assert.ok(result.classes.has('operations-cards'));
});

test('29 operaciones se muestran en cuatro páginas y el filtro no descarta datos',()=>{
  const rows=Array.from({length:29},(_,i)=>({...row,id:`row-${i}`,referencia:`Equipo ${i}`,origen_codigo:i%2?'A':'B'}));
  const result=operations(rows,rows.map(r=>({...tariff,operation_id:r.id})));
  assert.equal((result.$('detailBody').innerHTML.match(/<article/g)||[]).length,8);
  result.$('operationsNext').onclick();assert.match(result.$('operationPaging').innerHTML,/Página 2 de 4/);
  result.$('operationSearch').oninput({target:{value:'Equipo 28'}});
  assert.equal((result.$('detailBody').innerHTML.match(/<article/g)||[]).length,1);
  assert.match(result.$('detailBody').innerHTML,/Equipo 28/);assert.match(result.$('operationPaging').innerHTML,/Página 1 de 1/);
});

test('sin cálculo usa PVP recibido, conserva tarifa comparativa, Pagamos y giro', () => {
  const { html } = operations([row], [tariff], [priceIssue]);
  assert.match(metricHtml(html, 'PVP configurado de referencia'), /COP 646400/);
  assert.match(metricHtml(html, 'PVP recibido para liquidar'), /COP 701500/);
  assert.match(metricHtml(html, 'PVP recibido de Krediya'), /COP 701500/);
  assert.match(metricHtml(html, 'Pagamos antes de inicial'), /COP 484800/);
  assert.match(metricHtml(html, 'Inicial'), /COP 70150/);
  assert.match(metricHtml(html, 'Pagamos − inicial · estimado'), /COP 414650/);
  assert.match(html, /Bonos operativos configurados: <strong[^>]*>COP 20000<\/strong>/);
  assert.match(html, /Utilidad: <span[^>]*>Pendiente de calcular<\/span>/);
  assert.match(html, />Datos incompletos<\/span>/);
  assert.match(html, /Se respeta PAGAMOS/);
  assert.match(html, /El giro es estimado; no es un pago autorizado/);
  assert.doesNotMatch(html, /COP 0(?:<|\b)/);
});

test('utilidad automática aparece sin botón y conserva pérdidas', () => {
  const automatic={disponible:true,pvp:862500,pagamos:562500,giro:476250,bonos:50000,gasto_financiero:3105,provision:69130.6,utilidad_neta:-12000};
  const {html}=operations([row],[{...tariff,automatica:automatic}],[]);
  assert.match(html,/Utilidad automática/);assert.match(html,/COP -12000/);
  assert.doesNotMatch(html,/Calcular utilidades del lote|Los bonos del ejecutivo se suman al calcular/);
});

test('tarifa ausente queda pendiente y no se convierte en Pagamos cero', () => {
  const { html } = operations([row], [{ ...tariff, pvp_guardado: null, pagamos_guardado: null }], [
    { operation_id: row.id, tipo: 'krediya_regla_precio_ausente' }
  ]);
  for (const label of ['PVP configurado de referencia', 'Pagamos antes de inicial']) {
    assert.match(metricHtml(html, label), /Sin tarifa vinculada/);
    assert.doesNotMatch(metricHtml(html, label), /COP 0/);
  }
  assert.match(metricHtml(html, 'Pagamos − inicial · estimado'), /Pendiente de tarifa/);
  assert.match(html, /Falta completar PVP o PAGAMOS de esta referencia/);
  assert.match(html, /Crear datos · PVP y PAGAMOS/);
  assert.doesNotMatch(html, /COP 0(?:<|\b)/);
});

test('Infinix conserva Pagamos manual 890000 y estimado 770100 sin inventar el PVP pendiente', () => {
  const infinix = { ...row, id: 'credit-infinix', referencia: 'INFINIX HOT 60 PRO+ 256GB 8+8RAM', inicial: 119900 };
  const { html } = operations([infinix], [{
    ...tariff, operation_id: infinix.id, pvp_guardado: null, pagamos_guardado: 890000,
    pvp_recibido: 1199000, diferencia_pvp: null,
    fuente_pagamos: { pagamos: 890000, pvp: null, celda: 'K55' }
  }], [{ operation_id: infinix.id, tipo: 'krediya_regla_precio_ausente' }]);
  assert.match(metricHtml(html, 'PVP configurado de referencia'), /Sin tarifa vinculada/);
  assert.doesNotMatch(metricHtml(html, 'PVP configurado de referencia'), /operation-amount|COP \d/);
  assert.match(metricHtml(html, 'PVP recibido de Krediya'), /COP 1199000/);
  assert.match(metricHtml(html, 'Pagamos antes de inicial'), /COP 890000/);
  assert.match(metricHtml(html, 'Pagamos − inicial · estimado'), /COP 770100/);
  assert.match(metricHtml(html, 'PVP recibido para liquidar'), /COP 1199000/);
  assert.match(html, /El giro es estimado; no es un pago autorizado/);
  assert.doesNotMatch(html, /COP 0(?:<|\b)/);
});

test('un cálculo real conserva ceros autoritativos aunque la tarifa y la decisión tengan valores', () => {
  const calculation = {
    explanation: { valor_comercial: 0, base_liquidable: 646400 },
    pagamos: 0, pago_aliado: 0, total_bonos: 0, utilidad_creditek: 0
  };
  for (const liquidation_calculations of [calculation, [calculation]]) {
    const { html } = operations([{ ...row, ejecutivo_id: 'ejecutivo-configurado', valor_comercial: 999999, liquidation_calculations }], [
      { ...tariff, decision: { precio_venta: 700000, pagamos: 525000 } }
    ]);
    for (const label of ['PVP liquidado', 'Pagamos antes de inicial', 'Pago neto liquidado']) {
      assert.match(metricHtml(html, label), />COP 0<\/strong>/);
    }
    assert.match(html, /Bonos liquidados: <strong[^>]*>COP 0<\/strong>/);
    assert.match(html, /Utilidad: <strong[^>]*>COP 0<\/strong>/);
    assert.match(html, />Calculada<\/span>/);
    assert.doesNotMatch(html, /COP (?:484800|700000|525000|999999)\b/);
    assert.doesNotMatch(html, /El giro es estimado/);
  }
});

test('un bono ejecutivo pendiente no presenta provisión ni utilidad como definitivas', () => {
  for (const ejecutivo_id of [null, 'ejecutivo-con-datos-incompletos']) {
    const { html } = operations([{ ...row, ejecutivo_id, liquidation_calculations: {
      pagamos: 525000, pago_aliado: 454850, total_bonos: 20000, utilidad_creditek: 90000,
      policy_snapshot: { motor: 'krediya_v2', bono_ejecutivo_pendiente: true, provision: 35000 }
    } }], []);
    assert.match(metricHtml(html, 'Pago neto liquidado'), /COP 454850/);
    assert.match(html, /Bonos conocidos: <strong[^>]*>COP 20000<\/strong>/);
    assert.match(html, /Utilidad: <span[^>]*>Pendiente de bono<\/span>/);
    assert.match(html, /Provisión: <span[^>]*>Pendiente de bono<\/span>/);
    assert.doesNotMatch(html, /COP (?:90000|35000)\b/);
  }
});

test('el nuevo flujo usa PVP recibido y Pagamos pactado sin adoptar decisiones antiguas', () => {
  const { html } = operations([row], [{ ...tariff, decision: { precio_venta: 700000, pagamos: 525000 } }]);
  assert.match(metricHtml(html, 'PVP recibido para liquidar'), /COP 701500/);
  assert.match(metricHtml(html, 'Pagamos antes de inicial'), /COP 484800/);
  assert.match(metricHtml(html, 'Pagamos − inicial · estimado'), /COP 414650/);
  assert.match(html, /Bonos operativos configurados: <strong[^>]*>COP 20000<\/strong>/);
  assert.doesNotMatch(html, /COP (?:700000|525000)\b/);
});

test('una operación excluida no presenta un giro estimado y dirige a su novedad', () => {
  const result = operations([{ ...row, reconocida: false }], [tariff], [priceIssue]);
  assert.match(result.html, />Excluida<\/span>/);
  assert.match(result.html, /Excluida del cálculo/);
  assert.doesNotMatch(metricHtml(result.html, 'Pagamos − inicial · estimado'), /operation-amount|COP \d/);
  assert.doesNotMatch(result.html, /COP 414650|El giro es estimado/);
  assert.equal(result.buttons('[data-edit-operation-price]').length, 0);
  const [button] = result.buttons('[data-manage-issue]');
  assert.equal(typeof button?.onclick, 'function');
  button.onclick();
  assert.deepEqual(result.calls[0], ['dialog', 'Novedad de la operación']);
  assert.match(result.calls[1][1],/excluida del cálculo y del pago/);
});

test('la novedad conserva la referencia, IMEI y precios congelados de su operación, no los de otra ni la tarifa actual', () => {
  const snapshot={motor:'krediya_v2',pvp_guardado:600000,pvp_recibido:650000,diferencia_pvp:50000};
  const frozen={...row,liquidation_calculations:[{policy_snapshot:snapshot,pagamos:450000,pago_aliado:379850}]};
  const result=operations([{...row,id:'samsung',referencia:'SAMSUNG A07',imei:'otra-imei'},frozen],[{...tariff,pvp_recibido:999999}],[priceIssue],{frozen_at:'2026-09-05'});
  result.buttons('[data-manage-issue]')[0].onclick();
  const html=result.calls.find(c=>c[0]==='dialogHtml')[1];
  assert.match(html,/XIAOMI REDMI 15C 256GB 8 RAM/);
  assert.match(html,/861234567890123/);
  assert.match(html,/COP 650000/);assert.match(html,/COP 450000/);
  assert.doesNotMatch(html,/SAMSUNG|otra-imei|999999/);
});

test('la diferencia abre la corrección de una venta y no el tarifario general', () => {
  const result = operations([row], [tariff], [priceIssue]);
  assert.equal(result.buttons('[data-open-tariff]').length, 0);
  const [edit]=result.buttons('[data-edit-operation-price]');assert.ok(edit);edit.onclick();assert.deepEqual(result.calls[0],['editor',row.id,true]);
  assert.match(result.html, /Editar PVP y PAGAMOS/);
  assert.match(result.html, /informe consolidado de 7 días/);
  assert.doesNotMatch(result.html, /Dar instrucción a Maythe|Revisar precios/);
});

test('la operación congelada conserva el resultado sin acciones individuales', () => {
  const result = operations([row], [tariff], [priceIssue], { frozen_at: '2026-09-04T18:00:00Z' });
  assert.equal(result.buttons('[data-edit-operation-price]').length, 0);
  assert.equal(result.buttons('[data-open-tariff]').length, 0);
  assert.deepEqual(result.calls, []);
});

test('referencia, cliente, comercio e IMEI se escapan al generar el HTML', () => {
  const unsafe = {
    ...row,
    referencia: 'REDMI <script>alert("x")</script> & \'LTE\'',
    cliente_nombre: '<img src=x onerror="alert(1)">',
    establishment_name: 'Comercio & <b>Socios</b>',
    imei: '861234567890123" autofocus="true'
  };
  const { html } = operations([unsafe], [tariff]);
  for (const value of [unsafe.referencia, unsafe.cliente_nombre, unsafe.establishment_name, unsafe.imei]) {
    assert.ok(html.includes(escapeHtml(value)), 'Debe conservar el texto escapado');
    assert.ok(!html.includes(value), 'El dato original no debe inyectar HTML');
  }
  assert.doesNotMatch(html, /<script\b|<img\b|<b>Socios|" autofocus="true/);
});

test('contextos por lote son de solo lectura, respetan permisos del llamador y exigen revisor autenticado', () => {
  assert.match(contextsSql, /stable\s+security invoker\s+set search_path=''/i);
  assert.match(contextsSql, /auth\.uid\(\) is null or not public\.tiene_capacidad_aliados\('revisor'\)/);
  assert.match(contextsSql, /raise exception 'No autorizado'/);
  assert.match(contextsSql, /o\.liquidation_id=p_liquidation_id and o\.plataforma='krediya' and o\.reconocida/);
  assert.match(contextsSql, /jsonb_agg\(public\.aliados_contexto_precio_krediya\(o\.id\)/);
  assert.match(contextsSql, /revoke all on function public\.aliados_contextos_precios_krediya\(uuid\) from public,anon/);
  assert.match(contextsSql, /grant execute on function public\.aliados_contextos_precios_krediya\(uuid\) to authenticated/);
  assert.doesNotMatch(contextsSql, /\b(?:insert\s+into|update|delete\s+from|security\s+definer)\b/i);
});

test('el respaldo recupera únicamente dos tarifas completas con celdas y SHA256 trazables', () => {
  const sources = [...recoverySql.matchAll(/\('([^']+)',(\d+)::numeric,(\d+)::numeric,(\d+),'([^']+)'\)/g)]
    .map((match) => ({ referencia: match[1], pvp: Number(match[2]), pagamos: Number(match[3]), fila: Number(match[4]) }));
  assert.deepEqual(sources, [
    { referencia: 'REDMI A7 PRO 64GB 4RAM', pvp: 492800, pagamos: 369600, fila: 54 },
    { referencia: 'TECNO SPARK GO 3 4GB RAM 64GB REGULAR', pvp: 591500, pagamos: 443625, fila: 49 }
  ]);
  assert.match(recoverySql, /'sha256','48263902ee56de66ecdd007bdd1826dad090962e4a81408cd6cedc5b9dcc55f2'/);
  assert.match(recoverySql, /'pvp_celda','J'\|\|x\.fila,'pagamos_celda','K'\|\|x\.fila/);
  assert.match(recoverySql, /'krediya_tarifa_recuperada_manual'/);
  assert.match(recoverySql, /if not exists\(select 1 from public\.krediya_price_rules/);
});

test('Infinix guarda solo evidencia de Pagamos y bloquea lote y operación antes de modificarla', () => {
  const repair = recoverySql.slice(0, recoverySql.indexOf('create or replace function'));
  assert.match(repair, /op\.external_id='cob6uk5' and op\.referencia='INFINIX HOT 60 PRO\+ 256GB 8\+8RAM'/);
  assert.match(repair, /op\.reconocida and l\.frozen_at is null and l\.estado in \('importada','con_novedades','validada','calculada'\)/);
  assert.match(repair, /for update of l,op loop/i);
  assert.match(repair, /jsonb_build_object\('pagamos',890000,'pvp',null/);
  assert.match(repair, /'hoja','Hoja1','celda','K55'/);
  assert.match(repair, /'pagamos_fuente_manual',v_fuente/);
  assert.match(repair, /'anterior',o\.policy_snapshot,'fuente',v_fuente/);
  const updates = [...repair.matchAll(/\bupdate public\.liquidation_operations\b([\s\S]*?);/gi)];
  assert.equal(updates.length, 1);
  assert.match(updates[0][1], /^ set policy_snapshot=coalesce\(policy_snapshot,'\{\}'::jsonb\)\|\|jsonb_build_object\('pagamos_fuente_manual',v_fuente\) where id=o\.id$/);
  assert.doesNotMatch(repair, /decision_precio|aliados_resolver_precio_krediya/);
  assert.doesNotMatch(recoverySql, /\b(?:insert\s+into|update|delete\s+from)\s+public\.(?:payment_orders|payment_items|liquidation_calculations)\b/i);
  assert.match(recoverySql, /'pvp_guardado',r\.precio_venta,'pagamos_guardado',coalesce\(r\.pagamos,nullif\(o\.policy_snapshot->'pagamos_fuente_manual'->>'pagamos',''\)::numeric\)/);
});

test('resumen pendiente cuenta solo reconocidas y espera consulta sin totales falsos en cero', () => {
  for (const estado of ['importada', 'validada', 'con_novedades']) {
    const batch = {
      id: 'batch', plataforma: 'krediya', estado, fecha_corte: '2026-09-04',
      operaciones_tiendas: 99, operaciones_aliados: 99,
      total_pago_aliados: 0, total_bonos: 0, total_utilidad_creditek: 0, total_pagar: 0,
      liquidation_operations: [
        { reconocida: true, tipo_establecimiento: 'propia', monto_credito: 100000, monto_base: 900000, inicial: 10000 },
        { reconocida: true, tipo_establecimiento: 'aliado', monto_credito: null, monto_base: 200000, inicial: 20000 },
        { reconocida: false, tipo_establecimiento: 'aliado', monto_credito: 999999, inicial: 999999 }
      ]
    };
    const { list, metrics } = batchSummary(batch);
    const cells = [...list.matchAll(/<td>([\s\S]*?)<\/td>/g)].map((match) => match[1]);
    assert.equal(cells[4], '2');
    assert.deepEqual(cells.slice(5, 9), ['Consultando…', 'Consultando…', 'Consultando…', 'Consultando…']);
    assert.match(metrics, /<small>Operaciones reconocidas<\/small><strong>2<\/strong>/);
    assert.match(metrics, /<small>Crédito financiado<\/small><strong>COP 300000<\/strong>/);
    assert.match(metrics, /<small>Iniciales<\/small><strong>COP 30000<\/strong>/);
    assert.match(metrics, /<small>Tiendas propias \/ aliados<\/small><strong>1 \/ 1<\/strong>/);
    assert.doesNotMatch(metrics, /Pago total|Total a girar|Utilidad total del negocio|COP (?:0|999999)<\/strong>/);
  }
});

test('resumen calculado conserva los totales calculados y permite cero real', () => {
  const { list, metrics } = batchSummary({
    id: 'batch', plataforma: 'krediya', estado: 'calculada', fecha_corte: '2026-09-04',
    operaciones_tiendas: 1, operaciones_aliados: 1, total_operaciones: 646400,
    total_pago_tiendas: 0, total_pago_aliados: 414650, total_bonos: 0,
    total_utilidad_creditek: 0, total_utilidad_tiendas: 0, total_pagar: 414650
  });
  assert.doesNotMatch(list, /Por calcular/);
  assert.match(list, /<td>COP 0<\/td>/);
  assert.match(metrics, /<small>Total a girar<\/small><strong>COP 414650<\/strong>/);
  assert.match(metrics, /<small>Utilidad total del negocio<\/small><strong>COP 0<\/strong>/);
});

test('corrección marcada se muestra aun si falta un bono; conserva fuente y tarifa histórica',()=>{
 const c={...tariff,pvp_aplicado:1050000,pagamos_aplicado:750000,correccion_venta:{ambito:'venta_v1',precio_venta:1050000,pagamos:750000,motivo:'Acuerdo ficticio revisado'},automatica:{disponible:false,motivo:'Falta bono del ejecutivo'}};
 const result=operations([row],[c]);assert.match(metricHtml(result.html,'PVP corregido para esta venta'),/1050000/);assert.match(metricHtml(result.html,'PAGAMOS pactado'),/750000/);assert.match(metricHtml(result.html,'PVP configurado de referencia'),/646400/);assert.match(metricHtml(result.html,'PVP recibido de Krediya'),/701500/);assert.match(result.html,/Acuerdo ficticio revisado/);assert.doesNotMatch(result.html,/class="pvp-difference-notice"/);assert.equal(result.buttons('[data-edit-operation-price]').length,1);assert.equal(result.buttons('[data-open-tariff]').length,0);
});

test('corrección posterior al cálculo muestra los nuevos importes y retiene utilidad hasta recalcular',()=>{
 const c={...tariff,pvp_aplicado:1050000,pagamos_aplicado:750000,correccion_venta:{ambito:'venta_v1',precio_venta:1050000,pagamos:750000,fecha:'2026-11-26T12:00:00Z',motivo:'Acuerdo ficticio'}};
 const old={explanation:{valor_comercial:701500},pagamos:484800,pago_aliado:414650,total_bonos:20000,utilidad_creditek:123456,policy_snapshot:{motor:'krediya_v2',...tariff}};
 const result=operations([{...row,ejecutivo_id:'fixture-executive',liquidation_calculations:[old]}],[c],[],{estado:'importada'});
 assert.match(metricHtml(result.html,'PVP corregido para esta venta'),/1050000/);assert.match(metricHtml(result.html,'PAGAMOS pactado'),/750000/);assert.match(metricHtml(result.html,'Giro estimado · PAGAMOS menos inicial'),/679850/);
 assert.match(metricHtml(result.html,'Utilidad después de bonos, gasto financiero y provisión'),/Pendiente de recalcular el lote/);
 assert.doesNotMatch(result.html,/COP 123456|Giro al beneficiario|Pago neto liquidado|Bonos liquidados/);
 assert.match(metricHtml(result.html,'PVP recibido de Krediya'),/701500/);assert.match(metricHtml(result.html,'PVP configurado de referencia'),/646400/);
});

test('un cálculo corregido vigente conserva pendiente el bono señalado en su snapshot',()=>{
 const correction={ambito:'venta_v1',precio_venta:1050000,pagamos:750000,fecha:'2026-11-26T12:00:00Z',motivo:'Ficticio'};
 const c={...tariff,pvp_aplicado:1050000,pagamos_aplicado:750000,correccion_venta:correction};
 const calc={explanation:{valor_comercial:1050000},pagamos:750000,pago_aliado:679850,total_bonos:20000,utilidad_creditek:123456,policy_snapshot:{motor:'krediya_v2',...c,bono_ejecutivo_pendiente:true}};
 const {html}=operations([{...row,ejecutivo_id:'fixture-executive',liquidation_calculations:[calc]}],[c]);
 assert.match(metricHtml(html,'Utilidad después de bonos, gasto financiero y provisión'),/Falta bono del ejecutivo/);assert.doesNotMatch(html,/COP 123456/);
});

test('tarjeta automática usa el PVP y PAGAMOS guardados y aparta la referencia',()=>{
 const correction={ambito:'venta_v1',precio_venta:1050000,pagamos:750000,fecha:'2026-11-26',motivo:'Corrección individual de PVP y PAGAMOS'};
 const c={...tariff,pvp_aplicado:1050000,pagamos_aplicado:750000,correccion_venta:correction,automatica:{disponible:true,pvp:1050000,pagamos:750000,giro:679850,bonos:20000,utilidad_neta:213696}};
 for(const mismatch of [false,true]){
  const {html}=operations([row],[mismatch?{...c,automatica:{...c.automatica,pvp:999999,pagamos:888888,utilidad_neta:123456}}:c]);
  assert.match(metricHtml(html,'PVP corregido para esta venta'),/1050000/);assert.match(metricHtml(html,'PAGAMOS pactado'),/750000/);assert.match(html,/Corrección guardada: PVP COP 1050000 · PAGAMOS COP 750000/);
  const top=html.match(/<dl class="operation-values">([\s\S]*?)<\/dl>/)[1];assert.doesNotMatch(top,/PVP KORA|COP 646400/);assert.match(metricHtml(html,'PVP configurado de referencia'),/646400/);
  if(mismatch){assert.match(metricHtml(html,'Utilidad después de bonos, gasto financiero y provisión'),/Pendiente de recalcular/);assert.doesNotMatch(html,/COP 999999|COP 888888|COP 123456|Giro al beneficiario/);}
  else assert.match(metricHtml(html,'Utilidad después de bonos, gasto financiero y provisión'),/213696/);
 }
 const result=operations([{...row,id:'reviewed'},{...row,id:'pending'}],[{...c,operation_id:'reviewed'},{...tariff,operation_id:'pending'}]);result.$('operationPriceFilter').onchange({target:{value:'difference'}});assert.doesNotMatch(result.$('detailBody').innerHTML,/data-edit-operation-price="reviewed"/);assert.match(result.$('detailBody').innerHTML,/data-edit-operation-price="pending"/);
});
test('una tarjeta congelada usa la corrección del snapshot y conserva sus importes',()=>{
 const old={ambito:'venta_v1',precio_venta:950000,pagamos:720000,motivo:'Histórico'};
 const c={...tariff,pvp_aplicado:1050000,pagamos_aplicado:750000,correccion_venta:{...old,precio_venta:1050000,pagamos:750000}};
 const calc={explanation:{valor_comercial:950000},pagamos:720000,pago_aliado:649850,utilidad_creditek:100000,policy_snapshot:{motor:'krediya_v2',...tariff,correccion_venta:old}};
 const {html}=operations([{...row,liquidation_calculations:[calc]}],[c],[],{frozen_at:'2026-11-26'});assert.match(metricHtml(html,'PVP corregido para esta venta'),/950000/);assert.match(html,/Corrección guardada: PVP COP 950000 · PAGAMOS COP 720000/);assert.doesNotMatch(html,/COP 1050000|COP 750000/);
});
