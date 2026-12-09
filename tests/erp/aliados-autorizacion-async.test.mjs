import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Se ejecutan las funciones reales de la pantalla con un servidor ficticio.
const source = readFileSync(new URL('../../creditek/erp/aliados-tesoreria-app.js', import.meta.url), 'utf8');
const part = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `No se encuentra el bloque ${start}`);
  return source.slice(a, b);
};
const storageBlock = part('  const PAYMENT_AUTH_STORAGE', '  function paymentReady');
const authorizationBlock = part('  async function paymentRequestWithTimeout', '  function syncPaymentModalState');
const construct = new Function('ctx', `with (ctx) { ${storageBlock}\n${authorizationBlock}\nreturn {authorizePayment, checkPaymentAuthorization, paymentAuthorizationStates}; }`);
const id = '11111111-1111-4111-8111-111111111111';
const deferred = () => { let resolve, reject; const promise = new Promise((r, j) => { resolve = r; reject = j; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
function controlledTimers() {
  const pending = new Map(); let next = 0;
  return {
    setTimeout(fn, ms) { const id = ++next; pending.set(id, {fn, ms}); return id; },
    clearTimeout(id) { pending.delete(id); },
    fire(ms) { const hit = [...pending].find(([, timer]) => timer.ms === ms); assert.ok(hit, `No hay temporizador de ${ms} ms`); pending.delete(hit[0]); hit[1].fn(); }
  };
}

function fixture({ preview, submit, saved = {}, storage = new Map(), accepted = true, storageMode = 'normal', timers = null } = {}) {
  const events = [], reads = [], notices = [], renders = [];
  const row = { id, beneficiary_id: 'beneficiario-ficticio', estado: 'pendiente', valor: 200, ...saved };
  const tables = { payment_orders: [row], aliados_recuperaciones: [], aliados_cruces_recuperacion: [] };
  let engine;
  const ctx = {
    PAYMENT_COLUMNS: '*', data: { payments: [{...row}], recoveries: [], recoveryApplications: [] },
    canAuthorize: () => true, treasuryLoadRevision: 0,
    setTimeout: timers?.setTimeout || setTimeout, clearTimeout: timers?.clearTimeout || clearTimeout,
    sessionStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => {
      if (storageMode === 'blocked') throw new Error('Almacenamiento bloqueado');
      if (storageMode !== 'discard') storage.set(key, value);
    } },
    window: { CreditekTesoreriaTercerizacion: { pagoAutorizado: r => Boolean(r.authorized_by && r.authorized_at && !r.recovery_review_required) } },
    normalizePayment: value => ({...value}), cop: value => `$ ${value}`,
    confirm: () => accepted,
    render: () => renders.push(engine ? [...engine.paymentAuthorizationStates.entries()].map(([key, value]) => [key, value.phase]) : []),
    notice: (message, error) => notices.push({ message, error: Boolean(error) }),
    sb: {
      rpc(name, params) {
        events.push({ name, params, reads: [...reads] });
        if (name === 'aliados_previsualizar_cruce') return preview ? preview.promise : Promise.resolve({ data: { pago: 200, recuperacion: 0, neto: 200, saldo_por_cobrar: 0 }, error: null });
        if (name === 'aliados_autorizar_pago_con_cruce') return submit ? submit.promise : Promise.resolve({ data: null, error: null });
        throw new Error(`RPC inesperada: ${name}`);
      },
      from(table) {
        const q = { column: null, value: null, select() { return this; }, eq(column, value) { this.column = column; this.value = value; return this; }, order() { return this; },
          async maybeSingle() { reads.push(table); return { data: tables[table].find(r => r[this.column] === this.value) || null, error: null }; },
          async range(first, last) { reads.push(table); return { data: tables[table].filter(r => r[this.column] === this.value).slice(first, last + 1), error: null }; }
        };
        return q;
      }
    }
  };
  engine = construct(ctx);
  return { ...engine, ctx, events, reads, notices, renders, row, tables, storage };
}

const authorized = f => Object.assign(f.row, { estado: 'programado', authorized_by: 'gerencia-ficticia', authorized_at: '2026-12-09T20:00:00Z' });
const calls = (f, name) => f.events.filter(e => e.name === name).length;

test('dos clics durante la consulta y el envío producen una sola autorización', async () => {
  const preview = deferred(), submit = deferred(), f = fixture({ preview, submit });
  const first = f.authorizePayment(id);
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'working');
  await f.authorizePayment(id);
  assert.equal(calls(f, 'aliados_previsualizar_cruce'), 1);
  preview.resolve({ data: { pago: 200, recuperacion: 0, neto: 200, saldo_por_cobrar: 0 }, error: null });
  await tick();
  await f.authorizePayment(id);
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 1);
  authorized(f); submit.resolve({ data: {...f.row}, error: null }); await first;
  assert.equal(f.paymentAuthorizationStates.has(id), false);
  assert.equal(f.ctx.data.payments[0].estado, 'programado');
  assert.ok(f.ctx.data.payments[0].authorized_at);
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 1);
  assert.deepEqual([...new Set(f.reads)].sort(), ['aliados_cruces_recuperacion', 'aliados_recuperaciones', 'payment_orders']);
});

