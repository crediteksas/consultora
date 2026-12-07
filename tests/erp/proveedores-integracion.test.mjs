import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const html = await readFile(
  new URL('../../creditek/erp/proveedores.html', import.meta.url),
  'utf8',
);

test('proveedores resuelve el conflicto con configuración y shell KORA', () => {
  assert.doesNotMatch(html, /^(?:<<<<<<<|=======|>>>>>>>)/m);
  assert.match(html, /<script src="\/config\/kora-environment\.generated\.js"><\/script>/);
  assert.match(html, /<script src="proveedores-domain\.js\?v=1\.2\.0"><\/script>/);
  assert.match(html, /<script src="kora-access-control\.js\?v=[\d.]+"><\/script>/);
  assert.match(html, /<script src="sidebar\.js\?v=[\d.]+" data-kora-shell="1\.0\.0"><\/script>/);
  assert.match(html, /id="panel-vencimientos"/);
});

test('detalle, FIFO y pago idempotente permanecen conectados', () => {
  assert.match(html, /SB\.rpc\('obtener_detalle_factura_proveedor'/);
  assert.match(html, /from\('aplicaciones_consignacion_proveedor'\)/);
  assert.match(html, /SB\.rpc\('registrar_pago_proveedor'/);
  assert.match(html, /p_factura_id: detalleFacturaActual\.factura\.id/);
  assert.match(html, /p_monto: pago\.monto/);
  assert.match(html, /p_idempotency_key: pagoIdempotencyKey/);
  assert.match(html, /if \(!data\?\.ok\) throw new Error\('El servidor no confirmó el pago'\)/);
});

test('las tarjetas usan el resumen financiero del dominio', () => {
  for (const id of ['card-total-por-pagar', 'card-por-vencer', 'card-vencidas', 'card-pagadas']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /proveedoresDomain\.resumirCartera\(\{/);
});

test('la entrada, el informe y el directorio solo cargan la información solicitada', async () => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    const page = await browser.newPage();
    const errores = [];
    page.on('pageerror', error => errores.push(error.message));
    page.setDefaultTimeout(5000);
    const base = 'https://kora.test/creditek/erp/proveedores';
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (route.request().resourceType() === 'document' && url.origin === 'https://kora.test') {
        return route.fulfill({ contentType: 'text/html', body: html });
      }
      const archivo = url.pathname.split('/').pop();
      if (['proveedores-domain.js', 'proveedores-retenciones-anuales.js', 'proveedores.css'].includes(archivo)) {
        const body = await readFile(new URL('../../creditek/erp/' + archivo, import.meta.url));
        return route.fulfill({ contentType: archivo.endsWith('.css') ? 'text/css' : 'text/javascript', body });
      }
      if (route.request().resourceType() === 'stylesheet') {
        return route.fulfill({ contentType: 'text/css', body: '.hidden{display:none!important}' });
      }
      return route.fulfill({ contentType: 'text/javascript', body: '' });
    });
    await page.addInitScript(() => {
      window.lecturas = [];
      let falloPendiente = new URL(location.href).searchParams.has('fallo');
      window.SB = {
        auth: { async getSession() { return { data: { session: { user: { id: 'usuario-ficticio' } } } }; } },
        async rpc(nombre) {
          if (nombre !== 'rol_actual') throw new Error('RPC inesperado: ' + nombre);
          return { data: new URL(location.href).searchParams.get('rol') || 'auditoria' };
        },
        from(tabla) {
          window.lecturas.push(tabla);
          const filas = {
            proveedores: [{ id: 'p', nombre: 'Proveedor de prueba', activo: true }],
            facturas_proveedor: [{ id: 'f', proveedor_id: 'p', numero: 'F-FICTICIA', fecha: '2020-01-01',
              fecha_vencimiento: '2020-01-05', total: 100, saldo: 100, iva_facturado: 10 }],
            retenciones_factura_proveedor: [{ factura: { proveedor_id: 'otro' }, valor: 3, descontada_al_registrar: true }],
          };
          let campos;
          return {
            select(seleccion) { campos = seleccion; return this; },
            or() { return this; }, eq() { return this; }, order() { return this; },
            gte() { return this; }, lte() { return this; },
            async range() {
              if (falloPendiente && tabla === 'proveedores') {
                falloPendiente = false;
                return { data: null, error: { message: 'Fallo temporal ficticio' } };
              }
              if (campos.includes('proveedor:proveedores(nombre)')) {
                if (tabla === 'facturas_proveedor') filas[tabla][0].proveedor = { nombre: 'Empresa con compra' };
                if (tabla === 'retenciones_factura_proveedor') filas[tabla][0].factura.proveedor = { nombre: 'Empresa retenida' };
              }
              return { data: filas[tabla] || [], error: null };
            },
          };
        },
      };
    });
    const lecturas = () => page.evaluate(() => window.lecturas);
    const directorio = page.locator('#tbody-proveedores');
    const informe = page.locator('#retenciones-anuales');
    await page.goto(base);
    await page.locator('#btn-retenciones-anuales').waitFor();
    assert.equal(await directorio.isVisible(), false);
    assert.equal(await page.locator('#card-total-por-pagar').isVisible(), false);
    assert.deepEqual(await lecturas(), []);

    await page.locator('#btn-retenciones-anuales').click();
    await informe.waitFor();
    assert.deepEqual(await lecturas(), []);
    await informe.locator('[data-accion=cerrar]').click();
    await page.locator('#btn-directorio').click();
    await directorio.getByText('Proveedor de prueba').waitFor();
    assert.deepEqual(await lecturas(), ['proveedores', 'facturas_proveedor']);
    await page.locator('#btn-directorio').click();
    assert.equal(await directorio.isVisible(), false);

    await page.reload();
    await page.locator('#btn-vencimientos').click();
    await page.locator('#panel-vencimientos').getByText('F-FICTICIA').waitFor();
    assert.deepEqual(await lecturas(), ['proveedores', 'facturas_proveedor']);

    await page.goto(base + '?fallo=1');
    await page.locator('#btn-directorio').click();
    await page.locator('#error-cartera').filter({ hasText: 'Fallo temporal ficticio' }).waitFor();
    await page.locator('#btn-actualizar').click();
    await directorio.getByText('Proveedor de prueba').waitFor();
    assert.equal(await page.locator('#error-cartera').isVisible(), false);

    await page.goto(base + '?entrada=iva');
    await page.locator('#btn-resumen-fiscal').click();
    const fiscal = page.locator('#resumen-fiscal-dialogo');
    await fiscal.waitFor();
    assert.deepEqual(await lecturas(), []);
    assert.equal(await fiscal.locator('#resumen-fiscal-resultados').textContent(), '');
    await fiscal.locator('[name=mes]').fill('2026-11');
    assert.deepEqual(await lecturas(), []);
    await fiscal.getByRole('button', { name: 'Consultar' }).click();
    await fiscal.getByText('Empresa con compra').waitFor();
    await fiscal.getByText('Empresa retenida').waitFor();
    assert.deepEqual(await lecturas(), ['facturas_proveedor', 'retenciones_factura_proveedor']);
    assert.match(await fiscal.locator('[role=status]').textContent(), /2026-11-01 a 2026-11-30/);
    assert.equal(await directorio.isVisible(), false);

    await page.goto(base + '?entrada=directa#retenciones');
    await informe.waitFor();
    assert.equal(await directorio.isVisible(), false);
    assert.deepEqual(await lecturas(), []);
    await page.goto(base + '?rol=admin_tienda#retenciones');
    await page.locator('#auth-guard').waitFor();
    assert.equal(await informe.isVisible(), false);
    assert.deepEqual(await lecturas(), []);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});
