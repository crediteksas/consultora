(function (root) {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  function montar({ button, monthInput, panel, sb, perfil, tiendas }) {
    if (!button || !panel || !monthInput || !perfil?.activo || !['gerencia', 'auditoria'].includes(perfil.rol)) return;
    const api = root.KoraPresupuestoCierre;
    let request = 0, reports = new Map(), snapshotMonth = '', snapshotStore = '', exportBusy = false;
    panel.innerHTML = '<h2>Informe por punto de venta</h2><p class="sub">Presupuesto registrado, resultado y crecimiento frente al mismo mes del año anterior para las cuatro categorías.</p><div class="form-inline"><div class="campo"><label for="cierrePeriodo">Mes</label><input id="cierrePeriodo" type="month" required></div><div class="campo"><label for="cierreTienda">Punto de venta</label><select id="cierreTienda"></select></div><button type="button" class="btn-primary" data-cierre-preparar>Consultar</button><button type="button" class="btn-secundario" data-cierre-zip disabled>Descargar todos los PDF (ZIP)</button></div><p data-cierre-status role="status" aria-live="polite"></p><div data-cierre-resultados></div>';
    const selector = panel.querySelector('select'), prepare = panel.querySelector('[data-cierre-preparar]'), status = panel.querySelector('[data-cierre-status]'), grid = panel.querySelector('[data-cierre-resultados]');
    const periodo = panel.querySelector('#cierrePeriodo');
    const zipButton = panel.querySelector('[data-cierre-zip]');
    const currentSnapshot = () => reports.size > 0 && snapshotMonth === periodo.value && snapshotStore === selector.value && !panel.hidden;
    const updateDownloads = () => {
      zipButton.disabled = exportBusy || !currentSnapshot() || snapshotStore !== '__todas__';
      grid.querySelectorAll('button').forEach(b => { b.disabled = exportBusy || !currentSnapshot(); });
    };
    const invalidate = () => {
      request++; reports.clear(); snapshotMonth = ''; snapshotStore = '';
      grid.innerHTML = ''; status.textContent = ''; updateDownloads();
      if (!exportBusy) prepare.disabled = !periodo.value;
    };
    periodo.addEventListener('input', invalidate);
    periodo.addEventListener('change', invalidate);
    monthInput.addEventListener('change', () => { periodo.value = monthInput.value; invalidate(); });
    selector.addEventListener('change', invalidate);
    button.addEventListener('click', () => {
      panel.hidden = !panel.hidden; button.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) {
        periodo.value = monthInput.value;
        const selected = selector.value;
        selector.innerHTML = '<option value="__todas__">Todos los puntos de venta</option>' + tiendas().map(t => `<option value="${esc(t.codigo)}">${esc(t.nombre)}</option>`).join('');
        selector.value = [...selector.options].some(o => o.value === selected) ? selected : '__todas__';
        panel.scrollIntoView({ block: 'nearest' });
      }
      invalidate();
    });
    prepare.addEventListener('click', async () => {
      if (exportBusy || prepare.disabled || panel.hidden || !periodo.value) return;
      invalidate(); const token = request, mes = periodo.value, codigo = selector.value;
      prepare.disabled = true; zipButton.disabled = true; status.textContent = 'Consultando el presupuesto y los resultados del mes…';
      try {
        const cierres = await api.cargar({ sb, perfil, tiendas: tiendas(), mes, codigo });
        if (token !== request || periodo.value !== mes || selector.value !== codigo) return;
        reports = new Map(cierres.map(c => [c.tienda.codigo, api.informe(c)]));
        snapshotMonth = mes; snapshotStore = codigo;
        const value = (n, metric, ratio = false) => n == null ? '—' : new Intl.NumberFormat('es-CO', ratio ? { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 } : metric.dinero ? { style: 'currency', currency: 'COP', minimumFractionDigits: 0, maximumFractionDigits: 0 } : { maximumFractionDigits: 2 }).format(n);
        grid.innerHTML = cierres.map(c => `<article class="cierre-pdv" data-cierre-tienda="${esc(c.tienda.codigo)}"><h3>${esc(c.tienda.nombre)}</h3><p>${c.periodo.cerrado ? 'Cierre mensual' : 'Avance del mes · cifras parciales'} · ${esc(mes)} · Corte ${esc(c.periodo.corte)}</p>
          <div class="cierre-pdv-tabla kora-table-region" tabindex="0" role="region" aria-label="Presupuesto y crecimiento de ${esc(c.tienda.nombre)}"><table role="table" data-kora-responsive="scroll">
            <caption>Base anterior: ${esc(c.comparativo?.mesAnterior || 'Sin histórico')} · mes completo${c.periodo.cerrado ? '' : ' · solo referencia, sin comparación al corte parcial'}</caption>
            <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Categoría</th><th role="columnheader" scope="col">Año anterior<small>${esc(c.comparativo?.mesAnterior || 'Sin histórico')}</small></th><th role="columnheader" scope="col">Presupuesto</th><th role="columnheader" scope="col" class="cierre-pdv-actual">Realizado</th><th role="columnheader" scope="col">Diferencia vs. meta</th><th role="columnheader" scope="col">Cumplimiento</th><th role="columnheader" scope="col">Variación interanual</th><th role="columnheader" scope="col">Crecimiento</th></tr></thead>
            <tbody role="rowgroup">${c.categorias.map(m => { const tonos = api.tonosCategoria(m); return `<tr role="row" data-cierre-categoria="${esc(m.id)}"><th role="rowheader" scope="row">${esc(m.nombre)}<small>${m.dinero ? 'COP' : 'Unidades'}</small></th><td role="cell" data-cierre-label="Año anterior · ${esc(c.comparativo?.mesAnterior || 'Sin histórico')}">${value(m.valorAnterior, m)}</td><td role="cell" data-cierre-label="Presupuesto">${value(m.presupuesto, m)}</td><td role="cell" data-cierre-label="Realizado" class="cierre-pdv-actual"><strong>${value(m.realizado, m)}</strong></td><td role="cell" data-cierre-label="Diferencia vs. meta">${value(m.diferencia, m)}</td><td role="cell" data-cierre-label="Cumplimiento" data-cierre-tono="${tonos.cumplimiento}"><strong>${value(m.cumplimiento, m, true)}</strong><small>${esc(m.estado)}</small></td><td role="cell" data-cierre-label="Variación interanual">${value(m.variacionAnual, m)}</td><td role="cell" data-cierre-label="Crecimiento" data-cierre-tono="${tonos.crecimiento}"><strong>${value(m.crecimientoAnual, m, true)}</strong><small>${esc(m.estadoCrecimiento || 'Sin histórico comparable')}</small></td></tr>`; }).join('')}</tbody>
          </table></div><p class="cierre-pdv-leyenda">${esc(api.LEYENDA_COLORES)}</p>${c.notes.length ? `<p class="cierre-pdv-aviso">${c.notes.map(esc).join(' ')}</p>` : ''}<div class="cierre-pdv-descargas"><button type="button" class="btn-primary" data-cierre-formato="pdf">PDF · ${esc(c.tienda.nombre)}</button><button type="button" class="btn-secundario" data-cierre-formato="xlsx">Excel · ${esc(c.tienda.nombre)}</button></div></article>`).join('');
        status.textContent = `${cierres.length} informe(s) preparados. Descarga el PDF o Excel de cada punto de venta.`;
      } catch (error) {
        if (token !== request) return;
        reports.clear(); grid.innerHTML = ''; status.textContent = 'No se pudo preparar el cierre: ' + (error.message || 'Actualiza e intenta de nuevo.');
      } finally { if (token === request) prepare.disabled = !periodo.value; updateDownloads(); }
    });
    zipButton.addEventListener('click', async () => {
      if (exportBusy || !currentSnapshot() || snapshotStore !== '__todas__') return;
      exportBusy = true; const token = request, mes = snapshotMonth;
      const current = () => token === request && currentSnapshot();
      const consultedReports = Array.from(reports.values());
      prepare.disabled = true; updateDownloads();
      status.textContent = 'Preparando el ZIP…';
      try {
        if (!root.cargarLibreriaCartas || !root.KoraReportExport?.exportDataPdfZip) throw new Error('Actualiza la pantalla para cargar la descarga PDF/ZIP.');
        await Promise.all([root.cargarLibreriaCartas('vendor/jspdf-4.2.1.umd.min.js'), root.cargarLibreriaCartas('vendor/fflate-0.8.3.js')]);
        if (!current()) return;
        const result = await root.KoraReportExport.exportDataPdfZip(consultedReports, {
          sb, profile: perfil, isCurrent: current,
          onProgress: (n, total) => { if (current()) status.textContent = `Preparando PDF ${n} de ${total}…`; },
        });
        if (current()) status.textContent = `ZIP preparado con ${result.count} PDF, uno por punto de venta de ${mes}. Revisa Descargas en tu navegador.`;
      } catch (error) { if (current()) status.textContent = 'No se pudo descargar el ZIP: ' + (error.message || 'Intenta de nuevo.'); }
      finally { exportBusy = false; prepare.disabled = !periodo.value; updateDownloads(); }
    });
    grid.addEventListener('click', async event => {
      const download = event.target.closest('[data-cierre-formato]');
      if (!download || download.disabled || exportBusy || !currentSnapshot()) return;
      const report = reports.get(download.closest('[data-cierre-tienda]').dataset.cierreTienda);
      if (!report) return;
      const token = request; exportBusy = true; prepare.disabled = true; updateDownloads();
      const format = download.dataset.cierreFormato, popup = format === 'pdf' ? root.open('', '_blank') : null;
      if (popup) popup.opener = null;
      try {
        if (!root.KoraReportExport?.exportData) throw new Error('El generador de informes aún no está disponible. Actualiza la pantalla.');
        const id = await root.KoraReportExport.exportData(report, { format, sb, profile: perfil, popup });
        if (token === request) status.textContent = `Informe ${format === 'xlsx' ? 'Excel descargado' : 'PDF preparado para guardar'} · ${id}`;
      } catch (error) { popup?.close(); if (token === request) status.textContent = error.message || 'No se pudo generar el archivo.'; }
      finally { exportBusy = false; prepare.disabled = !periodo.value; updateDownloads(); }
    });
  }
  root.KoraPresupuestoCierreUI = Object.freeze({ montar });
})(typeof globalThis !== 'undefined' ? globalThis : this);