test('si falla la previsualización no se envía autorización y se permite corregir', async () => {
  const preview = deferred(), f = fixture({ preview });
  const attempt = f.authorizePayment(id);
  preview.resolve({ data: null, error: { message: 'Error de prueba' } }); await attempt;
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 0);
  assert.equal(f.paymentAuthorizationStates.has(id), false);
  assert.match(f.notices.at(-1).message, /Error de prueba/);
});

test('cancelar un cruce no autoriza ni deja bloqueada la orden', async () => {
  const preview = deferred(), f = fixture({ preview, accepted: false });
  const attempt = f.authorizePayment(id);
  preview.resolve({ data: { pago: 200, recuperacion: 100, neto: 100, saldo_por_cobrar: 0 }, error: null }); await attempt;
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 0);
  assert.equal(f.paymentAuthorizationStates.has(id), false);
});

test('un 504 con lectura pendiente queda incierto y no vuelve a autorizar', async () => {
  const submit = deferred(), f = fixture({ submit });
  const attempt = f.authorizePayment(id); await tick();
  submit.resolve({ data: null, error: { code: '504', message: 'Tiempo agotado' } }); await attempt;
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'uncertain');
  assert.match(f.notices.at(-1).message, /confirmar/i);
  await f.authorizePayment(id); await f.checkPaymentAuthorization(id);
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 1);
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'uncertain');
  authorized(f); await f.checkPaymentAuthorization(id);
  assert.equal(f.paymentAuthorizationStates.has(id), false);
  assert.equal(f.ctx.data.payments[0].estado, 'programado');
});

test('un 504 con autorización persistida se resuelve sin repetir el envío', async () => {
  const submit = deferred(), f = fixture({ submit });
  const attempt = f.authorizePayment(id); await tick();
  authorized(f); submit.resolve({ data: null, error: { code: '504', message: 'Tiempo agotado' } }); await attempt;
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 1);
  assert.equal(f.paymentAuthorizationStates.has(id), false);
  assert.equal(f.ctx.data.payments[0].estado, 'programado');
});

test('el estado incierto sobrevive una recarga de la pantalla', async () => {
  const submit = deferred(), storage = new Map(), f = fixture({ submit, storage });
  const attempt = f.authorizePayment(id); await tick();
  const reopened = fixture({ storage });
  assert.equal(reopened.paymentAuthorizationStates.get(id).phase, 'uncertain');
  await reopened.authorizePayment(id); await reopened.checkPaymentAuthorization(id);
  assert.equal(calls(reopened, 'aliados_autorizar_pago_con_cruce'), 0);
  assert.equal(reopened.paymentAuthorizationStates.get(id).phase, 'uncertain');
  submit.resolve({ data: null, error: { code: '504', message: 'Tiempo agotado' } }); await attempt;
});

