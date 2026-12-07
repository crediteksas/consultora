import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const html=readFileSync(new URL('../../creditek/erp/cuenta-corriente.html',import.meta.url),'utf8');
const script=html.split('<script>').at(-1).split('</script>')[0];
test('cuenta corriente mantiene JavaScript válido',()=>{new vm.Script(script)});

test('consignaciones muestran nombres para todas las tiendas, sin cambiar códigos internos ni valores',async()=>{
 const elements=new Map();
 const element=id=>elements.get(id)||elements.set(id,{style:{},innerHTML:'',querySelectorAll:()=>[]}).get(id);
 const rows=[{id:1,tienda_codigo:'CK-02',valor_esperado:1000000,estado:'validado',fecha:'2026-09-03'},
  {id:2,tienda_codigo:'CK-08',valor_esperado:500000,estado:'validado',fecha:'2026-09-03'},
  {id:3,tienda_codigo:'CK-10',valor_esperado:100,estado:'pendiente',fecha:'2026-09-03'}];
 const context=vm.createContext({document:{getElementById:element},sb:{rpc:async()=>({data:rows})},esCentral:()=>true});
 for(const [start,end] of [['function nombreTienda','\nlet tiendaDetalleActual'],['function fmtCOP','\nfunction mostrarBanner'],['function etiquetaEstadoInstruccion','\nfunction abrirNuevaInstruccion']]){
  vm.runInContext(script.slice(script.indexOf(start),script.indexOf(end,script.indexOf(start))),context);
 }
 vm.runInContext("var instrucciones=[]; var nombresTiendas=new Map([['CK-02','Móvil Shopping'],['CK-08','Orocel'],['CK-10','Creditek Tolú 02']]);",context);
 await vm.runInContext('cargarInstrucciones()',context);
 const rendered=element('tbodyInstrucciones').innerHTML;
 assert.match(rendered,/Móvil Shopping/);assert.match(rendered,/Orocel/);assert.match(rendered,/Creditek Tolú 02/);
 assert.doesNotMatch(rendered,/CK-02|CK-08|CK-10/);
 assert.match(rendered,/1\.000\.000/);assert.equal(rows[0].tienda_codigo,'CK-02');
 assert.equal(vm.runInContext("nombreTienda('inexistente')",context),'Nombre de tienda no disponible');
 assert.match(html,/tiendasCache = \(tiendas \|\| \[\]\)\.filter\(t => t.activo\)/);
 assert.doesNotMatch(html,/escapeHtml\(i\.tienda_codigo\)/);
});

test('informe de ajustes espera Consultar y descarta la página recibida después de cambiar el período', async () => {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, { value: '', textContent: '', replaceChildren() { this.innerHTML = ''; } });
    return elements.get(id);
  }
  let finishPage;
  const calls = [];
  const query = {
    select() { return this; }, eq() { return this; }, order() { return this; },
    gte(field, date) { calls.push([field, date]); return this; },
    lt(field, date) { calls.push([field, date]); return this; },
    is(field, value) { calls.push(['is', field, value]); return this; },
    range() { return new Promise(resolve => { finishPage = resolve; }); },
  };
  const context = vm.createContext({
    document: { getElementById: element }, puedeAutorizarAjusteSaldos: () => true, abrirModal() {},
    nombreTienda: () => 'Tienda de prueba', escapeHtml: String, fmtCOP: String,
    sb: { from(table) { calls.push(table); return query; } },
  });
  const start = script.indexOf('let ajustesAplicadosInforme');
  const end = script.indexOf('async function cargarAjustesAuditados', start);
  vm.runInContext(script.slice(start, end), context);
  context.abrirInformeAjustes();
  element('ajustesDesde').value = '2026-11-01';
  element('ajustesHasta').value = '2026-11-30';
  context.invalidarInformeAjustes();
  assert.deepEqual(calls, []);
  const reading = context.consultarInformeAjustes();
  assert.deepEqual(calls, ['saldo_ajustes_auditoria', ['autorizado_at', '2026-11-01T00:00:00-05:00'], ['autorizado_at', '2026-12-01T05:00:00.000Z']]);
  context.invalidarInformeAjustes();
  finishPage({ data: [{ referencia: 'FICTICIA' }], error: null });
  await reading;
  assert.equal(element('contenidoInformeAjustes').innerHTML, '');
  assert.equal(vm.runInContext('informeAjustesCargado', context), false);
  calls.length = 0;
  element('ajustesSinFecha').checked = true;
  element('ajustesHasta').value = '';
  context.invalidarInformeAjustes();
  assert.equal(element('ajustesDesde').disabled, true);
  assert.deepEqual(calls, []);
  const sinFecha = context.consultarInformeAjustes();
  assert.deepEqual(calls, ['saldo_ajustes_auditoria', ['is', 'autorizado_at', null]]);
  finishPage({ data: [{referencia:'AJUSTE-FICTICIO', autorizado_at:null}], error: null });
  await sinFecha;
  assert.match(element('contenidoInformeAjustes').innerHTML, /AJUSTE-FICTICIO/);
  assert.match(element('contenidoInformeAjustes').innerHTML, /Fecha no disponible/);
});
