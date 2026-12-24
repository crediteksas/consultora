import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../creditek/erp/aliados-liquidaciones-app.js', import.meta.url), 'utf8');
function extract(start, end) {
  const from = source.indexOf(start), to = source.indexOf(end, from + 1);
  assert.ok(from >= 0 && to > from, start);
  return source.slice(from, to);
}

const money = value => '$' + Number(value);
const render = vm.runInNewContext([
  extract('  function executiveIdentity(', '  function renderStandardOperations('),
  extract('  function krediyaOperationCard(', '  async function reviewReversal('),
  'krediyaOperationCard'
].join('\n'), {esc:String, money});

const sale = {
  id:'venta', liquidation_id:'registro', plataforma:'krediya', reconocida:true,
  referencia:'Equipo de prueba', establishment_name:'Comercio de prueba', tipo_establecimiento:'aliado',
  ejecutivo_id:'ejecutivo', executive_display_name:'Ejecutivo de prueba', inicial:100000, monto_credito:800000
};
const recorded = {
  pagamos:650000, pago_aliado:550000, total_bonos:50000, utilidad_creditek:141696,
  explanation:{valor_comercial:900000},
  policy_snapshot:{motor:'krediya_v2', pvp_guardado:900000, pvp_recibido:900000,
    pagamos_guardado:650000, gasto_financiero:3200, provision:55104}
};
const current = {
  operation_id:sale.id, pvp_guardado:950000, pvp_recibido:950000, pvp_aplicado:950000,
  pagamos_guardado:680000, pagamos_aplicado:680000,
  automatica:{disponible:true, pvp:950000, pagamos:680000, giro:580000, bonos:50000,
    gasto_financiero:3400, provision:60648, utilidad_neta:155952}
};

function card({row={}, live=current, incidents=[], batch={}, status='Revisada', readOnly=false}={}) {
  const args = [{...sale, ...row}, live, incidents, {id:sale.liquidation_id, estado:'revisada', ...batch}, {status, readOnly}];
  const before = structuredClone(args);
  const html = render(...args);
  assert.deepEqual(args, before, 'la consulta de la tarjeta no debe cambiar ventas ni cálculos');
  assert.doesNotMatch(html, /NaN|Infinity|\$undefined/);
  assert.ok(html.includes('data-file-status>'+status+'</span>'));
  assert.ok(html.includes('data-file-batch="'+sale.liquidation_id+'" data-file-operation="'+sale.id+'"'));
  const summary = html.split('<details')[0];
  const metrics = [...summary.matchAll(/<dt>([^<]+)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)]
    .map(([,label,value]) => [label, value.replace(/<[^>]+>/g, '')]);
  function metric(label) {
    const match = metrics.find(([key]) => label.test(key));
    assert.ok(match, 'No se encontró ' + label + ' en ' + summary);
    return match[1];
  }
  return {html, pvp:metric(/^PVP (?!KORA)/), pagamos:metric(/^PAGAMOS pactado/),
    giro:metric(/^Giro /), utilidad:metric(/^Utilidad después/)};
}

function checkAmounts(result, expected) {
  for (const [name,value] of Object.entries(expected)) assert.equal(result[name],money(value),name);
}

test('una venta revisada muestra los valores registrados aunque cambie la tarifa automática', () => {
  const result = card({row:{liquidation_calculations:[recorded]},batch:{protectExistingOrders:true}});
  checkAmounts(result, {pvp:900000, pagamos:650000, giro:550000, utilidad:141696});
  assert.doesNotMatch(result.html, /\$(950000|680000|580000|155952)|data-edit-operation-price|data-file-price/);
});

test('una aprobación conserva sus cifras aunque hoy haya otra corrección y otra tarifa', () => {
  const live = {...current, correccion_venta:{ambito:'venta_v1', precio_venta:950000, pagamos:680000}};
  const result = card({row:{liquidation_calculations:recorded}, live, status:'Aprobada',
    batch:{estado:'aprobada', approved_at:'2026-12-23T12:00:00Z', frozen_at:'2026-12-23T12:00:00Z'}});
  checkAmounts(result,{pvp:900000, pagamos:650000, giro:550000, utilidad:141696});
  assert.doesNotMatch(result.html,/Corrección guardada|\$(950000|680000|580000|155952)|data-edit-operation-price|data-file-price/);
});