test('una lectura fallida tras el envío conserva el bloqueo y no afirma éxito', async () => {
  const submit = deferred(), f = fixture({ submit });
  const originalFrom = f.ctx.sb.from;
  f.ctx.sb.from = table => table === 'payment_orders'
    ? { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: null, error: { message: 'Lectura no disponible' } }; } }
    : originalFrom(table);
  const attempt = f.authorizePayment(id); await tick();
  submit.resolve({ data: null, error: null }); await attempt;
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'uncertain');
  assert.doesNotMatch(f.notices.at(-1).message, /Pago autorizado/i);
  await f.authorizePayment(id);
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 1);
});

for (const storageMode of ['blocked', 'discard']) test(`no se envía la autorización si el navegador no conserva el estado (${storageMode})`, async () => {
  const f = fixture({ storageMode });
  await f.authorizePayment(id);
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 0);
  assert.equal(f.ctx.data.payments[0].estado, 'pendiente');
  assert.match(f.notices.at(-1).message, /navegador|almacenamiento|guardar|sesión/i);
});

test('una autorización anterior con revisión pendiente no se toma por nueva autorización', async () => {
  const preview = deferred(), submit = deferred();
  const f = fixture({ preview, submit, saved: { estado: 'programado', authorized_by: 'gerencia-ficticia', authorized_at: '2026-12-01T10:00:00Z', recovery_review_required: true } });
  const attempt = f.authorizePayment(id);
  preview.resolve({ data: { pago: 200, recuperacion: 50, neto: 150, saldo_por_cobrar: 0 }, error: null });
  await tick();
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 1);
  submit.resolve({ data: null, error: { code: '504', message: 'Tiempo agotado' } }); await attempt;
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'uncertain');
  Object.assign(f.row, { valor: 150, recovery_review_required: false, authorized_at: '2026-12-09T20:00:00Z' });
  await f.checkPaymentAuthorization(id);
  assert.equal(f.paymentAuthorizationStates.has(id), false);
  assert.equal(f.ctx.data.payments[0].valor, 150);
});

test('bloquear una orden no bloquea una orden diferente', async () => {
  const preview = deferred(), f = fixture({ preview });
  const secondId = '22222222-2222-4222-8222-222222222222';
  f.ctx.data.payments.push({ id: secondId, beneficiary_id: 'otro-ficticio', estado: 'pendiente', valor: 200 });
  const firstAttempt = f.authorizePayment(id), secondAttempt = f.authorizePayment(secondId);
  assert.equal(calls(f, 'aliados_previsualizar_cruce'), 2);
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'working');
  assert.equal(f.paymentAuthorizationStates.get(secondId).phase, 'working');
  preview.resolve({ data: null, error: { message: 'Cancelación de prueba' } });
  await Promise.all([firstAttempt, secondAttempt]);
  assert.equal(f.paymentAuthorizationStates.size, 0);
});

test('otra orden del mismo beneficiario queda bloqueada durante la autorización y tras recargar', async () => {
  const submit = deferred(), storage = new Map(), f = fixture({ submit, storage });
  const secondId = '22222222-2222-4222-8222-222222222222';
  f.ctx.data.payments.push({ id: secondId, beneficiary_id: f.row.beneficiary_id, estado: 'pendiente', valor: 100 });
  const firstAttempt = f.authorizePayment(id); await tick();
  await f.authorizePayment(secondId);
  assert.equal(calls(f, 'aliados_previsualizar_cruce'), 1);
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 1);
  const reopened = fixture({ storage });
  reopened.ctx.data.payments.push({ id: secondId, beneficiary_id: f.row.beneficiary_id, estado: 'pendiente', valor: 100 });
  await reopened.authorizePayment(secondId);
  assert.equal(calls(reopened, 'aliados_previsualizar_cruce'), 0);
  submit.resolve({ data: null, error: { code: '504', message: 'Tiempo agotado' } }); await firstAttempt;
});

