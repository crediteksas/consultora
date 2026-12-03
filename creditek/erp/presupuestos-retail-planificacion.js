(function (root, factory) {
  'use strict';
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.KoraPresupuestoPlanificacion = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  const metricas = [
    ['meta_venta_total', 'Ventas', true], ['meta_creditos', 'Créditos', false],
    ['meta_uds_cel', 'Celulares de contado', false], ['meta_uds_acc', 'Accesorios', false],
  ];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // Sumar las filas ya redondeadas por el RPC; no recalcular metas ni repartir días en el navegador.
  function resumir(filas, mes) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new Error('Selecciona un mes válido.');
    const [anio, numeroMes] = mes.split('-').map(Number);
    const dias = new Date(Date.UTC(anio, numeroMes, 0)).getUTCDate();
    if (!Array.isArray(filas) || filas.length !== dias) throw new Error('Propuesta incompleta: faltan días del mes.');
    const fechas = new Set(), fuentes = new Set();
    let base = 0, propuesta = 0;
    for (const fila of filas) {
      if (typeof fila.fecha !== 'string' || !fila.fecha.startsWith(mes + '-') || !/^\d{4}-\d{2}-\d{2}$/.test(fila.fecha) || Number(fila.fecha.slice(-2)) < 1 || Number(fila.fecha.slice(-2)) > dias || fechas.has(fila.fecha)) throw new Error('Las fechas de la propuesta no son válidas.');
      fechas.add(fila.fecha);
      for (const campo of ['base_anterior', 'meta_propuesta']) {
        if ((typeof fila[campo] !== 'number' && typeof fila[campo] !== 'string') || String(fila[campo]).trim() === '' || !Number.isSafeInteger(Number(fila[campo])) || Number(fila[campo]) < 0) throw new Error('La propuesta contiene valores no válidos.');
      }
      if (typeof fila.fuente !== 'string' || !fila.fuente.trim()) throw new Error('Falta identificar la fuente de la propuesta.');
      fuentes.add(fila.fuente); base += Number(fila.base_anterior); propuesta += Number(fila.meta_propuesta);
      if (!Number.isSafeInteger(base) || !Number.isSafeInteger(propuesta)) throw new Error('La propuesta excede el rango verificable.');
    }
    return { base, propuesta, fuente: [...fuentes].join(' · '), estimada: [...fuentes].some(f => /estima/i.test(f)) };
  }
  function montar({ panel, button, tiendaInput, monthInput, inputs, sb, perfil, tiendas, onChange = () => {}, onSaved = async () => {} }) {
    if (!panel || !button || !tiendaInput || !monthInput || !perfil?.activo || !['gerencia', 'auditoria'].includes(perfil.rol)) return;
    panel.innerHTML = '<p data-plan-status role="status" aria-live="polite">Selecciona una tienda y un mes para ver el histórico y la propuesta. Nada se guarda automáticamente.</p><div data-plan-resultados></div>';
    const status = panel.querySelector('[data-plan-status]'), grid = panel.querySelector('[data-plan-resultados]');
    const general = root.document.getElementById('btnAprobarTodo');
    const individual = root.document.getElementById('btnAprobarPropuesta');
    let request = 0, timer, busy = false, saving = false, records = [], context = null;
    const numero = (n, dinero) => new Intl.NumberFormat('es-CO', dinero ? { style: 'currency', currency: 'COP', maximumFractionDigits: 0 } : { maximumFractionDigits: 0 }).format(n);
    const seleccion = () => root.KoraPresupuestosRetailCartas.tiendasElegidas(tiendas(), tiendaInput.value);
    const fingerprint = () => JSON.stringify([tiendaInput.value, monthInput.value, inputs.map(i => i.value), seleccion().map(t => String(t.codigo)).sort()]);
    const current = () => { try { return context && context.token === request && context.fp === fingerprint(); } catch (_) { return false; } };
    const ready = record => [...record.state.values()].every(s => s.ready && s.input.value.trim() !== '' && Number(s.input.value) === s.pct);
    const pending = record => [...record.state.values()].some(s => !s.saved);
    const refreshButtons = () => {
      const allowed = perfil.rol === 'gerencia' && !busy && !saving && current();
      if (general) general.disabled = !allowed || !records.length || records.some(r => !ready(r)) || !records.some(pending);
      if (individual) individual.disabled = !allowed || !records.length || records.some(r => !ready(r));
      records.forEach(r => { r.save.disabled = !allowed || !ready(r) || !pending(r); });
    };
    const publishPreview = () => {
      const valid = current() && !busy && records.length && records.every(ready);
      const filas = valid ? records.flatMap(r => [...r.state.entries()].filter(([,s]) => !s.saved).flatMap(([metrica,s]) => s.rows.map(f => ({ ...f, metrica, tienda_codigo: r.tienda.codigo })))) : [];
      onChange(filas.length ? { mesStr: context.mes, filas } : null);
      refreshButtons();
    };
    const invalidate = () => {
      clearTimeout(timer); request++; context = null; busy = false;
      records.forEach(r => r.state.forEach(s => clearTimeout(s.timer))); records = [];
      grid.innerHTML = ''; panel.removeAttribute('aria-busy'); onChange(null); refreshButtons();
    };
    const porcentajes = () => metricas.map(([id]) => {
      const input = inputs.find(i => i.dataset.metrica === id);
      if (!input || input.value.trim() === '') throw new Error('Completa los cuatro porcentajes entre 0% y 1000%.');
      const pct = Number(input.value);
      if (!Number.isFinite(pct) || pct < 0 || pct > 1000) throw new Error('Todos los porcentajes deben estar entre 0% y 1000%.');
      return pct;
    });
    async function calculate() {
      if (saving) return;
      invalidate();
      if (!tiendaInput.value || !monthInput.value) { status.textContent = 'Selecciona una tienda y un mes para ver el histórico y la propuesta. Nada se guarda automáticamente.'; return; }
      const token = request;
      const isCurrent = () => token === request && current();
      try {
        const mes = monthInput.value, pct = porcentajes(), elegidas = seleccion();
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new Error('Selecciona un mes válido.');
        const fp = fingerprint(), anterior = String(Number(mes.slice(0, 4)) - 1) + mes.slice(4);
        context = { token, fp, mes }; busy = true; refreshButtons();
        panel.setAttribute('aria-busy', 'true'); status.textContent = 'Consultando la base anterior y las cuatro propuestas, sin guardar…';
        const resultado = [];
        // Cuatro lecturas simultáneas como máximo; ninguna escritura al seleccionar o editar.
        for (const tienda of elegidas) {
          if (!isCurrent()) return;
          const filas = await Promise.all(metricas.map(async ([id, nombre, dinero], i) => {
            try {
              const { data, error } = await sb.rpc('proponer_presupuesto_operativo', { p_tienda: tienda.codigo, p_mes: mes + '-01', p_metrica: id, p_pct_crecimiento: pct[i] });
              if (error) throw new Error(error.message || 'No fue posible consultar la base.');
              return { id, nombre, dinero, pct: pct[i], rows: data, ...resumir(data, mes) };
            } catch (error) { return { id, nombre, dinero, pct: pct[i], error: error.message || 'No fue posible preparar el indicador.' }; }
          }));
          resultado.push({ tienda, filas });
        }
        if (!isCurrent()) return;
        grid.innerHTML = resultado.map(({ tienda, filas }) => `<article class="plan-tienda" data-plan-tienda="${esc(tienda.codigo)}"><h3>${esc(tienda.nombre)}</h3><div class="plan-tabla" tabindex="0" role="region" aria-label="Planificación de ${esc(tienda.nombre)}"><table><caption>Mes a preparar: ${esc(mes)} · Base del mismo mes de ${esc(anterior.slice(0, 4))}</caption><thead><tr><th scope="col">Categoría</th><th scope="col">Base año anterior<small>${esc(anterior)}</small></th><th scope="col">Crecimiento propuesto</th><th scope="col">Presupuesto propuesto<small>${esc(mes)} · sin guardar</small></th><th scope="col">Fuente y observaciones</th><th scope="col">Ajustar crecimiento</th></tr></thead><tbody>${filas.map(f => `<tr data-plan-metrica="${esc(f.id)}"><th scope="row">${esc(f.nombre)}<small>${f.dinero ? 'COP' : 'Unidades'}</small></th><td>${f.error ? '—' : numero(f.base, f.dinero)}</td><td>${esc(f.pct)}%</td><td class="plan-propuesta">${f.error ? 'Pendiente' : numero(f.propuesta, f.dinero)}</td><td class="${f.error || f.estimada || f.base === 0 ? 'plan-aviso' : ''}">${f.error ? esc(f.error) : observacion(f)}</td><td class="plan-ajuste"><input type="number" min="0" max="1000" step="any" value="${esc(f.pct)}" aria-label="Crecimiento de ${esc(f.nombre)} para ${esc(tienda.nombre)} (%)"> %</td></tr>`).join('')}</tbody></table></div></article>`).join('');
        records = resultado.map(({ tienda, filas }) => {
          const card = [...grid.querySelectorAll('[data-plan-tienda]')].find(el => el.dataset.planTienda === String(tienda.codigo));
          const notice = root.document.createElement('p'); notice.setAttribute('role', 'status'); notice.textContent = 'Revisa la propuesta y aprueba esta tienda o el conjunto seleccionado.';
          const save = root.document.createElement('button'); save.type = 'button'; save.className = 'btn-primary'; save.textContent = `Aprobar presupuesto · ${tienda.nombre}`; save.hidden = perfil.rol !== 'gerencia';
          card.append(notice, save);
          const record = { tienda, card, notice, save, state: new Map() };
          for (const f of filas) {
            const row = [...card.querySelectorAll('[data-plan-metrica]')].find(el => el.dataset.planMetrica === f.id), input = row.querySelector('input');
            const s = { pct: f.pct, ready: !f.error, rows: f.rows, saved: false, seq: 0, timer: null, input };
            record.state.set(f.id, s);
            input.addEventListener('input', () => {
              if (saving || !isCurrent()) return;
              clearTimeout(s.timer); const seq = ++s.seq; s.ready = false; s.saved = false;
              card.querySelector('thead th:nth-child(4) small').textContent = mes + ' · sin guardar';
              row.querySelector('.plan-propuesta').textContent = 'Pendiente'; publishPreview();
              const pct = input.value.trim() === '' ? NaN : Number(input.value);
              if (!Number.isFinite(pct) || pct < 0 || pct > 1000) { notice.textContent = 'Ingresa un porcentaje entre 0 y 1000.'; return; }
              notice.textContent = 'Calculando propuesta; aún no se guarda.';
              s.timer = setTimeout(async () => {
                if (!isCurrent() || seq !== s.seq) return;
                try {
                  const { data, error } = await sb.rpc('proponer_presupuesto_operativo', { p_tienda: tienda.codigo, p_mes: mes + '-01', p_metrica: f.id, p_pct_crecimiento: pct });
                  if (error) throw new Error(error.message || 'No se pudo calcular.');
                  const resumen = resumir(data, mes);
                  if (!isCurrent() || seq !== s.seq) return;
                  s.pct = pct; s.rows = data; s.ready = true;
                  row.cells[1].textContent = numero(resumen.base, f.dinero); row.cells[2].textContent = pct.toLocaleString('es-CO') + '%'; row.querySelector('.plan-propuesta').textContent = numero(resumen.propuesta, f.dinero);
                  row.cells[4].innerHTML = observacion(resumen); row.cells[4].className = resumen.estimada || resumen.base === 0 ? 'plan-aviso' : '';
                  notice.textContent = ready(record) ? 'Propuesta actualizada, sin guardar.' : 'Hay indicadores pendientes de cálculo o revisión.';
                } catch (error) { if (isCurrent() && seq === s.seq) notice.textContent = 'No se pudo calcular: ' + (error.message || 'intenta de nuevo.'); }
                finally { if (isCurrent() && seq === s.seq) publishPreview(); }
              }, 350);
            });
          }
          save.addEventListener('click', () => approve([record]));
          return record;
        });
        const pendientes = resultado.reduce((n,t) => n + t.filas.filter(f => f.error).length, 0);
        status.textContent = pendientes ? `Comparativo preparado con ${pendientes} indicador(es) pendientes. Revisa los avisos antes de aprobar.` : `Comparativo preparado para ${resultado.length} tienda(s). Propuestas sin guardar.`;
      } catch (error) {
        if (token === request) status.textContent = error.message || 'No fue posible preparar el comparativo.';
      } finally { if (token === request) { busy = false; panel.removeAttribute('aria-busy'); publishPreview(); } }
    }
    function observacion(f) {
      return `${f.estimada ? '<strong>Base estimada</strong><small>' : ''}${esc(f.fuente.replace(/ uniforme por tienda_codigo/g, '').replace(/estimación por valor de accesorios y precio promedio propio de /g, 'Unidades estimadas con la venta y el precio promedio propio de '))}${f.estimada ? '</small>' : ''}${f.base === 0 ? '<small>Base cero: revisa el histórico antes de aprobar.</small>' : ''}`;
    }
    async function approve(chosen, metric = null) {
      if (perfil.rol !== 'gerencia' || saving || busy || !current() || !chosen.length || chosen.some(r => !ready(r))) return;
      if (metric && !metricas.some(([id]) => id === metric)) return;
      // Congelar TODAS las tiendas antes del primer await. Nunca leer porcentajes del DOM dentro del guardado.
      const jobs = chosen.filter(r => metric ? !r.state.get(metric).saved : pending(r)).map(r => ({ record: r, pct: Object.fromEntries([...r.state].map(([id,s]) => [id,s.pct])) }));
      if (!jobs.length) return;
      const mes = context.mes, ids = metric ? [metric] : metricas.map(([id]) => id);
      if (jobs.length > 1 && !root.confirm(`¿Aprobar ${metric ? 'el indicador elegido' : 'los cuatro indicadores'} para ${jobs.length} tiendas de ${mes}? Cada tienda se guarda por separado. Si una falla, se detiene el resto.`)) return;
      if (!current() || saving) return;
      saving = true; refreshButtons();
      const controls = [...root.document.querySelectorAll('#pageContenido input, #pageContenido select, #pageContenido button')];
      const disabled = controls.map(el => [el, el.disabled]); controls.forEach(el => { el.disabled = true; });
      let completed = 0, failed = null;
      try {
        for (const { record: r, pct } of jobs) {
          r.notice.textContent = 'Guardando presupuesto de esta tienda…';
          try {
            const { error } = await sb.rpc(metric ? 'guardar_presupuesto_operativo' : 'guardar_presupuesto_operativo_general', metric
              ? { p_tienda: r.tienda.codigo, p_mes: mes + '-01', p_metrica: metric, p_pct_crecimiento: pct[metric] }
              : { p_tienda: r.tienda.codigo, p_mes: mes + '-01', p_pct_ventas: pct.meta_venta_total, p_pct_creditos: pct.meta_creditos, p_pct_celulares: pct.meta_uds_cel, p_pct_accesorios: pct.meta_uds_acc });
            if (error) throw new Error(error.message || 'No se confirmó el guardado.');
            ids.forEach(id => { r.state.get(id).saved = true; }); completed++;
            r.card.querySelector('thead th:nth-child(4) small').textContent = mes + (pending(r) ? ' · aprobación parcial' : ' · aprobado');
            r.notice.textContent = `${metric ? 'Indicador' : 'Presupuesto'} aprobado y guardado para ${r.tienda.nombre}.`;
          } catch (error) {
            failed = r; r.notice.textContent = `Sin confirmación de guardado: ${error.message || 'error de conexión'}. Consulta el presupuesto registrado antes de reintentar.`; break;
          }
        }
        status.textContent = failed
          ? `${completed} tienda(s) confirmadas; sin confirmación: ${failed.tienda.nombre}; ${jobs.length - completed - 1} sin intentar. No se repiten las ya confirmadas en este comparativo.`
          : `Aprobación confirmada para ${completed} tienda(s).`;
        try { await onSaved(); } catch (_) { status.textContent += ' No se pudo actualizar la tabla guardada; vuelve a consultarla.'; }
      } finally {
        saving = false; disabled.forEach(([el,value]) => { if (el.isConnected) el.disabled = value; }); publishPreview();
      }
    }
    const schedule = delay => {
      if (saving) return;
      invalidate();
      status.textContent = 'Actualizando el comparativo, sin guardar…';
      timer = setTimeout(calculate, delay);
    };
    tiendaInput.addEventListener('change', () => schedule(0)); monthInput.addEventListener('change', () => schedule(0));
    inputs.forEach(input => input.addEventListener('input', () => schedule(350)));
    refreshButtons();
    return Object.freeze({ refrescar: calculate, aprobarTodas: () => approve(records), aprobarIndicador: metric => approve(records, metric), ocupado: () => saving,
      descartar: () => { if (!saving) { invalidate(); status.textContent = 'Propuesta descartada. Selecciona tienda o pulsa «Calcular propuesta» para preparar otra.'; } } });
  }
  return Object.freeze({ resumir, montar });
});
