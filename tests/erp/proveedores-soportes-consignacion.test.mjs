import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import '../../creditek/erp/proveedores-saldo-inicial.js';

const resolver = globalThis.CreditekSaldoInicialProveedor.resolverSoporte;
const fuentes = [
  ['CK-04/consignaciones/instruccion-prueba/comprobante.jpg', 'soportes'],
  ['aliados/tesoreria/pago-prueba.jpg', 'soportes'],
  ['b2b/clientes/cliente-prueba/abono.pdf', 'soportes'],
  ['finanzas/aportes/comprobante-prueba.pdf', 'soportes'],
  ['proveedores/saldos-iniciales/prueba.pdf', 'soportes'],
  ['proveedores/pagos/prueba.pdf', 'soportes'],
  ['saldos-iniciales-proveedores/anterior.jpg', 'proveedores-soportes-privados'],
  ['pagos-proveedores/anterior.jpg', 'proveedores-soportes-privados'],
  ['compras/anterior.jpg', 'proveedores-soportes-privados'],
  ['canonicas/foto-producto.jpg', 'productos-fotos'],
];

for (const [path, bucket] of fuentes) {
  test(`el soporte ${path} se resuelve en ${bucket}`, () => {
    assert.deepEqual(resolver(path), {bucket, path});
  });
}

async function visorFixture({error = null, signedUrl = 'https://privado.example/prueba', popup = true} = {}) {
  const html = await readFile(new URL('../../creditek/erp/proveedores.html', import.meta.url), 'utf8');
  const fragment = html.match(/async function abrirSoporte\(path\)\s*\{[\s\S]*?\n\}\n\s*const historicoForm/);
  assert.ok(fragment, 'no se encontró el visor de soportes');
  const events = [];
  const ventana = popup ? {opener: {}, location: {}, close() { events.push(['close']); }} : null;
  const contexto = {
    window: {CreditekSaldoInicialProveedor:{resolverSoporte:resolver}, open(url, destino) {events.push(['open',url,destino]); return ventana;}},
    SB: {storage:{from(bucket) {return {async createSignedUrl(path, segundos) {
      events.push(['signed',bucket,path,segundos]);
      return {data:signedUrl ? {signedUrl} : null, error};
    }};}}},
    toast(message, tipo) { events.push(['toast',message,tipo]); },
  };
  const abrir = vm.runInNewContext(`(${fragment[0].replace(/\n\s*const historicoForm$/, '')})`, contexto);
  return {abrir, events, ventana};
}

test('el visor abre primero la ventana y solicita un enlace firmado al contenedor correcto', async () => {
  const f = await visorFixture();
  await f.abrir('CK-04/consignaciones/instruccion-prueba/comprobante.jpg');
  assert.deepEqual(f.events, [
    ['open','about:blank','_blank'],
    ['signed','soportes','CK-04/consignaciones/instruccion-prueba/comprobante.jpg',60],
  ]);
  assert.equal(f.ventana.opener, null);
  assert.equal(f.ventana.location.href, 'https://privado.example/prueba');
});

test('si falla la firma, cierra la ventana y comunica el error sin abrir otro enlace', async () => {
  const f = await visorFixture({error:{message:'acceso denegado'}, signedUrl:null});
  await f.abrir('CK-04/consignaciones/instruccion-prueba/comprobante.jpg');
  assert.deepEqual(f.events, [
    ['open','about:blank','_blank'],
    ['signed','soportes','CK-04/consignaciones/instruccion-prueba/comprobante.jpg',60],
    ['close'],
    ['toast','No se pudo abrir el soporte: acceso denegado','error'],
  ]);
  assert.equal(f.ventana.location.href, undefined);
});

test('si el navegador bloquea la ventana se avisa al usuario', async () => {
  const f = await visorFixture({popup:false});
  await f.abrir('finanzas/aportes/comprobante-prueba.pdf');
  assert.deepEqual(f.events, [
    ['open','about:blank','_blank'],
    ['signed','soportes','finanzas/aportes/comprobante-prueba.pdf',60],
    ['toast','Permite abrir ventanas para consultar el soporte.','warn'],
  ]);
});