test('un cruce neto cero requiere evidencia antes de darlo por concluido', async () => {
  const preview = deferred(), submit = deferred(), f = fixture({ preview, submit });
  const attempt = f.authorizePayment(id);
  preview.resolve({ data: { pago: 200, recuperacion: 200, neto: 0, saldo_por_cobrar: 0 }, error: null });
  await tick();
  Object.assign(f.row, { estado: 'anulado', valor: 0 });
  submit.resolve({ data: {...f.row}, error: null }); await attempt;
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'uncertain');
  f.tables.aliados_cruces_recuperacion.push({ id: 'cruce-ficticio', payment_order_id: id, tipo: 'cruce_pago_futuro', importe: 200 });
  await f.checkPaymentAuthorization(id);
  assert.equal(f.paymentAuthorizationStates.has(id), false);
  assert.equal(f.ctx.data.payments[0].estado, 'anulado');
  assert.match(f.notices.at(-1).message, /No hay giro/i);
});

test('solo neto cero consulta cruces previos antes de enviar', async () => {
  const submitPositive = deferred(), positive = fixture({ submit: submitPositive });
  const first = positive.authorizePayment(id); await tick();
  assert.equal(positive.events.find(e => e.name === 'aliados_autorizar_pago_con_cruce').reads.includes('aliados_cruces_recuperacion'), false);
  submitPositive.resolve({ data: null, error: { code: 'PGRST003', message: 'No se adquirió conexión' } }); await first;

  const preview = deferred(), submitZero = deferred(), zero = fixture({ preview, submit: submitZero });
  const second = zero.authorizePayment(id);
  preview.resolve({ data: { pago: 200, recuperacion: 200, neto: 0, saldo_por_cobrar: 0 }, error: null });
  await tick();
  assert.equal(zero.events.find(e => e.name === 'aliados_autorizar_pago_con_cruce').reads.includes('aliados_cruces_recuperacion'), true);
  submitZero.resolve({ data: null, error: { code: 'PGRST003', message: 'No se adquirió conexión' } }); await second;
});

test('una cancelación concurrente no confirma un cruce neto cero', async () => {
  const preview = deferred(), submit = deferred(), f = fixture({ preview, submit });
  const attempt = f.authorizePayment(id);
  preview.resolve({ data: { pago: 200, recuperacion: 200, neto: 0, saldo_por_cobrar: 0 }, error: null });
  await tick();
  Object.assign(f.row, { estado: 'anulado', valor: 0 });
  f.tables.aliados_cruces_recuperacion.push({ id: 'cancelacion-concurrente', payment_order_id: id, tipo: 'cancelacion_obligacion', importe: 200 });
  submit.resolve({ data: null, error: { code: '504', message: 'Tiempo agotado' } }); await attempt;
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'uncertain');
  assert.doesNotMatch(f.notices.at(-1).message, /Cruce confirmado/i);
  await f.checkPaymentAuthorization(id);
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'uncertain');
});

test('cruces antiguos o importe incompleto no confirman neto cero; solo cuenta evidencia nueva exacta', async () => {
  const preview = deferred(), submit = deferred(), f = fixture({ preview, submit });
  f.tables.aliados_cruces_recuperacion.push({ id: 'cruce-anterior', payment_order_id: id, tipo: 'cruce_pago_futuro', importe: 200 });
  const attempt = f.authorizePayment(id);
  preview.resolve({ data: { pago: 200, recuperacion: 200, neto: 0, saldo_por_cobrar: 0 }, error: null });
  await tick();
  Object.assign(f.row, { estado: 'anulado', valor: 0 });
  submit.resolve({ data: null, error: { code: '504', message: 'Tiempo agotado' } }); await attempt;
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'uncertain');
  f.tables.aliados_cruces_recuperacion.push({ id: 'nuevo-1', payment_order_id: id, tipo: 'cruce_pago_futuro', importe: 90 });
  await f.checkPaymentAuthorization(id);
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'uncertain');
  f.tables.aliados_cruces_recuperacion.push({ id: 'nuevo-2', payment_order_id: id, tipo: 'cruce_pago_futuro', importe: 110 });
  await f.checkPaymentAuthorization(id);
  assert.equal(f.paymentAuthorizationStates.has(id), false);
  assert.match(f.notices.at(-1).message, /Cruce confirmado/i);
});

