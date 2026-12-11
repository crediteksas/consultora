import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const app = await readFile(new URL('../../creditek/erp/aliados-tesoreria-app.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../../creditek/erp/aliados-tesoreria.html', import.meta.url), 'utf8');

test('Addi usa la cola común de compensaciones y no ofrece autorizar un pago separado', () => {
  new vm.Script(app);
  assert.doesNotMatch(html, /Addi · autorizar pago pactado a tiendas propias/);
  assert.doesNotMatch(app, /data-authorize-addi|sb\.rpc\('addi_pago_autorizar'/);
  assert.match(app, /sb\.rpc\('addi_compensaciones_candidatas'/);
  assert.match(app, /data-pending-addi/);
  assert.match(app, /sb\.rpc\('compensaciones_aplicar_con_addi'/);
  assert.match(app, /linkedAddi[\s\S]*!linkedAddi\.has\(x\.id\)/, 'un cruce ya preparado no se ofrece como candidato otra vez');
});

test('el histórico Addi abre los abonos aplicados con el filtro de plataforma', () => {
  assert.match(html, /id="appliedCompensationsHistory"[\s\S]*?<h2>Histórico de abonos aplicados<\/h2>/);
  assert.match(html, /data-open-addi-history="1"/);
  assert.match(app, /\$\('#compensationPlatform'\)\.value = 'addi';[\s\S]*?\$\('#appliedCompensationsHistory'\)\.scrollIntoView/);
  assert.match(app, /function compensationView\(\) \{[\s\S]*?x\.applied_at && !x\.reversed_at && \(x\.accepted_at \|\| x\.legacy_applied\)/);
});