test('una venta importada sin cálculo registrado permite consultar la estimación automática', () => {
  const result = card({row:{monto_credito:850000, liquidation_calculations:[]},
    batch:{estado:'importada'}, status:'Importada'});
  checkAmounts(result, {pvp:950000, pagamos:680000, giro:580000, utilidad:155952});
});

test('el giro y la utilidad registrados en cero se distinguen de los datos faltantes', () => {
  const zero = {...recorded,pago_aliado:0,total_bonos:249000,utilidad_creditek:0,
    policy_snapshot:{...recorded.policy_snapshot,gasto_financiero:1000,provision:0}};
  const result = card({row:{inicial:650000,monto_credito:250000,liquidation_calculations:[zero]},
    live:{}, batch:{protectExistingOrders:true}});
  checkAmounts(result, {pvp:900000, pagamos:650000, giro:0, utilidad:0});
});

for (const value of [null, 0]) test('PAGAMOS faltante ('+value+') conserva el precio del reporte sin inventar un giro ni una utilidad', () => {
  const live = {operation_id:sale.id, pvp_recibido:689900, pvp_guardado:null, pagamos_guardado:null,
    pagamos_aplicado:value, automatica:{disponible:false,motivo:'Falta PAGAMOS'}};
  const incidents = [{operation_id:sale.id, tipo:'krediya_regla_precio_ausente', bloquea_aprobacion:true, estado:'abierta'}];
  const result = card({live,incidents,row:{monto_credito:589900,liquidation_calculations:[]}, status:'Con novedades',
    batch:{estado:'con_novedades', missingPagamosIds:new Set([sale.id])}});
  assert.equal(result.pvp, money(689900));
  for (const field of ['pagamos','giro','utilidad']) assert.doesNotMatch(result[field],/\$/);
  assert.match(result.html,/Falta (completar )?PAGAMOS/);
  assert.match(result.html,/data-file-price="venta"/);
  assert.doesNotMatch(result.html,/\$-100000/);
});

test('una consulta de solo lectura muestra la venta sin ofrecer el editor de precios', () => {
  const result = card({batch:{estado:'importada'}, status:'Importada', readOnly:true});
  assert.doesNotMatch(result.html,/data-edit-operation-price|data-file-price/);
});

test('sin ejecutivo se conserva el giro calculado y queda pendiente la utilidad final', () => {
  const result = card({row:{ejecutivo_id:null, liquidation_calculations:[recorded]}, live:{}, batch:{protectExistingOrders:true}});
  checkAmounts(result,{pvp:900000,pagamos:650000,giro:550000});
  assert.match(result.html,/Sin ejecutivo asignado/);
  assert.match(result.utilidad,/Falta bono del ejecutivo/);
  assert.doesNotMatch(result.html,/\$141696/);
});

test('la corrección de esta venta prevalece sobre una tarifa ausente al releer el archivo', () => {
  const correction = {ambito:'venta_v1',precio_venta:900000,pagamos:650000,fecha:'2026-12-23T12:00:00Z'};
  const corrected = {...recorded,policy_snapshot:{...recorded.policy_snapshot,
    correccion_venta:correction,pvp_guardado:null,pagamos_guardado:null}};
  const live = {...corrected.policy_snapshot, pvp_aplicado:900000, pagamos_aplicado:650000};
  const result = card({row:{liquidation_calculations:[corrected]},live,
    batch:{estado:'calculada',protectExistingOrders:true},status:'Calculada'});
  checkAmounts(result,{pvp:900000,pagamos:650000,giro:550000,utilidad:141696});
  assert.match(result.html,/Corrección guardada/);
  assert.doesNotMatch(result.html,/Faltan datos|Falta PAGAMOS|Pendiente de recalcular|data-edit-operation-price|data-file-price/);
});
