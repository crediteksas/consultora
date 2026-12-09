// Solo datos ficticios y rutas locales; ninguna solicitud alcanza producción.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { chromium } from '@playwright/test';

const root = resolve('.');
test('Tesorería bloquea doble clic y confirma solo después de leer la orden guardada', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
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
      try { return route.fulfill({ contentType: ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' })[extname(path)] || 'application/octet-stream', body: await readFile(path) }); }
      catch { return route.fulfill({ status: 404, body: '' }); }
    });
    await page.addInitScript(() => {
      const id = '11111111-1111-4111-8111-111111111111';
      const payment = { id, beneficiary_id: 'beneficiario-ficticio', payment_kind: 'ejecutivo', estado: 'pendiente', valor: 200000,
        payment_items: [], platform_snapshot: 'krediya', cutoff_snapshot: '2026-12-06',
        liquidations: { frozen_at: '2026-12-06T12:00:00Z', approved_at: '2026-12-06T12:00:00Z' },
        bank_snapshot: { holder: 'Titular ficticio', holder_identification: '10000000', bank: 'Banco ficticio', account_number: '00000001', account_type: 'ahorros' } };
      window.testState = { calls: [], reads: [], payment };
      let resolvePreview, resolveSubmit;
      const preview = new Promise(resolve => { resolvePreview = resolve; });
      const submit = new Promise(resolve => { resolveSubmit = resolve; });
      window.releasePreview = () => resolvePreview({ data: { pago: 200000, recuperacion: 0, neto: 200000, saldo_por_cobrar: 0 }, error: null });
      window.releaseSubmit = () => {
        Object.assign(payment, { estado: 'programado', authorized_by: 'gerencia-ficticia', authorized_at: '2026-12-09T20:00:00Z' });
        resolveSubmit({ data: {...payment}, error: null });
      };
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
              const rows = (table === 'payment_orders' ? [payment] : []).filter(r => filters.every(fn => fn(r)));
              return Promise.resolve({ data: single ? (rows[0] || null) : range ? rows.slice(range[0], range[1] + 1) : rows.slice(0, limit ?? rows.length), count: rows.length, error: null }).then(ok, bad);
            }
          };
          return q;
        },
        rpc(name) {
          if (['es_controlador_financiero', 'tiene_capacidad_aliados'].includes(name)) return Promise.resolve({ data: false, error: null });
          if (name === 'addi_tesoreria_listar') return Promise.resolve({ data: [], error: null });
          window.testState.calls.push(name);
          if (name === 'aliados_previsualizar_cruce') return preview;
          if (name === 'aliados_autorizar_pago_con_cruce') return submit;
          throw new Error('RPC no permitida en la prueba: ' + name);
        }
      };
      window.creditekSidebar = { perfil: { id: 'gerencia-ficticia', rol: 'gerencia', activo: true }, sb };
      window.__KORA_ENV__ = {}; window.supabase = { createClient: () => sb };
    });
    await page.goto('https://kora.test/creditek/erp/aliados-tesoreria.html');
    const card = page.locator('#executivePayments .payment-card').filter({ hasText: 'Titular ficticio' });
    const button = card.getByRole('button', { name: 'Autorizar pago' });
    await button.waitFor({ timeout: 10000 });
    await button.click();
    const waiting = card.getByRole('button', { name: 'Autorizando…' });
    await waiting.waitFor();
    assert.equal(await waiting.isDisabled(), true);
    await page.evaluate(() => window.releasePreview());
    await page.waitForFunction(() => window.testState.calls.includes('aliados_autorizar_pago_con_cruce'));
    assert.equal(await waiting.isDisabled(), true);
    await page.evaluate(() => window.releaseSubmit());
    await page.waitForFunction(() => document.body.textContent.includes('Pago autorizado por Gerencia'));
    assert.deepEqual(await page.evaluate(() => window.testState.calls), ['aliados_previsualizar_cruce', 'aliados_autorizar_pago_con_cruce']);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
