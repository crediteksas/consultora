// Pruebas de interfaz con datos y servidor ficticios. Ninguna solicitud toca KORA real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { chromium } from '@playwright/test';

const root = resolve('.');
const addiId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const expectedId = '33333333-3333-4333-8333-333333333333';
const candidate = {
  id: addiId, addi_liquidacion_id: addiId, is_addi_candidate: true,
  store_code: 'CK-ADDIF', platform: 'addi', cutoff_date: '2026-12-10', imei: 'Venta #123',
  commercial_value: '175000.00', initial_value: '10000.00', compensation_value: '125000.00',
  outsourcing_commission: '25000.00', applied_at: null, accepted_at: null, reversed_at: null,
  updated_at: '2026-12-10T15:32:11.123456+00:00', pago_tienda: '125000.00',
  neto_estimado: '150000.00', cobro_expected_id: expectedId, credito_bruto: '175000.00',
  inicial_tienda: '10000.00', utilidad_creditek: '25000.00', tienda_codigo: 'CK-ADDIF',
};
const corte = Object.fromEntries(['updated_at','pago_tienda','neto_estimado','cobro_expected_id',
  'credito_bruto','inicial_tienda','utilidad_creditek','tienda_codigo'].map(k => [k, candidate[k]]));

async function setup({ candidateError = false, applyError = false } = {}) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'es-CO' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'kora.test') return route.abort();
    if (/sidebar\.js|kora-access-control\.js|kora-environment|supabase-js|banco-creditek\.js/.test(url.pathname))
      return route.fulfill({ contentType: 'text/javascript', body: '' });
    const path = resolve(root, '.' + url.pathname);
    if (!path.startsWith(root + '/')) return route.abort();
    try {
      return route.fulfill({ contentType: ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' })[extname(path)] || 'application/octet-stream', body: await readFile(path) });
    } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(({ candidate, otherId, candidateError, applyError }) => {
    const existing = { id: otherId, store_code: 'CK-OTHERF', platform: 'payjoy', cutoff_date: '2026-12-10',
      imei: 'IMEI-FICTICIO', compensation_value: 30000, applied_at: null, accepted_at: null, reversed_at: null };
    const origins = [{ codigo: 'CK-ADDIF', nombre: 'Tienda Addi ficticia', activo: true },
      { codigo: 'CK-OTHERF', nombre: 'Tienda PayJoy ficticia', activo: true }];
    window.testState = { calls: [], reads: [] };
    const sb = {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'gerencia-ficticia' } } } }) },
      from(table) {
        let filters = [], range, limit, single = false;
        const q = {
          select() { return this; }, eq(k, v) { filters.push(r => r[k] === v); return this; },
          gt() { return this; }, in() { return this; }, is() { return this; }, order() { return this; },
          gte() { return this; }, lt() { return this; }, lte() { return this; }, not() { return this; }, or() { return this; },
          limit(n) { limit = n; return this; }, maybeSingle() { single = true; return this; },
          single() { return Promise.resolve({ data: { id: 'gerencia-ficticia', rol: 'gerencia', activo: true }, error: null }); },
          range(a, b) { range = [a, b]; return this; },
          then(ok, bad) {
            window.testState.reads.push(table);
            const source = table === 'retail_b2b_compensations' ? [existing] : table === 'origenes' ? origins : [];
            const rows = source.filter(r => filters.every(fn => fn(r)));
            return Promise.resolve({ data: single ? (rows[0] || null) : range ? rows.slice(range[0], range[1] + 1) : rows.slice(0, limit ?? rows.length), count: rows.length, error: null }).then(ok, bad);
          }
        };
        return q;
      },
      rpc(name, params) {
        window.testState.calls.push({ name, params });
        if (['es_controlador_financiero', 'tiene_capacidad_aliados'].includes(name)) return Promise.resolve({ data: false, error: null });
        if (name === 'addi_tesoreria_listar') return Promise.resolve({ data: [], error: null });
        if (name === 'addi_compensaciones_candidatas') return candidateError
          ? Promise.resolve({ data: null, error: { message: 'Falla ficticia' } })
          : Promise.resolve({ data: [candidate], error: null });
        if (name === 'compensaciones_aplicar_con_addi') return applyError
          ? Promise.resolve({ data: null, error: { message: 'La liquidación Addi cambió desde la revisión. Actualiza y revisa el cruce.' } })
          : Promise.resolve({ data: 2, error: null });
        throw new Error('RPC no permitida en la prueba: ' + name);
      }
    };
    window.creditekSidebar = { perfil: { id: 'gerencia-ficticia', rol: 'gerencia', activo: true }, sb };
    window.__KORA_ENV__ = {}; window.supabase = { createClient: () => sb };
  }, { candidate, otherId, candidateError, applyError });
  await page.goto('https://kora.test/creditek/erp/aliados-tesoreria.html');
  await page.locator('#pageContent').waitFor({ timeout: 10000 });
  return { browser, page, errors };
}

