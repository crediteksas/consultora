(function () {
  'use strict';

  const D = CreditekAliadosLiquidaciones;
  const UX = CreditekAliadosUX;
  const Accounts = CreditekAliadosCuentas;
  const Review = CreditekKrediyaReview;
  const Commerce = CreditekLiquidacionesComercios;
  const Summary = CreditekLiquidacionesResumen;
  let sb;
  let operator;
  let profile;
  let gestionKrediya;
  let tarifarioKrediya;
  let importaciones;
  let comercios;
  let preparacion;
  let batches = [];
  let addiRecords = [];
  let ecreditRecords = [];
  let ecreditRequest = 0, addiRequest = 0;
  const confirmingECredit = new Set();
  let addiStores = new Map();
  let addiBuyerDocuments = new Map();
  let monthlyExpenses = null;
  let monthlyExpensesError = '';
  let selectedAddiId = null;
  let batchesRequest = 0;
  let selected;
  let pendingPriceVerification = null;
  let pendingPriceBatchId = null;
  let fileActionInProgress = false;
  let preserveOtherDetailDuringRefresh = false;
  let priceEditorSession = 0;
  let priceEditorBusy = false;
  let priceEditorInitial = null;
  let detailOpenRevision = 0;
  let activeTab = 'operations';
  let activeTabRequest;
  let activeModel = 'all';
  let listMode = 'week';
  let preview;
  let fileBuffer;
  let lastImportedBatch=null;
  let initialized = false;
  let krediyaMissingPayees = 0;
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = UX.formatoCOP;
  const addiPesos = value => {
    const amount = Number(value || 0);
    return Math.floor(amount) + (amount - Math.floor(amount) > 0.50 ? 1 : 0);
  };
  const addiMoney = value => money(addiPesos(value));
  const platformName = (value) => value === 'alo' ? 'ALO Credit' : value === 'krediya' ? 'Krediya' : value === 'addi' ? 'Addi' : value === 'ecredit' ? 'eCredit' : 'PayJoy';
  const canConfirmECredit = () => profile?.rol === 'auditoria'
    && profile.id === 'd1782db6-bacc-4caf-af6f-ce1b8d1c0391';

  async function loadECredit(confirmedId) {
    if (!canConfirmECredit() && profile?.rol !== 'gerencia') return;
    const request = ++ecreditRequest;
    const status = $('ecreditEstado');
    closeECreditDetail();
    status.textContent = 'Consultando ventas eCredit…';
    const {data, error} = await sb.rpc('ecredit_listar');
    if (request !== ecreditRequest) return;
    if (error || !Array.isArray(data)) {
      status.textContent = 'No se pudieron consultar las ventas eCredit. Pulsa Actualizar para reintentar.';
      ecreditRecords = [];
      renderBatches();
      return;
    }
    ecreditRecords = data;
    status.textContent = confirmedId && data.some(r => String(r.venta_id) === confirmedId && r.confirmado_at)
      ? 'Desembolso confirmado. Puedes consultarlo en el historial.' : '';
    renderBatches();
  }

  function closeECreditDetail() {
    $('ecreditLiquidaciones').hidden = true;
    $('ecreditVentas').replaceChildren();
  }

  function showECreditDetail(id) {
    const row = ecreditRecords.find(item => String(item.venta_id) === id);
    if (!row || confirmingECredit.has(id) || (listMode === 'pending' ? row.confirmado_at : !row.confirmado_at)) {
      $('ecreditEstado').textContent = confirmingECredit.has(id)
        ? 'Confirmación en curso.' : 'Esta venta ya no corresponde a la vista actual. Pulsa Actualizar.';
      return;
    }
    selected = null;
    selectedAddiId = null;
    $('groupDetail').classList.add('hidden');
    $('detail').classList.add('hidden');
    $('addiFollowup').classList.add('hidden');
    $('ecreditLiquidaciones').hidden = false;
    $('ecreditVentas').innerHTML = `
      <details open data-ecredit-detail="${esc(row.venta_id)}">
        <summary>Venta #${esc(row.consecutivo)} · ${esc(row.tienda || row.tienda_codigo)}
          · ${esc(row.fecha)} · ${row.confirmado_at ? 'Desembolso confirmado' : 'Pendiente de desembolso'}</summary>
        <p>Precio de venta ${money(row.total)} · Inicial en efectivo ${money(row.cuota_inicial)}
          · Saldo financiado ${money(row.saldo_financiado)}</p>
        ${row.confirmado_at ? `<p>Desembolso ${money(row.desembolso)} · Pagamos ${money(row.pagamos)}
          · Utilidad ${money(row.utilidad)} · Ref. ${esc(row.referencia)}</p>` : ''}
        ${!row.confirmado_at && canConfirmECredit() ? `
          <form class="actions" data-ecredit-venta="${esc(row.venta_id)}">
            <label>Desembolso recibido<input class="control" name="desembolso" type="number" min="0.01" step="0.01" required></label>
            <label>Pagamos a la tienda<input class="control" name="pagamos" type="number" min="0" step="0.01" required></label>
            <label>Utilidad Creditek<input class="control" name="utilidad" type="number" step="0.01" required></label>
            <label>Referencia del desembolso<input class="control" name="referencia" maxlength="120" required></label>
            <button class="btn primary" type="submit">Confirmar liquidación</button>
            <p role="status"></p>
          </form>` : ''}
      </details>`;
    $('ecreditLiquidaciones').scrollIntoView({block:'start'});
  }

  async function confirmECredit(event) {
    const form = event.target.closest('form[data-ecredit-venta]');
    if (!form || !canConfirmECredit()) return;
    event.preventDefault();
    const id = form.dataset.ecreditVenta;
    if (listMode !== 'pending' || confirmingECredit.has(id) ||
        !ecreditRecords.some(row => String(row.venta_id) === id && !row.confirmado_at)) return;
    confirmingECredit.add(id);
    const values = new FormData(form);
    const button = form.querySelector('button');
    const status = form.querySelector('[role="status"]');
    button.disabled = true;
    try {
      const {error} = await sb.rpc('ecredit_confirmar', {
        p_venta_id: form.dataset.ecreditVenta,
        p_desembolso: values.get('desembolso'),
        p_pagamos: values.get('pagamos'),
        p_utilidad: values.get('utilidad'),
        p_referencia: values.get('referencia'),
      });
      if (error) throw error;
      await loadECredit(id);
    } catch (error) {
      status.textContent = error.message || 'No se pudo confirmar la liquidación.';
    } finally {
      confirmingECredit.delete(id);
      button.disabled = false;
    }
  }

  async function loadAddiFollowup() {
    const request = ++addiRequest;
    const status = $('addiFollowupStatus');
    const body = $('addiFollowupRows');
    const [{ data, error }, stores] = await Promise.all([
      sb.rpc('addi_liquidaciones_listar'),
      sb.from('origenes').select('codigo,nombre,ciudad,tipo'),
    ]);
    if (request !== addiRequest) return;
    if (error || !Array.isArray(data) || stores.error || !Array.isArray(stores.data)) {
      status.textContent = 'No se pudieron consultar las liquidaciones o los nombres de las tiendas. Actualiza para reintentar.';
      body.innerHTML = '';
      $('addiFollowupTotals').innerHTML = '';
      $('addiListError').textContent = 'No se pudo consultar Addi. Pulsa Actualizar para reintentar.';
      addiRecords = [];
      renderBatches();
      return;
    }
    const storeByCode = new Map(stores.data.map(store => [store.codigo, store]));
    const rows = data.filter(row => row.estado !== 'anulada');
    const documents = new Map();
    let buyerLookupFailed = false;
    const saleIds = [...new Set(rows.map(row => row.venta_id).filter(Boolean))];
    if (saleIds.length) {
      const sales = await Promise.all(Array.from({ length: Math.ceil(saleIds.length / 200) }, (_, i) =>
        sb.from('ventas').select('id,cliente:clientes(cedula)').in('id', saleIds.slice(i * 200, (i + 1) * 200))
      ));
      if (sales.some(result => result.error)) {
        buyerLookupFailed = true;
      } else {
        for (const sale of sales.flatMap(result => result.data || [])) {
          documents.set(sale.id, sale.cliente?.cedula || null);
        }
      }
    }
    if (request !== addiRequest) return;
    $('addiListError').textContent = '';
    addiBuyerDocuments = documents;
    addiStores = storeByCode;
    addiRecords = rows;
    const pending = rows.filter(row => row.estado === 'pendiente_revision' || row.estado === 'revisada').length;
    status.textContent = rows.length ? `${pending} pendiente(s) · ${rows.length} venta(s) Addi registradas${buyerLookupFailed ? ' · No se pudo consultar la cédula; actualiza para reintentar' : ''}` : 'No hay ventas Addi registradas.';
    const fields = ['credito_bruto','tarifa_addi','iva_tarifa','neto_estimado','otra_forma_pago_venta','pago_tienda','utilidad_creditek'];
    const totals = Object.fromEntries(fields.map(field => [field, rows.reduce((sum,row) => sum + Number(row[field] || 0), 0)]));
    body.innerHTML = rows.map(row => {
      const store = storeByCode.get(row.tienda_codigo);
      const storeName = String(store?.nombre || '').trim();
      const location = String(store?.ciudad || '').trim();
      const action = row.aprobada_at && row.estado !== 'aprobada' ? 'Aprobada' : !storeName ? 'Revisar nombre de tienda en catálogo'
        : row.estado === 'pendiente_revision'
        ? `<button class="btn secondary" data-addi-action="revisar" data-addi-venta="${esc(row.venta_id)}">Revisar</button>`
        : row.estado === 'revisada' && profile?.rol === 'gerencia'
          ? `<button class="btn primary" data-addi-action="aprobar" data-addi-venta="${esc(row.venta_id)}">Aprobar</button>`
          : row.estado === 'revisada' ? 'Espera aprobación de Gerencia'
            : '<a href="banco-creditek.html?vista=cobros">Ver en Banco Creditek</a>';
      const stateName = row.aprobada_at ? 'Aprobada' : { pendiente_revision:'Pendiente', revisada:'Revisada', aprobada:'Aprobada' }[row.estado] || row.estado;
      const difference = Number(row.diferencia_base || 0);
      const sourceNote = row.base_fuente === 'credito_kora_sin_reporte_addi' ? 'Sin reporte Addi' : row.referencia_addi ? `Ref. ${esc(row.referencia_addi)}` : 'Base informada por Gerencia';
      const baseNote = difference || row.base_fuente === 'credito_kora_sin_reporte_addi'
        ? `<details class="addi-base-detail"><summary>${difference ? '⚠ Diferencia' : 'Verificar base'}</summary><span>KORA: ${money(row.credito_kora)}<br>Diferencia: ${money(difference)}<br>${sourceNote}</span></details>` : '';
      const shortDate = String(row.fecha_esperada || '').slice(2,10);
      const displayedRounding = addiPesos(row.neto_estimado)
        - (addiPesos(row.credito_bruto) - addiPesos(row.tarifa_addi) - addiPesos(row.iva_tarifa));
      const roundingNote = displayedRounding
        ? `<span class="addi-secondary">Redondeo ${displayedRounding > 0 ? '+' : '−'}${money(Math.abs(displayedRounding))}</span>` : '';
      return `<tr data-addi-id="${esc(row.id)}"><td data-label="Venta / tienda"><span class="addi-primary">#${esc(row.consecutivo)} · ${storeName ? esc(storeName) : 'Tienda sin identificar'}</span><span class="addi-secondary">${esc(location)} · ${esc(row.fecha_venta)}</span><span class="addi-secondary">Cédula del comprador: ${esc(buyerLookupFailed ? 'No disponible' : addiBuyerDocuments.get(row.venta_id) || 'No informada')}</span><span class="addi-secondary">Referencia Addi: ${esc(row.referencia_addi || 'No informada')}</span><span class="addi-secondary">ID crédito KORA: ${esc(row.credito_id || 'No informado')}</span></td><td data-label="Crédito"><span class="addi-primary" title="${sourceNote}">${addiMoney(row.credito_bruto)}</span>${baseNote}</td><td data-label="Descuento Addi"><span class="addi-primary">${addiMoney(row.tarifa_addi)}</span><span class="addi-secondary">IVA ${addiMoney(row.iva_tarifa)}</span></td><td data-label="Neto Addi"><span class="addi-primary">${addiMoney(row.neto_estimado)}</span>${roundingNote}</td><td data-label="A tienda"><span class="addi-primary">${addiMoney(row.pago_tienda)}</span>${Number(row.otra_forma_pago_venta) ? `<span class="addi-secondary" title="Parte de la venta cobrada por otro medio; no reduce el pago del crédito Addi">Otro pago en venta ${addiMoney(row.otra_forma_pago_venta)}</span>` : ''}</td><td data-label="Utilidad"><span class="addi-primary">${addiMoney(row.utilidad_creditek)}</span><span class="addi-secondary">${esc(row.rentabilidad_pct)} %</span></td><td data-label="Pago Addi" title="${esc(row.fecha_esperada)}"><span class="addi-primary">${esc(shortDate)}</span></td><td data-label="Estado / acción"><span class="addi-action"><span>${esc(stateName)}</span>${action}</span></td></tr>`;
    }).join('');
    $('addiFollowupTotals').innerHTML = rows.length ? `<tr><th>TOTAL ${rows.length}</th><th>${addiMoney(totals.credito_bruto)}</th><th>${addiMoney(totals.tarifa_addi)}<span class="addi-secondary">IVA ${addiMoney(totals.iva_tarifa)}</span></th><th>${addiMoney(totals.neto_estimado)}</th><th>${addiMoney(totals.pago_tienda)}${totals.otra_forma_pago_venta ? `<span class="addi-secondary">Otros pagos de venta ${addiMoney(totals.otra_forma_pago_venta)}</span>` : ''}</th><th>${addiMoney(totals.utilidad_creditek)}<span class="addi-secondary">${totals.credito_bruto ? (100 * totals.utilidad_creditek / totals.credito_bruto).toFixed(2) : '0.00'} %</span></th><th>—</th><th>—</th></tr>` : '';
    renderBatches();
    if (selectedAddiId) {
      const current = rows.find(row => String(row.id) === selectedAddiId);
      if (!current || (listMode === 'pending' && (current.aprobada_at || current.estado === 'aprobada'))) {
        selectedAddiId = null;
        $('addiFollowup').classList.add('hidden');
      } else showAddiDetail(selectedAddiId, false);
    }
  }
  async function actOnAddi(event) {
    const button = event.target.closest('button[data-addi-action]');
    if (!button) return;
    const approve = button.dataset.addiAction === 'aprobar';
    if (approve && !confirm('¿Aprobar esta liquidación Addi y enviarla a Tesorería como cobro esperado?')) return;
    button.disabled = true;
    const { error } = await sb.rpc(approve ? 'addi_liquidacion_aprobar' : 'addi_liquidacion_revisar', {
      p_venta_id: button.dataset.addiVenta,
    });
    if (error) {
      $('addiFollowupStatus').textContent = `No se completó la ${approve ? 'aprobación' : 'revisión'}: ${error.message}`;
      button.disabled = false;
      return;
    }
    await loadAddiFollowup();
  }
  const state = (value) => `<span class="badge ${esc(value)}" title="${esc(UX.traducirEstado(value))}">${value === 'con_novedades' ? 'Revisar' : esc(UX.traducirEstado(value))}</span>`;
  // Export records matching the current filters, including all their operations.
  window.KoraReportData = {
    async prepareExcel(report) {
      const exportTab = activeTab;
      const exportBatches = batchesForExport().map(batch => ({ ...batch }));
      if (!exportBatches.length) return report;
      const tablesByPlatform = await window.CreditekLiquidacionesExcel.loadMany(sb, exportBatches);
      if (exportBatches.some(batch => batch.plataforma === 'krediya' && !isHistoricalBatch(batch))) for (const table of tablesByPlatform) {
        if (String(table.heading).startsWith('Krediya')) table.note = String(table.note || '').replace('lote(s) liquidados','registro(s) incluidos');
      }
      const tables = report.tables.filter(t => !(exportTab === 'operations' && t.sourceId === 'detailBody'));
      tables.push(...tablesByPlatform);
      const platforms = tablesByPlatform.map(table => table.heading).join(', ');
      const description = exportBatches.some(batch => batch.plataforma === 'krediya' && !isHistoricalBatch(batch)) ? `${exportBatches.length} registro(s) incluidos` : `${exportBatches.length} lote(s) liquidados`;
      return { ...report, filters:[...report.filters,['Hojas por financiera',`${platforms} · ${description}`]], tables };
    }
  };

  const ownStoreUtility = (liquidation) => Number(liquidation.total_utilidad_tiendas || 0);
  const allyUtility = (liquidation) => Number(liquidation.total_utilidad_creditek || 0) - ownStoreUtility(liquidation);
  const businessUtility = (liquidation) => Number(liquidation.total_utilidad_creditek || 0);
  const awaitingKrediyaCalculation = (batch) => batch.plataforma === 'krediya' && ['importada','validada','con_novedades'].includes(batch.estado);
  const awaitingCalculation = (batch) => batch.plataforma !== 'addi' && ['importada','validada','con_novedades'].includes(batch.estado);
  const operationCount = (batch) => awaitingCalculation(batch)
    ? (batch.liquidation_operations || []).filter((operation) => batch.plataforma !== 'krediya' || operation.reconocida).length
    : Number(batch.operaciones_tiendas || 0) + Number(batch.operaciones_aliados || 0);
  const provisionalBatch = batch => (batch.liquidation_operations || []).some(o=>o.reconocida && o.tipo_establecimiento==='aliado' && !o.ejecutivo_id);
  const KREDIYA_FOLLOWUP_TYPES = new Set(['krediya_regla_precio_ausente','krediya_precio_venta_diferente','krediya_pagamos_diferente','novedad_administrativa']);

  const PENDING_STATES = ['importada', 'validada', 'con_novedades', 'calculada', 'revisada'];
  const HISTORY_STATES = ['aprobada', 'programada', 'pagada', 'conciliada', 'cerrada', 'anulada'];
  const isHistoricalBatch = (batch) => Boolean(batch.approved_at) || HISTORY_STATES.includes(batch.estado) ||
    (!batch.ecredit && batch.plataforma !== 'addi' && batch.plataforma !== 'krediya' && String(batch.fecha_corte || '') < '2026-09-01');

  // Clasificar por el cierre del archivo antes de filtrar. Mantener intactos
  // los estados, las órdenes y las fechas originales de cada registro.
  function fileListScope(all, period) {
    const byRoot = new Map();
    for (const b of all) {
      if (b.plataforma !== 'krediya' || !b.originalBatch) continue;
      const item = byRoot.get(b.originalBatch) || {pending:false,closedAt:null};
      if (!isHistoricalBatch(b)) item.pending = true;
      if (b.approved_at && (!item.closedAt || Date.parse(b.approved_at)>Date.parse(item.closedAt)))
        item.closedAt = b.approved_at;
      byRoot.set(b.originalBatch,item);
    }
    const file = b=>b.originalBatch && byRoot.get(b.originalBatch);
    return {
      pending: batch=>file(batch) ? file(batch).pending : !isHistoricalBatch(batch) && PENDING_STATES.includes(batch.estado),
      history: b=>file(b) ? !file(b).pending : isHistoricalBatch(b),
      week: b=>file(b) ? !file(b).pending && Summary.deSemana({...b,approved_at:file(b).closedAt},period)
        : (!b.ecredit || Boolean(b.approved_at)) && Summary.deSemana(b,period)
    };
  }

  function statesForMode() {
    return listMode === 'pending' ? PENDING_STATES : listMode === 'history' ? HISTORY_STATES : [...PENDING_STATES,...HISTORY_STATES];
  }

  function batchesForExport() {
    const period = Summary.periodos();
    const platformFilter = $('filterPlatform')?.value || '';
    const stateFilter = $('filterState')?.value || '';
    const search = ($('filterSearch')?.value || '').trim().toLowerCase();
    const candidates = batches.filter(batch => platformFilter === 'krediya' ? batch.plataforma === 'krediya' : batch.plataforma !== 'krediya' || !platformFilter || batch.plataforma === platformFilter);
    const scope = fileListScope(candidates, period);
    let rows = candidates.filter(scope[listMode]);
    rows = rows.filter(batch => !stateFilter || batch.estado === stateFilter)
      .filter(batch => !search || [batch.id,batch.plataforma,batch.fecha_corte,batch.consecutivo,batch.consecutivo && '#'+batch.consecutivo,UX.traducirEstado(batch.estado),...(batch.liquidation_operations||[]).flatMap(operation=>[operation.establishment_name,operation.origen_codigo,operation.imei])].some(value=>String(value||'').toLowerCase().includes(search)));
    if (listMode === 'history') {
      const from = $('historyFrom')?.value, until = $('historyUntil')?.value;
      rows = rows.filter(batch => (!from || batch.fecha_corte >= from) && (!until || batch.fecha_corte <= until));
    }
    return rows;
  }

  function updateStateFilter() {
    const current = $('filterState').value;
    const allowed = statesForMode();
    $('filterState').innerHTML = '<option value="">Todos los estados</option>' + allowed.map((s) => `<option value="${s}">${UX.traducirEstado(s)}</option>`).join('');
    $('filterState').value = allowed.includes(current) ? current : '';
  }

  updateStateFilter();

  async function enterFromKora() {
    if (initialized || !window.creditekSidebar?.sb) return;
    initialized = true;
    sb = window.creditekSidebar.sb;
    profile = window.creditekSidebar.perfil;
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { location.href='app.html'; return; }
    const [{ data: allowed }, { data: currentOperator, error }] = await Promise.all([
      sb.rpc('tiene_capacidad_aliados', { p_capacidad: 'revisor' }),
      sb.from('aliados_operadores').select('capacidad').eq('perfil_id', session.user.id).eq('activo', true).maybeSingle()
    ]);
    if (!allowed || error || !currentOperator) {
      $('accessDenied').classList.remove('hidden');
      return;
    }
    operator = currentOperator;
    preparacion = CreditekTesoreriaPreparacion.create({sb,dialog:Review.dialog,onRetailSaved:async(id)=>{await loadBatches();await openDetail(id);await loadTab('incidents');},onRecalculate:async(id)=>{
      await loadBatches();await openDetail(id);
      if(selected?.id===id&&!$('calculate').disabled)await $('calculate').onclick();
    }});
    comercios = Commerce.create({sb,dialog:Review.dialog,esc,onSaved:async(id)=>{
      await loadBatches();await openDetail(id);
      if(selected?.id===id && isolatedCommerce(selected) && operationCount(selected)===1){
        $('workflowError').textContent='Comercio vinculado. Pulsa Liquidar lote para calcular únicamente esta operación y continuar con la revisión habitual.';
        $('workflowError').classList.remove('hidden');
      }
    }});
    importaciones = CreditekLiquidacionesImportaciones.create({sb,dialog:Review.dialog,esc,platformName,onRemoved:async(id)=>{
      if(selected?.id===id){selected=null;activeTabRequest=null;$('detail').classList.add('hidden');}
      await loadBatches();
      $('lastUpdated').textContent='Importación eliminada con respaldo de auditoría. Puedes cargar el archivo corregido.';
    }});
    tarifarioKrediya = CreditekKrediyaTarifario.create({sb,money});
    $('openKrediyaTariff').onclick = () => tarifarioKrediya.openTariff();
    gestionKrediya = CreditekKrediyaGestiones.create({ sb, userId:session.user.id, capability:operator.capacidad, money, onReport:()=>loadTab('management'), onOperation:openInstructionOperation });
    $('liquidationsContent').classList.remove('hidden');
    $('ecreditClose').addEventListener('click', () => { closeECreditDetail(); returnToList(); });
    $('ecreditVentas').addEventListener('submit', confirmECredit);
    void loadECredit();
    $('refreshBatches').addEventListener('click', () => {
      const keepDetail = preserveOtherDetailDuringRefresh || pendingPriceVerification || (selected && !$('detail').classList.contains('hidden'));
      if (!keepDetail) {
        selected = null;
        activeTabRequest = null;
        selectedAddiId = null;
        $('detail').classList.add('hidden');
        $('addiFollowup').classList.add('hidden');
      }
      void loadECredit();
      void loadAddiFollowup();
    });
    $('addiFollowupRows').addEventListener('click', actOnAddi);
    const requestedPlatform=new URLSearchParams(location.search).get('plataforma');
    if(['payjoy','alo','krediya','addi','ecredit'].includes(requestedPlatform))$('filterPlatform').value=requestedPlatform;
    if(requestedPlatform==='ecredit') setListMode('pending');
    await loadAddiFollowup();
    await loadBatches();
    const requestedBatch=new URLSearchParams(location.search).get('lote');
    const requestedAddi=new URLSearchParams(location.search).get('addi');
    if(new URLSearchParams(location.search).get('vista')==='historial')setListMode('history');
    const linkedAddi = requestedAddi && addiRecords.find(row => String(row.id) === requestedAddi);
    if (linkedAddi) {
      setListMode(linkedAddi.aprobada_at || linkedAddi.estado === 'aprobada' ? 'history' : 'pending');
      showAddiDetail(requestedAddi);
    }
    if(requestedBatch && batches.some(b=>b.id===requestedBatch)) {
      const root = batches.find(b=>b.id===requestedBatch).originalBatch;
      if (root) return openFileDetail(batches.filter(b=>b.originalBatch===root));
      await openDetail(requestedBatch);
      if(new URLSearchParams(location.search).get('tab')==='incidents')await loadTab('incidents');
    }
  }
  document.addEventListener('kora-sidebar-ready', enterFromKora);
  if (window.creditekSidebar?.sb) enterFromKora();

  async function loadBatches() {
    const request = ++batchesRequest;
    markFileDetailUpdating();
    const data=[];let error;
    for(let from=0;;from+=500){
      let query = sb.from('liquidations').select('*,liquidation_operations(id,reconocida,monto_credito,monto_base,inicial,tipo_establecimiento,origen_codigo,ejecutivo_id,establishment_name,referencia,imei)').order('imported_at', { ascending: false }).order('id').range(from,from+499);
      const page=await query;
      if(request!==batchesRequest)return;
      if(page.error||!Array.isArray(page.data)){error=page.error||{message:'Respuesta incompleta'};break;}
      data.push(...page.data);if(page.data.length<500)break;
    }
    if (request !== batchesRequest) return;
    if (error) { markFileDetailUnavailable(); markDetailUnverified(false); $('batches').innerHTML = `<tr><td colspan="10">${esc(error.message)}</td></tr>`; $('monthlySummary').textContent='No se pudo consultar la utilidad del mes. Actualiza para reintentar.'; return false; }
    await Promise.all([readPendingIssues(data, request), readSplitScopes(data, request)]);
    if (request !== batchesRequest) return;
    const priceFiles = new Set(data.filter(b => b.plataforma === 'krediya' &&
      (b.listIssues === null || b.listIssues?.some(i => i.tipo === 'krediya_regla_precio_ausente')))
      .map(b => b.originalBatch || b.id));
    for (const b of data) if (b.plataforma === 'krediya' && priceFiles.has(b.originalBatch || b.id)) b.protectFileOrders = true;
    batches = data || [];
    $('showHistory').textContent = `Consultar historial (${batches.filter(isHistoricalBatch).length})`;
    $('lastUpdated').textContent = `Actualizado ${new Intl.DateTimeFormat('es-CO', { hour:'2-digit', minute:'2-digit', second:'2-digit' }).format(new Date())}`;
    renderBatches();
    try {
      const period=Summary.periodos();
      monthlyExpenses=await CreditekTableroUtilidad.authorizedExpenses(sb,'aliados',period.mesDesde,period.hoy);
      monthlyExpensesError='';
    } catch(expenseError) {
      monthlyExpenses=null;
      monthlyExpensesError=expenseError.message || 'No se pudieron consultar los gastos.';
    }
    if(request!==batchesRequest)return;
    renderBatches();
    await Promise.all(batches.filter(b=>b.plataforma==='krediya'&&awaitingCalculation(b)&&!b.approved_at&&!b.frozen_at).map(async b=>{
      try {
        const result=await sb.rpc('aliados_contextos_precios_krediya',{p_liquidation_id:b.id});
        if(request!==batchesRequest)return;
        const contexts=result.data||[];
        const recognized=(b.liquidation_operations||[]).filter(o=>o.reconocida);
        const complete = !result.error && recognized.length && contexts.length === recognized.length &&
          recognized.every(o => contexts.filter(c => c.operation_id === o.id).length === 1);
        if (complete) {
          b.automaticContexts = contexts;
          b.missingPagamosIds = new Set(contexts.filter(c => Object.hasOwn(c,'pagamos_aplicado') && !(Number(c.pagamos_aplicado)>0)).map(c => c.operation_id));
          b.missingPrices = b.missingPagamosIds.size;
        }
        if(!complete||contexts.some(c=>!c.automatica?.disponible||['giro','bonos','utilidad_neta'].some(k=>c.automatica[k]==null||!Number.isFinite(Number(c.automatica[k]))))){
          b.previewError=result.error?'No se pudo consultar':'Faltan datos';
          if (!result.error) {
            const reasons = contexts.filter(c => !c.automatica?.disponible).map(c => c.automatica?.motivo).filter(Boolean);
            b.previewReason = [...new Set(reasons)].join(' · ');
          }
        }else{
          const sum=key=>contexts.reduce((n,c)=>n+Number(c.automatica[key]),0);
          const allied=contexts.filter(c=>recognized.find(o=>o.id===c.operation_id)?.tipo_establecimiento==='aliado').reduce((n,c)=>n+Number(c.automatica.giro),0);
          b.previewValues=[allied,sum('bonos'),sum('utilidad_neta'),allied+sum('bonos')];
          b.previewRetail=contexts.filter(c=>recognized.find(o=>o.id===c.operation_id)?.tipo_establecimiento==='propia').reduce((n,c)=>n+Number(c.automatica.giro),0);
        }
      }catch(_){if(request===batchesRequest)b.previewError='No se pudo consultar';}
    }));
    if(request===batchesRequest){
      renderBatches();
      const refreshed = await refreshFileDetail();
      return request===batchesRequest && refreshed !== false;
    }
    return false;
  }

  function isolatedCommerce(b) {
    return b.plataforma === 'krediya' && b.liquidation_operations?.length === 1 &&
      b.idempotency_key && b.idempotency_key === b.liquidation_operations[0].id;
  }

  // Read both sides. A visible child alone cannot prove that every sibling was loaded.
  async function readSplitScopes(data, request) {
    const lots = data.filter(b => b.plataforma === 'krediya');
    if (!lots.length) return;
    const byId = new Map(lots.map(b => [b.id, b]));
    const children = lots.filter(isolatedCommerce);
    for (const child of children) {
      child.cutScope = {
        label: 'Lote complementario',
        count: '1 venta · total del corte por verificar',
        store: child.liquidation_operations[0].establishment_name || ''
      };
    }
    async function auditBy(column, rows, action) {
      const links = new Map();
      for (let i = 0; i < rows.length; i += 50) {
        const ids = rows.slice(i, i + 50).map(b => b.id);
        for (let start = 0; ; start += 500) {
          if (request !== batchesRequest) return null;
          const page = await sb.from('audit_log')
            .select('registro_id,destino:detalle->>destino,operacion:detalle->>operacion')
            .eq('tabla', 'liquidations').eq('accion', action)
            .in(column, ids).order('id').range(start, start + 499);
          if (page.error || !Array.isArray(page.data)) return null;
          for (const link of page.data) {
            const key = column === 'registro_id' ? link.registro_id : link.destino;
            if (!links.has(key)) links.set(key, []);
            links.get(key).push(link);
          }
          if (page.data.length < 500) break;
        }
      }
      return links;
    }
    async function allLinks(column, rows) {
      const merged = new Map();
      for (const action of ['separar_comercio_pendiente','krediya_separacion_automatica']) {
        const links = await auditBy(column, rows, action);
        if (!links) return null;
        for (const [key, values] of links) merged.set(key, [...(merged.get(key)||[]), ...values]);
      }
      return merged;
    }
    const [byChild, byParent] = await Promise.all([
      allLinks('detalle->>destino', children).catch(() => null),
      allLinks('registro_id', lots.filter(b => !isolatedCommerce(b))).catch(() => null)
    ]);
    if (request !== batchesRequest) return;
    const parents = new Set(byParent?.keys());
    const incomplete = new Set();
    for (const child of children) {
      const matches = byChild?.get(child.id) || [];
      for (const link of matches) parents.add(link.registro_id);
      // A missing or conflicting audit must not silently reduce the denominator.
      if (matches.length !== 1 || !byParent?.get(matches[0].registro_id)?.some(link =>
          link.destino === child.id && link.operacion === child.idempotency_key)) incomplete.add(child.fecha_corte);
    }
    for (const b of lots) {
      if (!byParent || !byChild || incomplete.has(b.fecha_corte)) b.fileUnverified = true;
    }
    for (const id of parents) {
      const parent = byId.get(id);
      if (!parent || isolatedCommerce(parent)) continue;
      parent.cutScope = { label: 'Lote principal', store: '', count: 'Total del corte por verificar' };
      const links = byParent?.get(id);
      if (!links?.length || !byChild || !parent.fecha_corte || incomplete.has(parent.fecha_corte) ||
          !parent.liquidation_operations?.length || parent.estado === 'anulada') continue;
      const family = [parent];
      for (const link of links) {
        const child = byId.get(link.destino);
        const matches = byChild.get(link.destino);
        if (!child || !isolatedCommerce(child) || child.estado === 'anulada' ||
            child.fecha_corte !== parent.fecha_corte || link.operacion !== child.idempotency_key ||
            matches?.length !== 1 || matches[0].registro_id !== id || matches[0].operacion !== link.operacion) break;
        family.push(child);
      }
      if (family.length !== links.length + 1) continue;
      const operations = family.flatMap(b => b.liquidation_operations);
      if (operations.some(op => !op.id) || new Set(operations.map(op => op.id)).size !== operations.length) continue;
      for (const b of family) {
        b.originalBatch = parent.id;
        b.cutScope.count = `${b.liquidation_operations.length} de ${operations.length} ventas del corte`;
      }
    }
  }

  // Si falla la consulta, el estado de las novedades queda sin confirmar.
  async function readPendingIssues(data, request) {
    // El complemento con la tarifa resuelta puede haberse aprobado antes que el principal.
    const pending = data.filter(b => (!isHistoricalBatch(b) && PENDING_STATES.includes(b.estado)) || isolatedCommerce(b));
    for (let i = 0; i < pending.length; i += 50) {
      if (request !== batchesRequest) return;
      const group = pending.slice(i, i + 50);
      const byId = new Map(group.map(b => [b.id, []]));
      try {
        for (let start = 0; ; start += 500) {
          const page = await sb.from('liquidation_incidents')
            .select('liquidation_id,operation_id,tipo,estado,bloquea_aprobacion')
            .in('liquidation_id', [...byId.keys()]).order('id').range(start, start + 499);
          if (request !== batchesRequest) return;
          if (page.error || !Array.isArray(page.data)) throw Error('Novedades no disponibles');
          for (const issue of page.data) byId.get(issue.liquidation_id)?.push(issue);
          if (page.data.length < 500) break;
        }
        for (const b of group) b.listIssues = byId.get(b.id);
      } catch {
        for (const b of group) b.listIssues = null;
      }
    }
  }

  function groupPending(rows) {
    const groups = new Map();
    for (const row of rows) {
      const key = row.plataforma === 'krediya' && row.originalBatch
        ? 'archivo:' + row.originalBatch
        : row.plataforma + ':lote:' + row.id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    return [...groups.values()];
  }

  function countKrediyaFiles(rows) {
    const files = new Set(); let other = 0;
    for (const row of rows) {
      if (row.plataforma === 'krediya' && row.originalBatch) files.add(row.originalBatch);
      else other++;
    }
    return files.size + other;
  }

  const validFileAmount = value => (typeof value === 'number' || typeof value === 'string' && value.trim() !== '') &&
    Number.isSafeInteger(Math.round(Number(value) * 100));

  // Usar los mismos importes del motor que muestran las tarjetas. El total a girar
  // excluye los cruces con tiendas propias, igual que en la liquidación guardada.
  function previewTotals(batch) {
    const recognized = (batch.liquidation_operations || []).filter(o=>o.reconocida);
    const contexts = batch.automaticContexts;
    if (!recognized.length || !Array.isArray(contexts) || contexts.length !== recognized.length ||
        batch.approved_at || batch.frozen_at || batch.protectExistingOrders || batch.missingPagamosIds?.size) return null;
    if (contexts.some(c=>!(Number(c.pagamos_aplicado)>0))) return null;
    const byId = new Map(contexts.map(c=>[c.operation_id,c.automatica]));
    const totals = [0,0,0,0];
    for (const op of recognized) {
      const calc = byId.get(op.id);
      if (!calc?.disponible || !['aliado','propia'].includes(op.tipo_establecimiento) ||
          ![calc.giro,calc.bonos,calc.utilidad_neta].every(validFileAmount)) return null;
      totals[0] += Number(calc.giro);
      totals[1] += Number(calc.bonos);
      totals[2] += Number(calc.utilidad_neta);
      totals[3] += (op.tipo_establecimiento === 'aliado' ? Number(calc.giro) : 0) + Number(calc.bonos);
      byId.delete(op.id);
    }
    return totals;
  }

  function groupTotals(group) {
    const keys = ['total_pago_aliados','total_pago_tiendas','total_bonos','total_utilidad_creditek','total_pagar'];
    const totals = [0,0,0,0];
    for (const b of group) {
      if (provisionalBatch(b) || b.estado === 'anulada') return null;
      const values = awaitingCalculation(b) ? previewTotals(b) : keys.every(k=>validFileAmount(b[k]))
        ? [Number(b.total_pago_aliados)+Number(b.total_pago_tiendas), b.total_bonos, b.total_utilidad_creditek, b.total_pagar] : null;
      if (!values) return null;
      values.forEach((v,i)=>{totals[i]+=Number(v);});
    }
    return group.length && totals.every(validFileAmount) ? totals : null;
  }

  function fileState(batch) {
    return HISTORY_STATES.includes(batch.estado) ? batch.estado : batch.approved_at ? 'aprobada' : batch.estado;
  }

  function fileStateLabel(value, count = 1) {
    const labels = {
      importada:['importada','importadas'], validada:['validada','validadas'],
      con_novedades:['con novedades','con novedades'], calculada:['calculada','calculadas'],
      revisada:['revisada','revisadas'], aprobada:['aprobada','aprobadas'],
      programada:['programada','programadas'], pagada:['pagada','pagadas'],
      conciliada:['conciliada','conciliadas'], cerrada:['cerrada','cerradas'], anulada:['anulada','anuladas'], excluida:['excluida/no reconocida','excluidas/no reconocidas']
    };
    return labels[value]?.[count === 1 ? 0 : 1] || UX.traducirEstado(value).toLowerCase();
  }

  function krediyaGroupRow(group, index, matched = group) {
    const parent = group.find(b => b.id === b.originalBatch) || group[0];
    const operations = matched.flatMap(b => b.liquidation_operations || []);
    const ids = operations.map(operation => operation.id);
    const valid = ids.length > 0 && ids.every(Boolean) && new Set(ids).size === ids.length;
    const states = new Map();
    for (const b of matched) {
      for (const operation of b.liquidation_operations || []) {
        const key = operation.reconocida === false ? 'excluida' : fileState(b);
        states.set(key, (states.get(key) || 0) + 1);
      }
    }
    const missing = matched.reduce((sum,b) => sum + (b.missingPrices || 0), 0);
    const issueWarning = (missing ? '<small>'+missing+' sin PAGAMOS</small>' : '') +
      (matched.some(b => b.listIssues === null) ? '<small>Novedades por verificar</small>' : '');
    const totals = valid ? groupTotals(matched) : null;
    const estimate = totals && matched.some(awaitingCalculation) ? '<small>Automático · sin aprobar</small>' : '';
    const dates = [...new Set(matched.map(b => listMode === 'pending' ? b.imported_at : b.approved_at || b.imported_at).filter(Boolean))];
    const cuts = [...new Set(matched.map(b => b.fecha_corte).filter(Boolean))];
    const dateLabel = dates.length ? UX.fechaAuditoria(dates.sort((a,b)=>Date.parse(b)-Date.parse(a))[0]) : 'No informada';
    const cutLabel = cuts.length === 1 ? UX.fechaCorta(cuts[0]) : cuts.length ? 'Varios cortes' : 'No informado';
    const whole = group.length === matched.length && group.length > 1;
    let status = [...states].map(([key,count]) => `${count} ${esc(fileStateLabel(key,count))}`).join('<br>');
    if (whole && !states.has('excluida')) {
      if (listMode === 'pending' && group.some(isHistoricalBatch)) {
        const waiting = group.filter(b=>!isHistoricalBatch(b));
        status = missing ? 'Revisar cálculo' : waiting.some(awaitingCalculation) ? 'Liquidar lote' :
          waiting.some(b=>b.estado==='calculada') ? 'Revisar lote' : 'Aprobar en Gerencia';
      } else if (group.every(b=>b.approved_at)) status = state('aprobada');
      else if (states.size===1 && states.has('revisada')) status = 'Aprobar en Gerencia';
    }
    const subset = matched.length < group.length ? '<small>Solo registros que coinciden con los filtros; el detalle muestra el archivo completo</small>' : '';
    return `<tr><td>${dateLabel}</td><td>${esc(platformName(parent.plataforma))}</td>
      <td>${cutLabel}</td><td>${status}${issueWarning}${subset}</td>
      <td>${valid ? operations.length : 'Por verificar'}</td>${(totals || [null,null,null,null]).map(value => `<td>${value == null ? 'Por calcular' : money(value)}${estimate}</td>`).join('')}
      <td><button class="btn secondary" type="button" data-open-file="${index}" data-file-root="${esc(parent.id)}">Ver detalle</button></td></tr>`;
  }

  function pendingGroupRow(group, renderRow, index, matched = group) {
    if (group.length === 1) return renderRow(group[0]);
    const first = group[0];
    if (first.plataforma === 'krediya' && first.originalBatch) return krediyaGroupRow(group,index,matched);
    return group.map(renderRow).join('');
  }

  function bindFileFilters(rows) {
    const search = $('fileSearch'), store = $('fileStore'), price = $('filePriceFilter');
    const previous = store.value;
    const stores = new Map(rows.filter(r=>r.origen_codigo).map(r=>[String(r.origen_codigo),r.establishment_name || r.origen_codigo]));
    store.innerHTML = '<option value="">Todas las tiendas del lote</option>' + [...stores]
      .sort((a,b)=>String(a[1]).localeCompare(String(b[1]),'es'))
      .map(([code,name])=>`<option value="${esc(code)}">${esc(name)}</option>`).join('');
    if (stores.has(previous)) store.value = previous;
    const cards = [...$('groupDetailRows').rows];
    const filter = () => {
      const matches = new Set(Review.filterOperations(rows,{search:search.value,store:store.value}));
      let visible = 0;
      cards.forEach((card,index)=>{
        const data = card.querySelector('article').dataset;
        const relevant = !price.value || (price.value === 'missing' ? data.priceMissing === 'true' : Boolean(data.pvpDifference));
        card.hidden = !matches.has(rows[index]) || !relevant;
        if (!card.hidden) visible++;
      });
      $('fileCount').textContent = `${visible} de ${rows.length} operaciones`;
      $('fileShowAll').classList.toggle('hidden',!search.value && !store.value && !price.value);
    };
    search.oninput = store.onchange = price.onchange = filter;
    $('fileShowAll').onclick = () => { search.value = store.value = price.value = ''; filter(); };
    filter();
    $('fileOperationControls').classList.remove('hidden');
  }

  function filePaymentSummary(group, orders) {
    if (!Array.isArray(orders) || orders.length >= 1000 || new Set(orders.map(o=>o.id)).size !== orders.length) return null;
    const expected = new Map(group.map(b=>[b.id,0]));
    let paid = 0;
    for (const order of orders) {
      if (!order.id || !expected.has(order.liquidation_id) || !validFileAmount(order.valor) ||
          !['pendiente','programado','pagado','conciliado','anulado'].includes(order.estado)) return null;
      if (order.estado === 'anulado') continue;
      expected.set(order.liquidation_id,expected.get(order.liquidation_id)+Number(order.valor));
      if (['pagado','conciliado'].includes(order.estado)) paid+=Number(order.valor);
      else if (order.fecha_pagada) return null;
    }
    // Las políticas de consulta pueden devolver un subconjunto de las órdenes.
    // No presentar una lectura parcial como cero pagado.
    for (const batch of group) {
      if (awaitingCalculation(batch)) {
        if (expected.get(batch.id)!==0 || batch.protectExistingOrders) return null;
      } else if (!validFileAmount(batch.total_pagar) ||
          Math.round(100*expected.get(batch.id)) !== Math.round(100*Number(batch.total_pagar))) return null;
    }
    return validFileAmount(paid) ? paid : null;
  }

  function provisionForFile(group, rows, contexts) {
    const seen = new Set();
    let cents = 0;
    for (const batch of group) {
      for (const op of batch.liquidation_operations) {
        if (!op.reconocida) continue;
        if (!op.id || seen.has(op.id)) return null;
        seen.add(op.id);
        const row = rows.get(op.id);
        if (row?.liquidation_id !== batch.id) return null;
        const saved = row.liquidation_calculations;
        const calc = Array.isArray(saved) ? (saved.length===1 ? saved[0] : null) : saved;
        const auto = contexts.get(op.id)?.automatica;
        const amount = awaitingCalculation(batch) && !batch.protectExistingOrders
          ? (auto?.disponible ? auto.provision : null) : calc?.policy_snapshot?.provision;
        if (!validFileAmount(amount)) return null;
        cents += Math.round(Number(amount)*100);
      }
    }
    return seen.size && Number.isSafeInteger(cents) ? cents/100 : null;
  }

  // Usar el acumulado oficial por fecha de venta en Bogotá, que ya incluye las
  // operaciones congeladas. Nunca agregar otra vez la provisión de este archivo.
  async function readMonthlyProvision() {
    const period = Summary.periodos();
    const label = 'Provisión acumulada del mes · KrediYA · '+period.mesEtiqueta;
    try {
      const {data,error} = await sb.rpc('cobra_cobertura_mensual');
      if (error || !Array.isArray(data?.months) || data.invalid_dates) return [label,null];
      const matches = data.months.filter(row=>row.month===period.mesDesde);
      const month = matches[0];
      if (matches.length===1 && !month.missing && !month.reversals && !month.duplicates &&
          validFileAmount(month.provision_pesos)) return [label,Number(month.provision_pesos)];
    } catch (_) { /* Una consulta fallida no equivale a una provisión cero. */ }
    return [label,null];
  }

  function renderFileMetrics(group, orders, rows, contexts, monthly) {
    const count = rows=>rows.reduce((n,b)=>n+b.liquidation_operations.length,0);
    const included = rows=>rows.reduce((n,b)=>n+b.liquidation_operations.filter(o=>o.reconocida).length,0);
    const complete = group.filter(b=>groupTotals([b]) && included([b])>0);
    const partial = included(complete)!==count(group);
    const estimated = group.some(b=>!isHistoricalBatch(b));
    const totals = groupTotals(complete);
    const paid = filePaymentSummary(group,orders);
    const provision = provisionForFile(complete,rows,contexts);
    const info = [
      [estimated ? 'Utilidad estimada' : 'Utilidad del negocio',totals?.[2]],
      ['Pago a comercios',totals?.[0]],
      ['Bonos',totals?.[1]],
      [estimated ? 'Total a pagar estimado' : 'Total a pagar',totals?.[3]],
      ['Pagado en Tesorería',paid],
      ['Provisión del lote',provision], monthly
    ];
    const detail = partial ? `Parcial · ${included(complete)} de ${count(group)} ventas con importes completos.` : '';
    $('fileMetrics').innerHTML = `<h2>Resumen general</h2>
      ${detail ? `<p><strong>${detail}</strong></p>` : ''}
      <div class="grid">${info.map(([label,value])=>`<div class="metric"><small>${label}</small><strong>${value == null ? 'Por verificar' : money(value)}</strong></div>`).join('')}</div>`;
    return provision;
  }

  function fileScopeLabel(batch) {
    const ops = batch.liquidation_operations;
    if (ops.length !== 1) return `${batch.cutScope.label} · ${ops.length} ventas`;
    return [ops[0].establishment_name,ops[0].referencia,ops[0].imei && 'IMEI '+ops[0].imei].filter(Boolean).join(' · ') || batch.cutScope.count;
  }

  function fileNextAction(batch) {
    if (batch.frozen_at || isHistoricalBatch(batch) || batch.listIssues === null || !batch.cutScope) return null;
    if (batch.estado === 'revisada') return null;
    if (batch.estado === 'calculada') return ['review','Marcar como revisada'];
    if (awaitingCalculation(batch) && !batch.protectExistingOrders && !batch.missingPagamosIds?.size &&
        batch.liquidation_operations.some(o=>o.reconocida) && batch.automaticContexts &&
        batch.liquidation_operations.filter(o=>o.reconocida).every(o=>batch.automaticContexts.some(c=>
          c.operation_id===o.id && Number(c.pagamos_aplicado)>0))) return ['calculate','Liquidar lote'];
    return null;
  }

  async function withFileLock(run) {
    const page = $('groupDetail').closest('.page');
    if (fileActionInProgress || page.inert || $('detail').inert || priceEditorBusy || pendingPriceVerification) return;
    fileActionInProgress = true;
    page.inert = true;
    try { return await run(); }
    finally { fileActionInProgress = false; page.inert = false; }
  }

  function fileFingerprint(group) {
    return 'krediya_archivo_v1:' + JSON.stringify(group.map(b=>({
      id:b.id, estado:b.estado, operaciones:b.liquidation_operations.map(o=>o.id).sort(),
      total_pagar:Number(b.total_pagar), total_pago_aliados:Number(b.total_pago_aliados),
      total_pago_tiendas:Number(b.total_pago_tiendas), total_bonos:Number(b.total_bonos),
      total_utilidad_creditek:Number(b.total_utilidad_creditek)
    })).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0));
  }

  function renderFileActions(group, current, orders, provision) {
    const actions = $('fileActions');
    actions.replaceChildren();
    actions.onclick = null;
    const root = group.find(b=>b.id===b.originalBatch);
    const pending = group.filter(b=>!isHistoricalBatch(b));
    if (!root || !pending.length) return;
    const operations = group.flatMap(b=>b.liquidation_operations);
    const totals = groupTotals(group);
    const paid = filePaymentSummary(group,orders);
    const valid = totals && paid != null && group.every(b=>b.originalBatch===root.id &&
      !b.fileUnverified && b.cutScope && b.listIssues!==null && !b.missingPagamosIds?.size &&
      (isHistoricalBatch(b) ? b.approved_at && b.frozen_at && b.estado!=='anulada' :
       !b.frozen_at && (fileNextAction(b) || b.estado==='revisada')));
    const calculate = pending.filter(awaitingCalculation);
    const review = pending.some(b=>b.estado==='calculada');
    const action = calculate.length ? 'calculate' : review ? 'review' : 'approve';
    const label = action==='calculate' ? 'Liquidar lote' : action==='review' ? 'Marcar como revisada' : 'Aprobar liquidación';
    const enabled = valid && (action!=='approve' || operator.capacidad==='aprobador');
    const explanation = !valid ? 'Revisa los datos y las órdenes de las ventas antes de continuar.' :
      action==='approve' ? 'La aprobación incluye todo el archivo y conserva las órdenes existentes.' :
      'La aprobación estará disponible al terminar el cálculo y la revisión del lote.';
    actions.innerHTML = `<h3>Acciones del lote</h3><div class="actions">
      <div><strong>${operations.length} ventas</strong><small>${explanation}</small></div>
      <button type="button" class="btn ${action==='approve'?'primary':'secondary'}" data-file-action="${action}" data-file-id="${esc(root.id)}" ${enabled?'':'disabled'}>${label}</button></div>`;
    actions.onclick = async event => {
      const button = event.target.closest('button[data-file-action]');
      if (!button || button.disabled || !enabled || fileActionInProgress || !current() ||
          button.dataset.fileAction!==action || button.dataset.fileId!==root.id) return;
      const message = $('fileActionResult');
      if (pendingPriceVerification || priceEditorBusy) {
        message.classList.remove('hidden');
        message.textContent='Actualiza la información para verificar la corrección antes de continuar.';
        return;
      }
      if (action==='approve') {
        const sum = key=>group.reduce((n,b)=>n+Number(b[key]),0);
        const own = operations.filter(o=>o.tipo_establecimiento==='propia' && o.reconocida).length;
        const allies = operations.filter(o=>o.tipo_establecimiento==='aliado' && o.reconocida).length;
        const note = [`Aprobar el lote completo de KrediYA · ${operations.length} ventas`,
          'Corte '+UX.fechaCorta(root.fecha_corte),
          `Tiendas propias ${own} · Aliados ${allies}`,
          'Pago tiendas '+money(sum('total_pago_tiendas')), 'Pago aliados '+money(sum('total_pago_aliados')),
          'Bonos '+money(totals[1]), 'Provisión del lote '+(provision==null?'Por verificar':money(provision)),
          'Utilidad total del negocio '+money(totals[2]), 'Total del lote '+money(totals[3]),
          'Pagado en Tesorería '+money(paid),
          'Se conservan las aprobaciones y órdenes existentes. Esta aprobación no ejecuta pagos.'];
        if (operator.capacidad!=='aprobador' || !confirm(note.join('\n'))) return;
      }
      return withFileLock(()=>submitFileAction(root,action,current,message,group,calculate));
    };
  }

  async function verifyFileBatch(batch,calculating) {
    const fresh = await sb.from('liquidations').select('*,liquidation_operations(id,reconocida)').eq('id',batch.id).maybeSingle();
    const snapshot = b=>JSON.stringify([b.id,b.plataforma,b.fecha_corte,b.estado,b.approved_at,b.frozen_at,
      b.calculated_at,b.updated_at,b.total_pago_aliados,b.total_pago_tiendas,b.total_bonos,b.total_utilidad_creditek,b.total_pagar,
      b.liquidation_operations.map(o=>[o.id,o.reconocida]).sort()]);
    if (fresh.error || !fresh.data || snapshot(batch)!==snapshot(fresh.data)) throw Error('El lote cambió o no se pudo verificar. Revisa los importes actualizados.');
    if (calculating) {
      const check = await sb.from('payment_orders').select('id').eq('liquidation_id',batch.id).range(0,0);
      if (check.error || !Array.isArray(check.data) || check.data.length) throw Error('Revisa las órdenes existentes antes de liquidar.');
    }
  }

  async function submitFileAction(batch,action,current,message,group,calculate) {
    const panel = $('groupDetail');
    const version = panel.dataset.revision;
    message.classList.remove('hidden');
    message.textContent='Verificando el lote…';
    let error;
    try {
      if (action==='calculate') {
        // Solo calcular registros sin órdenes, sin repetir los ya calculados.
        for (const target of calculate) await verifyFileBatch(target,true);
        for (const target of calculate) {
          if (!current()) return;
          const result = await requestCalculation(target.id,true);
          if (result.error) throw result.error;
        }
      } else {
        // La base comprueba todo el conjunto bajo bloqueo en una única transacción.
        if (!current()) return;
        const result = await requestBatchState(batch.id,action==='approve'?'aprobada':'revisada',fileFingerprint(group));
        if (result.error) throw result.error;
      }
    } catch (failure) { error=failure; }
    if (!current() || panel.dataset.revision!==version) return;
    ++detailOpenRevision;
    activeTabRequest = null;
    selected = null;
    $('detail').classList.add('hidden');
    const loaded = await loadBatches().catch(()=>false);
    if (panel.dataset.fileRoot!==batch.originalBatch || panel.classList.contains('hidden')) return;
    const saved = batches.filter(b=>b.originalBatch===batch.id);
    const members = rows=>JSON.stringify(rows.map(b=>[b.id,b.liquidation_operations.map(o=>o.id).sort()]).sort());
    const verified = loaded && members(group)===members(saved) && saved.every(b=>
      b.approved_at && b.frozen_at || action!=='approve' && (b.estado==='revisada' ||
        action==='calculate' && b.estado==='calculada'));
    message.textContent = !loaded ? 'No se pudo verificar el cambio. Actualiza antes de continuar.' :
      error ? error.message || 'Comprueba el estado antes de continuar.' :
      !verified ? 'No se confirmó el cambio. Revisa el estado del lote.' :
      action==='approve' ? 'Liquidación aprobada. Los pagos requieren autorización en Tesorería.' :
      action==='review' ? 'Liquidación revisada.' : 'Lote calculado.';
    message.classList.remove('hidden');
  }

  async function renderFileDetail(group) {
    const panel = $('groupDetail');
    const parent = group.find(b => b.id === b.originalBatch);
    const request = batchesRequest;
    const version = panel.dataset.revision = String(Number(panel.dataset.revision || 0) + 1);
    const current = () => request === batchesRequest && version === panel.dataset.revision &&
      !panel.classList.contains('hidden') && parent?.id === panel.dataset.fileRoot;
    if (!parent) return markFileDetailUnavailable();
    $('groupDetailTitle').textContent = `${platformName(parent.plataforma)} · ${UX.fechaCorta(parent.fecha_corte)}`;
    markFileDetailUpdating();
    const ids = group.map(b => b.id);
    const entries = group.flatMap(b => (b.liquidation_operations || []).map(o => ({batch:b, id:o.id})));
    try {
      const [operations, orders, monthly, prices] = await Promise.all([
        sb.from('liquidation_operations').select(operationFields()).in('liquidation_id',ids).order('operation_at'),
        sb.from('payment_orders').select('id,liquidation_id,valor,estado,fecha_pagada').in('liquidation_id',ids),
        readMonthlyProvision(),
        Promise.all(group.map(async batch => {
          if (batch.frozen_at || batch.approved_at || !awaitingCalculation(batch)) return [];
          if (batch.automaticContexts) return batch.automaticContexts;
          const result = await sb.rpc('aliados_contextos_precios_krediya',{p_liquidation_id:batch.id});
          if (result.error || !Array.isArray(result.data)) throw Error('Precios no disponibles');
          return result.data;
        }))
      ]);
      if (!current()) return;
      if (operations.error || !operations.data?.length) throw Error('Ventas no disponibles');
      const rows = new Map(operations.data.map(row => [row.id,row]));
      if (rows.size !== operations.data.length || rows.size !== entries.length ||
          new Set(entries.map(e => e.id)).size !== entries.length ||
          entries.some(e => !e.id || rows.get(e.id)?.liquidation_id !== e.batch.id))
        throw Error('El archivo cambió');
      const contexts = new Map();
      prices.forEach((items,index) => {
        for (const c of items) {
          if (contexts.has(c.operation_id) || rows.get(c.operation_id)?.liquidation_id !== ids[index])
            throw Error('Precio de otra operación');
          contexts.set(c.operation_id,c);
        }
      });
      await loadExecutiveNames(operations.data,current);
      if (!current()) return;
      const unknownOrders = Boolean(orders.error) || !Array.isArray(orders.data) || orders.data.length >= 1000;
      const protectedIds = new Set((orders.data || []).map(order => order.liquidation_id));
      const verified = group.map((b,index)=>{
        if (awaitingCalculation(b)) {
          b.missingPagamosIds = new Set(b.liquidation_operations.filter(o=>o.reconocida &&
            !(Number(contexts.get(o.id)?.pagamos_aplicado)>0)).map(o=>o.id));
          b.missingPrices = b.missingPagamosIds.size;
        }
        return {...b, protectExistingOrders:unknownOrders || protectedIds.has(b.id),
          automaticContexts:b.automaticContexts || (prices[index].length ? prices[index] : null)};
      });
      const payments = unknownOrders ? null : orders.data;
      const provision = renderFileMetrics(verified,payments,rows,contexts,monthly);
      renderFileActions(verified,current,payments,provision);
      const cards = entries.map(({batch,id}) => {
        const row = rows.get(id);
        const issues = (batch.listIssues || []).filter(i => i.estado === 'abierta' && i.operation_id === id);
        const context = contexts.get(id);
        const label = row.reconocida === false ? 'Excluida' : fileStateLabel(fileState(batch));
        const notes = issues.filter(i => i.tipo !== 'krediya_regla_precio_ausente').map(i => i.tipo.replaceAll('_',' '));
        const status = [label.charAt(0).toUpperCase()+label.slice(1),...new Set(notes)].join(' · ');
        const readOnly = batch.listIssues === null || unknownOrders || (awaitingCalculation(batch) && !context);
        const source = {...batch,protectExistingOrders:protectedIds.has(batch.id)};
        return krediyaOperationCard(row,context || {},issues,source,{status,readOnly});
      });
      $('groupDetailRows').innerHTML = cards.join('');
      bindFileFilters(entries.map(({id})=>rows.get(id)));
      $('groupDetailStatus').textContent = `${cards.length} ventas del archivo.` +
        (unknownOrders ? ' No se pudieron verificar las órdenes. Actualiza antes de editar.' : '');
      $('groupDetailRows').removeAttribute('aria-busy');
      panel.querySelectorAll('[data-file-batch],[data-file-price]').forEach(button=>button.onclick=async()=>{
        if (!current() || button.disabled || panel.inert) return;
        const operationId = button.dataset.filePrice || button.dataset.fileOperation;
        const row = rows.get(operationId);
        const batch = batches.find(b => b.id === row?.liquidation_id);
        if (!batch || batch.originalBatch !== panel.dataset.fileRoot || !batch.liquidation_operations.some(o => o.id === operationId))
          return markFileDetailUnavailable();
        if (button.dataset.filePrice) {
          if (unknownOrders || protectedIds.has(batch.id) || batch.frozen_at || batch.approved_at || !row.reconocida) return;
          if (pendingPriceVerification) { $('lastUpdated').textContent='Actualiza la información para verificar el guardado anterior.'; return; }
          activeTabRequest = null;
          selected = null;
          $('detail').classList.add('hidden');
          await openPriceEditor(operationId,{operationOnly:true,fileBatch:batch});
        } else {
          await openDetail(batch.id,{fromFileDetail:true,focusOperationId:operationId});
        }
      });
      return true;
    } catch (_) {
      if (current()) return markFileDetailUnavailable();
    }
  }

  function markFileDetailUpdating() {
    const panel = $('groupDetail');
    if (panel.classList.contains('hidden')) return;
    $('groupDetailStatus').textContent = 'Actualizando las ventas del archivo…';
    $('fileActions').replaceChildren();
    $('fileMetrics').replaceChildren();
    $('fileActionResult').classList.add('hidden');
    $('fileOperationControls').classList.add('hidden');
    $('groupDetailRows').setAttribute('aria-busy','true');
    panel.querySelectorAll('[data-file-status]').forEach(cell=>{cell.textContent='Actualizando…';});
    panel.querySelectorAll('[data-file-batch],[data-file-price]').forEach(button=>{button.disabled=true;});
  }

  function markDetailUnverified(saved) {
    const detail = $('detail');
    if (!selected || selected.plataforma !== 'krediya' || detail.classList.contains('hidden')) return;
    detail.dataset.unverified = 'true';
    [...detail.children].filter(child => child.id !== 'detailVerification').forEach(child=>{child.inert=true;});
    $('detailVerificationMessage').textContent = saved
      ? 'La corrección se guardó, pero no se pudieron verificar los datos actualizados. No la guardes de nuevo; actualiza la información para continuar.'
      : 'No se pudieron verificar los datos actualizados. Actualiza la información antes de continuar.';
    $('detailVerification').classList.remove('hidden');
  }

  function clearDetailUnverified() {
    const detail = $('detail');
    delete detail.dataset.unverified;
    [...detail.children].filter(child => child.id !== 'detailVerification').forEach(child=>{child.inert=false;});
    $('detailVerification').classList.add('hidden');
  }

  function showPendingPriceNotice() {
    $('detailVerificationMessage').textContent = 'Hay una corrección de KrediYA pendiente de verificar. Actualiza esa información para continuar con ella.';
    $('detailVerification').classList.remove('hidden');
  }

  function markOtherDetailUnverified() {
    const detail = $('detail');
    detail.dataset.unverified = 'true';
    [...detail.children].forEach(child => { child.inert = true; });
    $('detailVerificationMessage').textContent = 'No se pudo actualizar este detalle. Actualiza la información antes de continuar.' + (pendingPriceVerification ? ' También hay una corrección de KrediYA pendiente de verificar.' : '');
    $('detailVerification').classList.remove('hidden');
  }

  function markFileDetailUnavailable() {
    const panel = $('groupDetail');
    if (panel.classList.contains('hidden')) return;
    $('groupDetailStatus').textContent = 'No se pudo verificar el archivo. Actualiza antes de continuar.';
    $('fileActions').replaceChildren();
    $('fileMetrics').replaceChildren();
    panel.querySelectorAll('[data-file-status]').forEach(cell=>{cell.textContent='No disponible';});
    panel.querySelectorAll('[data-file-batch],[data-file-price]').forEach(button=>{button.disabled=true;});
    $('fileOperationControls').classList.add('hidden');
    $('groupDetailRows').setAttribute('aria-busy','true');
    return false;
  }

  async function refreshFileDetail() {
    const panel = $('groupDetail');
    if (panel.classList.contains('hidden')) return;
    const root = panel.dataset.fileRoot;
    const family = batches.filter(batch => batch.plataforma === 'krediya' && batch.originalBatch === root);
    if (!root || family.length < 2 || !family.some(batch => batch.id === root)) return markFileDetailUnavailable();
    const previousScroll = window.scrollY;
    const result = await renderFileDetail(family);
    if (result) window.scrollTo({top:previousScroll,behavior:'instant'});
    return result;
  }

  function openFileDetail(group) {
    if (!Array.isArray(group) || !group.length) return;
    closeECreditDetail();
    selected = null;
    selectedAddiId = null;
    $('addiFollowup').classList.add('hidden');
    $('detail').classList.add('hidden');
    const panel = $('groupDetail');
    panel.dataset.fileRoot = group[0].originalBatch || '';
    panel.style.scrollMarginTop = '100px';
    $('groupDetailRows').replaceChildren();
    $('fileSearch').value = $('fileStore').value = $('filePriceFilter').value = '';
    panel.classList.remove('hidden');
    void renderFileDetail(group);
    panel.scrollIntoView({behavior:'instant',block:'start'});
    panel.focus({preventScroll:true});
  }

  function renderBatches() {
    const periodo=Summary.periodos();
    const addiInList=(typeof addiRecords==='undefined'?[]:addiRecords).map(row=>{
      const store=addiStores.get(row.tienda_codigo)||{};
      return {id:`addi:${row.id}`,addiId:row.id,consecutivo:row.consecutivo,
        plataforma:'addi',fecha_corte:row.fecha_venta,imported_at:row.created_at||`${row.fecha_venta}T12:00:00Z`,
        approved_at:row.aprobada_at,estado:row.estado==='pendiente_revision'?'validada':row.estado,
        missingStore:!String(store.nombre || '').trim(), addiEstado:row.estado,
        missingReport:row.base_fuente === 'credito_kora_sin_reporte_addi', baseDifference:Number(row.diferencia_base || 0),
        operaciones_tiendas:1,operaciones_aliados:0,
        total_pago_aliados:0,total_pago_tiendas:row.pago_tienda,total_bonos:0,
        total_utilidad_creditek:row.utilidad_creditek,total_pagar:row.pago_tienda,
        liquidation_operations:[{establishment_name:store.nombre,origen_codigo:row.tienda_codigo}],
        storeName:store.nombre||'Tienda sin identificar',
        calculoPendiente:row.estado==='aprobada'
          && Number(row.pago_tienda)!==addiPesos(Number(row.credito_bruto)*Number(row.porcentaje_politica))};
    });
    const ecreditInList=(typeof ecreditRecords==='undefined'?[]:ecreditRecords).map(row=>({
      id:row.venta_id,ecredit:true,plataforma:'ecredit',consecutivo:row.consecutivo,
      fecha_corte:row.fecha,imported_at:row.fecha+'T12:00:00-05:00',
      approved_at:row.confirmado_at,estado:row.confirmado_at?'aprobada':'validada',
      operaciones_tiendas:1,total_utilidad_creditek:row.utilidad,
      liquidation_operations:[{establishment_name:row.tienda,origen_codigo:row.tienda_codigo}],
      storeName:row.tienda||row.tienda_codigo,pagamos:row.pagamos,
    }));
    const platformFilter=$('filterPlatform').value;
    const visibleBatches=[...batches,...addiInList,...ecreditInList]
      .filter(batch=>!platformFilter||batch.plataforma===platformFilter);
    const addiNeedsCorrection=addiInList.some(batch=>batch.calculoPendiente);
    const month=Summary.utilidadMes(addiNeedsCorrection?batches:[...batches,...addiInList],periodo);
    const expensesTotal=monthlyExpenses?.reduce((total,row)=>total-row.value,0);
    const netAvailable=!addiNeedsCorrection&&month.total!==null&&monthlyExpenses!==null;
    const scope = fileListScope(visibleBatches,periodo);
    const inWeek = scope.week;
    const weeklyBatches=visibleBatches.filter(inWeek);
    const weeklyCount=countKrediyaFiles(weeklyBatches);
    const weeklyOperations=weeklyBatches.reduce((total,batch)=>total+operationCount(batch),0);
    $('monthlySummary').innerHTML=`<div class="page-top"><div><h2>Utilidad neta de Aliados · ${esc(periodo.mesEtiqueta)}</h2><p class="muted">${month.cantidad} liquidaciones aprobadas · por fecha de corte · todas las plataformas</p></div><strong class="monthly-utility">${netAvailable?money(month.total-expensesTotal):'No disponible'}</strong></div><p class="muted">Del ${UX.fechaCorta(periodo.mesDesde)} al ${UX.fechaCorta(periodo.hoy)}. Margen liquidado ${month.total==null?'no disponible':money(month.total)}${monthlyExpenses===null?'':` − gastos autorizados ${money(expensesTotal)}`}. Los gastos se reconocen en la fecha de autorización; los retiros no son gasto ni saldo bancario.${month.faltantes?' Hay liquidaciones sin margen informado.':''}${addiNeedsCorrection?' La utilidad de Addi requiere rectificación antes de incluirla.':''}${monthlyExpensesError?' No se pudieron verificar todos los gastos; actualiza o consulta a Gerencia.':''}</p>`;
    $('showWeek').textContent=`Liquidado esta semana (${weeklyCount})`;
    $('listPeriod').textContent=listMode==='week'?`Aprobadas del ${UX.fechaCorta(periodo.semanaDesde)} al ${UX.fechaCorta(periodo.semanaHasta)} · ${weeklyCount} liquidaciones · ${weeklyOperations} operaciones. El corte se muestra solo como referencia.`:listMode==='pending'?'Pendientes de todas las fechas, para no omitir gestiones.':'Consulta liquidaciones anteriores por fecha de corte.';
    $('batchDateHeader').textContent=listMode==='pending'?'Importación':'Liquidada';
    $('showPending').textContent = `Pendientes (${countKrediyaFiles(visibleBatches.filter(scope.pending))})`;
    $('showHistory').textContent = `Consultar historial (${countKrediyaFiles(visibleBatches.filter(scope.history))})`;
    const search = $('filterSearch').value.trim().toLowerCase();
    $('batchStateHeader').textContent = listMode === 'pending' ? 'Qué falta' : 'Estado';
    const stateFilter = $('filterState').value;
    const rows = visibleBatches.filter(scope[listMode])
      .filter((b) => !stateFilter || b.estado === stateFilter)
      .filter((b) => !search || [b.id,b.plataforma,b.fecha_corte,b.consecutivo,b.consecutivo && '#'+b.consecutivo,UX.traducirEstado(b.estado),...(b.liquidation_operations||[]).flatMap(o=>[o.establishment_name,o.origen_codigo,o.imei])].some(value=>String(value||'').toLowerCase().includes(search)));
    const from=$('historyFrom')?.value,until=$('historyUntil')?.value;
    if(listMode==='history')rows.splice(0,rows.length,...rows.filter(b=>(!from||b.fecha_corte>=from)&&(!until||b.fecha_corte<=until)));
    let groups = groupPending(rows);
    const matchingGroups = groups;
    {
      const files = groupPending(visibleBatches.filter(b => b.plataforma === 'krediya' && b.originalBatch));
      const byFile = new Map(files.map(family => [family[0].originalBatch, family]));
      groups = groups.map(group => group[0].plataforma === 'krediya' && group[0].originalBatch
        ? byFile.get(group[0].originalBatch) || group : group);
    }
    const renderRow = b => b.ecredit ? `<tr>
      <td>${UX.fechaAuditoria(b.approved_at||b.imported_at)}</td><td>eCredit<small>#${esc(b.consecutivo)} · ${esc(b.storeName)}</small></td>
      <td>${UX.fechaCorta(b.fecha_corte)}</td><td>${listMode==='pending'?pendingStep(b):b.approved_at?'Desembolso confirmado':'Pendiente de desembolso'}</td>
      <td>1</td><td>${b.approved_at?money(b.pagamos):'Por definir'}</td><td>—</td>
      <td>${b.approved_at?money(b.total_utilidad_creditek):'Por definir'}</td><td>${b.approved_at?money(b.pagamos):'Por definir'}</td>
      <td><button class="btn secondary" data-open-ecredit="${esc(b.id)}">Ver detalle</button></td></tr>` : b.addiId ? `<tr>
      <td>${UX.fechaAuditoria(b.approved_at||b.imported_at)}</td><td>Addi<small>#${esc(b.consecutivo)} · ${esc(b.storeName)}</small></td><td>${UX.fechaCorta(b.fecha_corte)}</td>
      <td>${listMode==='pending'?pendingStep(b):b.calculoPendiente?'<span class="badge con_novedades">Revisar cálculo</span>':state(b.approved_at?'aprobada':b.estado)}</td><td>1</td><td>${money(b.total_pago_tiendas)}<small>${b.calculoPendiente?'Pendiente de rectificación':'Tiendas: '+money(b.total_pago_tiendas)}</small></td>
      <td>${money(0)}</td><td>${b.calculoPendiente?'Por rectificar':money(b.total_utilidad_creditek)}</td><td>${money(b.total_pagar)}</td>
      <td><button class="btn secondary" data-open-addi="${esc(b.addiId)}">Ver detalle</button></td></tr>` : `<tr>
      <td>${UX.fechaAuditoria(listMode==='pending'?b.imported_at:(b.approved_at||b.imported_at))}</td><td>${platformName(b.plataforma)}</td><td>${UX.fechaCorta(b.fecha_corte)}</td>
      <td>${listMode==='pending'?pendingStep(b):state(b.approved_at?'aprobada':b.estado)}</td><td>${b.cutScope ? cutScopeHTML(b.cutScope) : operationCount(b)}</td>
      ${(awaitingCalculation(b)&&b.previewValues?b.previewValues:[b.total_pago_aliados,b.total_bonos,businessUtility(b),b.total_pagar]).map((v,i) => `<td>${i===0?commercePayment(b):awaitingCalculation(b) ? b.previewValues?money(v)+'<small>Automático · sin aprobar</small>':esc(b.previewError||(b.plataforma==='krediya'?'Consultando…':'Por calcular')) : v==null?'No informado':money(v)}${!awaitingCalculation(b)&&i>0&&provisionalBatch(b)?'<small>Provisional</small>':''}</td>`).join('')}
      <td><button class="btn secondary" data-open="${b.id}">Ver detalle</button></td></tr>`;
    $('batches').innerHTML = groups.map((group,i)=>pendingGroupRow(group,renderRow,i,matchingGroups[i])).join('') || `<tr><td colspan="10">${listMode === 'week' ? 'No hay liquidaciones en esta semana. Puedes consultar otras fechas en el historial.' : listMode === 'pending' ? 'No hay liquidaciones pendientes.' : 'No hay liquidaciones en el historial para este rango.'}</td></tr>`;
    $('batches').querySelectorAll('[data-open-file]').forEach(button=>button.onclick=()=>openFileDetail(groups[Number(button.dataset.openFile)]));
    document.querySelectorAll('[data-open]').forEach((button) => { button.onclick = () => openDetail(button.dataset.open); });
    document.querySelectorAll('[data-open-ecredit]').forEach(button => {
      button.onclick = () => showECreditDetail(button.dataset.openEcredit);
    });
    document.querySelectorAll('[data-open-addi]').forEach((button) => { button.onclick = () => showAddiDetail(button.dataset.openAddi); });
  }

  function cutScopeHTML(scope) {
    return `<div class="cut-scope"><strong>${esc(scope.label)}</strong><span>${esc(scope.count)}</span>${scope.store ? '<small>'+esc(scope.store)+'</small>' : ''}</div>`;
  }

  function pendingStep(b) {
    const step = (action, note = '') => `<div class="pending-step"><strong>${esc(action)}</strong>${note ? `<span>${esc(note)}</span>` : ''}</div>`;
    if (b.ecredit) return step('Confirmar desembolso', 'Auditoría debe verificar el ingreso y registrar la referencia.');
    if (b.addiId) {
      if (b.missingStore) return step('Identificar tienda', 'Revisar el nombre en el catálogo.');
      if (b.addiEstado === 'revisada') return step('Aprobar en Gerencia', 'Revisión completada.');
      if (b.missingReport) return step('Revisar venta', 'Sin reporte Addi. Verificar la base de KORA.');
      if (b.baseDifference) return step('Revisar venta', 'Validar la diferencia de base de ' + money(b.baseDifference) + '.');
      return step('Revisar venta', 'Validar los valores en el detalle de Addi.');
    }
    if (b.frozen_at) return step('Verificar bloqueo', 'Lote congelado sin aprobación registrada.');
    if (!Array.isArray(b.listIssues)) return step('Verificar novedades', 'No se pudieron consultar. Pulsa Actualizar.');
    const ops = b.liquidation_operations || [];
    const open = Commerce.pending(b.listIssues, awaitingCalculation(b) ? ops : []);
    const unknown = open.filter(i => Commerce.types.has(i.tipo));
    if (unknown.length) return step('Vincular comercio', 'Verificar el comercio en Novedades.');
    const adminTypes = ['aliado_sin_ejecutivo','beneficiario_sin_identificacion','cuenta_bancaria_no_validada','bono_beneficiario_sin_cuenta'];
    const blockers = open.filter(i => i.bloquea_aprobacion && !adminTypes.includes(i.tipo)
      && !(b.plataforma === 'krediya' && KREDIYA_FOLLOWUP_TYPES.has(i.tipo)));
    if (blockers.length) return step('Resolver en Novedades', [...new Set(blockers.map(i => String(i.tipo).replaceAll('_',' ')))].join(' · '));
    if (b.estado === 'revisada') return step('Aprobar en Gerencia', 'Revisión completada.');
    if (b.estado === 'calculada') return step('Marcar como revisada', 'Falta la revisión administrativa del cálculo.');
    if (!ops.some(o => o.reconocida)) return step('Revisar operaciones', 'Sin operaciones reconocidas para liquidar.');
    if (b.previewError === 'No se pudo consultar') return step('Actualizar cálculo', 'No se pudo consultar la vista previa.');
    if (b.previewError) return step('Revisar cálculo', b.previewReason || 'Faltan datos de la operación. Verificar importes en el detalle.');
    if (b.plataforma === 'krediya' && awaitingCalculation(b) && !b.previewValues) return step('Comprobando valores…');
    const resolved = b.listIssues.length && b.listIssues.every(i => i.estado === 'resuelta');
    return step('Liquidar lote', resolved ? 'Novedades resueltas. Falta calcular.' :
      open.length ? 'Seguimiento pendiente en el detalle.' : 'Falta calcular y revisar.');
  }

  function showAddiDetail(id, scroll=true) {
    closeECreditDetail();
    $('groupDetail').classList.add('hidden');
    $('detail').classList.add('hidden');
    const row=addiRecords.find(item=>String(item.id)===String(id));
    if(!row)return;
    selectedAddiId=String(id);
    const panel=$('addiFollowup');
    panel.classList.remove('hidden');
    $('addiFollowupStatus').textContent=`Venta #${row.consecutivo} · ${addiStores.get(row.tienda_codigo)?.nombre||'Tienda sin identificar'} · ${row.aprobada_at||row.estado==='aprobada'?'Aprobada':row.estado==='revisada'?'Revisada':'Pendiente de revisión'}`;
    $('addiFollowupTotals').classList.add('hidden');
    panel.querySelectorAll('[data-addi-id]').forEach(item=>item.classList.toggle('hidden',item.dataset.addiId!==String(id)));
    if(scroll)panel.scrollIntoView({behavior:'smooth',block:'start'});
  }

  function commercePayment(batch){
    const preview=awaitingCalculation(batch);
    if(preview&&!batch.previewValues)return esc(batch.previewError||(batch.plataforma==='krediya'?'Consultando…':'Por calcular'));
    const ally=preview?batch.previewValues[0]:batch.total_pago_aliados;
    const retail=preview?batch.previewRetail:batch.total_pago_tiendas;
    if(ally==null||retail==null)return 'No informado';
    return `${money(Number(ally)+Number(retail))}<small>Aliados: ${money(ally)}</small><small>Tiendas: ${money(retail)}</small>${preview?'<small>Automático · sin aprobar</small>':''}`;
  }

  function updateActions() {
    importaciones?.setBatch(selected);
    const frozen = Boolean(selected.frozen_at || selected.approved_at || ['aprobada','programada','pagada','cerrada'].includes(selected.estado));
    const krediya = selected.plataforma === 'krediya';
    const fileOnly = krediya && Boolean(selected.originalBatch || selected.cutScope || selected.fileUnverified);
    $('calculate').textContent = ['calculada','revisada'].includes(selected.estado) ? 'Actualizar cálculo del lote' : 'Liquidar lote';
    $('calculate').classList.toggle('hidden', fileOnly || frozen || Boolean(selected.protectExistingOrders));
    $('approve').textContent = 'Aprobar liquidación';
    $('approve').classList.toggle('hidden', fileOnly || frozen);
    $('saveReview').classList.toggle('hidden', frozen || krediya);
    $('validate').classList.add('hidden');
    $('review').classList.toggle('hidden', fileOnly || frozen);
    document.querySelector('[data-tab="differences"]').classList.toggle('hidden',!krediya);
    $('currentState').textContent = selected.approved_at && PENDING_STATES.includes(selected.estado) ? 'Aprobada' :
      selected.estado === 'con_novedades' && selected.listIssues?.length &&
      selected.listIssues.every(i => i.estado === 'resuelta') &&
      !Commerce.pending([], selected.liquidation_operations || []).length
        ? 'Novedades resueltas' : UX.traducirEstado(selected.estado);
    $('validate').disabled = !['importada', 'con_novedades'].includes(selected.estado);
    $('calculate').disabled = fileOnly || frozen || Boolean(selected.protectExistingOrders) || !!selected.missingPagamosIds?.size || (krediya && !!selected.listIssues?.some(i=>i.estado==='abierta' && i.bloquea_aprobacion && Commerce.types.has(i.tipo) && selected.liquidation_operations?.some(o=>o.id===i.operation_id && !o.reconocida))) || !['importada','validada','con_novedades','calculada','revisada'].includes(selected.estado);
    if(krediya && Array.isArray(selected.liquidation_operations) && !selected.liquidation_operations.some(o=>o.reconocida)){
      $('calculate').disabled=true;
      $('calculate').textContent='Sin operaciones listas';
      $('calculate').title='Consulta Novedades para ver los motivos.';
    } else $('calculate').title = 'Calcula el lote; los datos administrativos pendientes se completan en Tesorería.';
    $('review').disabled = fileOnly || selected.estado !== 'calculada';
    $('approve').disabled = fileOnly || operator.capacidad !== 'aprobador' || selected.estado !== 'revisada';
    // Devolver exige recalcular. Una orden del archivo ya registrada debe conservarse.
    $('reject').disabled = frozen || Boolean(selected.protectExistingOrders) || operator.capacidad !== 'aprobador' || !['calculada', 'revisada'].includes(selected.estado);
    $('reject').classList.toggle('hidden', frozen || krediya && $('reject').disabled);
    if (fileOnly && !frozen) {
      $('workflowError').textContent = selected.originalBatch ? 'La revisión y la aprobación se realizan desde el archivo completo.' : 'Actualiza para verificar el archivo completo antes de aprobar.';
      $('workflowError').classList.remove('hidden');
    } else if (!frozen && selected.estado === 'calculada') {
      $('workflowError').textContent = 'Pendiente de revisión administrativa: Maite debe marcar la liquidación como revisada antes de que Gerencia pueda aprobarla.';
      $('workflowError').classList.remove('hidden');
    } else if (!frozen && selected.estado === 'revisada' && operator.capacidad === 'aprobador') {
      $('workflowError').textContent = 'Lista para aprobación de Gerencia. Después de aprobarla se crearán los destinos de Tesorería.';
      $('workflowError').classList.remove('hidden');
    }
  }

  function renderMetrics() {
    const provisions = selected.provisionMetrics || [];
    const metrics = (title, values) => `<section class="card"><h2>${title}</h2><div class="grid">${values.map(([label, value, format]) => `<div class="metric"><small>${label}</small><strong>${format === 'text' ? esc(value) : format ? Number(value || 0) : value==null ? 'Por verificar' : money(value)}</strong></div>`).join('')}</div></section>`;
    if (selected.plataforma==='krediya' && awaitingCalculation(selected) && !selected.protectExistingOrders && !selected.frozen_at && !selected.approved_at && selected.automaticContexts) {
      const all=selected.automaticContexts, ready=all.filter(c=>c.automatica?.disponible),missing=all.length-ready.length;
      const sum=key=>ready.reduce((n,c)=>n+Number(c.automatica[key]),0);
      $('metrics').innerHTML=metrics(missing?'Resumen automático · parcial':'Resumen automático del lote',[
        ['Operaciones reconocidas',all.length,true],['Con datos completos',ready.length,true],
        ['Valor de venta',sum('pvp')],['Giros a beneficiarios',sum('giro')],['Bonos',sum('bonos')],
        ['Gasto financiero',sum('gasto_financiero')],['Provisión del lote',ready.every(c=>validFileAmount(c.automatica.provision)) && ready.length ? sum('provision') : null],['Utilidad después de descuentos',sum('utilidad_neta')],...provisions.slice(1)
      ])+`<p>${missing?`${missing} operaciones sin datos completos no están incluidas en los importes. `:''}Información matemática; no autoriza pagos ni representa efectivo disponible.</p>`;
      return;
    }
    if (awaitingCalculation(selected)) {
      const known = (selected.liquidation_operations || []).filter((o) => o.reconocida);
      $('metrics').innerHTML = metrics('Datos importados · pagos y utilidad pendientes de calcular', [
        ['Operaciones reconocidas', known.length, true],
        ['Crédito financiado', known.reduce((n,o) => n + Number(o.monto_credito ?? o.monto_base ?? 0),0)],
        ['Iniciales', known.reduce((n,o) => n + Number(o.inicial || 0),0)],
        ['Tiendas propias / aliados', `${known.filter((o) => o.tipo_establecimiento === 'propia').length} / ${known.filter((o) => o.tipo_establecimiento === 'aliado').length}`, 'text']
      ]);
      return;
    }
    const provisional=provisionalBatch(selected);
    $('metrics').innerHTML = (provisional ? '<section class="card"><strong>Principal calculado · bonos y utilidad provisionales</strong><p>Falta asignar ejecutivo en Tesorería. Los importes mostrados solo incluyen bonos conocidos; no son utilidad final.</p></section>' : '') + metrics('Resumen general', [
      ['Operaciones', Number(selected.operaciones_tiendas || 0) + Number(selected.operaciones_aliados || 0), true],
      ['Valor comercial', selected.total_operaciones], ['Pago total', Number(selected.total_pago_tiendas || 0) + Number(selected.total_pago_aliados || 0)], ['Bonos', selected.total_bonos], ['Utilidad total del negocio', businessUtility(selected)], ['Total a girar', selected.total_pagar],...provisions
    ]) + metrics('Operaciones originadas en tiendas propias', [
      ['Operaciones', selected.operaciones_tiendas, true], ['Pago neto a tiendas', selected.total_pago_tiendas], ['Utilidad del negocio', ownStoreUtility(selected)]
    ]) + metrics('Operaciones originadas en aliados', [
      ['Operaciones', selected.operaciones_aliados, true], ['Pago neto a aliados', selected.total_pago_aliados], ['Bonos', selected.total_bonos], ['Utilidad del negocio', allyUtility(selected)]
    ]);
  }

  async function loadReversalSummary(id) {
    const [current,original]=await Promise.all([
      sb.from('aliados_reversiones').select('*').eq('liquidation_id',id),
      sb.from('aliados_reversiones').select('*').contains('snapshot',{original:{liquidation_id:id}}),
    ]);
    if(selected?.id!==id)return;
    let panel=$('reversalSummary');
    if(!panel){panel=document.createElement('section');panel.id='reversalSummary';panel.className='card';$('metrics').after(panel);}
    if(current.error||original.error){panel.hidden=false;panel.textContent='No se pudieron consultar los ajustes por anulaciones. No tomes este resumen como definitivo; actualiza la pantalla.';return;}
    const records=[...new Map([...(current.data||[]),...(original.data||[])].map(r=>[r.id,r])).values()];
    panel.hidden=records.length===0;
    panel.innerHTML=`<h2>Ajustes por anulaciones</h2><p>El resumen original se conserva para auditoría. Los ajustes se contabilizan en su fecha de corte y los cruces se autorizan en Tesorería.</p>${records.map(r=>`<article><strong>Crédito ${esc(r.snapshot.original.external_id)} · ${esc(r.fecha)}</strong>${r.tipo==='sin_desembolso'?'<p>Entrada y salida en cero, sin pagos ni bonos.</p>':`<p>Menos pago al aliado: ${money(r.snapshot.calculo.pago_aliado)} · menos bonos: ${money(r.snapshot.calculo.total_bonos)} · menos utilidad: ${money(r.snapshot.calculo.utilidad_creditek)} · menos provisión: ${money(r.snapshot.calculo.policy_snapshot.provision)}</p>`}</article>`).join('')}<a class="btn secondary" href="aliados-tesoreria.html">Ver cruces y saldos por cobrar en Tesorería</a>`;
  }

  async function openDetail(id, {preservePosition = false, fromFileDetail = false, focusOperationId = null} = {}) {
    const nextBatch = batches.find(batch => batch.id === id);
    if (!nextBatch || (focusOperationId && !nextBatch.liquidation_operations?.some(o => o.id === focusOperationId))) return false;
    const revision = ++detailOpenRevision;
    const detail = $('detail');
    // Una respuesta atrasada no puede habilitar los botones de la venta anterior.
    activeTabRequest = null;
    detail.inert = true;
    if (!preservePosition) $('detailBody').textContent = '';
    try {
      return await populateDetail(nextBatch, preservePosition, fromFileDetail, focusOperationId, revision);
    } catch (error) {
      if (revision === detailOpenRevision && selected?.id === id) {
        detail.classList.add('hidden');
        $('lastUpdated').textContent = 'No se pudo consultar el detalle. Actualiza antes de continuar.';
      }
      return false;
    } finally {
      if (revision === detailOpenRevision) {
        detail.inert = false;
        if (!preservePosition && selected?.id === id && !detail.classList.contains('hidden')) detail.focus({preventScroll:true});
      }
    }
  }

  async function populateDetail(nextBatch, preservePosition, fromFileDetail, focusOperationId, revision) {
    const id = nextBatch.id;
    const stillOpen = () => revision === detailOpenRevision && selected?.id === id;
    if (!preservePosition) closeECreditDetail();
    const panel = $('groupDetail');
    if (pendingPriceVerification && pendingPriceBatchId && nextBatch && nextBatch.plataforma !== 'krediya' && selected?.id !== id) {
      clearDetailUnverified();
      showPendingPriceNotice();
    }
    const inOpenFile = !panel.classList.contains('hidden') && panel.dataset.fileRoot && nextBatch?.originalBatch === panel.dataset.fileRoot;
    if (!fromFileDetail && !preservePosition && !inOpenFile) panel.classList.add('hidden');
    const previousSelected = selected;
    const previousScroll = preservePosition ? window.scrollY : 0;
    selectedAddiId=null;
    $('addiFollowup').classList.add('hidden');
    krediyaMissingPayees = 0;
    selected = nextBatch;
    if (previousSelected?.id === id && previousSelected !== selected && previousSelected.krediyaOperationsView)
      selected.krediyaOperationsView = previousSelected.krediyaOperationsView;
    $('detail').dataset.platform=selected.plataforma;
    // Abrir el detalle es solo lectura. El cálculo explícito genera el seguimiento.
    $('detail').classList.remove('hidden');
    if (pendingPriceVerification && selected?.id === pendingPriceBatchId) markDetailUnverified(false);
    $('detail').style.scrollMarginTop = '100px';
    $('detail').setAttribute('tabindex', '-1');
    if (!preservePosition) {
      const start = $('detailVerification').classList.contains('hidden') ? $('detailExit') : $('detailVerification');
      start.scrollIntoView({ behavior: 'instant', block: 'start' });
    }
    $('workflowError').classList.add('hidden');
    $('workflowError').textContent = '';
    $('detailTitle').textContent = `${platformName(selected.plataforma)} · ${UX.fechaCorta(selected.fecha_corte)}`;
    const scope = selected.cutScope;
    $('batchScope').innerHTML = scope ? cutScopeHTML(scope) : '';
    document.getElementById('aloDuplicateReport')?.remove();
    renderMetrics();
    await loadReversalSummary(id);
    if (!stillOpen()) return false;
    if ((selected.protectFileOrders || selected.originalBatch) && !selected.approved_at && !selected.frozen_at) {
      const result = await sb.from('payment_orders').select('id').eq('liquidation_id',id).range(0,0);
      if (!stillOpen()) return false;
      selected.protectExistingOrders = Boolean(result.error) || !Array.isArray(result.data) || result.data.length > 0;
    }
    updateActions();
    const tabLoaded = await loadTab(focusOperationId ? 'operations' : activeTab, focusOperationId);
    if (!stillOpen()) return false;
    if(selected.plataforma==='alo') {
      const result=await sb.from('audit_log').select('detalle').eq('tabla','liquidations').eq('registro_id',id).eq('accion','alo_credito_repetido_omitido');
      if (!stillOpen()) return false;
      if(result.error || result.data?.length) {
        const report=document.createElement('div');report.id='aloDuplicateReport';report.className='operation-notice operation-notice-info';
        report.innerHTML=result.error ? '<p>No se pudo consultar el informe de créditos repetidos. Reintenta abrir el lote.</p>' :
          `<div><strong>${result.data.length} créditos repetidos omitidos</strong><p>No generan otro cálculo ni pago. Los demás créditos continúan.</p><details><summary>Ver contratos y estado anterior</summary>${result.data.map(({detalle:d})=>`<p>Contrato ${esc(d.contrato)} · ${d.mismo_archivo?'Repetido en este archivo':`Estado anterior: ${esc(d.estado_anterior)}`} ${d.datos_diferentes?'· Datos distintos: revisar el archivo original; se conservó el registro anterior.':''}</p>`).join('')}</details></div>`;
        $('detailTitle').parentElement.appendChild(report);
      }
    }
    const { data: issues, error: issueError } = await sb.from('liquidation_incidents').select('operation_id,estado,tipo,descripcion,bloquea_aprobacion').eq('liquidation_id', id).eq('estado', 'abierta');
    if (!stillOpen()) return false;
    const openIssues = Commerce.pending(issues || [], awaitingCalculation(selected) ? selected.liquidation_operations || [] : []);
    if (issueError) {
      $('workflowError').textContent = 'No se pudieron consultar las novedades: ' + issueError.message;
      $('workflowError').classList.remove('hidden');
    } else if (openIssues?.length) {
      const stores = openIssues.filter(i=>selected.plataforma==='krediya' && Commerce.types.has(i.tipo) && i.bloquea_aprobacion && selected.liquidation_operations?.some(o=>o.id===i.operation_id&&!o.reconocida));
      const administrative = openIssues.filter((item) => !stores.includes(item) && ['comercio_no_reconocido','aliado_sin_ejecutivo','beneficiario_sin_identificacion','cuenta_bancaria_no_validada','bono_beneficiario_sin_cuenta'].includes(item.tipo));
      const blocking = openIssues.filter((item) => item.bloquea_aprobacion && !administrative.includes(item) && !stores.includes(item));
      const followup = openIssues.filter((item) => (!item.bloquea_aprobacion || KREDIYA_FOLLOWUP_TYPES.has(item.tipo)) &&
        !(item.tipo === 'krediya_regla_precio_ausente' && selected.missingPagamosIds?.has(item.operation_id)));
      const groups = new Map();
      blocking.forEach((i) => {
        const key = i.tipo === 'krediya_bono_sin_configurar' ? 'Bonos: revisar vigencia para la fecha de venta; los montos ya están definidos'
          : ['krediya_regla_precio_ausente','krediya_precio_venta_diferente','krediya_pagamos_diferente'].includes(i.tipo) ? 'Precios: diferencias o referencias sin tarifa vigente. El detalle muestra los valores de cada crédito'
          : i.tipo.replaceAll('_',' ');
        groups.set(key, (groups.get(key) || 0) + 1);
      });
      const stageMessage = selected.estado === 'calculada'
        ? '<p>Pendiente de revisión administrativa: Maite debe marcar la liquidación como revisada antes de que Gerencia pueda aprobarla.</p>'
        : selected.estado === 'revisada' && operator.capacidad === 'aprobador'
          ? '<p>Lista para aprobación de Gerencia. Después de aprobarla se crearán los destinos de Tesorería.</p>' : '';
      const storeNotice=stores.length ? '<div class="batch-followup"><strong>Auditoría · Comercio pendiente de identificar</strong><p>Mayte debe verificar el comercio en Novedades. El lote se calculará cuando estén identificados todos los comercios. No vuelvas a cargar el archivo.</p><button class="btn secondary" id="storeIssues">Ver novedades del comercio</button></div>' : '';
      $('workflowError').innerHTML = stageMessage + storeNotice + (administrative.length ? `<div class="batch-followup"><strong>${administrative.length} pendientes administrativos · no detienen el cálculo</strong><p>Liquida el lote. Completa cliente, ejecutivo y cuenta en Tesorería; el bono del ejecutivo y la utilidad serán provisionales si falta su asignación.</p><a class="btn secondary" href="aliados-tesoreria.html?vista=pagos&amp;lote=${encodeURIComponent(id)}">Completar en Tesorería</a></div>` : '') + (blocking.length
        ? '<strong>Datos indispensables que sí detienen el lote</strong><ul>' + [...groups].map(([label,count]) => `<li>${count} operaciones: ${esc(label)}</li>`).join('') + '</ul><button type="button" class="btn secondary" id="openBatchIssues">Corregir datos indispensables</button>'
        : '') + (followup.length
        ? `<div class="batch-followup"><strong>${followup.length} anotaciones en seguimiento</strong><p>No requieren aprobación individual ni cambian PAGAMOS.</p><button class="btn secondary" id="openFollowupReport">Ver informe · Gestión y Gerencia</button></div>`
        : '');
      $('workflowError').classList.remove('hidden');
      if ($('storeIssues')) $('storeIssues').onclick = () => loadTab('incidents');
      if ($('openBatchIssues')) $('openBatchIssues').onclick = () => loadTab('incidents');
      if ($('openFollowupReport')) $('openFollowupReport').onclick = () => loadTab(selected.plataforma === 'krediya' ? 'differences' : 'incidents');
    }
    await renderKrediyaFlow(id);
    if (!stillOpen()) return false;
    if(selected?.approved_at){
      $('workflowError').innerHTML=`Liquidación aprobada. <a class="btn secondary" href="aliados-tesoreria.html?vista=pagos&amp;lote=${encodeURIComponent(id)}">Gestionar en Tesorería</a>`;
      $('workflowError').classList.remove('hidden');
      $('batchSecondaryActions').parentElement.classList.add('hidden');
    }else{
      $('batchSecondaryActions').parentElement.classList.remove('hidden');
      if((selected.liquidation_operations||[]).some(o=>o.tipo_establecimiento==='aliado'&&!o.ejecutivo_id)){
        const button=document.createElement('button');button.className='btn secondary';button.textContent='Asignar ejecutivos';button.onclick=()=>askExecutives(id);$('workflowError').appendChild(button);
      }
    }
    if (preservePosition) window.scrollTo({top:previousScroll,behavior:'instant'});
    return tabLoaded !== false && !issueError;
  }

  async function openInstructionOperation(operationId, liquidationId) {
    try {
      if (!operationId || !liquidationId) throw new Error('La instrucción no tiene una operación y lote vinculados.');
      if (selected?.id !== liquidationId) {
        if (!batches.some(batch => batch.id === liquidationId)) {
          const {data,error}=await sb.from('liquidations').select('*,liquidation_operations(id,reconocida,monto_credito,monto_base,inicial,tipo_establecimiento)').eq('id',liquidationId).maybeSingle();
          if(error)throw error;
          if(!data || data.plataforma !== 'krediya')throw new Error('El lote de esta instrucción no está disponible.');
          batches.push(data);
        }
        await openDetail(liquidationId);
      }
      await loadTab('operations',operationId);
      $('operationControls').scrollIntoView({block:'start'});
    } catch(error) {
      $('krediyaManagementReport').textContent='No se pudo abrir la operación de la instrucción: '+error.message;
    }
  }

  async function renderKrediyaFlow(id) {
    const flow=$('krediyaFlow');flow.classList.toggle('hidden',selected.plataforma!=='krediya');
    if(selected.plataforma!=='krediya')return;
    if (selected.missingPagamosIds?.size && !selected.protectExistingOrders && !selected.frozen_at && !selected.approved_at) {
      flow.textContent='Completa PAGAMOS en Operaciones para calcular en el mismo lote.';
      return;
    }
    if(selected.originalBatch || selected.cutScope || selected.fileUnverified){
      flow.textContent=selected.originalBatch ? 'La revisión y la aprobación corresponden al archivo completo.' : 'Archivo por verificar.';
      return;
    }
    if(selected.frozen_at){flow.innerHTML='<strong>Liquidación aprobada</strong><p>Continúa con las órdenes en Pagos. El informe queda disponible para Gestión y Gerencia.</p>';return;}
    if(selected.estado==='revisada'){flow.innerHTML='<strong>Lista para aprobación de Gerencia</strong><p>El lote está liquidado y el informe generado. La aprobación es una sola para todo el lote.</p>';return;}
    if(selected.estado==='calculada'){flow.innerHTML='<strong>Pendiente de revisión administrativa</strong><p>Comprueba el cálculo y pulsa «Marcar como revisada». Después Gerencia podrá aprobar la liquidación, igual que en PayJoy y ALO. Calcular no autoriza pagos.</p>';return;}
    flow.textContent='Comprobando destinatarios del lote…';
    try {
      const [{data:ops,error:oe},{data:beneficiaries,error:be},{data:sites,error:se},{data:clients,error:ce}]=await Promise.all([
        sb.from('liquidation_operations').select('id,reconocida,tipo_establecimiento,origen_codigo,establishment_name').eq('liquidation_id',id),
        sb.from('liquidation_beneficiaries').select('id,tipo,origen_codigo,activo').eq('tipo','aliado').eq('activo',true),
        sb.from('aliados_sedes').select('origen_codigo,aliado_id'),
        sb.from('aliados').select('id,payment_beneficiary_id')
      ]);
      if(oe||be||se||ce)throw oe||be||se||ce;
      if(selected?.id!==id)return;
      const missing=Review.missingBeneficiaries(ops||[],beneficiaries||[],sites||[],clients||[]);
      krediyaMissingPayees=missing.length;updateActions();
      flow.innerHTML=missing.length?`<strong>Falta el titular de pago de ${missing.length} comercios</strong><p>Sus ventas y precios sí están registrados. Vincula quién recibe el pago para generar las órdenes; no debes confirmar PVP ni bonos.</p><details><summary>Ver comercios y completar destinatarios</summary>${missing.map(m=>`<div class="missing-payee"><span>${esc(m.name)} · ${m.count} operaciones</span><button class="btn secondary" data-payee="${esc(m.code)}">Vincular titular</button></div>`).join('')}</details>`:'<strong>Siguiente: liquidar el lote completo</strong><p>El cálculo guarda el informe. Después Maite debe marcar el lote como revisado para que Gerencia pueda aprobarlo. No ejecuta transferencias. Se validan iniciales, crédito y reglas antes de continuar.</p>';
      if (selected.missingPagamosIds?.size && !selected.protectExistingOrders && selected.liquidation_operations?.length === 1) {
        if (!missing.length) flow.querySelector('strong').textContent='Falta PAGAMOS';
        flow.querySelector('p').textContent='Completa PAGAMOS en Operaciones para calcular esta venta en el mismo lote.';
      }
      flow.querySelectorAll('[data-payee]').forEach(button=>button.onclick=()=>{
        location.href='aliados-tesoreria.html?vista=clientes&origen='+encodeURIComponent(button.dataset.payee);
      });
    }catch(error){flow.textContent='No se pudo comprobar a quién pagar: '+error.message;}
  }

  async function loadOperations(focusOperationId, isCurrent = () => true) {

    const { data, error } = await sb.from('liquidation_operations').select(operationFields()).eq('liquidation_id', selected.id).order('operation_at');
    if (!isCurrent()) return;
    if (error) throw error;
    const rows = (data || []).filter((row) => activeModel === 'all' || row.tipo_establecimiento === activeModel);
    await loadExecutiveNames(rows,isCurrent);
    if (!isCurrent()) return;
    const { data: rowIssues, error: rowIssueError } = await sb.from('liquidation_incidents').select('operation_id,tipo,descripcion,bloquea_aprobacion').eq('liquidation_id', selected.id).eq('estado','abierta');
    if (!isCurrent()) return;
    if (rowIssueError) throw rowIssueError;
    if (selected.plataforma === 'krediya') {
      const { data: contexts, error: contextError } = await sb.rpc('aliados_contextos_precios_krediya', { p_liquidation_id: selected.id });
      if (!isCurrent()) return;
      if (contextError) throw contextError;
      selected.automaticContexts=contexts || [];
      if (!selected.originalBatch) {
        const monthly = await readMonthlyProvision();
        if (!isCurrent()) return;
        const contextMap = new Map((contexts||[]).map(c=>[c.operation_id,c]));
        const value = provisionForFile([selected],new Map(data.map(row=>[row.id,row])),contextMap);
        selected.provisionMetrics = [['Provisión del lote',value],monthly];
      }
      renderMetrics();
      const {data:instructions,error:instructionsError}=await sb.from('krediya_instrucciones').select('operation_id').eq('liquidation_id',selected.id);
      if (!isCurrent()) return;
      if(instructionsError)throw instructionsError;
      renderKrediyaOperations(rows.map(row=>({...row,instruction_count:(instructions||[]).filter(i=>i.operation_id===row.id).length})), contexts || [], rowIssues || [], focusOperationId);
      return;
    }
    const policies = await sb.from('settlement_policy_versions').select('plataforma,tipo_establecimiento,porcentaje,estado,vigente_desde,vigente_hasta').eq('plataforma',selected.plataforma).eq('estado','aprobada');
    if (!isCurrent()) return;
    renderStandardOperations(rows.map(row=>({...row,
      configured_percentage:policies.error ? null : D.porcentajeConfigurado(row,policies.data || []),
      percentage_lookup_failed:Boolean(policies.error)
    })), rowIssues || []);
  }

  function operationFields() {
    return 'id,liquidation_id,plataforma,external_id,operation_at,establishment_name,origen_codigo,tipo_establecimiento,ejecutivo_id,cliente_documento,cliente_nombre,imei,referencia,modelo,monto_credito,monto_base,accesorios_cantidad,accesorios,inicial,reconocida,inicial_kora,diferencia_inicial,costo_equipo,pagamos,pago_neto_tienda,utilidad_tienda,utilidad_creditek_tienda,diferencia_justificacion,diferencia_revisada_at,valor_comercial,porcentaje_politica,pago_neto_beneficiario,bonos_aplicados,utilidad_creditek,liquidation_calculations(pagamos,pago_aliado,total_bonos,utilidad_creditek,policy_snapshot,explanation)';
  }

  async function loadExecutiveNames(rows, isCurrent) {
    const executiveIds = [...new Set(rows.filter(row => row.tipo_establecimiento === 'aliado').map(row => row.ejecutivo_id).filter(Boolean))];
    if (executiveIds.length) {
      const executives = await sb.from('ejecutivos').select('id,nombre').in('id', executiveIds);
      if (!isCurrent()) return;
      const names = new Map((executives.data || []).map(executive => [executive.id, executive.nombre]));
      rows.forEach(row => { row.executive_display_name = executives.error ? 'No se pudo consultar' : names.get(row.ejecutivo_id); });
    }
  }

  function executiveIdentity(row) {
    if (row.tipo_establecimiento !== 'aliado') return '';
    const name = row.ejecutivo_id ? row.executive_display_name || 'Ejecutivo no disponible' : 'Sin ejecutivo asignado';
    return `<p class="operation-executive">Ejecutivo responsable: ${esc(name)}</p>`;
  }

  function operationIdentity(row, saleDate) {
    const creditLabel = row.plataforma === 'payjoy' ? 'Identificador PayJoy (device)' : 'Identificador del crédito';
    return `<div class="operation-identity"><span>Comprador del celular: ${esc(row.cliente_nombre || 'No informado')}</span><span>Cédula del comprador: ${esc(row.cliente_documento || 'No informada')}</span><span>${creditLabel}: ${esc(row.external_id || 'No informado')}</span><span class="operation-imei">IMEI: ${esc(row.imei || 'No informado')}</span><span>Venta: ${esc(saleDate || 'No informada')}</span></div>`;
  }

  function renderStandardOperations(rows, rowIssues) {
    document.querySelector('#detail > .table-wrap')?.classList.add('operations-cards');
    $('detailHead').innerHTML = '';
    const pending = awaitingCalculation(selected);
    const metric = (label, value) => `<div><dt>${label}</dt><dd>${value == null ? `<span class="value-pending">${pending && !['Crédito financiado','Inicial','Inicial registrada en KORA','Diferencia de inicial'].includes(label) ? 'Pendiente de calcular' : 'No informado'}</span>` : `<strong class="operation-amount">${money(value)}</strong>`}</dd></div>`;
    $('detailBody').innerHTML = rows.map((row) => {
      const isOwn = row.tipo_establecimiento === 'propia';
      const missingCommerce = Commerce.missing(row);
      const future = String(row.operation_at || '').slice(0, 10) >= '2026-08-05';
      const difference = Number(row.diferencia_inicial || 0);
      const calculation = Array.isArray(row.liquidation_calculations) ? row.liquidation_calculations[0] : row.liquidation_calculations;
      const payField = isOwn && !future && operator.capacidad === 'aprobador' && !selected.frozen_at
        ? `<div class="actions"><input class="control" data-pagamos-input="${row.id}" inputmode="numeric" value="${Number(row.pagamos || 0)}" aria-label="Pagamos"><button class="btn secondary" data-save-pagamos="${row.id}">Guardar</button></div>`
        : (row.pagamos ?? calculation?.pagamos) == null ? '<span class="value-pending">Pendiente de calcular</span>' : money(row.pagamos ?? calculation?.pagamos);
      const isPayJoy = row.plataforma === 'payjoy' || selected.plataforma === 'payjoy';
      const sourceAmount = row.monto_credito ?? row.monto_base;
      const payjoyNet = sourceAmount == null || row.inicial == null ? null : Number(sourceAmount) - Number(row.inicial);
      const commercial = row.valor_comercial ?? calculation?.explanation?.valor_comercial ?? calculation?.explanation?.base_liquidable;
      const appliedPercent = row.porcentaje_politica ?? calculation?.policy_snapshot?.porcentaje;
      const percent = appliedPercent ?? row.configured_percentage;
      const percentLabel = appliedPercent == null ? 'Porcentaje configurado' : 'Porcentaje aplicado';
      const percentText = percent == null ? row.percentage_lookup_failed ? 'No se pudo consultar' : missingCommerce ? 'Por definir: propia o aliado' : 'Sin regla vigente' : `${Number((Number(percent) * 100).toFixed(4))} %`;
      const net = row.pago_neto_beneficiario ?? row.pago_neto_tienda ?? calculation?.pago_aliado;
      const bonuses = row.bonos_aplicados ?? calculation?.total_bonos;
      const commissionPending = !isOwn && (!row.ejecutivo_id || rowIssues.some(i=>i.operation_id===row.id && i.tipo==='aliado_sin_ejecutivo'));
      const utility = commissionPending ? null : row.utilidad_creditek ?? (isOwn ? row.utilidad_creditek_tienda : null) ?? calculation?.utilidad_creditek;
      const actualIssues = (rowIssues || []).filter((i) => i.operation_id === row.id);
      const hasIssue = actualIssues.length || !row.reconocida || (isOwn && difference);
      const issueLabel = actualIssues.length ? [...new Set(actualIssues.map((i) => ['krediya_regla_precio_ausente','krediya_precio_venta_diferente','krediya_pagamos_diferente'].includes(i.tipo) ? 'Revisar diferencia de precios' : i.tipo === 'krediya_bono_sin_configurar' ? 'Revisar vigencia de bonos' : i.descripcion || i.tipo))].join(' · ') : !row.reconocida ? 'Operación no reconocida' : isOwn && difference ? 'Diferencia por revisar' : 'Sin novedades';
      const inventoryOnly = actualIssues.length > 0 && actualIssues.every((i) => i.tipo === 'imei_no_resuelto') && row.reconocida && !difference;
      const issues = hasIssue ? `<aside class="operation-notice ${inventoryOnly ? 'operation-notice-info' : ''}" aria-label="Novedad de la operación"><div><strong>${inventoryOnly ? 'Equipo pendiente de registro en inventario' : 'Novedad por revisar'}</strong><p class="issue-summary">${inventoryOnly ? 'KORA no encontró este IMEI en el inventario de la tienda. Revisa su registro; este aviso no bloquea el pago.' : esc(issueLabel)}</p></div><button class="btn secondary" data-manage-issue="${row.id}">${inventoryOnly ? 'Revisar inventario' : 'Ver novedad'}</button></aside>` : '<p class="operation-clear">Sin novedades en esta operación</p>';
      return `<tr><td><article class="krediya-operation standard-operation" aria-label="${esc(row.establishment_name || 'Comercio no informado')}">
        <header class="operation-heading"><div><h3>${esc(row.establishment_name || 'Comercio no informado')}</h3><p>${esc(row.referencia || row.modelo || 'Referencia no informada')} · ${missingCommerce ? 'Comercio pendiente de vincular' : isOwn ? 'Tienda propia' : 'Aliado'}</p></div><span class="operation-status">Liquidación: ${state(selected.estado)}</span></header>
        ${executiveIdentity(row)}
        ${operationIdentity(row, String(row.operation_at || '').slice(0, 10))}
        <dl class="operation-values">${metric(isPayJoy ? 'Importe del archivo PayJoy' : 'Crédito financiado', sourceAmount)}${metric('Inicial', row.inicial)}${isPayJoy ? metric('Neto esperado de PayJoy', payjoyNet) : metric('Valor comercial', commercial)}<div><dt>${percentLabel}</dt><dd><strong class="${percent == null ? 'value-pending' : 'operation-amount'}">${percentText}</strong></dd></div><div><dt>Pagamos</dt><dd class="operation-amount">${payField}</dd></div>${metric('Pago neto', net)}${metric('Bonos', bonuses)}${metric('Utilidad', utility)}</dl>
        ${commissionPending ? '<p class="value-pending">Bonos conocidos mostrados; falta el bono del ejecutivo. Utilidad final pendiente de esa asignación en Tesorería.</p>' : ''}
        ${isOwn ? `<details class="operation-reconciliation"><summary>Conciliación de la inicial</summary><dl class="operation-values">${metric('Inicial registrada en KORA', row.inicial_kora)}${metric('Diferencia de inicial', row.diferencia_inicial)}</dl></details>` : ''}
        ${missingCommerce && awaitingCalculation(selected) ? `<aside class="operation-notice"><div><strong>Falta vincular el comercio</strong><p>Vincula una tienda existente o registra el nuevo local antes de completar su cuenta.</p></div><button class="btn secondary" data-commerce="${row.id}">Vincular comercio</button></aside>` : issues}
      </article></td></tr>`;
    }).join('') || '<tr><td>Sin operaciones.</td></tr>';
    document.querySelectorAll('[data-save-pagamos]').forEach((button) => { button.onclick = () => savePagamos(button.dataset.savePagamos); });
    document.querySelectorAll('[data-manage-issue]').forEach((button) => { button.onclick = () => loadTab('incidents', button.dataset.manageIssue); });
    document.querySelectorAll('[data-commerce]').forEach(button=>{button.onclick=()=>comercios.open(button.dataset.commerce);});
  }

  function renderKrediyaOperations(rows, contexts, incidents, focusOperationId) {
    const contextById = new Map(contexts.map((c) => [c.operation_id, c]));
    const {metric} = krediyaAmounts();
    document.querySelector('#detail > .table-wrap')?.classList.add('operations-cards');
    $('detailHead').innerHTML = '';
    const view=selected.krediyaOperationsView ||= {page:0,search:'',store:'',priceFilter:'',focusOperationId:null};
    if (focusOperationId) { view.focusOperationId=focusOperationId; view.page=0; view.search=''; view.store=''; view.priceFilter=''; }
    let {page,search,store,priceFilter}=view;
    focusOperationId=focusOperationId || view.focusOperationId;
    const stores=[...new Map(rows.map(r=>[r.origen_codigo,r.establishment_name])).entries()].sort((a,b)=>a[1].localeCompare(b[1],'es'));
    $('operationControls').classList.remove('hidden');$('operationPaging').classList.remove('hidden');
    function render() {
    const filtered=Review.filterOperations(rows,{search,store}).filter(r=>!focusOperationId||r.id===focusOperationId).filter(r=>{const c=contextById.get(r.id)||{};return !priceFilter||(priceFilter==='missing'?(c.correccion_venta?.ambito==='venta_v1'?(c.pvp_aplicado==null||c.pagamos_aplicado==null):(c.pvp_guardado==null||c.pagamos_guardado==null)):c.correccion_venta?.ambito!=='venta_v1'&&c.diferencia_pvp!=null&&Number.isFinite(Number(c.diferencia_pvp))&&Number(c.diferencia_pvp)!==0);}),pages=1;page=Math.min(page,pages-1);
    Object.assign(view,{page,search,store,priceFilter,focusOperationId});
    $('operationControls').innerHTML=`<label>Buscar referencia, cliente o IMEI<input class="control" id="operationSearch" value="${esc(search)}"></label><label>Tienda<select class="control" id="operationStore"><option value="">Todas las tiendas del lote</option>${stores.map(([code,name])=>`<option value="${esc(code)}" ${store===code?'selected':''}>${esc(name)}</option>`).join('')}</select></label><span>${filtered.length} de ${rows.length} operaciones${focusOperationId?' · Operación vinculada a la consulta':''}</span>${focusOperationId?'<button class="btn secondary" id="allOperations">Ver todo el lote</button>':''}`;
    $('operationControls').innerHTML+=`<label>Precios<select class="control" id="operationPriceFilter"><option value="">Todos</option><option value="missing">Falta PVP o PAGAMOS</option><option value="difference">Diferencia con PVP KORA</option></select></label>`;
    $('operationPriceFilter').value=priceFilter;$('operationPriceFilter').onchange=e=>{priceFilter=e.target.value;page=0;render();};
    if(focusOperationId)$('allOperations').onclick=()=>{
      const panel = $('groupDetail');
      if (selected.originalBatch && panel.dataset.fileRoot === selected.originalBatch && !panel.classList.contains('hidden')) {
        const origin = [...panel.querySelectorAll('[data-file-operation]')].find(btn => btn.dataset.fileOperation === focusOperationId && btn.dataset.fileBatch === selected.id);
        $('detail').classList.add('hidden');
        activeTabRequest = null;
        selected = null;
        const target = origin && !origin.disabled ? origin : panel;
        target.scrollIntoView({behavior:'instant',block:'center'});
        target.focus({preventScroll:true});
        return;
      }
      focusOperationId=null;page=0;render();
    };
    $('operationSearch').oninput=e=>{search=e.target.value;page=0;render();$('operationSearch').focus();$('operationSearch').setSelectionRange(search.length,search.length);};
    $('operationStore').onchange=e=>{store=e.target.value;page=0;render();};
    $('detailBody').innerHTML = filtered
      .map(row => krediyaOperationCard(row, contextById.get(row.id) || {}, incidents, selected))
      .join('') || '<tr><td>Sin operaciones.</td></tr>';
    document.querySelectorAll('[data-edit-operation-price]').forEach((button) => { button.onclick = () => openPriceEditor(button.dataset.editOperationPrice, { operationOnly: true }); });
    document.querySelectorAll('[data-operation-instructions]').forEach(button=>button.onclick=()=>loadTab('management',button.dataset.operationInstructions));
    document.querySelectorAll('[data-manage-issue]').forEach((button) => { button.onclick = () => {
      const row=rows.find(r=>r.id===button.dataset.manageIssue);
      const calc=Array.isArray(row.liquidation_calculations)?row.liquidation_calculations[0]:row.liquidation_calculations;
      const context=calc?.policy_snapshot?.motor==='krediya_v2'?calc.policy_snapshot:contextById.get(row.id)||{};
      const modal=Review.dialog('Novedad de la operación',`<h3>${esc(row.referencia||row.modelo)}</h3><p>${esc(row.establishment_name)} · IMEI ${esc(row.imei)}</p><dl class="compact-price-values">${metric('PVP configurado',context.pvp_guardado)}${metric('PVP Krediya',context.pvp_recibido)}${metric('Diferencia PVP',context.diferencia_pvp)}${metric('PAGAMOS pactado',calc?calc.pagamos:context.pagamos_guardado)}</dl><p>${row.reconocida?'Las diferencias de PVP van al informe de Gestión y Gerencia. No necesitas aceptarlas para liquidar.':'Esta operación está excluida del cálculo y del pago.'}</p>${incidents.filter(i=>i.operation_id===row.id&&!KREDIYA_FOLLOWUP_TYPES.has(i.tipo)).map(i=>`<p>${esc(i.descripcion)}</p>`).join('')}<div class="operation-actions"><button class="btn primary" data-report>Ver en el informe</button>${operator.capacidad==='aprobador'&&row.reconocida?'<button class="btn secondary" data-instruction>Dar instrucción a Gestión</button>':''}</div>`);
      modal.querySelector('[data-report]').onclick=()=>{modal.close();loadTab('differences',row.id);};
      if(operator.capacidad==='aprobador'&&row.reconocida)modal.querySelector('[data-instruction]').onclick=()=>{modal.close();gestionKrediya.open(row.id);};
    }; });
    $('operationPaging').innerHTML=`<button class="btn secondary" id="operationsPrevious" ${page===0?'disabled':''}>Anterior</button><span>Página ${page+1} de ${pages} · ${filtered.length} operaciones</span><button class="btn secondary" id="operationsNext" ${page+1>=pages?'disabled':''}>Siguiente</button>`;
    for(const [id,delta] of [['operationsPrevious',-1],['operationsNext',1]])$(id).onclick=()=>{page+=delta;render();$('operationControls').scrollIntoView({block:'start'});};
    }
    render();
  }

  function krediyaOperationCard(row, live, incidents, batch, file = null) {
    const {amount,metric} = krediyaAmounts();
    const saved = Array.isArray(row.liquidation_calculations) ? row.liquidation_calculations[0] : row.liquidation_calculations;
    const frozen = Boolean(batch.frozen_at || batch.approved_at || ['aprobada','programada','pagada','conciliada','cerrada','anulada'].includes(batch.estado));
    const recorded = frozen || batch.protectExistingOrders || ['calculada','revisada'].includes(batch.estado);
    // Las órdenes emitidas y el histórico se leen del cálculo que las originó.
    if (recorded && (saved || frozen || batch.protectExistingOrders)) live = saved?.policy_snapshot || {};
    const automatic = !recorded ? live.automatica : null;
    let calc = automatic ? (automatic.disponible ? {pagamos:automatic.pagamos,pago_aliado:automatic.giro,total_bonos:automatic.bonos,utilidad_creditek:automatic.utilidad_neta,explanation:{valor_comercial:automatic.pvp},policy_snapshot:{...live,motor:'krediya_v2',...automatic}} : null) : saved;
    const currentCorrection = !recorded && live.correccion_venta?.ambito === 'venta_v1' ? live.correccion_venta : null;
    const appliedMismatch = Boolean(currentCorrection && (Number(live.pvp_aplicado) !== Number(currentCorrection.precio_venta) || Number(live.pagamos_aplicado) !== Number(currentCorrection.pagamos)));
    const automaticMismatch = Boolean(currentCorrection && automatic?.disponible && (Number(automatic.pvp) !== Number(currentCorrection.precio_venta) || Number(automatic.pagamos) !== Number(currentCorrection.pagamos)));
    const staleCalculation = Boolean(currentCorrection && (appliedMismatch || automaticMismatch || (calc && !automatic &&
      (calc.policy_snapshot?.correccion_venta?.fecha !== currentCorrection.fecha ||
       Number(calc.explanation?.valor_comercial ?? calc.explanation?.base_liquidable ?? row.valor_comercial) !== Number(currentCorrection.precio_venta) || Number(calc.pagamos) !== Number(currentCorrection.pagamos)))));
    if (staleCalculation) calc = null;
    const c = currentCorrection ? live : calc?.policy_snapshot?.motor === 'krediya_v2' ? calc.policy_snapshot : live;
    // Frozen calculations remain authoritative. An older calculation never stands in for a new correction.
    const calculated = Boolean(calc);
    const pendingExecutive=!automatic && calculated && !frozen && row.tipo_establecimiento==='aliado' && (c.bono_ejecutivo_pendiente || calc?.policy_snapshot?.bono_ejecutivo_pendiente || !row.ejecutivo_id);
    const pvp = currentCorrection ? currentCorrection.precio_venta : calculated ? (calc.policy_snapshot?.pvp_liquidado ?? calc.explanation?.valor_comercial ?? calc.explanation?.base_liquidable ?? row.valor_comercial) : c.pvp_aplicado ?? c.pvp_recibido ?? row.valor_comercial;
    const paid = currentCorrection ? currentCorrection.pagamos : calculated ? calc.pagamos
      : batch.missingPagamosIds?.has(row.id) ? null : c.pagamos_aplicado ?? c.pagamos_guardado;
    const net = calculated ? calc.pago_aliado : paid == null || row.inicial == null || !row.reconocida || recorded ? null : Number(paid) - Number(row.inicial);
    const openIssues = incidents.filter((i) => i.operation_id === row.id);
    const priceIssue = openIssues.some((i) => ['krediya_regla_precio_ausente','krediya_precio_venta_diferente','krediya_pagamos_diferente'].includes(i.tipo));
    const correction = ((!batch.frozen_at && !batch.approved_at) || calc?.policy_snapshot?.motor === 'krediya_v2') && c.correccion_venta?.ambito === 'venta_v1' ? c.correccion_venta : null;
    const delta = c.diferencia_pvp;
    const hasPriceDifference = delta != null && Number.isFinite(Number(delta)) && Number(delta) !== 0;
    const differenceTone = !correction && row.reconocida && pvp != null && c.pvp_guardado != null && hasPriceDifference ? (Number(delta) < 0 ? 'lower' : 'higher') : '';
    const differenceNotice = differenceTone ? `<div class="pvp-difference-notice"><strong>Revisar diferencia PVP: ${esc(money(delta))}</strong><span>PVP de Krediya ${differenceTone === 'lower' ? 'menor' : 'mayor'} que PVP KORA. Seguimiento, no bloquea. Se respeta PAGAMOS.</span></div>` : '';
    const missingData = row.reconocida && (pendingExecutive || (!correction && c.pvp_guardado == null) || paid == null || pvp == null || (!calculated && automatic?.disponible === false));
    const blockingIssue = row.reconocida && openIssues.find((issue) => issue.bloquea_aprobacion === true && !['krediya_precio_venta_diferente','krediya_pagamos_diferente'].includes(issue.tipo));
    const needsAttention = missingData || blockingIssue;
    const note = !row.reconocida ? 'Excluida del cálculo. Consulta su novedad.'
      : staleCalculation ? 'Pendiente de recalcular el lote. El giro mostrado es estimado.'
      : correction ? 'Esta venta usa los importes de su corrección individual.'
      : batch.missingPagamosIds?.has(row.id) && pvp > 0 ? 'Falta completar PAGAMOS de esta venta.'
      : paid == null || c.pvp_guardado == null ? 'Falta completar PVP o PAGAMOS de esta referencia.'
      : pvp == null ? 'Falta PVP recibido de Krediya para calcular.'
      : hasPriceDifference ? `Diferencia PVP: ${money(delta)} · Seguimiento, no bloquea. Se respeta PAGAMOS.`
      : automatic?.disponible ? 'Utilidad automática. Se respeta PAGAMOS, incluso si hay pérdida.' : calculated ? 'Valores calculados de esta operación.' : automatic?.motivo || 'No se pudo obtener el desglose automático.';
    const priceAction = !frozen && !batch.protectExistingOrders && row.reconocida && !file?.readOnly
      ? `<button class="btn secondary" ${file ? 'data-file-price' : 'data-edit-operation-price'}="${esc(row.id)}">${!correction&&(c.pvp_guardado==null||c.pagamos_guardado==null)?'Crear datos · PVP y PAGAMOS':'Editar PVP y PAGAMOS'}</button>`
      : !file && openIssues.length ? `<button class="btn secondary" data-manage-issue="${row.id}">Ver novedad</button>` : '';
    const attentionNotice = needsAttention ? `<div class="krediya-attention-notice" role="status"><strong>${missingData ? 'Faltan datos para liquidar' : 'Error por revisar'}</strong><span>${esc(pendingExecutive ? 'Falta el bono del ejecutivo para obtener la utilidad final.' : missingData ? note : blockingIssue.descripcion || 'Esta operación tiene una novedad que requiere revisión.')}</span></div>` : '';
    return `<tr><td><article class="krediya-operation compact-krediya" data-pvp-difference="${differenceTone}" data-price-missing="${paid == null || pvp == null || (!correction && c.pvp_guardado == null)}" data-krediya-attention="${needsAttention ? 'true' : 'false'}" aria-label="${esc(row.referencia || row.modelo || 'Referencia no informada')}">
      <header class="operation-heading"><div><h3>${esc(row.referencia || row.modelo || 'Referencia no informada')}</h3><p>${esc(row.establishment_name)} · ${row.tipo_establecimiento === 'propia' ? 'Tienda propia' : 'Aliado'}</p></div><span class="operation-status">${file ? `<span data-file-status>${esc(file.status)}</span> · ` : ''}${!row.reconocida ? 'Excluida' : staleCalculation ? 'Pendiente de recalcular el lote' : automatic?.disponible ? 'Utilidad automática' : calculated ? 'Calculada' : 'Datos incompletos'}</span></header>
      ${executiveIdentity(row)}
      ${operationIdentity(row, c.fecha || String(row.operation_at || '').slice(0,10))}
      <dl class="operation-values">${metric(correction?'PVP corregido para esta venta':calculated?'PVP liquidado':'PVP Krediya',pvp)}${correction ? '' : metric('PVP KORA',c.pvp_guardado)}${metric('PAGAMOS pactado',paid, file && batch.missingPagamosIds?.has(row.id) ? 'Falta PAGAMOS' : undefined)}${metric(calculated?'Giro al beneficiario':'Giro estimado · PAGAMOS menos inicial',net, file && paid == null ? 'Pendiente' : undefined)}${metric('Utilidad después de bonos, gasto financiero y provisión',calculated&&!pendingExecutive?calc.utilidad_creditek:null,!row.reconocida?'No aplica: excluida':staleCalculation?'Pendiente de recalcular el lote':automatic?.motivo || (pendingExecutive?'Falta bono del ejecutivo':paid==null?'Falta PAGAMOS':'Datos incompletos'))}</dl>
      <footer class="operation-footer">${correction ? `<p class="operation-clear" role="status">Corrección guardada: PVP ${correction.precio_venta == null ? 'No registrado' : esc(money(correction.precio_venta))} · PAGAMOS ${correction.pagamos == null ? 'No registrado' : esc(money(correction.pagamos))}${correction.motivo && correction.motivo !== 'Corrección individual de PVP y PAGAMOS' ? '. ' + esc(correction.motivo) : ''}.</p>` : ''}${attentionNotice}${differenceNotice || (needsAttention || correction ? '' : `<p>${esc(note)}</p>`)}<div class="operation-actions">${priceAction}${file ? `<button type="button" class="btn secondary" data-file-batch="${esc(batch.id)}" data-file-operation="${esc(row.id)}">Ver detalle</button>` : ''}${row.instruction_count?`<button class="btn secondary" data-operation-instructions="${esc(row.id)}">Ver instrucciones (${row.instruction_count})</button>`:''}</div></footer>
      ${pendingExecutive?'<p class="value-pending">Principal calculado; faltan el bono del ejecutivo y la utilidad final. Completar en Tesorería.</p>':''}
      <details class="operation-details"><summary>Ver cliente y desglose</summary>
      <dl class="operation-values">${metric(calculated ? 'PVP liquidado' : 'PVP recibido para liquidar', pvp)}${metric('PVP configurado de referencia', c.pvp_guardado)}${metric('PVP recibido de Krediya', c.pvp_recibido, 'No informado')}${metric('Pagamos antes de inicial', paid)}${metric('Inicial', row.inicial, 'No informada')}${metric(calculated ? 'Pago neto liquidado' : 'Pagamos − inicial · estimado', net, row.reconocida ? 'Pendiente de tarifa' : 'No aplica: operación excluida')}${metric('Crédito financiado', row.monto_credito ?? row.monto_base, 'No informado')}</dl>
      <div class="operation-totals"><span>Bonos ${pendingExecutive ? 'conocidos' : calculated ? 'liquidados' : 'operativos configurados'}: ${amount(calculated ? calc.total_bonos : c.bonos, 'No aplica')}</span>${calculated ? `<span>Gasto financiero: ${amount(calc.policy_snapshot?.gasto_financiero, 'No disponible')}</span><span>Provisión: ${amount(pendingExecutive ? null : calc.policy_snapshot?.provision, pendingExecutive ? 'Pendiente de bono' : 'No disponible')}</span>` : '<span>Los bonos del ejecutivo se suman al calcular.</span>'}<span>Utilidad: ${amount(calculated && !pendingExecutive ? calc.utilidad_creditek : null, pendingExecutive ? 'Pendiente de bono' : staleCalculation ? 'Pendiente de recalcular el lote' : 'Pendiente de calcular')}</span></div>
      <p>${priceIssue ? 'La diferencia queda en el informe consolidado de 7 días. ' : ''}${!calculated && paid != null && row.reconocida ? 'El giro es estimado; no es un pago autorizado.' : ''}</p></details>
    </article></td></tr>`;
  }

  function krediyaAmounts() {
    const amount = (value, missing = 'Sin tarifa vinculada') => value == null ? `<span class="value-pending">${esc(missing)}</span>` : `<strong class="operation-amount">${money(value)}</strong>`;
    const metric = (label, value, missing) => `<div><dt>${label}</dt><dd>${amount(value, missing)}</dd></div>`;
    return {amount,metric};
  }

  async function reviewReversal(operationId) {
    const lotId=selected.id;
    const modal=Review.dialog('Revisar anulación', '<p data-status>Buscando la venta original en todos los cortes…</p><div data-preview></div>');
    try {
      const {data:p,error}=await sb.rpc('aliados_previsualizar_reversion',{p_cancelacion:operationId});
      if(error)throw error;
      modal.querySelector('[data-status]').textContent='Comprueba el crédito y los importes originales antes de confirmar.';
      const c=p.calculo;
      modal.querySelector('[data-preview]').innerHTML=`<p><strong>Crédito ${esc(p.credito)}</strong> · ${esc(p.comercio)} · IMEI ${esc(p.imei)}</p><p>Venta original: ${esc(String(p.fecha_original||'').slice(0,10))}</p>${c?`<dl class="compact-price-values">${[['Pago al aliado',c.pago_aliado],['Bonos',c.total_bonos],['Utilidad a reversar',c.utilidad_creditek],['Provisión a reversar',c.policy_snapshot?.provision]].map(([label,value])=>`<div><dt>${label}</dt><dd>${value==null?'No disponible':money(value)}</dd></div>`).join('')}</dl>${(p.pagos||[]).map(x=>`<p>${esc(x.beneficiario)}: ${money(x.importe)} · ${['pagado','conciliado'].includes(x.estado)?'Por recuperar mediante cruce o cobro':'Obligación pendiente por cancelar'}</p>`).join('')}<p>Se conservarán los comprobantes. No se ejecutará ningún pago ni se marcará dinero como recuperado en el banco.</p>`:'<p>Si entrada y anulación pertenecen al mismo lote y todavía no tienen cálculo ni pagos, quedarán en cero conservando ambas filas.</p>'}${!c||operator.capacidad==='aprobador'?'<button class="btn primary" data-confirm>Confirmar anulación y sus ajustes</button>':'<p>Gerencia debe confirmar los ajustes de una liquidación aprobada.</p>'}`;
      const confirm=modal.querySelector('[data-confirm]');
      if(confirm)confirm.onclick=async()=>{
        confirm.disabled=true;
        try{
          const result=await sb.rpc('aliados_confirmar_reversion',{p_cancelacion:operationId});
          if(result.error)throw result.error;
          modal.close();await loadBatches();await openDetail(lotId);await loadTab('incidents');
        }catch(e){modal.querySelector('[data-status]').textContent=e.message;confirm.disabled=false;}
      };
    }catch(e){modal.querySelector('[data-status]').textContent=e.message;}
  }

  async function loadIncidents(focusOperationId, isCurrent = () => true) {
    const { data, error } = await sb.from('liquidation_incidents').select('*,liquidation_operations(establishment_name,imei,referencia,modelo,origen_codigo)').eq('liquidation_id', selected.id).order('created_at');
    if (!isCurrent()) return;
    if (error) throw error;
    const unresolved = awaitingCalculation(selected) ? selected.liquidation_operations || [] : [];
    const pending = Commerce.pending(data || [],unresolved);
    const history = (data || []).filter((item) => item.estado !== 'abierta' && !(Commerce.types.has(item.tipo) && unresolved.some(o=>o.id===item.operation_id&&Commerce.missing(o))));
    let priceContexts=[];
    if(selected.plataforma==='krediya') {
      const result=await sb.rpc('aliados_contextos_precios_krediya',{p_liquidation_id:selected.id});
      if (!isCurrent()) return;
      if(result.error)throw result.error;priceContexts=result.data||[];
    }
    let showHistory = false, page = 0;
    const pageSize = 8;
    const render = () => {
      const source = showHistory ? history : pending;
      const visible = focusOperationId ? source.filter((item) => item.operation_id === focusOperationId) : source;
      const pages = Math.max(1, Math.ceil(visible.length / pageSize));
      page = Math.min(page, pages - 1);
      $('detailHead').innerHTML = '';
      $('detailBody').innerHTML = `<tr><td><div class="incident-toolbar"><button class="btn secondary" id="pendingIssues">Pendientes (${pending.length})</button><button class="btn secondary" id="historyIssues">Consultar historial (${history.length})</button>${focusOperationId ? '<button class="btn secondary" id="allIssues">Ver todo el lote</button>' : ''}<strong>${showHistory ? 'Historial: no requiere gestión' : 'Pendientes de resolver'}</strong></div>${visible.slice(page * pageSize, (page + 1) * pageSize).map((item) => {
        const bonus = item.tipo === 'krediya_bono_sin_configurar';
        const price = ['krediya_regla_precio_ausente','krediya_precio_venta_diferente','krediya_pagamos_diferente'].includes(item.tipo);
        const paymentFollowup = ['krediya_pago_pendiente','krediya_estado_por_validar','krediya_credito_ya_registrado','krediya_anulacion_por_conciliar'].includes(item.tipo);
        const title = paymentFollowup ? ({krediya_pago_pendiente:'Pendiente de pago por Krediya',krediya_estado_por_validar:'Estado del crédito por validar',krediya_credito_ya_registrado:'Crédito ya registrado',krediya_anulacion_por_conciliar:'Posible anulación: revisar la operación original'})[item.tipo] : bonus ? 'Validación de bonos Krediya' : price ? 'Diferencia de PVP' : UX.traducirEstado(item.tipo);
        const c=priceContexts.find(c=>c.operation_id===item.operation_id);
        const explanation = bonus ? (item.estado === 'abierta' ? 'No se encontró una regla de bonos aplicable. Configuración esperada: gestión Maythe $5.000 y operación Oscar $15.000. Requiere corregir la configuración, no confirmar el bono de cada venta.' : 'Gestión Maythe $5.000 y operación Oscar $15.000. Configuración corregida; no requiere ninguna acción.') : item.descripcion;
        const administrative = CreditekTesoreriaPreparacion.incidentAction(item);
        const followupOnly = !administrative && selected.plataforma === 'krediya' && (!item.bloquea_aprobacion || KREDIYA_FOLLOWUP_TYPES.has(item.tipo));
        const editable = item.estado === 'abierta' && !selected.frozen_at && !(price && selected.protectExistingOrders) && PENDING_STATES.includes(selected.estado);
        const missingPrice = item.estado === 'abierta' && item.tipo === 'krediya_regla_precio_ausente' && c && Object.hasOwn(c,'pagamos_aplicado') && !(Number(c.pagamos_aplicado)>0);
        const action = editable && missingPrice ? '<button class="btn secondary" data-price-task="'+esc(item.operation_id)+'">Completar PAGAMOS</button>' : editable && administrative?.href ? `<a class="btn secondary" href="${esc(administrative.href)}">${esc(administrative.label)}</a>` : editable && !bonus && !followupOnly ? `<button class="btn secondary" data-resolve="${item.id}" data-operation="${item.operation_id || ''}" data-incident-type="${esc(item.tipo)}">${administrative?.label || (Commerce.types.has(item.tipo) ? 'Vincular comercio' : price ? 'Revisar precios' : 'Revisar y justificar')}</button>` : '';
        const priceDetails=price&&c&&item.estado==='abierta'?`<dl class="compact-price-values">${[['PVP configurado',c.pvp_guardado],['PVP Krediya',c.pvp_recibido],['Diferencia PVP',c.diferencia_pvp],['PAGAMOS pactado',c.pagamos_guardado]].map(([label,value])=>`<div><dt>${label}</dt><dd>${value==null?'No disponible':money(value)}</dd></div>`).join('')}</dl><p>${missingPrice?'Falta completar PAGAMOS de esta venta.':'Se conserva PAGAMOS. Esta diferencia se gestiona en el informe, sin aceptación individual.'}</p>`:`<p>${esc(explanation)}</p>`;
        return `<article class="incident-card"><div><strong>${esc(title)}</strong> · ${paymentFollowup ? '<span class="badge">Sin nuevo pago · el resto del lote continúa</span>' : missingPrice ? '<span class="badge">PAGAMOS pendiente · Sin giro</span>' : followupOnly ? '<span class="badge">Informe de 7 días · no bloquea pago</span>' : state(item.estado)}<p><strong>${esc(item.liquidation_operations?.referencia || item.liquidation_operations?.modelo || '')}</strong></p><p>${esc(item.liquidation_operations?.establishment_name || 'General')} · IMEI ${esc(item.liquidation_operations?.imei || '—')}</p>${priceDetails}${item.resolution ? `<p>Resolución: ${esc(item.resolution)}</p>` : ''}</div>${item.tipo==='krediya_anulacion_por_conciliar'&&item.estado==='abierta'?`<button class="btn secondary" data-reversal="${esc(item.operation_id)}">Revisar anulación</button>`:paymentFollowup ? '' : action}${price?`<button class="btn secondary" data-issue-report="${esc(item.operation_id||'')}">Ver informe</button>`:''}</article>`;
      }).join('') || '<p>No hay novedades en esta vista.</p>'}<div class="incident-toolbar"><button class="btn secondary" id="previousIssues" ${page === 0 ? 'disabled' : ''}>Anterior</button><span>Página ${page + 1} de ${pages} · ${visible.length} novedades</span><button class="btn secondary" id="nextIssues" ${page + 1 >= pages ? 'disabled' : ''}>Siguiente</button></div></td></tr>`;
      $('pendingIssues').onclick = () => { showHistory = false; page = 0; render(); };
      $('historyIssues').onclick = () => { showHistory = true; page = 0; render(); };
      if ($('allIssues')) $('allIssues').onclick = () => { focusOperationId = null; page = 0; render(); };
      $('previousIssues').onclick = () => { page--; render(); };
      $('nextIssues').onclick = () => { page++; render(); };
      document.querySelectorAll('[data-resolve]').forEach((button) => { button.onclick = () => resolveIncident(button.dataset.resolve, button.dataset.operation, button.dataset.incidentType); });
      document.querySelectorAll('[data-price-task]').forEach(button=>button.onclick=()=>openPriceEditor(button.dataset.priceTask,{operationOnly:true}));
      document.querySelectorAll('[data-issue-report]').forEach(button=>button.onclick=()=>loadTab('differences',button.dataset.issueReport||null));
      document.querySelectorAll('[data-reversal]').forEach(button=>button.onclick=()=>reviewReversal(button.dataset.reversal));
      document.querySelector('.incident-toolbar')?.scrollIntoView({ block: 'start', behavior: 'instant' });
    };
    render();
  }

  async function loadPayments(isCurrent = () => true) {
    const { data, error } = await sb.from('payment_orders').select('id,valor,estado,fecha_programada,fecha_pagada,soporte_path,liquidation_beneficiaries(nombre,tipo,origen_codigo),beneficiary_bank_accounts(numero_cuenta),payment_items(concepto)').eq('liquidation_id', selected.id);
    if (!isCurrent()) return;
    if (error) throw error;
    $('detailHead').innerHTML = '';
    $('detailBody').innerHTML = (data || []).map((payment) => {
      const beneficiary = payment.liquidation_beneficiaries || {};
      const action = (selected.frozen_at && selected.estado === 'aprobada') || payment.estado === 'programado' || payment.estado === 'pagado'
          ? '<a class="btn secondary" href="aliados-tesoreria.html">Continuar en Tesorería</a>'
          : !selected.frozen_at ? 'Primero: revisión de Maite y aprobación de Gerencia' : '—';
      const concepts = [...new Set((payment.payment_items || []).map((item) => UX.traducirEstado(item.concepto)))];
      return `<tr><td><article class="grouped-summary payment-summary">
        <header class="grouped-heading"><div><h3>${esc(beneficiary.nombre || 'Sin nombre')}</h3><p>${esc(UX.traducirEstado(beneficiary.tipo || 'otro'))}${beneficiary.origen_codigo ? ` · ${esc(beneficiary.origen_codigo)}` : ''}</p></div>${state(payment.estado)}</header>
        <dl class="grouped-values"><div><dt>Valor a pagar</dt><dd>${money(payment.valor)}</dd></div><div><dt>Cuenta destino</dt><dd>${esc(payment.beneficiary_bank_accounts?.numero_cuenta ? UX.cuentaTerminadaEn(payment.beneficiary_bank_accounts.numero_cuenta) : 'Pendiente de registrar')}</dd></div><div><dt>Concepto</dt><dd>${esc(concepts.join(' · ') || 'Liquidación')}</dd></div><div><dt>Fecha programada</dt><dd>${payment.fecha_programada ? UX.fechaCorta(payment.fecha_programada) : 'Sin programar'}</dd></div><div><dt>Fecha de pago</dt><dd>${payment.fecha_pagada ? UX.fechaCorta(payment.fecha_pagada) : 'Sin pago registrado'}</dd></div><div><dt>Soporte</dt><dd>${payment.soporte_path ? 'Adjunto' : 'Pendiente de adjuntar'}</dd></div></dl>
        <footer class="grouped-footer">${action}</footer></article></td></tr>`;
    }).join('') || '<tr><td>Sin pagos.</td></tr>';
    document.querySelectorAll('[data-payment]').forEach((button) => { button.onclick = () => changePayment(button.dataset.payment, button.dataset.next); });
  }

  async function loadAudit(isCurrent = () => true) {
    const { data, error } = await sb.from('audit_log').select('accion,usuario,created_at,detalle').eq('tabla', 'liquidations').eq('registro_id', selected.id).order('created_at', { ascending: false });
    if (!isCurrent()) return;
    if (error) throw new Error('No se pudo consultar el historial de cambios. Intenta nuevamente.');
    const userIds = [...new Set((data || []).map(item => item.usuario).filter(Boolean))];
    const profiles = new Map();
    if (userIds.length) {
      const result = await sb.from('perfiles').select('id,nombre,rol').in('id', userIds);
      if (!isCurrent()) return;
      // La falta de acceso a un perfil no debe ocultar los eventos de auditoría.
      if (!result.error) (result.data || []).forEach(profile => profiles.set(profile.id, profile));
    }
    $('detailHead').innerHTML = '<tr><th>Acción</th><th>Realizada por</th><th>Fecha</th><th>Descripción</th><th>Resultado</th></tr>';
    $('detailBody').innerHTML = (data || []).map((item) => {
      item = { ...item, perfiles: profiles.get(item.usuario) };
      const readable = UX.describirAuditoria(item.accion, item.detalle, item.perfiles?.nombre || 'Usuario KORA');
      return `<tr><td>${esc(readable.accion)}</td><td>${esc(item.perfiles?.nombre || 'Usuario KORA')}${item.perfiles?.rol ? ` — ${esc(UX.traducirEstado(item.perfiles.rol))}` : ''}</td><td>${UX.fechaAuditoria(item.created_at)}</td><td>${esc(readable.descripcion)}</td><td>${esc(readable.resultado)}<details><summary>Ver detalle técnico</summary><pre>${esc(UX.detalleTecnico(item.detalle))}</pre></details></td></tr>`;
    }).join('') || '<tr><td colspan="5">Sin registros de auditoría.</td></tr>';
  }

  async function loadGrouped(kind, isCurrent = () => true) {
    const { data, error } = await sb.from('liquidation_operations').select('*').eq('liquidation_id', selected.id).eq('tipo_establecimiento', 'aliado');
    if (!isCurrent()) return;
    if (error) throw error;
    const executiveNames = new Map();
    if (kind === 'executives') {
      const { data: executives, error: executivesError } = await sb.from('ejecutivos').select('id,nombre');
      if (!isCurrent()) return;
      if (executivesError) throw executivesError;
      (executives || []).forEach((executive) => executiveNames.set(executive.id, executive.nombre));
    }
    const key = kind === 'allies' ? 'establishment_name' : 'ejecutivo_id';
    const groups = Object.values((data || []).reduce((acc, row) => {
      const value = row[key] || 'Sin asignar';
      const label = kind === 'allies' ? value : row.ejecutivo_id ? (executiveNames.get(row.ejecutivo_id) || 'Ejecutivo no disponible') : 'Sin ejecutivo asignado';
      acc[value] ||= { label, establishments: new Set(), operations: 0, sales: 0, initial: 0, issues: 0 };
      acc[value].establishments.add(row.establishment_name); acc[value].operations += 1; acc[value].sales += Number(row.monto_credito ?? row.monto_base); acc[value].initial += Number(row.inicial || 0); acc[value].issues += row.reconocida ? 0 : 1;
      return acc;
    }, Object.create(null)));
    renderGrouped(groups, kind);
  }

  function renderGrouped(groups, kind) {
    const allies = kind === 'allies';
    $('detailHead').innerHTML = '';
    $('detailBody').innerHTML = groups.map((group, index) => {
      const fields = allies
        ? [['Operaciones', esc(group.operations)], ['Crédito financiado', money(group.sales)], ['Iniciales', money(group.initial)]]
        : [['Aliados incluidos', esc(group.establishments.size)], ['Operaciones', esc(group.operations)], ['Crédito financiado', money(group.sales)]];
      return `<tr><td><article class="grouped-summary" aria-labelledby="group-title-${index}">
        <header class="grouped-heading"><h3 id="group-title-${index}">${esc(group.label)}</h3><span>${esc(platformName(selected.plataforma))}</span></header>
        ${allies ? '' : `<p class="grouped-establishments">${esc([...group.establishments].filter(Boolean).join(' · '))}</p>`}
        <dl class="grouped-values">${fields.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
        <footer class="grouped-footer"><span>Operaciones sin reconocer: <strong>${esc(group.issues)}</strong></span><button class="btn secondary" type="button" data-group-payments>${allies ? 'Ver pagos' : 'Ver bonos y pagos'}</button></footer>
      </article></td></tr>`;
    }).join('') || '<tr><td><p class="grouped-empty">Sin registros.</p></td></tr>';
    document.querySelectorAll('[data-group-payments]').forEach((button) => { button.onclick = () => loadTab('payments'); });
  }

  async function loadTab(tab, focusOperationId) {
    const request = {}; activeTabRequest = request;
    const isCurrent = () => activeTabRequest === request;
    activeTab = tab;
    $('operationControls').classList.add('hidden');$('operationPaging').classList.add('hidden');
    if (typeof gestionKrediya !== 'undefined') gestionKrediya?.cancelReport();
    document.querySelector('#detail > .table-wrap')?.classList.remove('operations-cards');
    document.querySelector('#detail > .table-wrap')?.classList.toggle('operations-table', tab === 'operations');
    document.querySelector('#detail > .table-wrap')?.classList.toggle('incidents-table', tab === 'incidents');
    document.querySelector('#detail > .table-wrap')?.classList.toggle('grouped-cards', ['allies','executives','management','differences','payments'].includes(tab));
    document.querySelectorAll('[data-tab]').forEach((button) => button.classList.toggle('active', button.dataset.tab === tab));
    try {
      if (tab === 'operations') {
        if(focusOperationId){activeModel='all';document.querySelectorAll('[data-model]').forEach(b=>b.classList.toggle('active',b.dataset.model==='all'));}
        await loadOperations(focusOperationId, isCurrent);
      }
      else if (tab === 'incidents') await loadIncidents(focusOperationId, isCurrent);
      else if (tab === 'payments') await loadPayments(isCurrent);
      else if (tab === 'audit') await loadAudit(isCurrent);
      else if (tab === 'differences') {
        $('detailHead').innerHTML = '';
        $('detailBody').innerHTML = '<tr><td><div id="krediyaDifferencesReport"></div></td></tr>';
        await tarifarioKrediya.report($('krediyaDifferencesReport'), selected, focusOperationId);
      }
      else if (tab === 'management') {
        $('detailHead').innerHTML = '';
        $('detailBody').innerHTML = '<tr><td><div id="krediyaManagementReport"></div></td></tr>';
        await gestionKrediya.renderReport($('krediyaManagementReport'), selected.id, focusOperationId);
      }
      else await loadGrouped(tab, isCurrent);
      return isCurrent();
    } catch (error) { if(isCurrent())$('detailBody').innerHTML = `<tr><td>${esc(error.message)}</td></tr>`; return false; }
  }

  async function savePagamos(id) {
    const value = Number(document.querySelector(`[data-pagamos-input="${id}"]`).value.replace(/[^0-9.-]/g, ''));
    const { error } = await sb.rpc('aliados_guardar_pagamos', { p_operation_id: id, p_pagamos: value });
    if (error) return alert(error.message);
    await loadTab('operations');
  }
  async function resolveIncident(id, operationId, incidentType) {
    if(incidentType==='aliado_sin_ejecutivo'){await preparacion.openExecutive({lotId:selected.id,operationId});return;}
    if (Commerce.types.has(incidentType)) { await comercios.open(operationId); return; }
    if (selected.plataforma === 'krediya' && incidentType?.startsWith('krediya_')) {
      if (incidentType === 'krediya_bono_sin_configurar') return;
      await tarifarioKrediya.openTariff();
      return;
    }
    const justification = prompt('Escribe la justificación de la diferencia o novedad:');
    if (!justification?.trim()) return;
    const { error } = await sb.rpc('aliados_resolver_novedad', { p_incident_id: id, p_justificacion: justification.trim() });
    if (error) return alert(error.message);
    await loadTab('incidents');
  }
  async function openPriceEditor(operationId, { operationOnly = false, fileBatch = null } = {}) {
    const targetBatch = fileBatch || selected;
    if (priceEditorBusy || pendingPriceVerification || $('detail').dataset.unverified === 'true' || !targetBatch || targetBatch.protectExistingOrders) return;
    const batchId = targetBatch.id;
    const originalDetailRevision = detailOpenRevision;
    const sameDetail = () => detailOpenRevision === originalDetailRevision && (fileBatch
      ? !selected && !$('groupDetail').classList.contains('hidden') && $('groupDetail').dataset.fileRoot === fileBatch.originalBatch
      : selected?.id === batchId);
    const originalFileRoot = batches.find(batch => batch.id === batchId)?.originalBatch ?? batchId;
    const operationStillInBatch = () => {
      const batch = batches.find(item => item.id === batchId);
      return Boolean(batch && (batch.originalBatch ?? batchId) === originalFileRoot && Array.isArray(batch.liquidation_operations) && batch.liquidation_operations.some(op => op.id === operationId));
    };
    const session = ++priceEditorSession;
    priceEditorInitial = null;
    const modal = $('priceEditor');
    modal.classList.add('show');
    $('priceEditorContent').textContent = operationOnly ? 'Consultando valores guardados…' : 'Cargando comparación…';
    $('closePriceEditor').onclick = () => { if (!priceEditorBusy) { if (!pendingPriceVerification) priceEditorSession++; modal.classList.remove('show'); } };
    let contextResult;
    try { contextResult = await sb.rpc('aliados_contexto_precio_krediya', { p_operation_id: operationId }); }
    catch (_) { if (session === priceEditorSession) $('priceEditorContent').textContent = 'No se pudo consultar la venta. Cierra y vuelve a intentarlo.'; return; }
    if (session !== priceEditorSession) return;
    const { data: c, error } = contextResult;
    if (error) { $('priceEditorContent').textContent = error.message; return; }
    if (!sameDetail() || !operationStillInBatch() || c?.operation_id !== operationId) {
      $('priceEditorContent').textContent = 'La venta cambió. Cierra y vuelve a abrir el detalle del archivo.';
      return;
    }
    const correction = c.correccion_venta?.ambito === 'venta_v1' ? c.correccion_venta : null;
    const singleSale = targetBatch.liquidation_operations?.length === 1 && targetBatch.liquidation_operations[0].reconocida;
    const completing = operationOnly && !correction && Object.hasOwn(c,'pagamos_aplicado') &&
      !(Number(c.pagamos_aplicado)>0) && (singleSale || targetBatch.missingPagamosIds?.has(operationId));
    const calculateSingle = completing && singleSale;
    const boundPvp = Number(c.pvp_guardado)>0 ? c.pvp_guardado : c.pvp_recibido;
    const amount = (value) => value == null ? 'No registrado' : money(value);
    const delta = (received, saved) => received == null || saved == null ? '—' : money(Number(received) - Number(saved));
    const currentPvp = completing ? boundPvp : correction ? correction.precio_venta : c.pvp_aplicado ?? c.pvp_recibido ?? c.pvp_guardado;
    const currentPaid = correction ? correction.pagamos : c.pagamos_aplicado ?? c.pagamos_guardado ?? c.pagamos_recibido;
    const appliedMismatch = Boolean(correction && (Number(c.pvp_aplicado) !== Number(correction.precio_venta) || Number(c.pagamos_aplicado) !== Number(correction.pagamos)));
    const comparison = `<div class="price-comparison"><table><thead><tr><th>Concepto</th><th>${operationOnly ? 'Tarifa de referencia' : 'Guardado en KORA'}</th><th>Recibido de Krediya</th><th>Diferencia</th></tr></thead><tbody>
      <tr><th>PVP</th><td>${amount(c.pvp_guardado)}</td><td>${amount(c.pvp_recibido)}</td><td>${delta(c.pvp_recibido,c.pvp_guardado)}</td></tr>
      <tr><th>Pagamos</th><td>${amount(c.pagamos_guardado)}</td><td>${c.pagamos_recibido == null ? 'No viene en el archivo' : money(c.pagamos_recibido)}</td><td>${delta(c.pagamos_recibido,c.pagamos_guardado)}</td></tr></tbody></table></div>`;
    const referenceRule = '<p class="price-rule">Tarifario: PVP de la columna PVP y Pagamos de la columna PAGAMOS. No se usa Precio sugerido. El valor de Krediya se compara; no reemplaza la tarifa sin una decisión.</p>';
    const sourceInfo = operationOnly
      ? `<p id="saleSavedPrices" class="price-payout" role="status">${correction ? 'Corrección guardada' : 'Valores aplicados actualmente'}: PVP ${amount(currentPvp)} · PAGAMOS ${amount(currentPaid)}.${appliedMismatch ? ' Pendiente de recalcular el lote.' : ''}</p><details class="operation-details" id="priceSourceDetails"><summary>Archivo y tarifa de referencia (solo consulta)</summary>${comparison}${referenceRule}<p>${c.pvp_guardado == null ? 'No se encontró una tarifa para esta referencia. No se sustituye por cero.' : 'La tarifa de referencia se conserva. Los datos del archivo no se modifican al corregir esta venta.'}</p></details>`
      : `${comparison}${referenceRule}<p>${c.pvp_guardado == null ? 'No se encontró una tarifa para esta referencia. No se sustituye por cero.' : 'Si Krediya reportó un error, puedes conservar el precio guardado y registrar el motivo.'}</p>`;
    $('priceEditorContent').innerHTML = `<p><strong>${esc(c.referencia)}</strong><br>${esc(c.tienda)} · IMEI ${esc(c.imei)} · ${esc(c.fecha)}</p>${sourceInfo}
      <form id="priceDecisionForm">${operationOnly ? '<input type="hidden" id="priceDecision" value="editar_operacion">' : `<label>Decisión<select class="control" id="priceDecision" required><option value="">Selecciona qué hacer</option><option value="aceptar_krediya">Aceptar el PVP recibido de Krediya</option><option value="conservar_guardado" ${c.pvp_guardado == null || c.pagamos_guardado == null ? 'disabled' : ''}>Conservar los valores guardados en KORA</option><option value="editar_operacion">Corregir valores de esta operación</option></select></label>`}
      <div class="price-fields"><label>${operationOnly ? 'PVP de esta venta' : 'PVP a aplicar'}<input class="control" id="decisionPvp" type="number" min="1" step="1" max="99999999999999" required ${operationOnly ? '' : 'disabled'}></label><label>${operationOnly ? 'PAGAMOS de esta venta (antes de inicial)' : 'Pagamos antes de inicial'}<input class="control" id="decisionPagamos" type="number" min="1" step="1" max="99999999999999" required value="${c.pagamos_guardado ?? ''}"></label></div>
      <p id="pricePayout" class="price-payout">Inicial del crédito: ${amount(c.inicial)}. Pago al aliado = Pagamos − inicial.</p>
      <p id="priceImpact" aria-live="polite">Selecciona una decisión para ver el impacto.</p>
      <label>${operationOnly ? 'Nota (opcional)' : 'Motivo de la decisión'}<textarea class="control" id="priceReason" ${operationOnly ? '' : 'required'} rows="2" maxlength="1000" placeholder="Ejemplo: diferencia confirmada o posible error de Krediya"></textarea></label>
      ${!operationOnly && correction ? `<p class="price-rule">Corrección individual registrada: ${esc(correction.motivo)}.</p>` : ''}
      <p class="muted">Aplica únicamente a este crédito. Conserva el archivo original y no modifica el tarifario maestro. No autoriza ni registra pagos.</p>
      <div id="priceSaveError" class="error" role="alert"></div><div class="actions"><button class="btn secondary hidden" id="retryPriceVerification" type="button">Actualizar información</button><button class="btn primary" id="savePriceDecision" type="submit" disabled>${operationOnly ? 'Guardar corrección de esta venta' : 'Guardar decisión'}</button></div></form>`;
    if (completing) {
      $('decisionPvp').readOnly = true;
      $('savePriceDecision').textContent = 'Confirmar PVP y guardar PAGAMOS';
      $('saleSavedPrices').textContent = (Number(c.pvp_guardado)>0 ? 'PVP registrado en KORA' : 'PVP del reporte de KrediYA') +
        ' · ' + amount(boundPvp) + (calculateSingle ? '. Al guardar se calculará esta venta y quedará pendiente de revisión.'
          : '. Al guardar se actualiza la vista previa. Usa «Liquidar lote» cuando estén completas todas las ventas.');
    }
    let saving = false;
    const readDecision = () => ({mode:$('priceDecision').value,pvp:Number($('decisionPvp').value),pagamos:Number($('decisionPagamos').value),reason:$('priceReason').value.trim()});
    const validDecision = (v) => c.inicial != null && $('detail').dataset.unverified !== 'true' && Boolean(v.mode) && Number.isSafeInteger(v.pvp) && Number.isSafeInteger(v.pagamos) && v.pvp>0 && v.pagamos>0 && v.pvp<1e14 && v.pagamos<1e14 && v.pagamos>=Number(c.inicial) && (operationOnly || Boolean(v.reason));
    const refresh = () => {
      const mode = $('priceDecision').value;
      const p = Number($('decisionPvp').value), paid = Number($('decisionPagamos').value);
      const known = c.bonos != null;
      const initial = Number(c.inicial ?? 0);
      $('pricePayout').textContent = c.inicial == null ? 'Inicial no registrada. Verifica la inicial antes de guardar.' : paid>0 ? `Pago al aliado: ${money(paid)} − ${money(initial)} de inicial = ${money(paid-initial)}.` : `Inicial del crédito: ${money(initial)}. Falta Pagamos para calcular el giro.`;
      const bruto = p - paid - Number(c.bonos);
      const previous = c.pvp_guardado == null || c.pagamos_guardado == null || !known ? null : Number(c.pvp_guardado)-Number(c.pagamos_guardado)-Number(c.bonos);
      $('priceImpact').textContent = !(p>0 && paid>0) ? 'Falta PVP o Pagamos para calcular el impacto.' : !known ? 'La utilidad queda pendiente de resolver la vigencia de bonos. Los precios sí pueden guardarse.' : `Utilidad bruta (PVP − Pagamos − bonos): ${money(bruto)}.\nProvisión 28 %: ${money(Math.round(bruto*28)/100)}.\nUtilidad neta estimada: ${money(bruto-Math.round(bruto*28)/100)}.${previous == null ? '' : `\nCambio bruto frente al precio guardado: ${money(bruto-previous)}.`}`;
      if (operationOnly) $('priceImpact').textContent = !(p>0 && paid>0) ? (completing ? 'Ingresa PAGAMOS en pesos enteros.' : 'Completa PVP y PAGAMOS en pesos enteros.') : `PVP aplicado a esta venta: ${money(p)}. PAGAMOS antes de inicial: ${money(paid)}.${known ? ` Margen parcial antes de gasto financiero, provisión y bonos del ejecutivo: ${money(bruto)}.` : ''} El resultado completo se actualizará al guardar.`;
      $('savePriceDecision').disabled = saving || !validDecision(readDecision());
    };
    $('priceDecision').onchange = () => {
      const mode = $('priceDecision').value;
      $('decisionPvp').disabled = mode !== 'editar_operacion';
      $('decisionPagamos').disabled = mode === 'conservar_guardado';
      $('decisionPvp').value = mode === 'aceptar_krediya' ? c.pvp_recibido ?? '' : mode === 'editar_operacion' ? correction?.precio_venta ?? (operationOnly ? c.pvp_aplicado ?? c.pvp_recibido ?? c.pvp_guardado : c.pvp_guardado) ?? '' : c.pvp_guardado ?? '';
      $('decisionPagamos').value = mode === 'conservar_guardado' ? c.pagamos_guardado ?? '' : correction?.pagamos ?? c.pagamos_aplicado ?? c.pagamos_guardado ?? c.pagamos_recibido ?? '';
      if (completing) {
        $('decisionPvp').value = boundPvp ?? '';
        $('decisionPagamos').value = '';
      }
      refresh();
    };
    ['decisionPvp','decisionPagamos','priceReason'].forEach((id) => { $(id).oninput = refresh; });
    $('priceDecisionForm').onsubmit = async (event) => {
      event.preventDefault();
      const decision = readDecision();
      if (session !== priceEditorSession || saving || priceEditorBusy || !validDecision(decision)) { refresh(); return; }
      if (!sameDetail() || !operationStillInBatch() || targetBatch.protectExistingOrders || (completing && decision.pvp !== Number(boundPvp))) {
        $('priceSaveError').textContent = 'El detalle o el PVP cambió. Cierra y vuelve a abrir la venta.';
        return;
      }
      saving = true; $('savePriceDecision').disabled = true; $('priceSaveError').textContent = '';
      priceEditorBusy = true;
      const savedScroll = window.scrollY;
      const currentCard = () => fileBatch
        ? [...$('groupDetailRows').querySelectorAll('[data-file-operation]')].find(button => button.dataset.fileOperation === operationId)?.closest('article')
        : $('detailBody')?.querySelector?.('.krediya-operation');
      const cardTop = currentCard()?.getBoundingClientRect().top;
      const restorePosition = () => {
        const top = currentCard()?.getBoundingClientRect().top;
        const offset = top == null || cardTop == null ? savedScroll : window.scrollY + top - cardTop;
        window.scrollTo({top:offset,behavior:'instant'});
      };
      try {
        const { data: result, error: saveError } = calculateSingle
          ? await sb.rpc('krediya_completar_pagamos', {p_operation_id:operationId,p_liquidation_id:batchId,p_pvp:decision.pvp,p_pagamos:decision.pagamos,p_motivo:decision.reason})
          : await sb.rpc('aliados_resolver_precio_krediya', { p_operation_id:operationId,p_decision:decision.mode,p_precio_venta:decision.pvp,p_pagamos:decision.pagamos,p_justificacion:operationOnly ? decision.reason || 'Corrección individual de PVP y PAGAMOS' : decision.reason });
        if (completing && saveError?.code === 'P0001') {
          $('priceSaveError').textContent = saveError.message;
          priceEditorBusy = false;
          saving = false;
          refresh();
          return;
        }
        if (saveError) throw saveError;
        if (calculateSingle && (result?.operation_id !== operationId || result.liquidation_id !== batchId ||
            Number(result.pagamos) !== decision.pagamos || Number(result.pvp) !== decision.pvp)) throw Error('Resultado sin confirmar');
      } catch (_) {
        priceEditorBusy = false;
        markDetailUnverified(false);
        $('priceSaveError').textContent = 'No se pudo confirmar el resultado. No guardes de nuevo; actualiza la información y revisa los valores.';
        $('lastUpdated').textContent = 'Resultado del guardado sin confirmar. Actualiza y revisa la venta antes de continuar.';
        $('retryPriceVerification').classList.remove('hidden');
        pendingPriceBatchId = batchId;
        pendingPriceVerification = async () => {
          if (priceEditorBusy || session !== priceEditorSession) return;
          priceEditorBusy = true;
          try {
            if (!await loadBatches() || !operationStillInBatch()) throw Error('No se pudo verificar la venta en el lote.');
            const {data: current, error: readError} = await sb.rpc('aliados_contexto_precio_krediya', {p_operation_id:operationId});
            if (readError || current?.operation_id !== operationId) throw Error('No se pudo consultar la venta.');
            const recorded = current.correccion_venta?.ambito === 'venta_v1' ? current.correccion_venta : null;
            const verifiedPvp = recorded ? recorded.precio_venta : current.pvp_aplicado;
            const verifiedPaid = recorded ? recorded.pagamos : current.pagamos_aplicado;
            if (!fileBatch && sameDetail()) {
              const expectedRevision = detailOpenRevision + 1;
              if (await openDetail(batchId,{preservePosition:true,fromFileDetail:true}) === false || detailOpenRevision !== expectedRevision || await loadTab('operations',operationId) === false || detailOpenRevision !== expectedRevision) throw Error('No se pudo actualizar el detalle.');
              clearDetailUnverified();
            } else if (!selected || selected.plataforma !== 'krediya') {
              clearDetailUnverified();
            } else {
              markDetailUnverified(false);
            }
            if (fileBatch && sameDetail()) restorePosition();
            pendingPriceVerification = null;
            pendingPriceBatchId = null;
            const shownPvp = verifiedPvp == null ? 'No informado' : money(verifiedPvp);
            const shownPaid = verifiedPaid == null ? 'No informado' : money(verifiedPaid);
            $('priceSaveError').textContent = `Resultado del envío sin confirmar. Valores consultados: PVP ${shownPvp} · PAGAMOS ${shownPaid}. Cierra y vuelve a abrir la venta si necesitas corregirlos.`;
            $('retryPriceVerification').classList.add('hidden');
            $('lastUpdated').textContent = `Venta consultada: PVP ${shownPvp} · PAGAMOS ${shownPaid}. Revisa los valores actuales antes de volver a guardar.`;
          } catch (_) {
            $('priceSaveError').textContent = 'No se pudo verificar el resultado. No guardes de nuevo; vuelve a actualizar la información.';
          } finally { priceEditorBusy = false; }
        };
        $('retryPriceVerification').onclick = pendingPriceVerification;
        return;
      }
      priceEditorBusy = false;
      let verifying = false;
      const verifySaved = async () => {
        if (verifying || priceEditorBusy || session !== priceEditorSession) return;
        verifying = true;
        priceEditorBusy = true;
        $('retryPriceVerification').disabled = true;
        $('retryDetailVerification').disabled = true;
        try {
          if (!await loadBatches() || !operationStillInBatch()) throw Error('No se pudo verificar la venta en el lote.');
          const panel = $('groupDetail');
          if (!panel.classList.contains('hidden') && panel.dataset.fileRoot &&
              batches.find(batch => batch.id === batchId)?.originalBatch !== panel.dataset.fileRoot)
            throw Error('No se pudo verificar el archivo.');
          const {data: confirmed, error: verifyError} = await sb.rpc('aliados_contexto_precio_krediya', {p_operation_id:operationId});
          const correction = confirmed?.correccion_venta;
          if (calculateSingle && !['calculada','revisada','aprobada','programada','pagada','conciliada','cerrada'].includes(batches.find(b => b.id === batchId)?.estado))
            throw Error('No se pudo verificar el cálculo.');
          if (verifyError || confirmed?.operation_id !== operationId || correction?.ambito !== 'venta_v1' ||
              Number(correction.precio_venta) !== decision.pvp || Number(correction.pagamos) !== decision.pagamos)
            throw Error('No se pudieron confirmar los valores guardados.');
          if (fileBatch || !sameDetail()) {
            if (fileBatch && sameDetail()) restorePosition();
            if (!selected || selected.plataforma !== 'krediya') clearDetailUnverified(); else markDetailUnverified(false);
            pendingPriceVerification = null;
            pendingPriceBatchId = null;
            modal.classList.remove('show');
            $('lastUpdated').textContent = 'La corrección se guardó y se verificó.';
            return;
          }
          const expectedRevision = detailOpenRevision + 1;
          const opened = await openDetail(batchId,{preservePosition:true,fromFileDetail:true});
          if (opened === false || detailOpenRevision !== expectedRevision) throw Error('No se pudo actualizar el detalle.');
          if (!operationOnly && await loadTab('incidents',operationId) === false) throw Error('No se pudieron actualizar las novedades.');
          if (detailOpenRevision !== expectedRevision || selected?.id !== batchId) throw Error('El detalle cambió durante la actualización.');
          clearDetailUnverified();
          pendingPriceVerification = null;
          pendingPriceBatchId = null;
          modal.classList.remove('show');
          restorePosition();
        } catch (_) {
          markDetailUnverified(true);
          $('priceSaveError').textContent = 'La corrección se guardó, pero no se pudo verificar la información actualizada. No la guardes de nuevo; actualiza la información para continuar.';
          $('lastUpdated').textContent = 'La corrección se guardó, pero no se pudo verificar. Pulsa Actualizar para continuar.';
          $('retryPriceVerification').classList.remove('hidden');
        } finally {
          verifying = false;
          priceEditorBusy = false;
          $('retryPriceVerification').disabled = false;
          $('retryDetailVerification').disabled = false;
        }
      };
      pendingPriceBatchId = batchId;
      pendingPriceVerification = verifySaved;
      $('retryPriceVerification').onclick = verifySaved;
      await verifySaved();
    };
    if(operationOnly){$('priceDecision').value='editar_operacion';$('priceDecision').onchange();$(completing ? 'decisionPagamos' : 'decisionPvp').focus();}else $('priceDecision').focus();
    priceEditorInitial = ['priceDecision','decisionPvp','decisionPagamos','priceReason'].map(id => $(id).value);
  }
  async function stateRpc(next, comment = null) {
    if (['aprobada','revisada'].includes(next) && (selected?.originalBatch || selected?.cutScope || selected?.fileUnverified)) return;
    if (selected?.originalBatch) return withFileLock(()=>transitionBatch(next,comment));
    return transitionBatch(next,comment);
  }

  async function transitionBatch(next, comment) {
    const batchId = selected.id;
    if (next === 'aprobada') $('approve').disabled = true;
    let data, error;
    try {
      ({ data, error } = await requestBatchState(batchId,next,comment));
    } catch (failure) { error = failure; }
    const confirmed = Array.isArray(data) ? data[0] : data;
    if (!error && next === 'aprobada') {
      if (confirmed?.id !== batchId || !confirmed.approved_at) {
        error = {message:'No se recibió confirmación de aprobación. El lote sigue en pendientes; verifica su estado antes de intentarlo otra vez.'};
      } else {
        ++batchesRequest; // Una consulta anterior no puede restaurar la fila pendiente.
        batches = batches.map(batch => batch.id === batchId ? {...batch,...confirmed} : batch);
        if (selected?.id === batchId) { setListMode('pending'); $('detail').classList.add('hidden'); selected = null; }
        else { renderBatches(); void refreshFileDetail(); }
        $('lastUpdated').textContent = 'Liquidación aprobada. Disponible en historial y en las últimas aprobadas. Los pagos requieren autorización en Tesorería.';
        return;
      }
    }
    if (selected?.id !== batchId) return;
    if (error) {
      const approvalBlocked = next === 'aprobada' && /novedades.*bloquean/i.test(error.message || '');
      await openDetail(selected.id);
      if (selected?.id !== batchId) return;
      const errorMessage = document.createElement('p');
      errorMessage.textContent = approvalBlocked
        ? 'No se puede aprobar: existen novedades bloqueantes. Revisa el detalle de Novedades.'
        : (error.message || 'No fue posible completar la acción.');
      $('workflowError').prepend(errorMessage);
      $('workflowError').classList.remove('hidden');
      if (approvalBlocked) await loadTab('incidents');
      $('workflowError').scrollIntoView?.({behavior:'smooth',block:'center'});
      $('lastUpdated').textContent = 'La aprobación no se completó: ' + errorMessage.textContent;
      return;
    }
    const selectedId = selected.id;
    const previousSelection = selected;
    await loadBatches();
    if (selected !== previousSelection) return;
    selected = batches.find((batch) => batch.id === selectedId);
    if (next==='aprobada') {
      setListMode('pending');$('detail').classList.add('hidden');selected=null;return;
    }
    if (!selected || !statesForMode().includes(selected.estado)) {
      $('detail').classList.add('hidden');
      selected = null;
      return;
    }
    await openDetail(selectedId);
  }
  function requestBatchState(batchId,next,comment) {
    return sb.rpc('aliados_cambiar_estado', { p_id: batchId, p_estado: next, p_comentario: comment });
  }

  async function changePayment(id, next) {
    const result = next === 'programado'
      ? await sb.rpc('aliados_autorizar_pago', { p_id: id })
      : await sb.rpc('aliados_cambiar_estado_pago', { p_id: id, p_estado: next, p_soporte_path: null });
    const { error } = result;
    if (error) return alert(error.message);
    await loadTab('payments');
  }
  $('saveReview').onclick = async () => { const { error } = await sb.rpc('aliados_resolver_operaciones_propias', { p_liquidation_id: selected.id }); if (error) alert(error.message); else await loadTab('operations'); };
  $('addBankAccount').onclick = () => { location.href='aliados-tesoreria.html?vista=clientes'; };
  $('validate').onclick = async () => {
    if (selected.plataforma === 'krediya') {
      const { error } = await sb.rpc('aliados_sincronizar_precios_krediya', { p_id:selected.id });
      if (error) { $('workflowError').textContent = error.message; return; }
    }
    await stateRpc('validada');
  };
  $('calculate').onclick = async () => {
    if (!selected || selected.protectExistingOrders || selected.missingPagamosIds?.size || $('calculate').disabled) return;
    if (selected.originalBatch) return withFileLock(calculateSelected);
    return calculateSelected();
  };
  function requestCalculation(batchId,krediya) {
    return sb.rpc(krediya?'krediya_calcular_y_enviar_aprobacion':'aliados_calcular_liquidacion',{p_id:batchId});
  }
  async function calculateSelected() {
    const target=selected, batchId=target.id,krediya=target.plataforma==='krediya';
    $('calculate').disabled=true;
    let calculationError;
    try {
      if (target.originalBatch) await verifyFileBatch(target,true);
      // El servidor prepara catálogo, bonos y cálculo en una sola transacción.
      const {error}=await requestCalculation(batchId,krediya);
      if(error)throw error;
      await loadBatches();
      if (selected === target) await openDetail(batchId);
    } catch(error) {calculationError=error;}
    finally {
      if (selected === target) {
        updateActions();
        if(calculationError){$('workflowError').textContent=calculationError.message;$('workflowError').classList.remove('hidden');}
      }
    }
  }
  const reviewComment = 'Revisión administrativa completada por Maite';
  $('review').onclick = () => stateRpc('revisada', reviewComment);
  $('reject').onclick = () => {
    if (!selected || selected.protectExistingOrders || $('reject').disabled) return;
    return stateRpc('con_novedades', prompt('Motivo para devolver a revisión:') || 'Requiere corrección');
  };
  $('reportIssue').onclick = () => {
    const batchId=selected.id;
    const modal=Review.dialog('Agregar anotación al lote',`<p>${platformName(selected.plataforma)} · Corte ${esc(selected.fecha_corte)}. Para consultar una diferencia existente usa “Ver novedad” en la operación.</p><form><label>Anotación<textarea class="control" name="description" required minlength="5" maxlength="2000" placeholder="Describe únicamente un hecho nuevo que deba revisar Gestión y Gerencia."></textarea></label><p role="alert"></p><button class="btn primary" type="submit">Guardar anotación</button></form>`);
    modal.querySelector('form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,button=form.querySelector('button');button.disabled=true;
      try{const {error}=await sb.rpc('aliados_reportar_novedad',{p_id:batchId,p_operation_id:null,p_descripcion:form.elements.description.value.trim()});if(error)throw error;modal.close();await loadBatches();await openDetail(batchId);await loadTab('incidents');}
      catch(error){form.querySelector('[role=alert]').textContent=error.message;button.disabled=false;}
    };
  };
  function approvalMessage(selected) {
    const scope = selected.cutScope;
    const scopeNote = scope
      ? '\n' + [scope.label, scope.count, scope.store].filter(Boolean).join('\n') +
        '\nLa aprobación y los importes corresponden solo a este lote.\n'
      : '';
    const provision = selected.provisionMetrics?.[0]?.[1];
    const fileNote = selected.plataforma === 'krediya' && selected.liquidation_operations?.length
      ? `\nLote completo · ${selected.liquidation_operations.length} ventas\nProvisión del lote ${provision == null ? 'Por verificar' : money(provision)}` : '';
    const message = `Confirma la aprobación de ${platformName(selected.plataforma)}${fileNote}\nFecha de corte: ${UX.fechaCorta(selected.fecha_corte)}${scopeNote}\nOperaciones de tiendas propias: ${selected.operaciones_tiendas || 0}\nOperaciones de aliados: ${selected.operaciones_aliados || 0}\nPago tiendas: ${money(selected.total_pago_tiendas)}\nPago aliados: ${money(selected.total_pago_aliados)}\nBonos: ${money(selected.total_bonos)}\nUtilidad total del negocio: ${money(businessUtility(selected))}\nTotal a girar: ${money(selected.total_pagar)}${selected.plataforma === 'krediya' ? '\n\nLas diferencias comerciales quedan en un único informe de 7 días y no modifican PAGAMOS.' : ''}`;
    const operation = selected.originalBatch && selected.liquidation_operations?.length === 1 ? fileScopeLabel(selected)+'\n' : '';
    return operation+message;
  }
  $('approve').onclick = () => {
    if (!selected || selected.originalBatch || selected.cutScope || selected.fileUnverified || $('approve').disabled) return;
    const message = approvalMessage(selected);
    if (confirm(message)) stateRpc('aprobada');
  };
  document.querySelectorAll('[data-tab]').forEach((button) => { button.onclick = () => loadTab(button.dataset.tab); });
  document.querySelectorAll('[data-model]').forEach((button) => { button.onclick = () => { activeModel = button.dataset.model; document.querySelectorAll('[data-model]').forEach((item) => item.classList.toggle('active', item === button)); loadTab('operations'); }; });
  $('filterPlatform').onchange = () => { closeECreditDetail(); selectedAddiId=null; $('addiFollowup').classList.add('hidden'); loadBatches(); };
  $('filterState').onchange = renderBatches;
  $('filterSearch').oninput = renderBatches;
  // Se conserva la bandeja en el DOM. Sus botones pueden regenerarse durante una actualización.
  let listOrigin = null;
  let fileOrigin = null;
  $('batches').addEventListener('click',event=>{
    const button = event.target.closest('[data-open],[data-open-addi],[data-open-ecredit],[data-open-file]');
    if (!button) return;
    const key = ['open','openAddi','openEcredit','fileRoot'].find(k=>button.dataset[k]);
    listOrigin = {key, id:button.dataset[key], top:window.scrollY};
    fileOrigin = null;
  },true);
  $('groupDetailRows').addEventListener('click',event=>{
    const button = event.target.closest('[data-file-operation]');
    if (button) fileOrigin = {id:button.dataset.fileOperation,top:window.scrollY};
  },true);

  function returnToList() {
    const origin = listOrigin;
    listOrigin = fileOrigin = null;
    const button = origin && [...$('batches').querySelectorAll('button')].find(b=>b.dataset[origin.key]===origin.id);
    (button || $('filterPlatform')).focus({preventScroll:true});
    window.scrollTo({top:origin?.top || 0,behavior:'instant'});
  }

  function closeSelectedDetail() {
    ++detailOpenRevision;
    activeTabRequest = null;
    selected = null;
    $('detail').classList.add('hidden');
    $('detail').inert = false;
    if (!pendingPriceVerification) clearDetailUnverified();
    if ($('groupDetail').classList.contains('hidden')) return returnToList();
    const button = [...$('groupDetailRows').querySelectorAll('[data-file-operation]')]
      .find(b=>b.dataset.fileOperation===fileOrigin?.id && !b.disabled);
    (button || $('groupDetail')).focus({preventScroll:true});
    window.scrollTo({top:button ? fileOrigin.top : 0,behavior:'instant'});
  }

  $('closeDetail').onclick = closeSelectedDetail;
  $('closeAddiDetail').onclick = () => {
    selectedAddiId = null;
    $('addiFollowup').classList.add('hidden');
    returnToList();
  };
  $('closeGroupDetail').onclick = () => {
    $('groupDetail').classList.add('hidden');
    closeSelectedDetail();
  };
  const historyTools=document.createElement('div');historyTools.className='filters hidden';historyTools.id='historyTools';
  historyTools.innerHTML='<label>Desde<input class="control" type="date" id="historyFrom"></label><label>Hasta<input class="control" type="date" id="historyUntil"></label><button class="btn secondary" id="downloadHistory">Descargar rentabilidad</button>';
  $('filterPlatform').parentElement.appendChild(historyTools);
  $('historyFrom').onchange=renderBatches;$('historyUntil').onchange=renderBatches;
  $('downloadHistory').onclick=()=>{
    const from=$('historyFrom').value,to=$('historyUntil').value;
    const rows=batches.filter(b=>b.approved_at&&(!from||b.fecha_corte>=from)&&(!to||b.fecha_corte<=to));
    const cell=v=>'"'+String(v??'').replaceAll('"','""')+'"';
    const csv=[['Plataforma','Corte','Estado liquidación','Pago aliados','Pago Retail','Bonos','Utilidad','Rentabilidad sobre base %','Estado utilidad'],...rows.map(b=>[platformName(b.plataforma),b.fecha_corte,'Aprobada',b.total_pago_aliados,b.total_pago_tiendas,b.total_bonos,businessUtility(b),Number(b.total_operaciones)>0?(100*businessUtility(b)/Number(b.total_operaciones)).toFixed(2):'',provisionalBatch(b)?'Provisional: falta bono de ejecutivo':'Definitiva'])].map(row=>row.map(cell).join(';')).join('\r\n');
    const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='rentabilidad-liquidaciones.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  async function refreshVerifiedDetail() {
    const detail = $('detail');
    if (pendingPriceVerification || (selected && selected.plataforma !== 'krediya' && !detail.classList.contains('hidden'))) {
      const otherId = selected?.plataforma !== 'krediya' && !detail.classList.contains('hidden') ? selected?.id : null;
      if (!otherId) return pendingPriceVerification ? pendingPriceVerification() : false;
      if (priceEditorBusy) { $('lastUpdated').textContent = 'Espera a que termine la verificación en curso y vuelve a actualizar.'; return false; }
      const otherRevision = detailOpenRevision;
      const dirtyOther = [...detail.querySelectorAll('form input:not([type="hidden"]),form textarea,[data-pagamos-input]')].some(input => input.value !== input.defaultValue);
      if (dirtyOther) { $('lastUpdated').textContent = 'Hay datos en edición. Termina o cierra el formulario antes de actualizar el detalle.'; return false; }
      preserveOtherDetailDuringRefresh = true;
      try {
        if (pendingPriceVerification) await pendingPriceVerification();
        if (selected?.id !== otherId || detailOpenRevision !== otherRevision) return false;
        markOtherDetailUnverified();
        if (!await loadBatches() || selected?.id !== otherId || detailOpenRevision !== otherRevision || !batches.some(batch => batch.id === otherId)) return false;
        const expectedRevision = detailOpenRevision + 1;
        if (await openDetail(otherId,{preservePosition:true,fromFileDetail:true}) === false || selected?.id !== otherId || detailOpenRevision !== expectedRevision) return false;
        clearDetailUnverified();
        if (pendingPriceVerification) showPendingPriceNotice();
        return true;
      } catch (_) { return false; } finally { setTimeout(() => { preserveOtherDetailDuringRefresh = false; }, 0); }
    }
    const selectedId = selected?.id;
    const selectedRevision = detailOpenRevision;
    const visibleKrediyaDetail = selected?.plataforma === 'krediya' && !detail.classList.contains('hidden');
    const editorOpen = $('priceEditor').classList.contains('show');
    const editorDirty = editorOpen && (!priceEditorInitial || ['priceDecision','decisionPvp','decisionPagamos','priceReason'].some((id,index) => $(id).value !== priceEditorInitial[index]));
    const dirtyDetail = [...detail.querySelectorAll('form input:not([type="hidden"]),form textarea,[data-pagamos-input]')].some(input => input.value !== input.defaultValue);
    if (priceEditorBusy || editorDirty || (visibleKrediyaDetail && dirtyDetail)) {
      $('lastUpdated').textContent = 'Hay datos en edición. Termina o cierra el formulario antes de actualizar el detalle.';
      return false;
    }
    if (editorOpen) { priceEditorSession++; $('priceEditor').classList.remove('show'); }
    if (visibleKrediyaDetail) markDetailUnverified(false);
    const unverified = detail.dataset.unverified === 'true';
    if (!await loadBatches()) return false;
    if (!unverified) return true;
    if (!selectedId) { if (!selected) clearDetailUnverified(); else markDetailUnverified(false); return !selected; }
    if (selected?.id !== selectedId || detailOpenRevision !== selectedRevision || !batches.some(batch => batch.id === selectedId)) { markDetailUnverified(false); return false; }
    const panel = $('groupDetail');
    if (!panel.classList.contains('hidden') && panel.dataset.fileRoot &&
        batches.find(batch => batch.id === selectedId)?.originalBatch !== panel.dataset.fileRoot) return false;
    try {
      const expectedRevision = detailOpenRevision + 1;
      if (await openDetail(selectedId,{preservePosition:true,fromFileDetail:true}) === false) return false;
      if (selected?.id === selectedId && detailOpenRevision === expectedRevision) clearDetailUnverified(); else { markDetailUnverified(false); return false; }
      return true;
    } catch (_) { return false; }
  }
  $('refreshBatches').onclick = refreshVerifiedDetail;
  $('retryDetailVerification').onclick = refreshVerifiedDetail;
  function setListMode(mode) {
    closeECreditDetail();
    $('groupDetail').classList.add('hidden');
    listMode = mode;
    selectedAddiId=null;
    $('addiFollowup').classList.add('hidden');
    $('showWeek').classList.toggle('active', mode === 'week');
    $('showPending').classList.toggle('active', mode === 'pending');
    $('showHistory').classList.toggle('active', mode === 'history');
    historyTools.classList.toggle('hidden',mode!=='history');
    updateStateFilter();
    $('detail').classList.add('hidden');
    selected = null;
    renderBatches();
  }
  $('showPending').onclick = () => setListMode('pending');
  $('showWeek').onclick = () => setListMode('week');
  $('showHistory').onclick = () => setListMode('history');

  $('newImport').onclick = () => $('importModal').classList.add('show');
  $('closeImport').onclick = () => { resetImportPreview(true); $('importModal').classList.remove('show'); };
  async function establishments() { return KoraImportValidation.establishments(sb); }
  $('validateImport').onclick = async () => { try { const file = $('file').files[0]; if (!file) throw new Error('Selecciona un archivo Excel.'); fileBuffer = await file.arrayBuffer(); const workbook = XLSX.read(fileBuffer, { type: 'array', cellDates: true }); const platform = $('importPlatform').value; const sheet = platform === 'payjoy' ? (workbook.Sheets.Transacciones || workbook.Sheets[workbook.SheetNames[1]]) : (workbook.Sheets.Worksheet || workbook.Sheets[workbook.SheetNames[0]]); const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true }); if (platform === 'payjoy' && Array.isArray(rows[0])) { const key = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); const fields = new Set(['device','imei','national id','merchant name','transaction time','transaction type','owed by payjoy','owed by creditek s a s','device family','device model','sales clerk id','sales clerk name','months','finance product']); const seen = new Set(); for (const header of rows[0]) { const name = key(header); if (fields.has(name) && seen.has(name)) throw new Error('El archivo PayJoy contiene una columna relevante repetida. Revisa el reporte antes de guardarlo.'); if (fields.has(name)) seen.add(name); } } const resumenSheet = platform === 'payjoy' ? workbook.Sheets.Resumen : null; const resumenRange = resumenSheet?.['!ref'] ? XLSX.utils.decode_range(resumenSheet['!ref']) : null; const transactionRange = platform === 'payjoy' && sheet?.['!ref'] ? XLSX.utils.decode_range(sheet['!ref']) : null; const resumenRows = resumenRange && sheet === workbook.Sheets.Transacciones && transactionRange?.s.r === 0 && transactionRange.s.c === 0 ? XLSX.utils.sheet_to_json(resumenSheet, { header: 1, defval: null, raw: true, range: { s: { r: 0, c: 0 }, e: resumenRange.e } }) : null; preview = platform === 'payjoy' ? D.importarPayjoy(rows, await establishments(), { resumenRows, detalleFilaInicial: transactionRange ? transactionRange.s.r + 1 : 1 }) : D.importarAlo(rows, await establishments()); if (platform === 'payjoy') { preview.sheetName = workbook.SheetNames.find(name => workbook.Sheets[name] === sheet) || ''; const keys = new Set(); for (const op of preview.operaciones) { const key = String(op.sourceKey || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); if (keys.has(key) || (op.incidencias || []).includes('operacion_duplicada')) throw new Error('El archivo contiene una operación o identificador de dispositivo PayJoy repetido. Revisa el reporte antes de guardarlo.'); keys.add(key); } } $('preview').classList.remove('hidden'); $('previewMetrics').innerHTML = `<div class="metric"><small>Filas fuente</small><strong>${preview.filasOriginales.length}</strong></div><div class="metric"><small>Operaciones</small><strong>${preview.operaciones.length}</strong></div><div class="metric"><small>Novedades</small><strong>${preview.incidencias.length}</strong></div>${platform === 'payjoy' && preview.operaciones.some(op => op.evidenciaInicialCero) ? `<div class="metric"><small>Ventas sin inicial confirmadas en el resumen</small><strong>${preview.operaciones.filter(op => op.evidenciaInicialCero).length}</strong></div>` : ''}`; $('previewIssues').innerHTML = KoraImportValidation.issuesHTML(preview, UX.traducirEstado); $('saveImport').disabled = false; $('importError').textContent = ''; } catch (error) { failImport(error); } };
  async function sha256(buffer) { const digest = await crypto.subtle.digest('SHA-256', buffer); return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join(''); }
  $('saveImport').onclick = async () => { const button = $('saveImport'); button.disabled = true; try { const file = $('file').files[0]; const key = crypto.randomUUID(); const extension = file.name.toLowerCase().endsWith('.xls') ? 'xls' : 'xlsx'; const path = `aliados/originales/${key}.${extension}`; const hash = await sha256(fileBuffer); const duplicate = await sb.from('liquidation_imported_files').select('id', { head: true, count: 'exact' }).eq('sha256', hash); if (duplicate.error) throw duplicate.error; if (duplicate.count) throw new Error('Este archivo ya fue importado.'); const upload = await sb.storage.from('soportes').upload(path, file, { contentType: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', upsert: false }); if (upload.error) throw upload.error; const rows = preview.operaciones.flatMap((operation) => operation.movimientos.map((movement) => ({ sheet: preview.sheetName || ($('importPlatform').value === 'payjoy' ? 'Transacciones' : 'Worksheet'), row_number: movement.fila, movement_type: movement.tipo, source_key: operation.sourceKey, original: movement.original }))); const { data: importedId, error } = await sb.rpc('aliados_importar_liquidacion', { p_plataforma: $('importPlatform').value, p_nombre: file.name, p_sha256: hash, p_storage_path: path, p_size: file.size, p_mime: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', p_periodo_desde: $('periodFrom').value || null, p_periodo_hasta: $('periodTo').value || null, p_fecha_corte: $('cutoff').value || null, p_rows: rows, p_operations: preview.operaciones, p_incidents: preview.incidencias, p_idempotency_key: key }); if (error) throw error; lastImportedBatch=importedId; $('importModal').classList.remove('show'); await loadBatches(); } catch (error) { failImport(error); } };
  const validateLegacyImport = $('validateImport').onclick;
  $('validateImport').onclick = async () => {
    if ($('importPlatform').value !== 'krediya') return validateLegacyImport();
    try {
      const file = $('file').files[0];
      if (!file) throw new Error('Selecciona un archivo Excel.');
      fileBuffer = await file.arrayBuffer();
      const workbook = XLSX.read(fileBuffer, { type:'array', cellDates:true });
      const normalizeHeader = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
      const candidates = workbook.SheetNames.map((name) => ({ name, sheet:workbook.Sheets[name] }));
      const selectedSheet = candidates.find(({ sheet }) => XLSX.utils.sheet_to_json(sheet, { header:1, defval:null, raw:true }).slice(0,30).some((row) => {
        const headers = row.map(normalizeHeader);
        const hasCredit = headers.some((item) => item === '# credito' || item === 'credito');
        const hasAmount = headers.includes('monto a financiar') || headers.includes('precio');
        return hasCredit && headers.includes('imei') && hasAmount;
      }));
      if (!selectedSheet) throw new Error(`No encontramos la tabla original de ventas de Krediya. Hojas revisadas: ${workbook.SheetNames.join(', ') || 'ninguna'}. Debe incluir Crédito, IMEI y Monto a Financiar o Precio.`);
      const rows = XLSX.utils.sheet_to_json(selectedSheet.sheet, { header:1, defval:null, raw:true });
      preview = D.importarKrediya(rows, await establishments());
      preview.sheetName = selectedSheet.name;
      $('preview').classList.remove('hidden');
      $('previewMetrics').innerHTML = `<div class="metric"><small>Filas fuente</small><strong>${preview.filasOriginales.length}</strong></div><div class="metric"><small>Operaciones</small><strong>${preview.operaciones.length}</strong></div><div class="metric"><small>Novedades</small><strong>${preview.incidencias.length}</strong></div>`;
      $('previewIssues').innerHTML = KoraImportValidation.issuesHTML(preview, UX.traducirEstado);
      $('saveImport').disabled = false;
      $('importError').textContent = '';
    } catch (error) {
      failImport(error);
    }
  };
  // Una vista previa nunca puede guardarse con otro archivo, plataforma o corte.
  let importRevision=0, validatedRevision=-1, importBusy=false;
  function resetImportPreview(clearFile=false){
    importRevision++;validatedRevision=-1;preview=null;fileBuffer=null;
    $('preview').classList.add('hidden');$('previewMetrics').innerHTML='';$('previewIssues').innerHTML='';
    $('saveImport').disabled=true;$('importError').textContent='';
    if(clearFile)$('file').value='';
  }
  function failImport(error){
    resetImportPreview(false);
    $('importError').textContent=KoraImportValidation.message(error);
  }
  const discard=document.createElement('button');
  discard.type='button';discard.id='discardImportFile';discard.className='btn secondary';discard.textContent='Descartar archivo';
  $('validateImport').before(discard);discard.onclick=()=>{if(!importBusy)resetImportPreview(true);};
  const importInputs=['file','importPlatform','cutoff','periodFrom','periodTo'];
  importInputs.forEach(id=>$(id).addEventListener('change',()=>resetImportPreview()));
  function lockImport(busy){
    importBusy=busy;
    [...importInputs,'validateImport','discardImportFile','closeImport'].forEach(id=>$(id).disabled=busy);
  }
  const validateCurrent=$('validateImport').onclick;
  $('validateImport').onclick=async()=>{
    if(importBusy)return;
    resetImportPreview();const revision=importRevision;lockImport(true);
    try{
      await KoraImportValidation.session(sb,profile?.id);
      await validateCurrent();
      if(importRevision!==revision){if(!$('importError').textContent)resetImportPreview();return;}
      if($('importError').textContent || !preview?.operaciones?.length){
        $('saveImport').disabled=true;
        if(!$('importError').textContent)$('importError').textContent='El archivo no contiene operaciones para importar. Descártalo y selecciona el correcto.';
        return;
      }
      validatedRevision=revision;
    }catch(error){failImport(error);}finally{lockImport(false);}
  };
  const saveCurrent=$('saveImport').onclick;
  $('saveImport').onclick=async()=>{
    if(importBusy)return;
    if(validatedRevision!==importRevision || !preview?.operaciones?.length || !fileBuffer){
      $('importError').textContent='Valida el archivo seleccionado antes de guardar.';$('saveImport').disabled=true;return;
    }
    lockImport(true);
    try{
      await KoraImportValidation.session(sb,profile?.id);
      lastImportedBatch=null;
      await saveCurrent();
      if(!$('importModal').classList.contains('show')){
        resetImportPreview(true);
        if(lastImportedBatch && $('importPlatform').value==='krediya'){
          // The report is already persisted by the import event; viewing it is optional.
          try{await openDetail(lastImportedBatch);await loadTab('differences');}
          catch{$('lastUpdated').textContent='Archivo importado. Consulta el informe desde Ver detalle; no es necesario volver a subirlo.';}
        }else if(selected)await askExecutives(selected.id);
      }
    }
    catch(error){failImport(error);}
    finally{lockImport(false);}
  };
  async function askExecutives(lotId){
    const [pending,execs]=await Promise.all([sb.rpc('tesoreria_pendientes_liquidacion',{p_lote:lotId}),sb.from('ejecutivos').select('id,nombre').eq('activo',true).order('nombre')]);
    if(pending.error||execs.error)return;
    const stores=[...new Map((pending.data||[]).filter(r=>r.falta_ejecutivo&&r.origen_codigo).map(r=>[r.origen_codigo,r])).values()];
    if(!stores.length)return;
    const modal=Review.dialog('Estas tiendas no tienen ejecutivo',`<form><div style="display:grid;gap:8px">${stores.map((r,i)=>`<label style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;align-items:center">${esc(r.comercio)}<select class="control" style="width:100%;min-width:0" name="store${i}"><option value="">Completar después</option>${(execs.data||[]).map(e=>`<option value="${esc(e.id)}">${esc(e.nombre)}</option>`).join('')}</select></label>`).join('')}</div><p role="alert"></p><div class="actions"><button class="btn primary" type="submit">Guardar y liquidar</button><button class="btn secondary" type="button" data-later>Completar después</button></div></form>`);
    modal.querySelector('[data-later]').onclick=async()=>{modal.close();await loadBatches();await openDetail(lotId);await $('calculate').onclick();};
    modal.querySelector('form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget;form.querySelector('button').disabled=true;
      try{for(const [i,r] of stores.entries()){const chosen=form.elements['store'+i].value;if(!chosen)continue;const saved=await sb.rpc('tesoreria_asignar_ejecutivo',{p_origen:r.origen_codigo,p_anterior:r.ejecutivo_actual||null,p_ejecutivo:chosen});if(saved.error)throw saved.error;}
       modal.close();await loadBatches();await openDetail(lotId);await $('calculate').onclick();
      }catch(error){form.querySelector('[role=alert]').textContent=error.message;form.querySelector('button').disabled=false;}
    };
  }
}());
