import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const moduleCode = readFileSync(new URL('../../creditek/erp/addi-liquidacion.js', import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(moduleCode, context);
const addi = context.CreditekAddiLiquidacion;
const cajaContext = vm.createContext({});
vm.runInContext(readFileSync(new URL('../../creditek/erp/caja-domain.js', import.meta.url), 'utf8'), cajaContext);
const caja = cajaContext.CreditekCajaDomain;
const sale = readFileSync(new URL('../../creditek/erp/ventas.html', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../../supabase/migrations/20260924224850_addi_sale_net_price_and_tender.sql', import.meta.url), 'utf8');

test('precio tienda, credito bruto y efectivo no se confunden', () => {
  const result = addi.calcularVenta(552600, 600000);
  assert.equal(result.pagoTienda, 456000);
  assert.equal(result.porCobrar, 96600);
  assert.equal(result.netoEstimado, 546450);
  assert.equal(result.netoEstimado - result.pagoTienda, 90450);
});

test('no permite pago Addi mayor al articulo ni centavos en los valores capturados', () => {
  assert.throws(() => addi.calcularVenta(450000, 600000), /supera/);
  assert.throws(() => addi.calcularVenta(552600.5, 600000), /pesos enteros/);
  assert.throws(() => addi.calcularVenta(552600, 600000.5), /pesos enteros/);
});

test('la pantalla permite una inicial libre, calcula el total de tienda y persiste su medio', () => {
  assert.match(sale, /const calculo = window\.CreditekAddiLiquidacion\.calcular\(esperado\)/);
  assert.match(sale, /itemsConTotalAddi\(calculo\.pagoTienda \+ complemento\)/);
  assert.match(sale, /medio_pago_complementario: medioComplementario/);
  assert.match(sale, /referencia_pago_complementario: referenciaComplementaria/);
  assert.match(sale, /Selecciona cómo recibió la tienda la inicial/);
});

test('el servidor valida politica Addi y no suma tarjetas a Caja', () => {
  assert.match(migration, /addi_redondear_peso\('/);
  assert.match(migration, /medio_pago_complementario/);
  assert.match(migration, /sum\(case when lower\(coalesce\(c\.financiera/);
  assert.match(migration, /c\.medio_pago_complementario<>''efectivo''/);
});

test('tarjeta Addi no aumenta efectivo esperado; efectivo sí', () => {
  const venta = medio => [{ tipo: 'credito', total: 552600,
    creditos: [{ financiera: 'addi', cuota_inicial: 96600, valor_esperado_financiera: 600000,
      medio_pago_complementario: medio }], venta_items: [] }];
  assert.equal(caja.resumirVentas(venta('tarjeta')).totalIniciales, 0);
  assert.equal(caja.resumirVentas(venta('efectivo')).totalIniciales, 96600);
});

// Ejecuta las funciones reales de presentación, sin sesión ni escrituras de ventas.
function pantallaVenta({ articulo = 110000, credito = 110000, inicial = 0, financiera = 'addi', medio = 'efectivo' } = {}) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) {
      const campo = { style: {} };
      elements.set(id, { value: '', textContent: '', innerHTML: '', hidden: false, style: {}, dataset: {}, closest: () => campo,
        setAttribute() {}, removeAttribute() {},
        classList: { add() {}, remove() {} } });
    }
    return elements.get(id);
  };
  element('creditoFinanciera').value = financiera;
  element('creditoValorEsperado').value = credito === null ? '' : String(credito);
  element('creditoInicial').value = String(inicial);
  element('addiMedio').value = medio;
  const venta = { tipo: 'credito', items: [{ tipoProducto: 'serializado', nombreProducto: 'Artículo de prueba', precio_venta: articulo, cantidad: 1 }],
    credito: { financiera, valor_esperado: credito, cuota_inicial: 0, medio_pago_complementario: medio, plazo_meses: 12 } };
  const ui = vm.createContext({
    window: { CreditekAddiLiquidacion: addi }, venta,
    document: { getElementById: element },
    ventasUtilidad: { calcular: () => ({ utilidad: null }) },
    actualizarTotalParcial: () => {},
    escapeHtml: value => String(value), pasoActual: 4, mostrarPaso: n => { ui.pasoActual = n; },
  });
  const preview = sale.slice(sale.indexOf('function actualizarCamposFinanciera()'), sale.indexOf("document.getElementById('creditoFinanciera').addEventListener"));
  const summary = sale.slice(sale.indexOf('function renderResumenFinal('), sale.indexOf('async function confirmarVenta()'));
  vm.runInContext(sale.match(/function fmtCOP\(n\) \{[^\n]+/)[0] + '\n' + preview + summary, ui);
  vm.runInContext(sale.slice(sale.indexOf('function avanzarPaso()'), sale.indexOf('function retrocederPaso()')), ui);
  return { element, venta, ui };
}

const datosInternos = /\b(?:IVA|tarifa|comisi[oó]n|Creditek|consignar[aá]|d[ií]as calendario)\b|%/i;

test('el aviso Addi muestra crédito, pago Addi, inicial libre y total recibido por la tienda', () => {
  for (const [credito, inicial, pago, totalTienda] of [[2000000,100000,1520000,1620000], [600000,0,456000,456000], [600000,800000,456000,1256000]]) {
    for (const medio of ['efectivo', 'tarjeta', 'transferencia', 'otro']) {
      const f = pantallaVenta({ credito, inicial, medio });
      vm.runInContext('actualizarCamposFinanciera()', f.ui);
      const aviso = f.element('addiLiquidacionVista').textContent.replace(/\s+/g, ' ');
      const pesos = valor => new Intl.NumberFormat('es-CO', { style:'currency', currency:'COP', maximumFractionDigits:0 }).format(valor).replace(/\s+/g, ' ');
      assert.ok(aviso.includes(`Crédito Addi: ${pesos(credito)}`));
      assert.ok(aviso.includes(`La tienda recibirá de Addi ${pesos(pago)}`));
      assert.ok(aviso.includes(`Con la inicial de ${pesos(inicial)}`));
      assert.ok(aviso.includes(`la venta de la tienda quedará por ${pesos(totalTienda)}`));
      assert.doesNotMatch(aviso, datosInternos);
      assert.equal(f.element('addiComplemento').value, String(totalTienda));
      assert.equal(f.element('creditoInicial').value, String(inicial));
      assert.equal(f.element('creditoInicial').readOnly, false);
      assert.equal(f.element('addiMedioGrupo').style.display, inicial > 0 ? '' : 'none');
      assert.equal(f.element('addiReferenciaGrupo').style.display, inicial > 0 && medio !== 'efectivo' ? '' : 'none');
    }
  }
});

test('la venta Addi se registra por pago de Addi más la inicial elegida', () => {
  const f = pantallaVenta({ articulo: 2000000, credito: 2000000, inicial: 100000, medio: 'efectivo' });
  f.venta.items.push({ cantidad: 2, precio_venta: 50000 });
  vm.runInContext('avanzarPaso()', f.ui);
  assert.equal(f.ui.pasoActual, 5);
  assert.equal(f.venta.credito.cuota_inicial, 100000);
  const items = vm.runInContext('itemsParaRegistrarVenta()', f.ui);
  assert.equal(items[0].precio_venta, 1520000);
  assert.equal(items[1].precio_venta, 50000);
  assert.equal(f.venta.items[0].precio_venta, 2000000);
  assert.throws(() => vm.runInContext('itemsConTotalAddi(99999)', f.ui), /distribuir el total/);
  assert.equal(f.venta.items[0].precio_venta, 2000000);
});

test('la pantalla rechaza crédito Addi con centavos', () => {
  const f = pantallaVenta({ articulo: 2000000, credito: 2000000.5 });
  vm.runInContext('avanzarPaso()', f.ui);
  assert.match(f.element('addiLiquidacionVista').textContent, /pesos enteros/);
  assert.equal(f.element('addiComplemento').value, '');
  assert.equal(f.ui.pasoActual, 4);
  assert.match(f.element('modalVentaErr').textContent, /pesos enteros/);
});

test('varios celulares deben cuadrar con Addi y la inicial sin ajustar precios automáticamente', () => {
  for (const celulares of [
    [{ cantidad: 1, precio_venta: 700000 }, { cantidad: 1, precio_venta: 800000 }],
    [{ cantidad: 2, precio_venta: 750000 }],
  ]) {
    const f = pantallaVenta({ credito: 2000000, inicial: 100000, medio: 'efectivo' });
    f.venta.items = [
      ...celulares.map(item => ({ ...item, tipoProducto: 'serializado' })),
      { cantidad: 2, precio_venta: 60000 },
    ];
    const original = JSON.stringify(f.venta.items);
    vm.runInContext('avanzarPaso()', f.ui);
    assert.equal(f.ui.pasoActual, 5);
    assert.equal(JSON.stringify(vm.runInContext('itemsParaRegistrarVenta()', f.ui)), original);
    f.ui.pasoActual = 4;
    f.element('creditoInicial').value = '100001';
    vm.runInContext('avanzarPaso()', f.ui);
    assert.equal(f.ui.pasoActual, 4);
    assert.match(f.element('modalVentaErr').textContent, /ajusta los precios de los celulares/);
    assert.match(f.element('addiLiquidacionVista').textContent, /ajusta los precios de los celulares/);
    assert.equal(JSON.stringify(f.venta.items), original);
  }
});

test('solo accesorios exige total exacto y conserva todos los precios', () => {
  const f = pantallaVenta({ credito: 600000, inicial: 44000, medio: 'efectivo' });
  f.venta.items = [{ cantidad: 2, precio_venta: 100000 }, { cantidad: 1, precio_venta: 300000 }];
  const original = JSON.stringify(f.venta.items);
  vm.runInContext('avanzarPaso()', f.ui);
  assert.equal(f.ui.pasoActual, 5);
  assert.equal(JSON.stringify(vm.runInContext('itemsParaRegistrarVenta()', f.ui)), original);
  f.ui.pasoActual = 4;
  f.element('creditoInicial').value = '44001';
  vm.runInContext('avanzarPaso()', f.ui);
  assert.equal(f.ui.pasoActual, 4);
  assert.match(f.element('modalVentaErr').textContent, /ajusta los precios de los productos/);
  assert.match(f.element('addiLiquidacionVista').textContent, /ajusta los precios de los productos/);
  assert.equal(JSON.stringify(f.venta.items), original);
});

test('volver al paso Addi conserva la captura y cambiar de financiera la limpia', () => {
  const f = pantallaVenta({ credito: 2000000, inicial: 800000, medio: 'tarjeta' });
  f.element('addiReferencia').value = 'REF-FICTICIA';
  vm.runInContext('actualizarCamposFinanciera()', f.ui);
  assert.match(f.element('addiLiquidacionVista').textContent, /supera el precio ingresado/);
  vm.runInContext('avanzarPaso()', f.ui);
  assert.equal(f.ui.pasoActual, 5);
  f.ui.pasoActual = 4;
  vm.runInContext('actualizarCamposFinanciera()', f.ui);
  assert.equal(f.element('creditoInicial').value, '800000');
  f.element('creditoFinanciera').value = 'ecredit';
  vm.runInContext('actualizarCamposFinanciera()', f.ui);
  for (const id of ['creditoInicial', 'addiMedio', 'addiReferencia']) assert.equal(f.element(id).value, '');
  f.element('creditoInicial').value = '25000';
  f.element('creditoFinanciera').value = 'addi';
  vm.runInContext('actualizarCamposFinanciera()', f.ui);
  assert.equal(f.element('creditoInicial').value, '');
});

test('el resumen final Addi tampoco expone tarifa, IVA, porcentaje ni consignación a Creditek', () => {
  const f = pantallaVenta({ articulo:552600, credito:600000, medio:'tarjeta' });
  f.venta.credito.cuota_inicial = 96600;
  vm.runInContext('renderResumenFinal()', f.ui);
  const resumen = f.element('resumenFinal').innerHTML.replace(/\s+/g, ' ');
  assert.match(resumen, /Valor bruto del crédito Addi<\/span><span>\$ 600\.000/);
  assert.match(resumen, /Pago pactado a la tienda por el crédito<\/strong><strong>\$ 456\.000/);
  assert.match(resumen, /Inicial recibida \(tarjeta\)<\/span><span>\$ 96\.600/);
  assert.match(resumen, /Total<\/span><span>\$ 552\.600/);
  assert.doesNotMatch(resumen, datosInternos);
  assert.doesNotMatch(resumen, /Cuota inicial/);
  assert.doesNotMatch(sale, /\b(?:resultado|addi)\.(?:tarifa|ivaTarifa|netoEstimado|diasPago|porcentajeTienda)\b/);
});

test('mantiene el aviso de ingreso del crédito y las otras financieras sin cambios', () => {
  const vacio = pantallaVenta({ credito:null });
  vm.runInContext('actualizarCamposFinanciera()', vacio.ui);
  assert.match(vacio.element('addiLiquidacionVista').textContent, /Ingresa el valor bruto del crédito Addi/);
  assert.doesNotMatch(vacio.element('addiLiquidacionVista').textContent, datosInternos);
  for (const financiera of ['payjoy', 'krediya']) {
    const f = pantallaVenta({ financiera });
    vm.runInContext('actualizarCamposFinanciera(); renderResumenFinal()', f.ui);
    assert.equal(f.element('addiLiquidacionVista').hidden, true);
    assert.equal(f.element('creditoInicial').readOnly, false);
    assert.equal(f.element('creditoValorEsperadoLabel').textContent, 'Valor esperado de la financiera');
    assert.match(f.element('resumenFinal').innerHTML, /Cuota inicial/);
    assert.match(f.element('resumenFinal').innerHTML, /12 cuotas/);
    assert.doesNotMatch(f.element('resumenFinal').innerHTML, /Pago pactado a la tienda por el crédito/);
  }
});