test('la cola común consulta sin aplicar y envía un solo lote con el corte exacto revisado', async () => {
  const { browser, page, errors } = await setup();
  try {
    assert.equal((await page.evaluate(() => window.testState.calls)).some(x => x.name === 'addi_compensaciones_candidatas'), false);
    assert.equal((await page.evaluate(() => window.testState.calls)).some(x => /aplicar|autorizar/.test(x.name)), false);
    await page.getByRole('button', { name: 'Compensaciones y movimientos de tiendas' }).click();
    const addiRow = page.locator('#pendingCompensations tr').filter({ hasText: 'Tienda Addi ficticia' });
    const otherRow = page.locator('#pendingCompensations tr').filter({ hasText: 'Tienda PayJoy ficticia' });
    await addiRow.waitFor({ timeout: 10000 });
    await otherRow.waitFor();
    assert.equal(await page.locator('#pendingCompensationCount').innerText(), '2');
    assert.match(await addiRow.innerText(), /Addi.*Venta #123.*125\.000/);
    assert.match(await otherRow.innerText(), /PayJoy.*IMEI-FICTICIO.*30\.000/);
    assert.equal(await page.locator('#compensations').getByText('Venta #123').count(), 0);
    assert.equal((await page.evaluate(() => window.testState.calls)).some(x => /aplicar|autorizar/.test(x.name)), false);
    await addiRow.getByRole('checkbox').check();
    await otherRow.getByRole('checkbox').check();
    let confirmation = '';
    page.once('dialog', dialog => { confirmation = dialog.message(); void dialog.accept(); });
    await page.getByRole('button', { name: 'Validar y aplicar seleccionados' }).click();
    await page.waitForFunction(() => window.testState.calls.some(x => x.name === 'compensaciones_aplicar_con_addi'));
    const calls = await page.evaluate(() => window.testState.calls.filter(x => /aplicar|autorizar/.test(x.name)));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], { name: 'compensaciones_aplicar_con_addi', params: {
      p_compensacion_ids: [otherId], p_addi_ids: [addiId], p_addi_cortes: { [addiId]: corte }
    } });
    assert.match(confirmation, /2 créditos/);
    assert.match(confirmation, /155\.000/);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('un error al consultar Addi se muestra y conserva los otros abonos', async () => {
  const { browser, page, errors } = await setup({ candidateError: true });
  try {
    await page.getByRole('button', { name: 'Compensaciones y movimientos de tiendas' }).click();
    await page.getByText('No se pudieron consultar los créditos Addi.', { exact: false }).waitFor({ timeout: 10000 });
    assert.equal(await page.locator('#pendingCompensationCount').innerText(), '—');
    assert.match(await page.locator('#pendingCompensations').innerText(), /Tienda PayJoy ficticia/);
    assert.equal(await page.locator('[data-pending-addi]').count(), 0);
    assert.equal((await page.evaluate(() => window.testState.calls)).some(x => /aplicar|autorizar/.test(x.name)), false);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('si el corte cambia, informa el rechazo y conserva la selección para revisión', async () => {
  const { browser, page, errors } = await setup({ applyError: true });
  try {
    await page.getByRole('button', { name: 'Compensaciones y movimientos de tiendas' }).click();
    const check = page.locator('[data-pending-addi]');
    await check.waitFor({ timeout: 10000 });
    await check.check();
    page.once('dialog', dialog => void dialog.accept());
    await page.getByRole('button', { name: 'Validar y aplicar seleccionados' }).click();
    await page.getByText('La liquidación Addi cambió desde la revisión. Actualiza y revisa el cruce.').waitFor({ timeout: 10000 });
    assert.equal(await check.isChecked(), true);
    assert.equal((await page.evaluate(() => window.testState.calls)).filter(x => x.name === 'compensaciones_aplicar_con_addi').length, 1);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
