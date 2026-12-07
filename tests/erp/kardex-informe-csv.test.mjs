import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync('creditek/erp/kardex.html','utf8');
const code=source.slice(source.indexOf('function filasInformeKardex('),source.indexOf('let productosCache'));
const context=vm.createContext({nombreTienda:c=>c,tipoInfo:t=>({label:t})});vm.runInContext(code,context);
test('CSV kardex cierra cantidades, no costos, y declara la consulta aplicada',()=>{
 const rows=[{created_at:'2026-10-16T05:00:00Z',tienda_codigo:'TEST',tipo:'entrada',cantidad:2,costo:50.25,unidades:{imei:'001234567890123'}},{created_at:'2026-10-16T06:00:00Z',tienda_codigo:'TEST',tipo:'salida',cantidad:1,costo:90}];
 const before=JSON.stringify(rows),filters={corte:'2026-10-16T18:00:00Z',desde:'2026-10-16',hasta:'2026-10-16',tienda:'TEST',tipo:'',producto:'',imei:''};
 const out=context.filasInformeKardex(rows,filters),total=out.find(row=>row[0]==='TOTAL CANTIDADES REGISTRADAS');
 assert.equal(total[6],3);assert.equal(total[7],'');assert.match(total[10],/No equivale a inventario disponible/);
 assert.equal(out[1][4],'001234567890123');assert.equal(out[1][7],50.25);assert.equal(JSON.stringify(rows),before);
 assert.equal(out.find(row=>row[0]==='REGISTROS')[1],2);assert.equal(out.find(row=>row[0]==='CORTE CONSULTADO')[1],filters.corte);
 assert.equal(out.find(row=>row[0]==='FILTROS APLICADOS')[2],'TEST');
 assert.match(context.filasInformeKardex([{...rows[0],cantidad:null}],filters).find(row=>row[0]==='TOTAL CANTIDADES REGISTRADAS')[6],/Pendiente/);
});
test('consulta y exportación usan filtros capturados, no controles editados después',()=>{
 const query=source.slice(source.indexOf('  function consulta()'),source.indexOf('  let data = []'));
 assert.doesNotMatch(query,/getElementById|productoSeleccionadoId/);
 assert.match(source,/contextoInformeKardex=\{\.\.\.filtrosConsulta,corte:instanteConsulta\}/);
 assert.match(source,/filasInformeKardex\(ultimoInformeKardex,contextoInformeKardex\)/);
});

test('el Kardex consulta por botón e invalida la exportación y la respuesta del período anterior', async () => {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: '', listeners: {}, addEventListener(event, fn) { this.listeners[event] = fn; },
      replaceChildren() { this.innerHTML = ''; }
    });
    return elements.get(id);
  }
  const calls = [];
  let respond;
  const pageQuery = {
    select() { return this; }, order() { return this; }, limit() { return this; },
    lte() { return this; }, gte() { return this; }, lt() { return this; },
    then(resolve) { respond = rows => resolve({ data: rows, error: null }); }
  };
  const ctx = vm.createContext({
    TIPOS_MOVIMIENTO: [], productoSeleccionadoId: null, consultaKardex: 0,
    ultimoInformeKardex: [], contextoInformeKardex: null, cargarFiltros() {},
    onProductoTextoChange() {}, limpiarFiltros() {}, renderFila: row => 'Fila '+row.id,
    document: { getElementById: element, querySelectorAll: () => [element('filtroDesde')] },
    sb: { from(table) { calls.push(table); return pageQuery; } }
  });
  const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
  vm.runInContext(section('function initPagina()', 'async function cargarFiltros()') +
    section('function invalidarKardex()', 'function renderFila('), ctx);
  ctx.initPagina();
  assert.deepEqual(calls, []);
  assert.equal(element('btnExportarKardex').disabled, true);
  const read = () => element('btnBuscar').listeners.click();
  element('filtroDesde').value = '2026-02-01';
  element('filtroHasta').value = '2026-02-28';
  const first = read();
  await Promise.resolve();
  element('filtroDesde').value = '2026-01-01';
  element('filtroDesde').listeners.input();
  respond([{ id: 1 }]);
  await first;
  assert.equal(element('tbodyKardex').innerHTML, '');
  assert.equal(element('btnExportarKardex').disabled, true);
  assert.deepEqual(calls, ['movimientos_lectura']);
  const second = read();
  await Promise.resolve();
  respond([{ id: 2 }]);
  await second;
  assert.equal(element('tbodyKardex').innerHTML, 'Fila 2');
  assert.equal(element('btnExportarKardex').disabled, false);
  element('filtroDesde').listeners.change();
  assert.equal(element('btnExportarKardex').disabled, true);
  assert.equal(ctx.contextoInformeKardex, null);
  assert.equal(ctx.ultimoInformeKardex.length, 0);
});