test('si no se pueden leer los cruces previos no se envía autorización con neto cero', async () => {
  const preview = deferred(), f = fixture({ preview });
  const original = f.ctx.sb.from;
  f.ctx.sb.from = table => {
    const q = original(table);
    if (table === 'aliados_cruces_recuperacion') q.range = async () => ({ data: null, error: { message: 'No se pudo leer cruces' } });
    return q;
  };
  const attempt = f.authorizePayment(id);
  preview.resolve({ data: { pago: 200, recuperacion: 200, neto: 0, saldo_por_cobrar: 0 }, error: null });
  await attempt;
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 0);
  assert.equal(f.paymentAuthorizationStates.has(id), false);
  assert.match(f.notices.at(-1).message, /leer cruces/i);
});

test('un rechazo SQL explícito permite corregir sin declararlo autorizado', async () => {
  const submit = deferred(), f = fixture({ submit });
  const attempt = f.authorizePayment(id); await tick();
  submit.resolve({ data: null, error: { code: 'P0001', message: 'El saldo cambió' } }); await attempt;
  assert.equal(f.paymentAuthorizationStates.has(id), false);
  assert.equal(f.ctx.data.payments[0].estado, 'pendiente');
  assert.match(f.notices.at(-1).message, /saldo cambió/i);
});

test('PGRST003 confirma que no se adquirió conexión y permite reintentar', async () => {
  const submit = deferred(), f = fixture({ submit });
  const attempt = f.authorizePayment(id); await tick();
  submit.resolve({ data: null, error: { code: 'PGRST003', message: 'No se obtuvo conexión' } }); await attempt;
  assert.equal(f.paymentAuthorizationStates.has(id), false);
  assert.equal(f.ctx.data.payments[0].estado, 'pendiente');
  assert.match(f.notices.at(-1).message, /conexión|intent/i);
});

test('una previsualización incompleta no envía una autorización', async () => {
  const preview = deferred(), f = fixture({ preview });
  const attempt = f.authorizePayment(id);
  preview.resolve({ data: { pago: 200, recuperacion: -5, neto: 205, saldo_por_cobrar: 0 }, error: null }); await attempt;
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 0);
  assert.equal(f.paymentAuthorizationStates.has(id), false);
});

test('una previsualización colgada vence sin enviar autorización y sin reenvío tardío', async () => {
  const timers = controlledTimers(), preview = deferred(), f = fixture({ preview, timers });
  const attempt = f.authorizePayment(id);
  timers.fire(12000); await attempt;
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 0);
  assert.equal(f.paymentAuthorizationStates.has(id), false);
  preview.resolve({ data: { pago: 200, recuperacion: 0, neto: 200, saldo_por_cobrar: 0 }, error: null });
  await tick(); assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 0);
});

test('una autorización colgada queda incierta; PGRST003 tardío permite reintentar sin reenviar', async () => {
  const timers = controlledTimers(), submit = deferred(), f = fixture({ submit, timers });
  const attempt = f.authorizePayment(id); await tick();
  timers.fire(15000); await attempt;
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'uncertain');
  await f.authorizePayment(id); assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 1);
  submit.resolve({ data: null, error: { code: 'PGRST003', message: 'No hay conexión libre' } });
  await tick(); assert.equal(f.paymentAuthorizationStates.has(id), false);
  assert.match(f.notices.at(-1).message, /no inició|intent/i);
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 1);
});

