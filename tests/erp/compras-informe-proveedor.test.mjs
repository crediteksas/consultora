import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const contexto = {window: {location: {pathname: '/creditek/erp/compra-proveedor'}}};
for (const nombre of ['reportes-query-cache', 'compras-informe-proveedor']) {
  const url = new URL('../../creditek/erp/' + nombre + '.js', import.meta.url);
  vm.runInNewContext(readFileSync(url, 'utf8'), contexto);
}
const api = contexto.window.KoraComprasPorProveedor;

test('el cambio de año se calcula en Colombia; un rango personalizado no se invierte', () => {
  const instante = new Date('2027-01-01T04:59:00Z');
  const rangos = [
    ['anio', '2026-01-01', '2026-12-31'], ['mes', '2026-12-01', '2026-12-31'],
    ['anio_pasado', '2025-01-01', '2025-12-31'], ['mes_pasado', '2026-11-01', '2026-11-30']
  ];
  for (const [tipo, desde, hasta] of rangos) {
    assert.deepEqual({...api.periodo(tipo, '', '', instante)}, {desde, hasta});
  }
  assert.throws(() => api.periodo('personalizado', '2026-07-02', '2026-07-01'));
});

test('las semanas van de lunes a domingo y el domingo colombiano sigue en la misma semana al cruzar el año UTC', () => {
  const hoy = new Date('2024-01-01T04:59:00Z'); // domingo 31 de diciembre en Bogotá
  const rangos = [
    ['hoy', '2023-12-31', '2023-12-31'], ['ayer', '2023-12-30', '2023-12-30'],
    ['semana', '2023-12-25', '2023-12-31'], ['semana_pasada', '2023-12-18', '2023-12-24'],
    ['ult3m', '2023-10-01', '2023-12-31']
  ];
  for (const [tipo, desde, hasta] of rangos) {
    assert.deepEqual({...api.periodo(tipo, '', '', hoy)}, {desde, hasta});
  }
  const lunes = new Date('2024-01-01T05:00:00Z');
  assert.deepEqual({...api.periodo('semana', '', '', lunes)}, {desde:'2024-01-01', hasta:'2024-01-01'});
  assert.deepEqual({...api.periodo('semana_pasada', '', '', lunes)}, {desde:'2023-12-25', hasta:'2023-12-31'});
});

test('los tres meses móviles respetan el último día de febrero, incluso en año bisiesto', () => {
  for (const anio of [2023, 2024]) {
    const hoy = new Date(anio + '-05-31T12:00:00Z');
    assert.deepEqual({...api.periodo('ult3m', '', '', hoy)}, {desde:anio + '-03-01', hasta:anio + '-05-31'});
  }
});

test('el mismo período y orden se aplican a todas las páginas y a los importes de pantalla y Excel', async () => {
  const rango = {desde: '2026-09-01', hasta: '2026-10-31'};
  const base = Array.from({length: 501}, (_, i) => ({
    id: i, proveedor_id: i === 500 ? 'b' : 'a',
    proveedores: {nombre: 'Proveedor de prueba ' + (i === 500 ? 'B' : 'A')},
    total: i === 500 ? '8.75' : '2.50', saldo: i === 500 ? '-1.25' : 1
  }));
  let paginas = 0;
  const cliente = {from(tabla) {
    assert.equal(tabla, 'facturas_proveedor');
    const filtros = [];
    return {
      select(campos) { assert.match(campos, /total, saldo/); return this; },
      gte(campo, valor) { filtros.push([campo, valor]); return this; },
      lte(campo, valor) { filtros.push([campo, valor]); return this; },
      order(campo) { assert.equal(campo, 'id'); return this; },
      range(inicio, fin) {
        assert.deepEqual(filtros, [['fecha', rango.desde], ['fecha', rango.hasta]]);
        assert.equal(inicio, paginas++ * 500);
        return {data: base.slice(inicio, fin + 1)};
      }
    };
  }};
  const resultado = await api.consultar(cliente, rango);
  assert.equal(paginas, 2);
  assert.equal(resultado.filas.length, 2);
  assert.equal(resultado.filas[0].documentos, 500);
  assert.equal(resultado.filas[0].comprado, 1250);
  assert.equal(resultado.total.comprado, 1258.75);
  assert.equal(resultado.total.saldo, 498.75);
  const exportado = api.informe(resultado);
  assert.deepEqual([...exportado.tables[0].totalRows[0]], ['Total general', 501, 1258.75, 498.75]);
  assert.deepEqual([...exportado.tables[0].rows[1]], ['Proveedor de prueba B', 1, 8.75, -1.25]);
  assert.equal(exportado.route, '/creditek/erp/compra-proveedor#informe-compras');
});

test('el consumidor rechaza datos parciales con error y respuestas sin arreglo de datos', async () => {
  const url = new URL('../../creditek/erp/compras-informe-proveedor.js', import.meta.url);
  const fallo = new Error('No se completó la consulta de prueba');
  const pagina = [{proveedor_id: 'prueba', total: 100, saldo: 10}];
  for (const [respuesta, mensaje] of [
    [{data: pagina, error: fallo}, /No se completó la consulta de prueba/],
    [{data: null, error: null}, /Respuesta incompleta/],
    [{data: {}, error: null}, /Respuesta incompleta/],
    [undefined, /Respuesta incompleta/]
  ]) {
    const entorno = {window: {CreditekReportesQueryCache: {todas: async () => respuesta}}};
    vm.runInNewContext(readFileSync(url, 'utf8'), entorno);
    await assert.rejects(entorno.window.KoraComprasPorProveedor.consultar({}, {}), mensaje);
  }
});

test('un error en la segunda página del paginador real descarta los 500 documentos ya leídos', async () => {
  const inicios = [];
  const fallo = new Error('Error al leer la segunda página de prueba');
  const pagina = Array.from({length: 500}, () => ({proveedor_id: 'prueba', total: 20, saldo: 2}));
  const consulta = {
    select() { return this; }, gte() { return this; }, lte() { return this; }, order() { return this; },
    async range(desde) {
      inicios.push(desde);
      return desde === 0 ? {data: pagina, error: null} : {data: null, error: fallo};
    }
  };
  const rango = {desde: '2026-01-01', hasta: '2026-12-31'};
  await assert.rejects(api.consultar({from: () => consulta}, rango), error => error === fallo);
  assert.deepEqual(inicios, [0, 500]);
});

test('el inicializador descarta al perfil sin permiso antes de acceder a la pantalla', () => {
  assert.equal(api.iniciar({perfil: {rol: 'asesor'}}), undefined);
});