test('éxito tardío se confirma por lectura, sin volver a autorizar', async () => {
  const timers = controlledTimers(), submit = deferred(), f = fixture({ submit, timers });
  const attempt = f.authorizePayment(id); await tick();
  timers.fire(15000); await attempt;
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'uncertain');
  authorized(f); submit.resolve({ data: {...f.row}, error: null }); await tick();
  assert.equal(f.paymentAuthorizationStates.has(id), false);
  assert.equal(f.ctx.data.payments[0].estado, 'programado');
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 1);
});

test('un 504 tardío deja el resultado incierto y no reenvía', async () => {
  const timers = controlledTimers(), submit = deferred(), f = fixture({ submit, timers });
  const attempt = f.authorizePayment(id); await tick();
  timers.fire(15000); await attempt;
  submit.resolve({ data: null, error: { code: '504', message: 'Tiempo agotado' } }); await tick();
  assert.equal(f.paymentAuthorizationStates.get(id).phase, 'uncertain');
  assert.equal(calls(f, 'aliados_autorizar_pago_con_cruce'), 1);
});

test('la carga limita a cuatro consultas activas incluso con dos cargas simultáneas', async () => {
  const block = part('  let treasuryLoadRevision', '  const canAuthorize');
  const { runTreasuryLoadTasks } = new Function(`${block}; return {runTreasuryLoadTasks};`)();
  const gates = Array.from({length: 8}, deferred), started = [], completed = [];
  let active = 0, peak = 0;
  const tasks = gates.map((gate, i) => () => {
    started.push(i); active++; peak = Math.max(peak, active);
    return gate.promise.finally(() => { active--; completed.push(i); });
  });
  const first = runTreasuryLoadTasks(tasks.slice(0, 5)), second = runTreasuryLoadTasks(tasks.slice(5));
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush(); assert.deepEqual(started, [0, 1, 2, 3]); assert.equal(peak, 4);
  gates[3].resolve('tres'); await flush(); assert.deepEqual(started, [0, 1, 2, 3, 4]);
  gates[1].resolve('uno'); await flush(); assert.deepEqual(started, [0, 1, 2, 3, 4, 5]);
  for (const i of [0, 2, 4, 5]) gates[i].resolve(`valor-${i}`);
  await flush(); assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6, 7]);
  gates[6].resolve('seis'); gates[7].resolve('siete');
  assert.deepEqual(await first, ['valor-0', 'uno', 'valor-2', 'tres', 'valor-4']);
  assert.deepEqual(await second, ['valor-5', 'seis', 'siete']);
  assert.equal(completed.length, 8); assert.equal(active, 0); assert.equal(peak, 4);
});

test('la cola propaga errores y libera el cupo para tareas posteriores', async () => {
  const block = part('  let treasuryLoadRevision', '  const canAuthorize');
  const { runTreasuryLoadTasks } = new Function(`${block}; return {runTreasuryLoadTasks};`)();
  const gate = deferred(), started = [], tasks = Array.from({length: 5}, (_, i) => async () => {
    started.push(i);
    if (i === 0) throw new Error('Fallo ficticio');
    return gate.promise;
  });
  const batch = runTreasuryLoadTasks(tasks);
  await assert.rejects(batch, /Fallo ficticio/);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [0, 1, 2, 3, 4]);
  gate.resolve('terminado');
});

test('la cola no inicia consultas obsoletas cuando cambia la vista', async () => {
  const block = part('  let treasuryLoadRevision', '  const canAuthorize');
  const { runTreasuryLoadTasks } = new Function(`${block}; return {runTreasuryLoadTasks};`)();
  const gate = deferred(), started = []; let current = true;
  const tasks = Array.from({length: 8}, (_, i) => async () => { started.push(i); return gate.promise; });
  const batch = runTreasuryLoadTasks(tasks, () => current);
  await tick(); assert.deepEqual(started, [0, 1, 2, 3]);
  current = false; gate.resolve('terminado');
  const result = await batch;
  assert.deepEqual(started, [0, 1, 2, 3]);
  assert.deepEqual(result, ['terminado', 'terminado', 'terminado', 'terminado', undefined, undefined, undefined, undefined]);
});
