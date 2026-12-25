(function () {
  "use strict";
  const $ = (s) => document.querySelector(s),
    esc = (v) =>
      String(v ?? "—").replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[c],
      );
  const cop = (v) =>
      new Intl.NumberFormat("es-CO", {
        style: "currency",
        currency: "COP",
        maximumFractionDigits: 0,
      }).format(Number(v) || 0),
    date = (v) => (v ? String(v).slice(0, 10) : "—");
  const shortId = (v) =>
    String(v || "")
      .split("-")[0]
      .toUpperCase() || "—";
  const platformName = (v) =>
    v === "alo"
      ? "ALO Credit"
      : v === "payjoy"
        ? "PayJoy"
        : v === "krediya"
          ? "Krediya"
          : v === "addi"
            ? "Addi"
          : String(v || "—");
  const bogotaDateTime = (v) =>
    v
      ? new Intl.DateTimeFormat("es-CO", {
          dateStyle: "short",
          timeStyle: "short",
          timeZone: "America/Bogota",
        }).format(new Date(v))
      : "—";
  const TYPES = {
    b2b: [
      ["pago_proveedor", "Pago a proveedor"],
      ["otra_obligacion_b2b", "Otra obligación B2B autorizada"],
    ],
    tercerizacion: [
      ["gasto_administrativo", "Gasto administrativo"],
      ["gasto_financiero", "Gasto financiero"],
      ["impuesto", "Impuesto"],
      ["retiro_socios", "Retiro de socios"],
      ["otro_movimiento_autorizado", "Otro movimiento autorizado"],
    ],
  };
  let preparation, financialRecorder, pendingFinancialId = null, financialAccessError = false;
  let sb,
    profile,
    data = {},
    initialized = false,
    pendingPaymentIds = [],
    selectedCompensationId = null,
    treasuryView = "operational",
    cobros,
    clients,
    expenses;
  const PAYMENT_COLUMNS = "*,liquidation_beneficiaries(id,nombre,identificacion,tipo,origen_codigo),beneficiary_bank_accounts(id,banco,tipo_cuenta,numero_cuenta,validada),liquidations(id,plataforma,fecha_corte,estado,frozen_at,approved_at,approved_by),payment_items(operation_id,concepto,valor,liquidation_operations(ejecutivo_id,ejecutivos(nombre)))";
  const PAYMENT_AUTH_STORAGE = 'kora-payment-authorization-pending-v1';
  const paymentAuthorizationStates = new Map();
  try {
    const saved = JSON.parse(sessionStorage.getItem(PAYMENT_AUTH_STORAGE) || '{}');
    for (const [id, baseline] of Object.entries(saved)) {
      if (/^[0-9a-f-]{36}$/i.test(id) && baseline && typeof baseline === 'object')
        paymentAuthorizationStates.set(id, { phase: 'uncertain', beneficiaryId: baseline.beneficiary_id, baseline });
    }
  } catch { /* La autorización sigue bloqueada en esta página aunque el navegador no permita guardar sesión. */ }
  function persistPaymentAuthorizationStates() {
    try {
      const pending = {};
      for (const [id, state] of paymentAuthorizationStates) if (state.baseline) pending[id] = state.baseline;
      const value = JSON.stringify(pending);
      sessionStorage.setItem(PAYMENT_AUTH_STORAGE, value);
      return sessionStorage.getItem(PAYMENT_AUTH_STORAGE) === value;
    } catch { return false; }
  }
  function hasOtherAuthorizationForBeneficiary(p) {
    return Boolean(p?.beneficiary_id && [...paymentAuthorizationStates.entries()].some(
      ([id, state]) => id !== p.id && state.beneficiaryId === p.beneficiary_id,
    ));
  }
  function paymentReady(p) {
    return paymentAuthorizationStates.has(p.id) || hasOtherAuthorizationForBeneficiary(p)
      ? { ready: false, reason: 'Verifica el resultado de la autorización' }
      : window.CreditekTesoreriaTercerizacion.paymentReadiness(p);
  }
  let historyData = {}, historyRevision = 0;
  let historySelection = null, historyPage = 1, historyLoadedAt = null;
  let treasuryLoadRevision = 0, treasuryLoadActive = 0;
  const treasuryLoadWaiters = [];
  function runTreasuryLoadTask(task) {
    return new Promise((resolve, reject) => {
      const start = () => {
        treasuryLoadActive++;
        Promise.resolve().then(task).then(resolve, reject).finally(() => {
          treasuryLoadActive--;
          treasuryLoadWaiters.shift()?.();
        });
      };
      if (treasuryLoadActive < 4) start();
      else treasuryLoadWaiters.push(start);
    });
  }
  function runTreasuryLoadTasks(tasks, current = () => true) {
    return Promise.all(tasks.map(task => runTreasuryLoadTask(() => current() ? task() : undefined)));
  }
  const canAuthorize = () =>
    profile?.rol === "gerencia" && profile?.activo !== false;
  const canViewOutgoing = () =>
    Boolean(profile?.es_operador_aliados || profile?.rol === "gerencia");
  function notice(message, error = false) {
    const n = $("#notice");
    n.textContent = message;
    n.className = `notice${error ? " error" : ""}`;
    n.classList.remove("hidden");
    setTimeout(() => n.classList.add("hidden"), 5000);
  }
  function badge(v, label) {
    return `<span class="badge ${esc(v)}">${esc(label || String(v || "—").replaceAll("_", " "))}</span>`;
  }
  function table(head, rows) {
    return `<div class="table-wrap"><table><thead><tr>${head.map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead><tbody>${rows.length ? rows.join("") : '<tr><td colspan="12"><div class="empty">No hay información para los filtros seleccionados.</div></td></tr>'}</tbody></table></div>`;
  }
  function mask(snapshot) {
    const value = snapshot?.account_number || "";
    return value
      ? `${esc(snapshot.bank || "Cuenta")} · •••• ${esc(value.slice(-4))}`
      : "Cuenta pendiente de validar";
  }
  function storeName(code) {
    return (
      data.origins?.find((origin) => origin.codigo === code)?.nombre ||
      code ||
      "—"
    );
  }
  function paymentBusinessName(p) {
    return p.payment_kind === "aliado"
      ? window.CreditekTesoreriaTercerizacion.paymentBusinessName(p, treasuryView === 'history' ? historyData.origins : data.origins)
      : null;
  }
  function paymentExecutiveNames(payments) {
    const rows = Array.isArray(payments) ? payments : [payments];
    return [
      ...new Set(
        rows
          .flatMap((payment) => payment.executive_names || [])
          .map((name) => String(name || "").trim())
          .filter(Boolean),
      ),
    ];
  }
  function commissionCompensation(movement) {
    if (movement.compensation_id) {
      const linked = data.compensations?.find(
        (item) => item.id === movement.compensation_id,
      );
      if (linked) return linked;
    }
    const operationId = String(movement.idempotency_key || "").replace(
      "commission-operation:",
      "",
    );
    return data.compensations?.find(
      (item) => item.operation_id === operationId,
    );
  }
  function missingPaymentData(p) {
    const missing = [];
    if (!p.beneficiary_name || p.beneficiary_name === "Sin nombre")
      missing.push("titular");
    if (!p.beneficiary_identification || p.beneficiary_identification === "—")
      missing.push("identificación");
    if (!p.bank_snapshot?.bank) missing.push("banco");
    if (!p.bank_snapshot?.account_type) missing.push("tipo de cuenta");
    if (!p.bank_snapshot?.account_number) missing.push("número de cuenta");
    return missing;
  }
  function normalizePayment(p) {
    const b =
        p.liquidation_beneficiaries ||
        data.beneficiaries?.find((x) => x.id === p.beneficiary_id) ||
        {},
      bank = p.beneficiary_bank_accounts || {},
      liquidation = p.liquidations || {},
      items = p.payment_items || [];
    const operations = new Set(
      items.map((x) => x.operation_id).filter(Boolean),
    );
    return {
      ...p,
      payment_kind:
        p.payment_kind || (b.tipo === "ejecutivo" ? "ejecutivo" : "aliado"),
      platform_snapshot: p.platform_snapshot || liquidation.plataforma || null,
      cutoff_snapshot: p.cutoff_snapshot || liquidation.fecha_corte || null,
      operations_count: Number(p.operations_count || operations.size),
      concept:
        p.concept ||
        items
          .map((x) => x.concepto)
          .filter(Boolean)
          .join(", ") ||
        "Liquidación aprobada",
      bank_snapshot:
        p.bank_snapshot ||
        (bank.numero_cuenta
          ? {
              bank: bank.banco,
              account_type: bank.tipo_cuenta,
              account_number: bank.numero_cuenta,
              holder: b.nombre,
              holder_identification: b.identificacion,
            }
          : null),
      beneficiary_name: p.bank_snapshot?.holder || b.nombre || "Sin nombre",
      beneficiary_identification: p.bank_snapshot?.holder_identification || b.identificacion || "—",
      origin_code: p.origen_operacion || p.business_snapshot?.code || b.origen_codigo || null,
      business_snapshot: p.business_snapshot || null,
      executive_names: [
        ...new Set(
          items
            .map(
              (item) =>
                item.liquidation_operations?.ejecutivos?.nombre || null,
            )
            .filter(Boolean),
        ),
      ],
    };
  }
  async function safe(query, required = true) {
    const { data, error } = await query;
    if (error) {
      if (required) throw error;
      return [];
    }
    return data || [];
  }
  async function loadAddiCandidates() {
    try {
      const { data: rows, error } = await sb.rpc('addi_compensaciones_candidatas');
      if (error || !Array.isArray(rows)) throw error || new Error('Respuesta incompleta');
      return { rows, status: 'ready' };
    } catch {
      return { rows: [], status: 'error' };
    }
  }
  async function loadCompensations(tableName = "retail_b2b_compensations", columns = "*", dateColumn = "created_at", filter = q => q) {
    const rows = [], ids = new Set();
    let total;
    do {
      const result = await filter(sb.from(tableName).select(columns, { count: "exact" }))
        .order(dateColumn, { ascending: false }).order("id", { ascending: false })
        .range(rows.length, rows.length + 499);
      if (result.error) throw result.error;
      if (!Array.isArray(result.data) || !Number.isInteger(result.count)
        || (total !== undefined && result.count !== total)) {
        throw new Error("No fue posible cargar el historial completo de abonos. Actualiza Tesorería.");
      }
      total = result.count;
      for (const row of result.data) {
        if (!row.id || ids.has(row.id)) throw new Error("El historial de abonos cambió durante la consulta. Actualiza Tesorería.");
        ids.add(row.id);
        rows.push(row);
      }
      if ((result.data.length === 0 && rows.length < total) || rows.length > total)
        throw new Error("La consulta de abonos está incompleta. Actualiza Tesorería.");
    } while (rows.length < total);
    return rows;
  }
  async function loadRecoveryRows(table) {
    const rows=[];
    for (;;) {
      const result=await sb.from(table).select('*').order('id').range(rows.length,rows.length+499);
      if(result.error) throw result.error;
      rows.push(...result.data);
      if(result.data.length<500) return rows;
    }
  }
  async function loadOwnStoreOperations() {
    const rows = [];
    for (;;) {
      const result = await sb.from("liquidation_operations")
        .select("id,liquidation_id,origen_codigo,imei,referencia,modelo,operation_at,reconocida,liquidations(id,plataforma,fecha_corte,estado)")
        .eq("tipo_establecimiento", "propia")
        .order("operation_at", { ascending: false })
        .range(rows.length, rows.length + 499);
      if (result.error) throw result.error;
      rows.push(...result.data);
      if (result.data.length < 500) return rows;
    }
  }
  // Cartera vigente, independiente del corte/plataforma de cada compensación.
  // No se modifica account_balance_after: permanece como evidencia histórica.
  async function loadCurrentStoreBalances() {
    const rows = [], ids = new Set();
    let total;
    try {
      do {
        const result = await sb.from('cuenta_corriente')
          .select('id,tienda_codigo,tipo,monto', { count: 'exact' })
          .order('id').range(rows.length, rows.length + 499);
        if (result.error || !Array.isArray(result.data) || !Number.isInteger(result.count)
          || (total !== undefined && total !== result.count)) throw new Error('Cartera incompleta');
        total = result.count;
        for (const row of result.data) {
          if (row.id == null || ids.has(row.id)) throw new Error('Cartera cambió durante la consulta');
          ids.add(row.id);
          rows.push(row);
        }
        if ((!result.data.length && rows.length < total) || rows.length > total) throw new Error('Cartera incompleta');
      } while (rows.length < total);
      return window.CreditekTesoreriaTercerizacion.saldosActualesTiendas(rows);
    } catch {
      return null;
    }
  }
  async function load() {
    const revision = ++treasuryLoadRevision, view = treasuryView;
    if (treasuryView === "history") { resetHistory(); return; }
    if (preparation && treasuryView === "operational") await preparation.mount($("#paymentDataPending"));
    const [
      balances,
      destinations,
      payments,
      beneficiaries,
      compensations,
      ownStoreOperations,
      movements,
      suppliers,
      invoices,
      profiles,
      origins,
      rectifications,
      recoveries,
      recoveryApplications,
      reversions,
      currentStoreBalances,
      financialEntries,
      addiLiquidations,
      addiCandidatesResult,
      paymentDestinationCorrections,
      savedDispatches,
      supplierBankPayments,
      liquidations,
    ] = await runTreasuryLoadTasks([
      () => safe(sb.from("treasury_unit_balances").select("*"), true),
      () => safe(sb.from("liquidation_treasury_destinations").select("*")),
      () => loadCompensations("payment_orders",
            PAYMENT_COLUMNS,
      ),
      () => safe(
        sb
          .from("liquidation_beneficiaries")
          .select("id,nombre,identificacion,tipo"),
      ),
      () => loadCompensations(),
      () => loadOwnStoreOperations(),
      () => loadCompensations("treasury_movements", "*,aliados_gastos_operativos!treasury_movements_aliados_gasto_id_fkey(plataforma)"),
      () => safe(sb.from("proveedores").select("id,nombre").eq("activo", true)),
      () => safe(
        sb
          .from("facturas_proveedor")
          .select("id,proveedor_id,numero,saldo")
          .gt("saldo", 0),
      ),
      () => safe(sb.from("perfiles").select("id,nombre")),
      () => safe(sb.from("origenes").select("codigo,nombre").eq("activo", true)),
      () => safe(sb.from("liquidation_adjustments").select("id,liquidation_id,new_value,estado").eq("field_name", "krediya_bonos_rectificados")),
      () => loadRecoveryRows('aliados_recuperaciones'),
      () => loadRecoveryRows('aliados_cruces_recuperacion'),
      () => loadRecoveryRows('aliados_reversiones'),
      () => loadCurrentStoreBalances(),
      () => financialRecorder ? loadCompensations('financial_entries') : Promise.resolve([]),
      () => ['gerencia', 'auditoria'].includes(profile?.rol)
        ? safe(sb.rpc('addi_tesoreria_listar'))
        : Promise.resolve([]),
      () => view === 'storeMovements' && ['gerencia', 'auditoria'].includes(profile?.rol)
        ? loadAddiCandidates()
        : Promise.resolve({ rows: [], status: view === 'storeMovements' ? 'restricted' : 'not_loaded' }),
      () => loadRecoveryRows('payment_destination_corrections'),
      () => loadCompensations('payment_dispatches','*,payment_dispatch_items(*)'),
      () => financialRecorder ? loadCompensations('banco_creditek_pagos_proveedor','*,proveedores(id,nombre,nit)','solicitado_at') : Promise.resolve([]),
      () => loadCompensations('liquidations', 'id,plataforma,fecha_corte', 'fecha_corte'),
    ], () => revision === treasuryLoadRevision && view === treasuryView).catch(error => {
      if (revision !== treasuryLoadRevision || view !== treasuryView) return [];
      throw error;
    });
    if (revision !== treasuryLoadRevision || view !== treasuryView) return;
    const dispatches=window.CreditekPagosUnificados.projectAllyDispatches(savedDispatches,payments);
    const transfers=await window.CreditekPagosUnificados.fileTransfers(payments,dispatches,
      ids=>loadCompensations('liquidation_source_rows','id,liquidation_id,file_id','liquidation_id',q=>q.in('liquidation_id',ids)));
    if (revision !== treasuryLoadRevision || view !== treasuryView) return;
    data = {
      balances,
      destinations,
      payments: [],
      beneficiaries,
      compensations,
      ownStoreOperations,
      movements,
      suppliers,
      invoices,
      profiles,
      origins,
      rectifications,
      recoveries,
      reversions,
      recoveryApplications,
      currentStoreBalances,
      financialEntries,
      addiLiquidations,
      addiCandidates: addiCandidatesResult.rows,
      addiCandidatesStatus: addiCandidatesResult.status,
      paymentDestinationCorrections,
      dispatches,
      supplierBankPayments,
      liquidations,
    };
    data.payments = payments.map(p => transfers.has(p.id)
      ? {...normalizePayment(p),[p.payment_kind==='aliado'?'ally_transfer':'executive_transfer']:transfers.get(p.id)} : normalizePayment(p));
    data.dispatches.forEach(d=>d.payment_dispatch_items.sort((a,b)=>a.position-b.position));
    fillCompensationStores();
    render();
    $('#supplierBankAuthorized').innerHTML = window.CreditekPagosUnificados.supplierCards(supplierBankPayments,cop,
      new Set(dispatches.flatMap(d=>d.payment_dispatch_items.map(i=>i.report_ref)))) || '<p>No hay pagos a proveedores autorizados pendientes de giro.</p>';
    fillSuppliers();
    document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));
  }
  function filtered(items) {
    const platform = $("#platform").value,
      cutoff = $("#cutoff").value,
      status = $("#status").value,
      q = $("#search").value.trim().toLowerCase();
    return items.filter(
      (x) =>
        (!platform ||
          x.platform_snapshot === platform ||
          x.platform === platform) &&
        (!cutoff || x.cutoff_snapshot === cutoff || x.cutoff_date === cutoff) &&
        (!status || x.status === status || x.estado === status) &&
        (!q ||
          JSON.stringify([
            x.concept,
            x.concepto,
            x.beneficiary,
            x.beneficiary_name,
            x.beneficiary_identification,
            x.bank_snapshot?.holder,
            x.bank_snapshot?.holder_identification,
            paymentBusinessName(x),
            x.store_code,
            data.beneficiaries.find((b) => b.id === x.beneficiary_id)?.nombre,
          ])
            .toLowerCase()
            .includes(q)),
    );
  }
  function fillCompensationStores() {
    const select = $("#compensationStore"), previous = select.value;
    const stores = window.CreditekTesoreriaTercerizacion.tiendasCompensaciones(data.compensations, data.origins);
    select.innerHTML = '<option value="">Todas las tiendas</option>' + stores
      .map(store => `<option value="${esc(store.codigo)}">${esc(store.nombre)}</option>`).join("");
    select.value = stores.some(store => store.codigo === previous) ? previous : "";
  }
  function compensationView() {
    return movementView(data.compensations.filter(x => x.applied_at && !x.reversed_at && (x.accepted_at || x.legacy_applied))
      .map(x => ({ ...x, created_at: x.applied_at })));
  }
  function movementView(rows) {
    return window.CreditekTesoreriaTercerizacion.filtrarMovimientosTiendas(rows, {
      tienda: $("#compensationStore").value,
      desde: $("#compensationFrom").value,
      hasta: $("#compensationTo").value,
      plataforma: $("#compensationPlatform").value,
      imei: $("#compensationImei").value,
      valor: $("#compensationAmount").value,
    });
  }
  function paymentAction(p, missing) {
    const authorization = paymentAuthorizationStates.get(p.id);
    if (authorization?.phase === 'working')
      return '<span role="status" aria-live="polite">Autorizando…</span><button class="btn primary" disabled aria-busy="true">Autorizando…</button>';
    if (authorization?.phase === 'checking')
      return '<span role="status" aria-live="polite">Comprobando estado…</span><button class="btn primary" disabled aria-busy="true">Comprobando…</button>';
    if (authorization?.phase === 'uncertain')
      return `<span class="approval-pending" role="status">Resultado por confirmar. No vuelvas a autorizar.</span><button class="btn secondary" data-check-payment-authorization="${esc(p.id)}">Comprobar estado</button>`;
    if (hasOtherAuthorizationForBeneficiary(p))
      return '<span class="approval-pending" role="status">Otra autorización de este beneficiario está en proceso o por confirmar.</span>';
    if (p.historico_inicial) return "";
    if (p.estado === 'pagado' && !p.soporte_path)
      return `<button class="btn primary" data-payment="${p.id}" data-next="pagado">Adjuntar soporte pendiente</button>`;
    if (missing.length)
      return `<button class="btn primary" data-complete="${p.id}">Completar datos</button>`;
    if (!window.CreditekTesoreriaTercerizacion.loteAutorizado(p))
      return `<span class="approval-pending">${esc(window.CreditekTesoreriaTercerizacion.paymentReadiness(p).reason)}. Primero: Auditoría revisa y Gerencia aprueba la liquidación.</span>`;
    if (['pendiente','programado'].includes(p.estado) && !window.CreditekTesoreriaTercerizacion.pagoAutorizado(p))
      return canAuthorize()
        ? `<button class="btn primary" data-authorize-payment="${p.id}">Autorizar pago</button>`
        : '<span class="approval-pending">Pendiente de autorización individual de Gerencia</span>';
    if (window.CreditekTesoreriaTercerizacion.paymentReadiness(p).ready)
      return `<button class="btn primary" data-payment="${p.id}" data-next="pagado">Adjuntar soporte y registrar</button>`;
    if (p.estado === 'programado') return `<span class="approval-pending">${esc(window.CreditekTesoreriaTercerizacion.paymentReadiness(p).reason)}</span>`;
    return "";
  }
  function isClosedPayment(p) {
    return window.CreditekTesoreriaTercerizacion.paymentQueue(p) === "history";
  }
  function paymentHistoryRange() {
    const from = $("#historyFrom")?.value || "";
    const to = $("#historyTo")?.value || "";
    return { from, to, invalid:Boolean(from && to && from > to) };
  }
  async function loadHistorySlice({kind, from, to}, vigente) {
    // FECHA_PAGADA y emisión son instantes; los cortes y movement_date son fechas civiles.
    const start = from + 'T05:00:00.000Z';
    const end = new Date(new Date(to + 'T05:00:00.000Z').getTime() + 86400000).toISOString();
    const instants = (q, col) => q.gte(col, start).lt(col, end);
    const days = (q, col) => q.gte(col, from).lte(col, to);
    const paginas = (table, columns, order, filter) => loadCompensations(table, columns, order, q => {
      if (!vigente()) throw new Error('Cambió la consulta de Tesorería.');
      return filter(q);
    });
    if (kind === 'expenses') {
      const movements = await paginas('treasury_movements','*','movement_date',
        q => days(q,'movement_date').not('aliados_gasto_id','is',null).in('status',['pagado','conciliado','rechazado','anulado']));
      return { movements };
    }
    if (kind === 'dispatches') {
      const columns = '*,payment_dispatch_items(*)';
      const groups = await Promise.all([
        paginas('payment_dispatches',columns,'original_issued_at',q => instants(q,'original_issued_at')),
        paginas('payment_dispatches',columns,'created_at',q => instants(q.is('original_issued_at',null),'created_at')),
      ]);
      if (!vigente()) return {};
      const dispatches = groups.flat(), liveOrders=[];
      const supports = new Map();
      const bySource = new Map();
      for (const d of dispatches) {
        const items = d.payment_dispatch_items || [];
        items.sort((a,b)=>a.position-b.position);
        for (const item of items) {
          const id = item.snapshot?.id;
          if (!id) continue;
          const prefix = String(item.report_ref || '').split('-')[0];
          if (!bySource.has(prefix)) bySource.set(prefix, new Set());
          bySource.get(prefix).add(id);
        }
      }
      const sources = {PO:['payment_orders','soporte_path'], TM:['treasury_movements','support_path']};
      if (financialRecorder) {
        sources.BP = ['banco_creditek_pagos_proveedor','soporte_path'];
        sources.FIN = ['financial_entries','support_path'];
      }
      for (const [prefix, ids] of bySource) {
        if (!Object.hasOwn(sources,prefix)) continue;
        const [table, path] = sources[prefix];
        const values = [...ids];
        for (let i=0; i<values.length; i+=100) {
          if (!vigente()) return {};
          const columns=prefix==='PO'
            ? 'id,liquidation_id,beneficiary_id,bank_account_id,bank_snapshot,payment_kind,platform_snapshot,cutoff_snapshot,estado,valor,authorized_by,authorized_at,fecha_pagada,paid_by,soporte_path,recovery_review_required,historico_inicial'
            : 'id,'+path;
          const rows = await safe(sb.from(table).select(columns).in('id',values.slice(i,i+100)));
          if(prefix==='PO') liveOrders.push(...rows);
          for (const row of rows) if (row[path]) supports.set(prefix+'-'+row.id,row[path]);
        }
      }
      return {dispatches:window.CreditekPagosUnificados.projectAllyDispatches(dispatches,liveOrders), supports};
    }
    const legacy = q => q.eq('historico_inicial',true).is('fecha_pagada',null);
    const groups = await Promise.all([
      paginas('payment_orders',PAYMENT_COLUMNS,'fecha_pagada',q => instants(q,'fecha_pagada').or('estado.in.(pagado,conciliado),historico_inicial.eq.true')),
      paginas('payment_orders',PAYMENT_COLUMNS,'cutoff_snapshot',q => days(legacy(q),'cutoff_snapshot')),
      paginas('payment_orders',PAYMENT_COLUMNS.replace('liquidations(','liquidations!inner('),'created_at',
        q => days(legacy(q).is('cutoff_snapshot',null),'liquidations.fecha_corte')),
    ]);
    if (!vigente()) return {};
    const payments = groups.flat().map(p => normalizePayment({...p, liquidation_beneficiaries: p.liquidation_beneficiaries || {}}));
    const codes = [...new Set(payments.filter(p=>!p.business_snapshot?.name && !p.business_snapshot?.nombre).map(p=>p.origin_code).filter(Boolean))];
    const origins = [];
    for (let i=0; i<codes.length; i+=100) {
      if (!vigente()) return {};
      origins.push(...await safe(sb.from('origenes').select('codigo,nombre').in('codigo',codes.slice(i,i+100))));
    }
    return {payments, origins};
  }
  function historyRecords(kind) {
    if (kind === "dispatches") return (historyData.dispatches || []).map(d => ({
      id:d.id, date:d.original_issued_at || d.created_at, dispatch:d,
      amount:(d.payment_dispatch_items || []).reduce((n,i) => n + Number(i.snapshot?.valor || 0),0),
      search:[`OP-${String(d.consecutive).padStart(6,'0')}`,d.original_reference,d.note,
        ...(d.payment_dispatch_items || []).flatMap(i => [i.snapshot?.beneficiary_name,i.snapshot?.concept,i.snapshot?.business_name])].join(' '),
    }));
    if (kind === "expenses") return (historyData.movements || []).filter(x => x.aliados_gasto_id &&
      ["pagado","conciliado","rechazado","anulado"].includes(x.status)).map(x => ({
        id:x.id,date:x.movement_date,amount:x.amount,movement:x,
        search:[x.beneficiary,x.concept,x.status].join(' '),
      }));
    return window.CreditekTesoreriaTercerizacion.paymentHistoryRows(historyData.payments || [], {origins:historyData.origins || []})
      .map(row => ({id:row.payment.id,date:row.paidDate,amount:row.payment.valor,paymentRow:row,
        search:[`PO-${shortId(row.payment.id)}`,row.holder,row.identification,row.business,row.payment.concept,platformName(row.payment.platform_snapshot)].join(' ')}));
  }
  function currentHistory() {
    return window.CreditekTesoreriaTercerizacion.historyQuery(
      historySelection ? historyRecords(historySelection.kind) : [], {...historySelection,page:historyPage});
  }
  function historyRows() {
    return historySelection?.kind === "payments" ? currentHistory().rows.map(row => row.paymentRow) : [];
  }
  function historyIndicator(label, value) {
    return `<div class="history-indicator"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
  }
  function resetHistory() {
    historyRevision++; historyData = {}; historySelection = null; historyPage = 1; historyLoadedAt = null;
    if ($("#paymentDetailModal").classList.contains("show")) closePaymentDetail();
    const dialog = document.getElementById('treasuryPaymentReportDialog');
    if (dialog?.open) dialog.close();
    renderPaymentHistory();
  }
  function renderPaymentHistory() {
    const kind = $("#historyKind").value;
    $("#consultPaymentHistory").disabled = !kind;
    const range = paymentHistoryRange();
    $("#historyHeading").textContent = !kind ? "Historial de Tesorería" : kind === "dispatches" ? "Órdenes emitidas" : kind === "expenses" ? "Gastos de Tesorería" : "Pagos realizados";
    $("#historyFreshness").textContent = historyLoadedAt ? `Datos cargados el ${bogotaDateTime(historyLoadedAt)}. Pulsa Consultar para actualizar el resultado.` : "";
    $("#historyFilterError").classList.toggle("hidden", !range.invalid);
    for (const id of ["historyFrom","historyTo"]) {
      $("#"+id).setAttribute("aria-invalid", String(range.invalid));
      $("#"+id).setAttribute("aria-describedby", range.invalid ? "historyFilterError" : "");
    }
    $("#historyScope").textContent = !kind ? "" : kind === "dispatches"
      ? "Fechas de emisión en Colombia. Incluye órdenes de todos los tipos de pago; una orden emitida o un soporte visible no confirma la conciliación bancaria."
      : kind === "expenses" ? "Fechas del movimiento de gastos operativos registrados en Tesorería. Incluye pagados, conciliados, rechazados y anulados. No incluye el módulo de gastos programados; rechazados y anulados no se suman como pagos."
      : "Histórico de giros por persona: fecha del pago registrado. Los históricos iniciales usan su fecha de corte. La descarga incluye todos los resultados de esta consulta.";
    $("#paymentHistoryResults").innerHTML = "";
    $("#paymentDispatchHistory").innerHTML = "";
    $("#historySummary").innerHTML = "";
    $("#historyPagination").classList.add("hidden");
    $("#exportPaymentHistory").disabled = true;
    $("#historyExportActions").classList.toggle("hidden",kind !== "payments");
    if (!historySelection || treasuryView !== "history") {
      $("#historyStatus").textContent = "Selecciona los filtros y pulsa Consultar para ver el detalle.";
      return;
    }
    const result = currentHistory(); historyPage = result.page;
    $("#historyStatus").textContent = result.total
      ? `${result.total} ${result.total === 1 ? "resultado" : "resultados"} · ${historySelection.from && historySelection.to ? historySelection.from+' a '+historySelection.to : historySelection.from ? 'Desde '+historySelection.from : historySelection.to ? 'Hasta '+historySelection.to : 'Todo el historial'}.`
      : "No hay resultados para esta consulta. Prueba otro período o búsqueda.";
    const total = result.rows.reduce((n,row) => n + (row.movement && !['pagado','conciliado'].includes(row.movement.status) ? 0 : Number(row.amount || 0)),0);
    $("#historySummary").innerHTML = historyIndicator(kind === "dispatches" ? "Órdenes encontradas" : "Registros encontrados",result.total)
      + historyIndicator(kind === "dispatches" ? "Valor incluido en las órdenes" : "Valor de pagos registrados",cop(total));
    if (kind === "dispatches") renderDispatchHistory();
    else {
      $("#paymentHistoryResults").innerHTML = result.visible.map(row => {
        if (row.movement) {
          const m=row.movement;
          return `<article class="history-result"><div class="history-result__head"><strong>${esc(m.beneficiary)}</strong><strong>${cop(m.amount)}</strong></div><p>${esc(date(m.movement_date))} · ${esc(m.concept)}</p><p>${badge(m.status)}</p>${movementActions(m)}</article>`;
        }
        const {payment:p,holder,business}=row.paymentRow;
        return `<article class="history-result"><div class="history-result__head"><strong>${esc(business || holder)}</strong><strong>${cop(p.valor)}</strong></div><p>${esc(holder)} · ${esc(window.CreditekTesoreriaTercerizacion.historyDay(row.date))}</p><p>PO-${esc(shortId(p.id))} · ${esc(platformName(p.platform_snapshot))} · ${esc(p.concept)}</p><p>${badge(p.estado,p.historico_inicial?'Histórico pagado':null)}</p><button class="btn secondary" type="button" data-payment-detail="${esc(p.id)}">Ver detalle completo</button></article>`;
      }).join("");
      document.querySelectorAll('#paymentHistoryResults [data-payment-detail]').forEach(b => b.onclick=()=>openPaymentDetail(b.dataset.paymentDetail));
      document.querySelectorAll('#paymentHistoryResults [data-movement]').forEach(b => b.onclick=()=>changeMovement(b.dataset.movement,b.dataset.next));
    }
    $("#exportPaymentHistory").disabled = kind !== "payments" || !result.total || result.invalid;
    $("#historyPagination").classList.toggle("hidden", !result.total);
    $("#historyPage").textContent = `Página ${result.page} de ${result.pages}`;
    $("#historyPrevious").disabled = result.page === 1;
    $("#historyNext").disabled = result.page === result.pages;
  }
  function exportPaymentHistory() {
    const rows = historyRows();
    if (!rows.length)
      return notice("No hay giros para exportar con estos filtros.", true);
    const csv =
      window.CreditekTesoreriaTercerizacion.paymentHistoryCsv(rows);
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    const range = historySelection;
    link.download = "kora-historico-giros-" + (range.from || "inicio") + "-a-" + (range.to || "hoy") + ".csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }
  function paymentsForCurrentView() {
    const payments = data.payments.filter((p) => {
      const usual = treasuryView === "history" ? isClosedPayment(p) : !isClosedPayment(p);
      return paymentAuthorizationStates.has(p.id) ? treasuryView !== 'history' : usual;
    });
    const range = paymentHistoryRange();
    if (treasuryView !== "history" || (!range.from && !range.to)) return payments;
    return window.CreditekTesoreriaTercerizacion
      .paymentHistoryRows(payments, {
        from: range.from,
        to: range.to,
        origins: data.origins || [],
      })
      .map((row) => row.payment);
  }
  const transferMarker=p=>window.CreditekPagosUnificados.markerOf(p);
  function paymentGroups(kind, queue = "authorization") {
    const groups = new Map();
    const source = paymentsForCurrentView().filter((x) => x.payment_kind === kind && (treasuryView === "history" || (paymentAuthorizationStates.has(x.id) ? queue === 'authorization' : window.CreditekTesoreriaTercerizacion.paymentQueue(x) === queue)));
    const visible = treasuryView === "history" ? filtered(source) : source;
    for (const payment of visible) {
      const key = paymentAuthorizationStates.has(payment.id) ? payment.id :
        transferMarker(payment) ? JSON.stringify(transferMarker(payment).refs) :
        // Las liquidaciones sin vínculo de giro no deben compartir comprobante con otro archivo.
        payment.payment_kind==='aliado' && queue==='support' && payment.liquidation_id ? payment.id :
        window.CreditekTesoreriaTercerizacion.paymentGroupKey(payment);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(payment);
    }
    return [...groups.values()].flatMap(group => Array.from({length:Math.ceil(group.length/50)},(_,i)=>group.slice(i*50,i*50+50)));
  }
  function paymentCards(kind, queue = "authorization") {
    const groups = paymentGroups(kind, queue);
    if (!groups.length)
      return '<div class="empty">No hay información para los filtros seleccionados.</div>';
    return `<div class="payment-list">${groups
      .map((group) => {
        const p = group[0],
          ids = group.map((x) => x.id).join(","),
          missing = [...new Set(group.flatMap(missingPaymentData))],
          authorized = group.every((x) => !paymentAuthorizationStates.has(x.id) && window.CreditekTesoreriaTercerizacion.pagoAutorizado(x)),
          total = group.reduce((n, x) => n + Number(x.valor), 0),
          operations = group.reduce(
            (n, x) => n + Number(x.operations_count),
            0,
          ),
          business = paymentBusinessName(p),
          executives = paymentExecutiveNames(group),
          executiveText = executives.length
            ? esc(executives.join(", "))
            : '<span class="approval-pending">Sin ejecutivo asignado</span>',
          issued = group.map(x=>dispatchItem(`PO-${x.id}`)).filter(Boolean),
          reported = issued.filter(x=>x.reported_paid),
          action = transferMarker(p) && (!completeTransfer(group) || !group.every(x=>paymentReady(x).ready) ||
              (issued.length && (issued.length!==group.length || new Set(issued.map(i=>i.dispatch_id)).size!==1 ||
                (reported.length && reported.length!==group.length))))
            ? '<span class="approval-pending">Verifica el giro completo antes de registrar el soporte.</span>'
            : group.length > 1 && group.every(x => paymentReady(x).ready)
              ? `<button class="btn primary" data-payment-group="${ids}">Adjuntar soporte y registrar</button>`
              : paymentAction(p, missing);
        return `<article class="payment-card">
  <div class="payment-card__top"><div><div class="payment-card__title">${business ? `${esc(business)} <span class="payment-card__holder">· Titular: ${esc(p.beneficiary_name)}</span>` : esc(p.beneficiary_name)}</div><div class="payment-card__ref">${group.length > 1 ? `${transferMarker(p) ? "1 giro · " : ""}${group.length} órdenes consolidadas` : `Orden PO-${shortId(p.id)}`} · ${esc([...new Set(group.map((x) => platformName(x.platform_snapshot)))].join(", "))}</div></div>${p.historico_inicial ? badge("pagado", "Histórico pagado") : badge(p.estado)}</div>
  <p class="payment-card__ref">Liquidación: ${window.CreditekTesoreriaTercerizacion.loteAutorizado(p)?'aprobada':'pendiente de aprobación'} · Pago: ${esc(p.estado)}</p>
  ${kind === "aliado" ? `<p class="payment-card__executive"><strong>${executives.length > 1 ? "Ejecutivos" : "Ejecutivo"}:</strong> ${executiveText}</p>` : ""}
  <div class="payment-card__grid"><div class="payment-field"><small>${kind === "ejecutivo" ? "Bonificación total" : "Valor total a girar"}</small><strong>${cop(total)}</strong></div><div class="payment-field"><small>${kind === "ejecutivo" ? "Periodos" : "Cortes"}</small><strong>${esc([...new Set(group.map((x) => date(x.cutoff_snapshot)))].join(", "))}</strong></div><div class="payment-field"><small>Operaciones</small><strong>${operations}</strong></div><div class="payment-field"><small>Cuenta destino</small><strong>${mask(p.bank_snapshot)}</strong>${missing.length ? `<span class="approval-pending">Falta: ${esc(missing.join(", "))}</span>` : ""}</div></div>
  ${issued.length ? `<p class="approval-pending">${issued.length} de ${group.length} pagos ya incluidos en una orden. Consulta la misma orden antes de girar.${reported.length ? ` ${reported.length} ${reported.length === 1 ? "pago informado como girado" : "pagos informados como girados"}: verifica el soporte y no repitas esas transferencias.` : ''}</p>` : ''}
  ${group.length > 1 ? `<div class="payment-card__orders">${group.map((x) => `<span>PO-${shortId(x.id)} · ${date(x.cutoff_snapshot)} · ${cop(x.valor)}</span>`).join("")}</div>` : ""}
  ${(data.recoveryApplications||[]).some(a=>group.some(x=>x.id===a.payment_order_id))?`<p>Descuentos por anulaciones: ${cop((data.recoveryApplications||[]).filter(a=>group.some(x=>x.id===a.payment_order_id)).reduce((n,a)=>n+Number(a.importe),0))}. ${total===0?'Sin giro bancario.':'El valor a girar ya incluye estos descuentos.'}</p>`:''}
<div class="payment-card__actions"><div class="${p.historico_inicial || authorized ? "approval-ok" : "approval-pending"}">${paymentAuthorizationStates.has(p.id) ? "Autorización en proceso o por confirmar" : p.historico_inicial ? "Cerrado antes del inicio operativo · no requiere soporte" : authorized ? `Pago autorizado por Gerencia · ${esc(bogotaDateTime(p.authorized_at))}` : "Sin autorización de Gerencia"}</div><div class="payment-actions"><button class="btn secondary" data-payment-detail="${p.id}">Ver detalle completo</button>${action}</div></div>
 </article>`;
      })
      .join("")}</div>`;
  }
  let ultimaVistaNotificada;
  function render() {
    if (ultimaVistaNotificada !== treasuryView) {
      ultimaVistaNotificada = treasuryView;
      document.dispatchEvent(new CustomEvent('kora-tesoreria-vista',{detail:treasuryView}));
    }
    let recoverySummary=$('#recoverySummary');
    if(!recoverySummary){recoverySummary=document.createElement('section');recoverySummary.id='recoverySummary';recoverySummary.className='card';$('#outgoingContent').before(recoverySummary);}
    const recoveries=(data.recoveries||[]).filter(d=>d.origen==='beneficio_entregado'&&Number(d.importe)>Number(d.recuperado));
    const debtGroups=new Map();
    for(const d of recoveries){const amount=Number(d.importe)-Number(d.recuperado);debtGroups.set(d.beneficiary_id,(debtGroups.get(d.beneficiary_id)||0)+amount);}
    recoverySummary.hidden=!recoveries.length || treasuryView !== "operational";
    recoverySummary.innerHTML=`<h2>Dinero por recuperar · todos los cortes</h2><p>Se cruza con los próximos pagos del mismo beneficiario. Si no tiene pagos, Gestión debe cobrarlo. No representa dinero ya recuperado.</p><strong>${cop([...debtGroups.values()].reduce((n,v)=>n+v,0))}</strong><details><summary>Ver ${debtGroups.size} beneficiarios</summary>${[...debtGroups].map(([id,value])=>`<p>${esc(data.beneficiaries.find(b=>b.id===id)?.nombre||'Beneficiario sin nombre')} · ${cop(value)}</p>`).join('')}</details>`;
    let correction = $("#rectificationSummary");
    if (!correction) {
      correction = document.createElement("section");
      correction.id = "rectificationSummary";
      correction.className = "card";
      $("#outgoingContent").before(correction);
    }
    const differences = (data.rectifications || []).filter(x => x.estado === "aprobado")
      .flatMap(x => (x.new_value?.diferencias_pagos || []).filter(d => d.estado === "pendiente_validacion_soporte"));
    correction.classList.toggle("hidden", !differences.length || ["cobros", "clients", "expenses", "history"].includes(treasuryView));
    correction.innerHTML = differences.length ? `<h3>Krediya · ajuste numérico aplicado</h3><p>Mayte: validar soportes de ${cop(differences.reduce((n, d) => n + Number(d.diferencia || 0), 0))}. No es un nuevo pago ni dinero recuperado.</p><details><summary>Ver diferencias</summary>${differences.map(d => `<p>${esc(d.nombre)}: registrado ${cop(d.pagado)} · bono correcto ${cop(d.bono_correcto)} · diferencia ${cop(d.diferencia)}</p>`).join("")}</details>` : "";
    $("#cobrosPanel").classList.toggle("hidden",treasuryView!=="cobros");
    $("#clientsContent").classList.toggle("hidden",treasuryView!=="clients");
    $("#expensesContent").classList.toggle("hidden",treasuryView!=="expenses");
    $("#paymentDataPending").classList.toggle("hidden",treasuryView!=="operational" || !$("#paymentDataPending").innerHTML);
    $("#outgoingContent").classList.toggle("hidden",["cobros","clients","expenses"].includes(treasuryView));
    $("#paymentReport").classList.toggle("hidden",treasuryView!=="operational");
    $("#refresh").classList.toggle("hidden",treasuryView==="history");
    $("#historyTools").classList.toggle("hidden",treasuryView!=="history");
    $("#showStoreMovements").classList.toggle("active", treasuryView === "storeMovements");
    $("#storeMovementsContent").classList.toggle("hidden", treasuryView !== "storeMovements");
    $("#paymentSections").classList.toggle("hidden", !["operational", "supports"].includes(treasuryView));
    for (const id of ["supplierBankApprovalSection", "allyAuthorizationSection", "executiveAuthorizationSection", "pendingExpenseSection"]) {
      const section = $("#" + id);
      section.classList.toggle("hidden", treasuryView !== "operational");
    }
    for (const id of ["authorizedPaymentsSection", "expenseSupportsSection"]) $("#" + id).classList.toggle("hidden", treasuryView !== "supports");
    $("#showPaymentSupports").classList.toggle("active", treasuryView === "supports");
    $("#supplierPaymentsSection").classList.toggle("hidden", treasuryView !== "suppliers");
    $("#showSupplierPayments").classList.toggle("active", treasuryView === "suppliers");
    $("#dispatchOverview").classList.toggle("hidden", treasuryView !== "operational");

    $("#generalFilters").classList.toggle("hidden", ["storeMovements", "expenses", "history", "suppliers", "supports"].includes(treasuryView));
    $("#metrics").classList.toggle("hidden", ["storeMovements", "expenses", "history", "suppliers", "supports"].includes(treasuryView));
    $("#showClients").classList.toggle("active",treasuryView==="clients");
    $("#showExpenses").classList.toggle("active",treasuryView==="expenses");
    $("#showCobros").classList.toggle("active",treasuryView==="cobros");
    $("#showOperational").classList.toggle("active",treasuryView==="operational");
    $("#showHistory").classList.toggle("active",treasuryView==="history");
    if(["cobros","clients","expenses"].includes(treasuryView))return;
    renderPaymentHistory();
    if (treasuryView === "history") return;
    renderDispatchOverview();
    const period = window.CreditekTesoreriaTercerizacion;
    const selectedMonth = $("#metricMonth").value || period.mesBogota();
    const selectedPlatform = $("#platform").value;
    const inMonth = (value) => period.enMes(value, selectedMonth);
    const liquidationById = new Map((data.liquidations || []).map((x) => [x.id, x]));
    const compensationById = new Map((data.compensations || []).map((x) => [x.id, x]));
    const unlinkedDestinations = (data.destinations || []).filter((x) =>
      !liquidationById.get(x.liquidation_id)?.fecha_corte).length;
    const destinationRows = (data.destinations || []).filter((x) => {
      const liquidation = liquidationById.get(x.liquidation_id);
      return liquidation && inMonth(liquidation.fecha_corte)
        && (!selectedPlatform || liquidation.plataforma === selectedPlatform);
    });
    const addiRows = selectedPlatform && selectedPlatform !== "addi" ? []
      : (data.addiLiquidations || []).filter((x) => inMonth(x.fecha_venta));
    const compensationRows = (data.compensations || []).filter((x) =>
      !x.reversed_at && inMonth(x.cutoff_date)
      && (!selectedPlatform || x.platform === selectedPlatform));
    const movementPlatform = (movement) => liquidationById.get(movement.liquidation_id)?.plataforma
      || compensationById.get(movement.compensation_id)?.platform || null;
    const monthMovements = (data.movements || []).filter((x) =>
      x.unit === "tercerizacion" && ["pagado", "conciliado"].includes(x.status)
      && inMonth(x.movement_date)
      && (!selectedPlatform || movementPlatform(x) === selectedPlatform));
    const pendingForPlatform = (x) => !selectedPlatform || x.platform_snapshot === selectedPlatform;
    const ledgerBalance = Number(data.balances.find((x) => x.unit === "tercerizacion")?.balance || 0),
      reversedProfit = Math.max(0,data.reversions.reduce((n,r)=>n+Number(r.treasury_adjustment),0));
    const out = ledgerBalance - reversedProfit,
      ally = data.payments.filter(
        (x) =>
          pendingForPlatform(x) &&
          !isClosedPayment(x) &&
          x.payment_kind === "aliado" &&
          !["pagado", "conciliado"].includes(x.estado),
      ),
      exec = data.payments.filter(
        (x) =>
          pendingForPlatform(x) &&
          !isClosedPayment(x) &&
          x.payment_kind === "ejecutivo" &&
          !["pagado", "conciliado"].includes(x.estado),
      );
    const received = destinationRows.reduce(
        (n, x) => n + Number(x.received_from_platform || 0),
        0,
      ) + addiRows.reduce(
        (n, x) => n + Number(x.neto_estimado || 0), 0,
      ),
      comp = destinationRows.reduce(
        (n, x) => n + Number(x.total_b2b_compensations || 0),
        0,
      ) + compensationRows.filter(
        (x) => x.platform === "addi",
      ).reduce((n, x) => n + Number(x.compensation_value || 0), 0),
      pendingB2B = data.compensations
        .filter((x) => !x.applied_at && !x.reversed_at && (!selectedPlatform || x.platform === selectedPlatform))
        .reduce((n, x) => n + Number(x.compensation_value || 0), 0),
      outsourcingCredits = monthMovements
        .filter((x) => x.direction === "credit")
        .reduce((n, x) => n + Number(x.amount), 0),
      expenses = monthMovements
        .filter((x) => x.direction === "debit")
        .reduce((n, x) => n + Number(x.amount), 0);
    const historicalMovementTotals = (data.movements || []).filter((x) =>
      x.unit === "tercerizacion" && ["pagado", "conciliado"].includes(x.status));
    const historicalNet = historicalMovementTotals.reduce((n, x) =>
      n + (x.direction === "credit" ? Number(x.amount) : -Number(x.amount)), 0);
    const outsourcingDifference = historicalNet - ledgerBalance;
    const metricCard = ({ label, value, detail, className = "" }) =>
      `<article class="metric ${className}"><small>${esc(label)}</small><strong>${cop(value)}</strong><span class="metric-detail">${esc(detail)}</span></article>`;
    const metricGroup = (heading, detail, cards) =>
      `<div class="metric-group"><h2>${esc(heading)}</h2><p>${esc(detail)}</p><div class="metrics">${cards.map(metricCard).join("")}</div></div>`;
    const monthLabel = new Intl.DateTimeFormat("es-CO", { month: "long", year: "numeric", timeZone: "UTC" })
      .format(new Date(`${selectedMonth}-01T12:00:00Z`));
    $("#metrics").innerHTML = (unlinkedDestinations
      ? `<p role="alert" class="notice error">${unlinkedDestinations} destino(s) sin fecha de corte vinculada. La base calculada del mes puede estar incompleta; revisa los lotes antes de usarla.</p>`
      : "") + metricGroup(`Actividad de ${monthLabel}`,
      "Cifras por fecha de corte o movimiento. Son referencias operativas y contables, no ingresos confirmados en Banco Creditek.", [
        { label: "Base calculada de plataformas", value: received, detail: "Operaciones del mes; no confirma un ingreso bancario." },
        { label: "Compensaciones Retail calculadas para B2B", value: comp, detail: "Del mes seleccionado. Incluye aplicadas y pendientes; no es utilidad B2B.", className: "metric-b2b" },
        { label: "Créditos contabilizados en Tercerización", value: outsourcingCredits, detail: "Créditos del mes en el libro contable; no son consignaciones bancarias.", className: "metric-outsourcing" },
        { label: "Débitos contabilizados en Tercerización", value: expenses, detail: "Débitos del mes en el libro contable.", className: "metric-outsourcing" },
        { label: "Movimiento neto contable del mes", value: outsourcingCredits - expenses, detail: "Créditos menos débitos del mes; no es efectivo en banco.", className: "metric-outsourcing" },
      ]) + metricGroup("Pendientes al día de hoy · incluye arrastre", "Obligaciones aún abiertas, incluso de meses anteriores. No se reducen al mes elegido.", [
        { label: "Pagos pendientes a aliados", value: ally.reduce((n, x) => n + Number(x.valor), 0), detail: "Órdenes aún no cerradas." },
        { label: "Pagos pendientes a ejecutivos", value: exec.reduce((n, x) => n + Number(x.valor), 0), detail: "Bonificaciones aún no cerradas." },
        { label: "Compensaciones pendientes de aplicar a B2B", value: pendingB2B, detail: "Todavía no forman parte del saldo contable B2B.", className: "metric-b2b" },
      ]) + metricGroup("Saldo contable actual · todos los meses", "No se reinicia al cambiar de mes ni equivale al saldo bancario. Consulta Banco Creditek para movimientos de dinero real.", [
        { label: "Saldo neto contable de Tercerización", value: out, detail: "Saldo acumulado del libro de Tesorería; no es efectivo disponible en banco.", className: "metric-outsourcing" },
        ...(reversedProfit > 0.01 ? [{ label: "Utilidad reversada por anulación", value: reversedProfit, detail: "Ya descontada del saldo neto de Tercerización; no es una salida adicional de dinero.", className: "metric-outsourcing" }] : []),
        ...(Math.abs(outsourcingDifference) > 0.01 ? [{ label: "Diferencia por conciliar · Tercerización", value: outsourcingDifference, detail: "El histórico de movimientos no coincide con el saldo contable antes de ajustes por anulaciones; revisar antes de usarlo.", className: "metric-outsourcing" }] : []),
        ...(out < 0 ? [{ label: "Faltante operativo por anulaciones", value: -out, detail: "Valor por cubrir antes de nuevas salidas.", className: "metric-outsourcing" }] : []),
      ]);
    $("#allyPayments").innerHTML = paymentCards("aliado");
    $("#executivePayments").innerHTML = paymentCards("ejecutivo");
    const historical = treasuryView === "history";
    $("#allyPaymentsTitle").textContent = historical ? "Histórico de pagos a Aliados" : "Pagos a Aliados · pendientes de autorización";
    $("#executivePaymentsTitle").textContent = historical ? "Histórico de pagos a Ejecutivos" : "Pagos a Ejecutivos · pendientes de autorización";
    $("#authorizedPaymentsSection").classList.toggle("hidden", treasuryView !== "supports");
    $("#authorizedAllyPayments").innerHTML = historical ? "" : paymentCards("aliado", "support");
    $("#authorizedExecutivePayments").innerHTML = historical ? "" : paymentCards("ejecutivo", "support");
    $("#authorizedPaymentsCount").textContent = historical ? 0 : ["aliado", "ejecutivo"].reduce((n, kind) => n + paymentGroups(kind, "support").length, 0);
    const expenseSource = data.movements.filter((x) => {
        if (!x.aliados_gasto_id) return false;
        const closed = ["pagado", "conciliado", "rechazado", "anulado"].includes(x.status);
        return treasuryView === "history" ? closed : !closed;
      });
    const expenseMovements = treasuryView === "history" ? filtered(expenseSource) : expenseSource;
    const financialPending = (data.financialEntries || []).filter(window.CreditekPagosUnificados.approved);
    const expenseCards = rows => rows.length ? `<div class="expense-movement-list">${rows.map(x=>`<article class="expense-movement-card">
      <div><small>Beneficiario · ${date(x.movement_date)}</small><strong>${esc(x.beneficiary)}</strong><span>${esc(x.concept)}</span></div>
      <div><small>Cuenta destino</small><span class="account">${esc(x.destination_account||'Sin cuenta registrada')}</span></div>
      <div><small>Valor</small><strong>${cop(x.amount)}</strong></div>
      <div><small>Estado</small>${badge(x.status,x.status==='programado'&&dispatchItem(`TM-${x.id}`)?(dispatchItem(`TM-${x.id}`).reported_paid?'Girado · pendiente de soporte':'Orden emitida · pendiente de soporte'):null)}</div>
      <div class="expense-movement-action">${x.authorized_by?'<span class="approval-ok">Autorizado por Gerencia</span>':'<span class="approval-pending">Pendiente de Gerencia</span>'}<div>${movementActions(x)}</div></div>
    </article>`).join('')}</div>` : "";
    const awaitingExpense = expenseMovements.filter(x => x.status === "pendiente");
    const supportExpenses = expenseMovements.filter(x => x.status !== "pendiente");
    $("#pendingExpensePayments").innerHTML = expenseCards(awaitingExpense) || '<div class="empty">No hay gastos de Tesorería pendientes de autorización.</div>';
    $("#expensePayments").innerHTML = window.CreditekPagosUnificados.cards(financialPending,cop) + expenseCards(supportExpenses) || '<div class="empty">No hay gastos autorizados pendientes de soporte en esta vista.</div>';
    $("#showOperational").classList.toggle(
      "active",
      treasuryView === "operational",
    );
    $("#showHistory").classList.toggle("active", treasuryView === "history");
    const { rows: visibleCompensations, rangoInvalido } = compensationView();
    const compensatedOperationIds = new Set(
      data.compensations.filter(x => !x.reversed_at).map(x => x.operation_id),
    );
    const unlinkedOperations = (data.ownStoreOperations || []).filter(
      x => x.reconocida !== false && !compensatedOperationIds.has(x.id),
    );
    const pendingCompensations = data.compensations.filter(x => !x.applied_at && !x.reversed_at);
    const linkedAddi = new Set(data.compensations.filter(x => x.addi_liquidacion_id && !x.reversed_at).map(x => x.addi_liquidacion_id));
    const pendingAddiCandidates = (data.addiCandidates || []).filter(x => !linkedAddi.has(x.id));
    const candidateAddiIds = new Set(pendingAddiCandidates.map(x => x.id));
    for (const addi of data.addiLiquidations || []) {
      if (addi.tipo_tienda === 'propia' && !addi.compensacion_id && !candidateAddiIds.has(addi.id)) {
        unlinkedOperations.push({
          origen_codigo: addi.tienda_codigo,
          imei: `Venta Addi #${addi.consecutivo}`,
          addi_id: addi.id,
          liquidation_id: null,
          liquidations: { plataforma: 'addi', estado: 'aprobada', fecha_corte: addi.fecha_venta },
        });
      }
    }
    const awaitingAcceptance = data.compensations.filter(x => x.applied_at && !x.accepted_at && !x.reversed_at && !x.legacy_applied);
    $("#awaitingAcceptanceCount").textContent = awaitingAcceptance.length;
    $("#awaitingAcceptanceSummary").textContent = `${awaitingAcceptance.length} abonos · ${cop(awaitingAcceptance.reduce((sum,x) => sum + Number(x.compensation_value || 0),0))} ya descontados de cartera. No requieren otra aplicación de Gestión.`;
    $("#awaitingAcceptance").innerHTML = awaitingAcceptance.length ? table(
      ["Tienda", "Plataforma", "IMEI", "Abono aplicado", "Fecha de aplicación", "Aplicó", "Estado"],
      awaitingAcceptance.map(x => `<tr><td>${esc(storeName(x.store_code))}</td><td>${esc(platformName(x.platform))}</td><td>${esc(x.imei || '—')}</td><td>${cop(x.compensation_value)}</td><td>${esc(bogotaDateTime(x.applied_at))}</td><td>${esc(data.profiles?.find(p => p.id === x.applied_by)?.nombre || 'Consultar registro de aplicación')}</td><td>${badge('pendiente', 'Pendiente de aceptación de la tienda')}</td></tr>`),
    ) : '<div class="empty">No hay abonos nuevos pendientes de aceptación de la tienda.</div>';
    const pendingForApplication = pendingCompensations.concat(pendingAddiCandidates);
    $("#addiCandidatesStatus").textContent = data.addiCandidatesStatus === 'error'
      ? 'No se pudieron consultar los créditos Addi. Pulsa Actualizar para reintentar; los abonos de otras plataformas siguen disponibles.'
      : data.addiCandidatesStatus === 'restricted'
        ? 'Los créditos Addi se consultan con un usuario de Gerencia o Auditoría.' : '';
    $("#pendingCompensationCount").textContent = ['error', 'restricted'].includes(data.addiCandidatesStatus)
      ? '—' : pendingForApplication.length;
    $("#pendingCompensations").innerHTML = data.addiCandidatesStatus === 'error' && !pendingForApplication.length
      ? '<div class="empty">No se pudo completar la consulta de créditos Addi.</div>' : table(
      ["Seleccionar", "Tienda", "Plataforma", "Corte", "IMEI", "Abono por aplicar"],
      pendingForApplication.map(x => `<tr><td><input type="checkbox" ${x.is_addi_candidate ? 'data-pending-addi' : 'data-pending-compensation'}="${esc(x.id)}" aria-label="Aplicar abono de ${esc(storeName(x.store_code))}"></td><td>${esc(storeName(x.store_code))}</td><td>${esc(platformName(x.platform))}</td><td>${date(x.cutoff_date)}</td><td>${esc(x.imei)}</td><td>${cop(x.compensation_value)}</td></tr>`),
    );
    $("#applyCompensations").disabled = !pendingForApplication.length || !['gerencia','auditoria'].includes(profile?.rol);
    $("#unlinkedCompensations").innerHTML = table(
      ["Tienda", "Plataforma", "Corte", "IMEI / referencia", "Situación", "Consulta"],
      unlinkedOperations.map(x => {
        const liquidation = x.liquidations || {};
        const detail = [x.imei, x.referencia || x.modelo].filter(Boolean).join(" · ") || "Sin referencia";
        const historical = ['cerrada','pagada'].includes(liquidation.estado);
        return `<tr><td>${esc(storeName(x.origen_codigo))}</td><td>${esc(platformName(liquidation.plataforma))}</td><td>${date(liquidation.fecha_corte || x.operation_at)}</td><td>${esc(detail)}</td><td>${badge(liquidation.estado || "pendiente", x.liquidation_id && historical ? "Histórico por conciliar" : "Sin abono preparado")}</td><td><a class="btn secondary" href="${x.liquidation_id ? `aliados-liquidaciones.html?lote=${encodeURIComponent(x.liquidation_id)}` : `aliados-liquidaciones.html?plataforma=addi&addi=${encodeURIComponent(x.addi_id)}`}">Consultar liquidación</a></td></tr>`;
      }),
    );
    $("#compensationFilterError").classList.toggle("hidden", !rangoInvalido);
    for (const id of ["compensationFrom", "compensationTo"]) {
      $(`#${id}`).setAttribute("aria-invalid", String(rangoInvalido));
    }
    if (!visibleCompensations.some(x => x.id === selectedCompensationId)) selectedCompensationId = null;
    const acceptedCompensations = visibleCompensations.filter(x => x.accepted_at).length;
    const legacyCompensations = visibleCompensations.filter(x => !x.accepted_at && x.legacy_applied).length;
    $("#compensationSummary").textContent = rangoInvalido
      ? "Corrige el rango para consultar los abonos."
      : `${visibleCompensations.length} de ${data.compensations.filter(x => x.applied_at && !x.reversed_at && (x.accepted_at || x.legacy_applied)).length} abonos a cartera · ${acceptedCompensations} con aceptación de tienda · ${legacyCompensations} antiguos sin constancia · Total aplicado de los resultados: ${cop(visibleCompensations.reduce((sum, x) => sum + Number(x.compensation_value || 0), 0))}`;
    const comps = visibleCompensations.map(
        (x) =>
          `<tr><td>${esc(window.CreditekTesoreriaTercerizacion.diaBogota(x.created_at) || 'No disponible')}</td><td><input type="checkbox" data-compensation-select="${x.id}" aria-label="Seleccionar compensación de ${esc(storeName(x.store_code))}" ${selectedCompensationId === x.id ? "checked" : ""}></td><td>${esc(storeName(x.store_code))}</td><td>${esc(platformName(x.platform))}</td><td>${date(x.cutoff_date)}</td><td>${esc(x.imei || "—")}</td><td>${cop(x.compensation_value)}</td><td>${data.currentStoreBalances === null ? 'Saldo no disponible' : cop(data.currentStoreBalances?.get(x.store_code) ?? 0)}</td><td>${badge("pagado", x.accepted_at ? "Aceptado por la tienda" : x.legacy_applied ? "Aplicado antes del control · sin aceptación registrada" : "Aplicado a cartera · falta aceptación")}</td></tr>`,
      );
    $("#compensations").innerHTML = table(
      [
        "Fecha del movimiento",
        "Seleccionar",
        "Tienda",
        "Plataforma",
        "Corte",
        "IMEI",
        "Abono aplicado",
        "Saldo actual de tienda",
        "Estado",
      ],
      comps,
    );
    const retailCommissions = movementView(
      data.movements
        .filter((x) => x.type === "comision_retail")
        .map((x) => {
          const c = commissionCompensation(x);
          return {
            ...x,
            platform: c?.platform,
            cutoff_date: c?.cutoff_date,
            store_code: c?.store_code,
            imei: c?.imei,
            commercial_value: c?.commercial_value,
          };
        }),
    ).rows.map(
      (x) =>
        `<tr><td>${esc(window.CreditekTesoreriaTercerizacion.diaBogota(x.created_at) || 'No disponible')}</td><td>${esc(storeName(x.store_code))}</td><td>${esc(platformName(x.platform))}</td><td>${date(x.cutoff_date || x.movement_date)}</td><td>${esc(x.imei || "—")}</td><td>${cop(x.commercial_value)}</td><td>${cop(x.direction === "debit" ? -Number(x.amount) : x.amount)}${x.platform === "krediya" ? '<small>Margen antes de bonos y gastos</small>' : ''}</td><td>${badge(x.status, x.direction === "debit" ? "Ajuste contable" : "Utilidad contabilizada")}</td></tr>`,
    );
    $("#retailCommissions").innerHTML = table(
      [
        "Fecha del movimiento",
        "Tienda origen",
        "Plataforma",
        "Corte",
        "IMEI",
        "Valor comercial",
        "Utilidad / ajuste de Tercerización",
        "Registro contable",
      ],
      retailCommissions,
    );
    const selected = visibleCompensations.find(
      (x) => x.id === selectedCompensationId,
    );
    $("#compensationSelection").textContent = selected
      ? `${storeName(selected.store_code)} · ${cop(selected.compensation_value)} · IMEI ${selected.imei || "—"}`
      : "Ninguna compensación seleccionada";
    $("#openStoreLedger").disabled = !selected;
    $("#allyCount").textContent = paymentGroups("aliado").flat().length;
    $("#executiveCount").textContent = paymentGroups("ejecutivo").flat().length;
    $("#expenseCount").textContent = expenseMovements.length + (treasuryView === 'history' ? 0 : financialPending.length);
    $("#compensationCount").textContent = visibleCompensations.length;
    $("#retailCommissionCount").textContent = retailCommissions.length;
    bindActions();
  }
  function movementActions(m) {
    if (m.direction === "credit") return "";
    if (m.status === "pendiente") {
      if ((m.type === "retiro_socios" || m.aliados_gasto_id) && !m.authorized_by)
        return canAuthorize()
          ? `<button class="btn primary" data-authorize="${m.id}">Autorizar pago</button>`
          : '<span class="approval-pending">Esperando autorización de Gerencia</span>';
      return `<button class="btn secondary" data-movement="${m.id}" data-next="programado">Programar</button>`;
    }
    if (m.status === "programado")
      return `<button class="btn primary" data-movement="${m.id}" data-next="pagado">Adjuntar soporte del pago</button>`;
    if (m.status === "pagado")
      return `<button class="btn secondary" data-movement="${m.id}" data-next="conciliado">Conciliar</button>`;
    return "";
  }
  function bindActions() {
    document.querySelectorAll('[data-open-addi-history]').forEach(button => {
      button.onclick = () => {
        for (const id of ['compensationStore', 'compensationFrom', 'compensationTo', 'compensationImei', 'compensationAmount']) $(`#${id}`).value = '';
        $('#compensationPlatform').value = 'addi';
        treasuryView = 'storeMovements';
        render();
        $('#appliedCompensationsHistory').scrollIntoView({ block: 'start' });
      };
    });
    document.querySelectorAll('[data-financial-support]').forEach(button=>button.onclick=()=>openFinancialSupport(button.dataset.financialSupport));
    $("#applyCompensations").onclick = async () => {
      const ids = [...document.querySelectorAll('[data-pending-compensation]:checked')].map(x => x.dataset.pendingCompensation);
      const addiIds = [...document.querySelectorAll('[data-pending-addi]:checked')].map(x => x.dataset.pendingAddi);
      if (!ids.length && !addiIds.length) return notice('Selecciona los abonos que revisaste.', true);
      // Guardar exactamente el corte que Gestión vio, antes de confirmar. El servidor
      // rechaza la operación si la liquidación cambió mientras se revisaba.
      const fields = ['updated_at', 'pago_tienda', 'neto_estimado', 'cobro_expected_id',
        'credito_bruto', 'inicial_tienda', 'utilidad_creditek', 'tienda_codigo'];
      const selectedAddi = addiIds.map(id => (data.addiCandidates || []).find(x => x.id === id && x.is_addi_candidate));
      if (selectedAddi.some(row => !row || fields.some(field => row[field] === null || row[field] === undefined) ||
        row.store_code !== row.tienda_codigo || !Number.isFinite(Number(row.compensation_value)) ||
        Number(row.compensation_value) !== Number(row.pago_tienda)))
        return notice('Los datos de Addi están incompletos. Pulsa Actualizar y revisa nuevamente antes de aplicar.', true);
      const addiCortes = Object.fromEntries(selectedAddi.map(row => [row.id,
        Object.fromEntries(fields.map(field => [field, row[field]]))]));
      const amount = data.compensations.filter(x => ids.includes(x.id)).reduce((sum,x) => sum + Number(x.compensation_value),0)
        + selectedAddi.reduce((sum,x) => sum + Number(x.compensation_value),0);
      if (!confirm(`Confirmo que revisé estos ${ids.length + addiIds.length} créditos. Aplicar ${cop(amount)} a las carteras seleccionadas. La tienda deberá aceptar después.`)) return;
      $("#applyCompensations").disabled = true;
      try {
        const { data: applied, error } = addiIds.length
          ? await sb.rpc('compensaciones_aplicar_con_addi', { p_compensacion_ids: ids, p_addi_ids: addiIds, p_addi_cortes: addiCortes })
          : await sb.rpc('aplicar_compensaciones_gestion', { p_ids: ids });
        if (error) throw error;
        await load();
        notice(`${applied} abonos aplicados. Quedan pendientes de aceptación en cada tienda.`);
      } catch (error) { notice(error.message, true); }
      finally { $("#applyCompensations").disabled = !['gerencia','auditoria'].includes(profile?.rol) ||
        !(data.compensations.some(x => !x.applied_at && !x.reversed_at) || (data.addiCandidates || []).length); }
    };
    document
      .querySelectorAll("[data-payment]")
      .forEach(
        (b) =>
          (b.onclick = () => changePayment(b.dataset.payment, b.dataset.next)),
      );
    document
      .querySelectorAll("[data-payment-group]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            openPaymentSupport(b.dataset.paymentGroup.split(","))),
      );
    document
      .querySelectorAll("[data-authorize-payment]")
      .forEach(
        (b) => (b.onclick = () => authorizePayment(b.dataset.authorizePayment)),
      );
    document.querySelectorAll('[data-check-payment-authorization]').forEach(
      b => b.onclick = () => checkPaymentAuthorization(b.dataset.checkPaymentAuthorization),
    );
    document
      .querySelectorAll("[data-payment-detail]")
      .forEach(
        (b) => (b.onclick = () => openPaymentDetail(b.dataset.paymentDetail)),
      );
    document
      .querySelectorAll("[data-complete]")
      .forEach(
        (b) => (b.onclick = () => completePaymentData(b.dataset.complete)),
      );
    document
      .querySelectorAll("[data-movement]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            changeMovement(b.dataset.movement, b.dataset.next)),
      );
    document
      .querySelectorAll("[data-authorize]")
      .forEach((b) => (b.onclick = () => authorize(b.dataset.authorize)));
    document.querySelectorAll("[data-compensation-select]").forEach(
      (input) =>
        (input.onchange = () => {
          selectedCompensationId = input.checked
            ? input.dataset.compensationSelect
            : null;
          render();
        }),
    );
  }
  async function paymentRequestWithTimeout(request, milliseconds) {
    let timer;
    try {
      return await Promise.race([
        request,
        new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('La respuesta tardó demasiado.'), { code: 'KORA_UI_TIMEOUT' })), milliseconds); }),
      ]);
    } finally { clearTimeout(timer); }
  }
  async function loadPaymentRelated(table, column, id) {
    const rows = [];
    for (;;) {
      const result = await sb.from(table).select('*').eq(column, id).order('id').range(rows.length, rows.length + 499);
      if (result.error || !Array.isArray(result.data)) throw result.error || new Error('Consulta incompleta');
      rows.push(...result.data);
      if (result.data.length < 500) return rows;
    }
  }
  function paymentCents(value) {
    const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? '').trim());
    return match ? BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0') || '0') : null;
  }
  function snapshotPaymentCrosses(rows) {
    const ids = new Set();
    return rows.map(row => {
      const amount = paymentCents(row.importe);
      if (!row.id || ids.has(row.id) || typeof row.tipo !== 'string' || amount === null || amount <= 0n)
        throw new Error('No se pudo verificar el historial de cruces de la orden.');
      ids.add(row.id);
      return { id: row.id, tipo: row.tipo, importe: String(row.importe) };
    });
  }
  function confirmsNewZeroCross(baseline, applications) {
    if (!Array.isArray(baseline.cruces_previos)) return false;
    const expected = paymentCents(baseline.recuperacion);
    if (expected === null || expected <= 0n) return false;
    let current;
    try { current = snapshotPaymentCrosses(applications); } catch { return false; }
    const before = new Map();
    for (const row of baseline.cruces_previos) {
      const amount = paymentCents(row.importe);
      if (!row.id || before.has(row.id) || typeof row.tipo !== 'string' || amount === null || amount <= 0n) return false;
      before.set(row.id, { tipo: row.tipo, amount });
    }
    for (const [id, prior] of before) {
      const row = current.find(item => item.id === id);
      if (!row || row.tipo !== prior.tipo || paymentCents(row.importe) !== prior.amount) return false;
    }
    const added = current.filter(row => !before.has(row.id));
    if (!added.length || added.some(row => row.tipo !== 'cruce_pago_futuro')) return false;
    return added.reduce((sum, row) => sum + paymentCents(row.importe), 0n) === expected;
  }
  async function confirmPaymentState(id) {
    const state = paymentAuthorizationStates.get(id);
    if (!state?.baseline) return false;
    const result = await paymentRequestWithTimeout(sb.from('payment_orders').select(PAYMENT_COLUMNS).eq('id', id).maybeSingle(), 8000);
    if (result.error || !result.data) throw result.error || new Error('No se encontró la orden');
    const row = result.data;
    const expected = Number(state.baseline.neto);
    const samePriorAuthorization = Boolean(state.baseline.authorized_by && state.baseline.authorized_at &&
      row.authorized_at === state.baseline.authorized_at &&
      row.authorized_by === state.baseline.authorized_by);
    const authorized = window.CreditekTesoreriaTercerizacion.pagoAutorizado(row) &&
      !samePriorAuthorization && ['programado', 'pagado', 'conciliado'].includes(row.estado) && Number(row.valor) === expected;
    const zero = expected === 0 && state.baseline.estado !== 'anulado' && row.estado === 'anulado' && Number(row.valor) === 0;
    if (!authorized && !zero) return false;
    const [recoveries, applications] = await paymentRequestWithTimeout(Promise.all([
      loadPaymentRelated('aliados_recuperaciones', 'beneficiary_id', row.beneficiary_id),
      loadPaymentRelated('aliados_cruces_recuperacion', 'payment_order_id', id),
    ]), 10000);
    if (zero && !confirmsNewZeroCross(state.baseline, applications)) return false;
    const index = data.payments.findIndex(payment => payment.id === id);
    if (index < 0) throw new Error('La orden no está en la lista actual');
    ++treasuryLoadRevision;
    data.recoveries = (data.recoveries || []).filter(item => item.beneficiary_id !== row.beneficiary_id).concat(recoveries);
    data.recoveryApplications = (data.recoveryApplications || []).filter(item => item.payment_order_id !== id).concat(applications);
    data.payments[index] = normalizePayment(row);
    paymentAuthorizationStates.delete(id);
    persistPaymentAuthorizationStates();
    render();
    notice(zero ? 'Cruce confirmado. No hay giro bancario.' : 'Pago autorizado por Gerencia. Ya puedes continuar con los demás pagos.');
    return true;
  }
  function paymentAuthorizationRejected(error) {
    return error?.code === 'PGRST003' || /^(P0001|42501|23514)$/.test(String(error?.code || ''));
  }
  function observeLatePaymentAuthorization(id, state, result) {
    if (paymentAuthorizationStates.get(id) !== state) return;
    if (state.phase !== 'uncertain') {
      if (state.waitingForLate) state.lateResponse = result;
      return;
    }
    if (result?.error && paymentAuthorizationRejected(result.error)) {
      paymentAuthorizationStates.delete(id);
      persistPaymentAuthorizationStates();
      render();
      notice(result.error.code === 'PGRST003'
        ? 'El servidor confirmó que no inició la autorización por alta carga. Puedes volver a intentarlo.'
        : (result.error.message || 'El servidor rechazó la autorización. Puedes revisar los datos.'), true);
    } else if (result && !result.error) {
      void checkPaymentAuthorization(id);
    }
  }
  async function checkPaymentAuthorization(id) {
    const state = paymentAuthorizationStates.get(id);
    if (!state || state.phase !== 'uncertain') return;
    state.phase = 'checking';
    render();
    try {
      if (await confirmPaymentState(id)) return;
    } catch { /* La lectura no prueba que la solicitud anterior haya terminado. */ }
    state.phase = 'uncertain';
    render();
    notice('Aún no se puede confirmar la autorización. Espera y vuelve a comprobar el estado; no vuelvas a autorizar.', true);
    const late = state.lateResponse;
    state.lateResponse = null;
    if (late) observeLatePaymentAuthorization(id, state, late);
  }
  async function authorizePayment(id) {
    if (paymentAuthorizationStates.has(id)) return;
    const original = data.payments.find(payment => payment.id === id);
    if (!original || !canAuthorize() || hasOtherAuthorizationForBeneficiary(original) || window.CreditekTesoreriaTercerizacion.pagoAutorizado(original)) return;
    ++treasuryLoadRevision;
    const state = { phase: 'working', beneficiaryId: original.beneficiary_id };
    paymentAuthorizationStates.set(id, state);
    render();
    let dispatched = false;
    try {
      const preview = await paymentRequestWithTimeout(sb.rpc('aliados_previsualizar_cruce', { p_id: id }), 12000);
      if (preview.error) throw preview.error;
      const v = preview.data;
      if (!v || ![v.pago, v.recuperacion, v.neto, v.saldo_por_cobrar].every(
        value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0,
      )) throw new Error('No se pudo verificar el valor a autorizar.');
      if (Number(v.recuperacion) > 0 && !confirm(`Pago antes del cruce: ${cop(v.pago)}\nDescuento por anulación: ${cop(v.recuperacion)}\nValor a girar: ${cop(v.neto)}\nSaldo aún por cobrar: ${cop(v.saldo_por_cobrar)}\n\n¿Confirmas este cruce y autorizas únicamente el valor neto?`)) return;
      const previousCrosses = Number(v.neto) === 0
        ? snapshotPaymentCrosses(await paymentRequestWithTimeout(
            loadPaymentRelated('aliados_cruces_recuperacion', 'payment_order_id', id), 10000,
          ))
        : [];
      if (paymentCents(v.recuperacion) === null) throw new Error('No se pudo verificar el descuento a aplicar.');
      state.baseline = { neto: Number(v.neto), recuperacion: String(v.recuperacion), cruces_previos: previousCrosses,
        beneficiary_id: original.beneficiary_id, estado: original.estado, authorized_by: original.authorized_by || null,
        authorized_at: original.authorized_at || null, recovery_review_required: Boolean(original.recovery_review_required) };
      if (!persistPaymentAuthorizationStates()) {
        state.baseline = null;
        throw new Error('No se pudo guardar el estado de seguridad en esta sesión. No se inició la autorización.');
      }
      dispatched = true;
      const request = Promise.resolve(sb.rpc('aliados_autorizar_pago_con_cruce', { p_id: id, p_neto_esperado: Number(v.neto) }));
      request.then(result => { state.responseArrived = true; observeLatePaymentAuthorization(id, state, result); }, () => { state.responseArrived = true; });
      const result = await paymentRequestWithTimeout(request, 15000);
      if (result.error) {
        if (result.error.code === 'PGRST003') {
          dispatched = false;
          throw new Error('El servidor no pudo iniciar la autorización por alta carga. Espera un momento y vuelve a intentarlo.');
        }
        // Una excepción SQL explícita confirma el rechazo; una caída de red o 504 no lo hace.
        if (paymentAuthorizationRejected(result.error)) {
          dispatched = false;
          throw result.error;
        }
        throw result.error;
      }
      if (await confirmPaymentState(id)) return;
    } catch (error) {
      if (!dispatched) {
        paymentAuthorizationStates.delete(id);
        persistPaymentAuthorizationStates();
        render();
        return notice(error.message || 'No fue posible iniciar la autorización.', true);
      }
      if (error?.code === 'KORA_UI_TIMEOUT' && !state.responseArrived) state.waitingForLate = true;
      try { if (await confirmPaymentState(id)) return; } catch { /* Estado incierto: no repetir la autorización. */ }
    } finally {
      if (!dispatched && paymentAuthorizationStates.get(id) === state) {
        paymentAuthorizationStates.delete(id);
        persistPaymentAuthorizationStates();
        render();
      }
    }
    state.phase = 'uncertain';
    persistPaymentAuthorizationStates();
    render();
    notice('La autorización sigue por confirmar. Usa Comprobar estado; no vuelvas a autorizar.', true);
    const late = state.lateResponse;
    state.lateResponse = null;
    if (late) observeLatePaymentAuthorization(id, state, late);
  }
  function syncPaymentModalState() {
    const open = Boolean(document.querySelector("body > .modal.show"));
    document.documentElement.classList.toggle("kora-payment-modal-open", open);
    document.body.classList.toggle("kora-payment-modal-open", open);
  }
  function showPaymentModal(modal) {
    modal.classList.add("show");
    modal.setAttribute("aria-hidden", "false");
    syncPaymentModalState();
  }
  function hidePaymentModal(modal) {
    modal.classList.remove("show");
    modal.setAttribute("aria-hidden", "true");
    syncPaymentModalState();
  }
  function closePaymentDetail() {
    hidePaymentModal($("#paymentDetailModal"));
  }
  function openPaymentDetail(id) {
    const p = treasuryView === 'history' ? currentHistory().visible.find(r=>r.id===id)?.paymentRow?.payment : data.payments?.find(x=>x.id===id);
    if (!p) return;
    const parts=transferMarker(p) ? data.payments.filter(x=>transferMarker(p).refs.includes('PO-'+x.id)) : [p];
    const bank = p.bank_snapshot || {},
      executives = paymentExecutiveNames(p),
      authorized = window.CreditekTesoreriaTercerizacion.pagoAutorizado(p);
    $("#paymentDetailBody").innerHTML = `<div class="payment-detail-grid">
 <div><small>${transferMarker(p)?'Un solo giro':'Orden KORA'}</small><strong>${parts.map(x=>'PO-'+shortId(x.id)).join(' · ')}</strong></div><div><small>Estado</small><strong>${p.historico_inicial ? "Histórico pagado · sin soporte requerido" : esc(String(p.estado || "—").replaceAll("_", " "))}</strong></div>
 <div><small>Negocio relacionado</small><strong>${esc(paymentBusinessName(p) || "No aplica")}</strong></div><div><small>Titular / beneficiario</small><strong>${esc(p.beneficiary_name)}</strong></div>
 ${p.payment_kind === "aliado" ? `<div><small>Ejecutivo</small><strong>${executives.length ? esc(executives.join(", ")) : "Sin ejecutivo asignado"}</strong></div>` : ""}
 <div><small>Identificación</small><strong>${esc(p.beneficiary_identification)}</strong></div><div><small>Fecha real del pago</small><strong>${esc(window.CreditekTesoreriaTercerizacion.historyDay(p.fecha_pagada) || "—")}</strong></div>
 <div><small>Plataforma</small><strong>${esc(platformName(p.platform_snapshot))}</strong></div><div><small>Fecha de corte</small><strong>${date(p.cutoff_snapshot)}</strong></div>
 <div><small>Operaciones incluidas</small><strong>${parts.reduce((n,x)=>n+Number(x.operations_count),0)}</strong></div><div><small>Valor autorizado</small><strong>${cop(parts.reduce((n,x)=>n+Number(x.valor),0))}</strong></div>
 <div><small>Banco / tipo</small><strong>${esc(bank.bank || "Pendiente")} · ${esc(bank.account_type || "Pendiente")}</strong></div><div><small>Número de cuenta</small><strong class="account">${esc(bank.account_number || "Pendiente")}</strong></div>
 <div><small>Titular de la cuenta</small><strong>${esc(bank.holder || p.beneficiary_name)}</strong></div><div><small>Identificación del titular</small><strong>${esc(bank.holder_identification || p.beneficiary_identification)}</strong></div>
 <div class="wide"><small>Concepto</small><strong>${esc(p.concept)}</strong></div><div class="wide"><small>Autorización de Gerencia</small><strong class="${authorized ? "approval-ok" : "approval-pending"}">${authorized ? `Pago autorizado por Gerencia · ${esc(bogotaDateTime(p.authorized_at))}` : "Pendiente de autorización de Gerencia"}</strong></div>
 </div>`;
    showPaymentModal($("#paymentDetailModal"));
    $("#closePaymentDetail").focus();
  }
  async function completePaymentData(id) {
    const p = data.payments.find((x) => x.id === id);
    if (!p) return;
    if (!clients) return notice('No tienes permiso para editar titulares y cuentas.',true);
    if(!p.bank_account_id&&!p.bank_snapshot&&p.estado==='pendiente'&&!p.authorized_at&&!p.authorized_by){
      const result=await sb.from('beneficiary_bank_accounts').select('id,banco,tipo_cuenta,numero_cuenta').eq('beneficiary_id',p.beneficiary_id).eq('activo',true).eq('validada',true);
      if(result.error)return notice(result.error.message,true);
      if(result.data?.length===1){
        const a=result.data[0];
        if(!confirm(`Vincular a esta orden la cuenta validada de ${p.liquidation_beneficiaries?.nombre||'su beneficiario'}: ${a.banco}, ${a.tipo_cuenta}, terminada en ${String(a.numero_cuenta).slice(-4)}.\n\nNo cambia el importe ni autoriza el pago. ¿Vincular cuenta?`))return;
        const linked=await sb.rpc('tesoreria_vincular_cuenta_orden',{p_orden:id,p_cuenta:a.id});
        if(linked.error)return notice(linked.error.message,true);
        await load();notice('Cuenta vinculada. El pago sigue pendiente de autorización de Gerencia.');return;
      }
    }
    treasuryView='clients';render();
    await clients.mount($("#clientsContent"));
    clients.openBeneficiary(p.beneficiary_id);
  }
  function validateSupport(file) {
    if (!file) return "Selecciona una imagen o un archivo PDF.";
    const allowed = ["image/jpeg", "image/png", "application/pdf"];
    if (!allowed.includes(file.type))
      return "El soporte debe ser JPG, PNG o PDF.";
    if (file.size > 10 * 1024 * 1024)
      return "El archivo supera el límite de 10 MB.";
    return "";
  }
  async function upload(file, folder) {
    const validation = validateSupport(file);
    if (validation) throw new Error(validation);
    const ext = (file.name.split(".").pop() || "pdf").toLowerCase(),
      path = `aliados/${folder}/${crypto.randomUUID()}.${ext}`;
    const { error } = await sb.storage
      .from("soportes")
      .upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    return path;
  }
  function closePaymentSupport() {
    pendingFinancialId = null;
    pendingPaymentIds = [];
    $("#paymentSupportForm").reset();
    $("#financialPaymentSourceRow").classList.add("hidden");
    $("#financialPaymentDateRow").classList.add("hidden");
    $("#financialPaymentDate").required=false;
    $("#paymentSupportSelected").classList.add("hidden");
    $("#paymentSupportError").classList.add("hidden");
    hidePaymentModal($("#paymentSupportModal"));
  }
  function completeTransfer(payments,ids) {
    if(ids && payments.length!==ids.length) return false;
    if(!payments.some(p=>transferMarker(p))) return true;
    try {
      const rows=payments.map(p=>({...p,report_ref:'PO-'+p.id}));
      return window.CreditekPagosUnificados.transferRows(rows).length===1;
    } catch { return false; }
  }
  function openPaymentSupport(ids) {
    pendingFinancialId = null;
    pendingPaymentIds = Array.isArray(ids) ? ids : [ids];
    const payments = pendingPaymentIds
      .map((id) => data.payments.find((x) => x.id === id))
      .filter(Boolean);
    if (!payments.length || !completeTransfer(payments,pendingPaymentIds)) return notice("Verifica el giro completo antes de adjuntar el soporte.",true);
    const blocked = payments.map(p => ({p,check:paymentReady(p)})).filter(x=>!x.check.ready);
    if (blocked.length) return notice(blocked.map(x=>x.check.reason).join('. '),true);
    const total = payments.reduce((n, p) => n + Number(p.valor), 0);
    $("#paymentSupportSummary").textContent =
      `${payments[0].beneficiary_name} · ${transferMarker(payments[0]) ? "1 giro · " : ""}${payments.length} ${payments.length === 1 ? "orden" : "órdenes"} · ${cop(total)}`;
    $("#paymentSupportError").classList.add("hidden");
    $("#paymentSupportSelected").classList.add("hidden");
    showPaymentModal($("#paymentSupportModal"));
    $("#paymentSupportFile").focus();
  }
  function openFinancialSupport(id) {
    const row=data.financialEntries?.find(x=>x.id===id);
    if(!financialRecorder||!row||!window.CreditekPagosUnificados.approved(row))return notice('Actualiza los gastos antes de registrar el pago.',true);
    closePaymentSupport();
    pendingFinancialId=id;
    $("#financialPaymentSourceRow").classList.remove("hidden");
    $("#financialPaymentDateRow").classList.remove("hidden");
    $("#financialPaymentDate").required=true;
    $("#financialPaymentDate").max=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Bogota",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
    $("#paymentSupportSummary").textContent=`${row.beneficiary} · ${row.concept} · ${cop(row.amount)}. Adjunta el comprobante del giro realizado.`;
    showPaymentModal($("#paymentSupportModal"));
    $("#paymentSupportFile").focus();
  }
  async function submitPaymentSupport(event) {
    event.preventDefault();
    if($("#savePaymentSupport").disabled)return;
    if(pendingFinancialId){
      const id=pendingFinancialId,button=$("#savePaymentSupport"),errorBox=$("#paymentSupportError");
      const source=$("#financialPaymentSource").value;
      if(!source){errorBox.textContent='Selecciona si el giro salió de Banco Creditek o de otra fuente.';errorBox.classList.remove('hidden');return;}
      button.disabled=true;button.textContent='Subiendo soporte…';errorBox.classList.add('hidden');
      try{
        const registered=await financialRecorder.record(id,$("#paymentSupportFile").files[0],source==='banco',$("#financialPaymentDate").value);
        closePaymentSupport();notice(registered.aviso_banco||(registered.conciliacion_pendiente?'Pago y soporte registrados. Banco Creditek tiene una diferencia pendiente de conciliación; no repitas el pago.':'Pago registrado con evidencia y fecha real. Se conserva la autorización original.'));
        await load().catch(()=>notice('Pago confirmado. Actualiza Tesorería para consultar el estado.',true));
      }catch(error){errorBox.textContent=error.message||'No se confirmó el registro. Actualiza antes de reintentar.';errorBox.classList.remove('hidden');}
      finally{button.disabled=false;button.textContent='Subir soporte y registrar pago';}
      return;
    }
    const file = $("#paymentSupportFile").files[0],
      validation = validateSupport(file),
      errorBox = $("#paymentSupportError"),
      button = $("#savePaymentSupport"),
      payments = pendingPaymentIds
        .map((id) => data.payments.find((x) => x.id === id))
        .filter(Boolean);
    if (validation) {
      errorBox.textContent = validation;
      errorBox.classList.remove("hidden");
      return;
    }
    if (!payments.length || !completeTransfer(payments,pendingPaymentIds)) {
      closePaymentSupport();
      return notice("El grupo de pagos cambió. Verifica el giro del ejecutivo.",true);
    }
    const blocked = payments.map(p=>paymentReady(p)).find(x=>!x.ready);
    if (blocked) {
      errorBox.textContent = blocked.reason;
      errorBox.classList.remove("hidden");
      return;
    }
    button.disabled = true;
    button.textContent = "Subiendo soporte…";
    errorBox.classList.add("hidden");
    let support = null, recorded = false;
    try {
      support = await upload(file, "pagos");
      const rpc = sb.rpc("tesoreria_cerrar_pagos_con_soporte", {p_ids:pendingPaymentIds,p_soporte_path:support});
      const { error } = await rpc;
      if (error) throw error;
      recorded = true;
      closePaymentSupport();
      notice(
        `${payments.length} ${payments.length === 1 ? "pago registrado" : "pagos registrados"} con un único soporte.`,
      );
      await load();
    } catch (error) {
      if (recorded) {
        notice('El pago quedó registrado con soporte. No se pudo actualizar la lista; pulsa Actualizar, no vuelvas a registrarlo.',true);
        return;
      }
      // Una respuesta perdida puede ocultar un pago ya confirmado. Nunca borrar
      // su comprobante sin comprobar que ninguna orden lo está utilizando.
      if (support) {
        try {
          const referenced = await sb.from('payment_orders').select('id').eq('soporte_path',support);
          if (!referenced.error && Array.isArray(referenced.data)) {
            if (payments.every(p=>referenced.data.some(r=>r.id===p.id))) {
              closePaymentSupport();
              notice('Pago confirmado con su soporte. No se repitió el registro.');
              await load().catch(()=>notice('El pago está confirmado. Actualiza la lista para ver su estado.',true));
              return;
            }
            if (referenced.data.length === 0) await sb.storage.from("soportes").remove([support]);
          }
        } catch {
          notice('No fue posible confirmar el resultado. Conservamos el soporte; actualiza Tesorería antes de reintentar.',true);
        }
      }
      console.error("No fue posible registrar el soporte del pago", error);
      errorBox.textContent =
        error?.message ||
        "No fue posible cargar el soporte y registrar el pago.";
      errorBox.classList.remove("hidden");
    } finally {
      button.disabled = false;
      button.textContent = "Subir soporte y registrar pago";
    }
  }
  async function askSupport(folder) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf";
    input.style.position = "fixed";
    input.style.left = "-9999px";
    document.body.appendChild(input);
    return new Promise((resolve) => {
      input.onchange = async () => {
        try {
          resolve(await upload(input.files[0], folder));
        } catch (error) {
          notice(
            error?.message || "No fue posible cargar el soporte privado.",
            true,
          );
          resolve(null);
        } finally {
          input.remove();
        }
      };
      input.addEventListener(
        "cancel",
        () => {
          input.remove();
          resolve(null);
        },
        { once: true },
      );
      input.click();
    });
  }
  async function changePayment(id, next) {
    if (next === "pagado") return openPaymentSupport(id);
    const { error } = await sb.rpc("aliados_cambiar_estado_pago", {
      p_id: id,
      p_estado: next,
      p_soporte_path: null,
    });
    if (error)
      return notice(
        "No fue posible actualizar el pago. Verifica el estado y la autorización.",
        true,
      );
    notice("Pago actualizado y auditado.");
    await load();
  }
  function dispatchItem(ref){return (data.dispatches||[]).flatMap(d=>d.payment_dispatch_items||[]).find(i=>i.report_ref===ref);}
  function dispatchSupport(item){
    const ref=String(item.report_ref || ''),id=item.snapshot?.id;
    const row=(ref.startsWith('BP-')?data.supplierBankPayments:ref.startsWith('FIN-')?data.financialEntries:ref.startsWith('TM-')?data.movements:data.payments)?.find(x=>x.id===id);
    return row?.support_path||row?.soporte_path;
  }
  function dispatchLines(d) {
    const items=d?.payment_dispatch_items||[];
    if(!items.some(i=>transferMarker(i.snapshot))) return items.map(item=>({payment:item.snapshot,parts:[item]}));
    const byRef=new Map(items.map(i=>[i.report_ref,i]));
    try {
      return window.CreditekPagosUnificados.transferRows(items.map(i=>i.snapshot),items)
        .map(p=>({payment:p,parts:(transferMarker(p)?.refs||[p.report_ref]).map(ref=>byRef.get(ref))}));
    } catch {
      return items.map(item=>({payment:item.snapshot,parts:[item]}));
    }
  }
  function renderDispatchHistory(){
    const hasSupport = item => historyData.supports?.has(String(item.report_ref));
    const rows=currentHistory().visible;
    const slot=$('#paymentDispatchHistory');if(!slot)return;
    slot.innerHTML=rows.map(({dispatch:d})=>{
      const items=d.payment_dispatch_items||[],lines=dispatchLines(d),pending=lines.filter(l=>!l.parts.every(hasSupport));
      return `<article class="history-result"><div class="history-result__head"><strong>OP-${esc(String(d.consecutive).padStart(6,'0'))}</strong><strong>${cop(items.reduce((n,i)=>n+Number(i.snapshot?.valor||0),0))}</strong></div><p>${esc(bogotaDateTime(d.original_issued_at||d.created_at))} · ${lines.length} ${lines.length===items.length?'pagos':lines.length===1?'giro':'giros'}</p>${d.original_reference?`<p>Referencia anterior: ${esc(d.original_reference)}</p>`:''}<p>${!items.length?'Sin detalle visible':pending.length?`${pending.length} soportes por verificar`:'Soportes visibles completos'}</p><button type="button" class="btn secondary" data-open-dispatch="${esc(d.id)}">Consultar / descargar la misma orden</button><details data-dispatch-details="${esc(d.id)}"><summary>Ver pagos y soportes</summary><div></div></details></article>`;
    }).join('');
    document.querySelectorAll('#paymentDispatchHistory [data-open-dispatch]').forEach(button=>button.onclick=()=>{
      const d=currentHistory().visible.find(x=>x.id===button.dataset.openDispatch)?.dispatch;
      if(d)renderPaymentReport(d.payment_dispatch_items.map(i=>i.snapshot),d);
    });
    document.querySelectorAll('#paymentDispatchHistory [data-dispatch-details]').forEach(details=>details.ontoggle=()=>{
      const slot=details.querySelector('div');
      if(!details.open){slot.innerHTML='';return;}
      const d=currentHistory().visible.find(x=>x.id===details.dataset.dispatchDetails)?.dispatch;
      slot.innerHTML=dispatchLines(d).map(({payment:p,parts})=>`<p>${esc(p?.beneficiary_name)} · ${esc(p?.concept)} · ${cop(p?.valor)} · ${parts.every(hasSupport)?'Soporte adjunto':parts.some(i=>i.reported_paid)?'Girado · soporte por verificar':'Soporte por verificar'}</p>`).join('');
    });
  }
  function renderDispatchOverview() {
    const rows=data.dispatches||[];
    const empty=rows.filter(d=>!(d.payment_dispatch_items||[]).length).length;
    const complete=rows.filter(d=>(d.payment_dispatch_items||[]).length && d.payment_dispatch_items.every(dispatchSupport)).length;
    $('#dispatchIndicators').innerHTML=historyIndicator('Órdenes emitidas',rows.length)
      +historyIndicator('Con soportes por verificar',rows.length-complete-empty)
      +historyIndicator('Con soportes visibles completos',complete)
      +(empty ? historyIndicator('Sin detalle visible',empty) : '')
      +'<p class="section-copy history-wide">Según los soportes visibles para tu usuario.</p>';
  }
  function authorizedReportRows() {
    return window.CreditekPagosUnificados.reportRows(
      data.payments || [], data.financialEntries || [], data.movements || [],
      paymentReady,
      new Set((data.dispatches||[]).flatMap(d=>(d.payment_dispatch_items||[]).map(i=>i.report_ref))),
      data.supplierBankPayments || [],
    );
  }
  function reportMissing(p) {
    // Supplier requests currently store the authorized destination as free text.
    // Preserve it verbatim in the manual payment sheet; never infer a bank/holder.
    if (p.report_ref?.startsWith('BP-')) {
      const missing=[];
      if (!p.beneficiary_name?.trim()) missing.push('proveedor');
      if ((p.destination_instructions||'').trim().length<8) missing.push('instrucciones de giro autorizadas');
      if (!Number.isFinite(Number(p.valor)) || Number(p.valor)<=0) missing.push('valor positivo');
      return missing;
    }
    if(p.transfer_parts) return [...new Set(p.transfer_parts.flatMap(reportMissing))];
    const missing = missingPaymentData(p);
    if (p.beneficiary_identification && !/^[0-9.-]{5,20}$/.test(String(p.beneficiary_identification).trim())) missing.push('identificación válida');
    if (/^(FIN|TM)-/.test(p.report_ref || '')) {
      if (p.bank_snapshot?.account_type && !['Ahorros','Corriente','Billetera digital'].includes(p.bank_snapshot.account_type)) missing.push('tipo de cuenta válido');
    }
    if (!Number.isFinite(Number(p.valor)) || Number(p.valor) <= 0) missing.push('valor positivo');
    return missing;
  }
  function reportSignature(p) {
    const marker=transferMarker(p);
    return JSON.stringify([p.report_ref,p.valor,p.beneficiary_name,p.beneficiary_identification,
      p.bank_snapshot?.bank,p.bank_snapshot?.account_type,p.bank_snapshot?.account_number,
      p.concept,p.report_platform,p.report_date,p.report_business,p.destination_instructions,
      marker ? [marker.file_id,marker.refs,p.payment_kind,p.beneficiary_id,p.bank_account_id,p.bank_snapshot] : null]);
  }
  function pendingDestinationCorrection(p) {
    const kind=p.report_ref?.startsWith('FIN-')?'financial_entry':p.report_ref?.startsWith('TM-')?'treasury_movement':null;
    return kind ? (data.paymentDestinationCorrections || []).find(x=>x.status==='pendiente'&&x.item_kind===kind&&x.item_id===p.id) : null;
  }
  function destinationCorrectionForm(p) {
    const kind=p.report_ref?.startsWith('FIN-')?'financial_entry':'treasury_movement';
    const existing=window.KoraPaymentDestination.parse(
      (kind==='financial_entry'?data.financialEntries:data.movements).find(x=>x.id===p.id)?.destination_account,
    );
    const banks=['Bancolombia','Nequi','Daviplata','Davivienda','Banco de Bogotá','BBVA'];
    const selected=banks.includes(existing.bank)?existing.bank:existing.bank?'Otro':'';
    return `<details><summary>Completar datos de pago · Maite</summary><form data-destination-form data-kind="${kind}" data-id="${esc(p.id)}" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;margin-top:10px">
      <label>CC / NIT<input name="document" required minlength="5" value="${esc(p.beneficiary_identification||'')}" class="control"></label>
      <label>Banco o billetera<select name="bank" required class="control"><option value="">Selecciona</option>${banks.map(b=>`<option ${selected===b?'selected':''}>${esc(b)}</option>`).join('')}<option value="Otro" ${selected==='Otro'?'selected':''}>Otro</option></select></label>
      <label>Si elegiste Otro<input name="other_bank" class="control" value="${esc(selected==='Otro'?existing.bank:'')}"></label>
      <label>Tipo<select name="account_type" required class="control"><option value="">Selecciona</option>${['Ahorros','Corriente','Billetera digital'].map(t=>`<option ${existing.accountType===t?'selected':''}>${t}</option>`).join('')}</select></label>
      <label>Número<input name="number" inputmode="numeric" pattern="[0-9]{6,20}" maxlength="20" required class="control" value="${esc(existing.number)}"></label>
      <button class="btn primary" type="submit">Guardar datos de este pago</button>
    </form></details>`;
  }
  function openPaymentSelection(rows) {
    document.getElementById('treasuryPaymentSelectionDialog')?.remove();
    const dialog=document.createElement('dialog');
    dialog.id='treasuryPaymentSelectionDialog';
    dialog.setAttribute('aria-label','Seleccionar pagos autorizados para la orden');
    dialog.style.cssText='width:94vw;max-width:1000px;max-height:88vh;overflow:auto;padding:18px;border:1px solid #cbd5e1;border-radius:12px';
    dialog.innerHTML=`<div style="display:flex;justify-content:space-between;gap:12px;align-items:center"><h2>Orden de pagos · seleccionar autorizados</h2><button type="button" class="btn secondary" data-close-selection>Cerrar</button></div>
      <p>La orden se guarda con consecutivo. Sus pagos salen de esta selección y quedan pendientes de soporte; puedes consultar o reimprimir la misma orden sin emitir otra.</p>
      <p>Maite administra la ficha y las cuentas del beneficiario. Gerencia autoriza el pago; crear una cuenta no requiere una aprobación aparte.</p>
      <p>Proveedores: se conserva la instrucción autorizada completa. Verifica allí banco, cuenta y titular antes de montar el giro; no se infieren datos bancarios del texto.</p>
      <div class="actions"><label>Plataforma o tipo<select data-report-platform class="control"><option value="">Todas</option><option value="payjoy">PayJoy</option><option value="krediya">Krediya</option><option value="alo">ALO Credit</option><option value="addi">Addi</option><option value="proveedores">Proveedores · Banco Creditek</option><option value="sin_plataforma">Sin plataforma (nómina, gastos y proveedores)</option></select></label><button type="button" class="btn secondary" data-select-visible>Seleccionar visibles completos</button></div>
      <p data-selection-summary></p><p data-selection-error role="alert" style="color:#b42318"></p>
      <div data-selection-rows></div><div class="actions" style="margin-top:16px"><button type="button" class="btn primary" data-generate-selected disabled>Generar orden con seleccionados</button></div>`;
    document.body.appendChild(dialog);
    const chosen=new Set(),requestId=crypto.randomUUID();
    const status=message=>{dialog.querySelector('[data-selection-error]').textContent=message||'';};
    let transfers;
    try { transfers=window.CreditekPagosUnificados.transferRows(rows); }
    catch(error) { dialog.remove();return notice(error.message,true); }
    const visible=()=>transfers.filter(p=>{const platform=dialog.querySelector('[data-report-platform]').value;return !platform||
      (platform==='proveedores'?p.report_ref.startsWith('BP-'):platform==='sin_plataforma'?!p.report_platform:p.report_platform===platform);});
    const render=()=>{
      const list=visible();
      dialog.querySelector('[data-selection-rows]').innerHTML=list.length?list.map(p=>{
        const missing=reportMissing(p),pending=pendingDestinationCorrection(p),eligible=!missing.length&&!pending;
        const kind=p.report_ref?.startsWith('FIN-')||p.report_ref?.startsWith('TM-');
        const action=pending?`<p>Datos ya preparados por Maite; actualiza la lista. No hay una autorización separada del destino.</p>`:
          missing.length&&kind&&profile?.id==='d1782db6-bacc-4caf-af6f-ce1b8d1c0391'?destinationCorrectionForm(p):'';
        const validation=pending?'<p>Datos preparados · sincronización pendiente.</p>':missing.length?`<p style="color:#b42318">Falta: ${esc(missing.join(', '))}.</p>`:p.report_ref.startsWith('BP-')?`<p>Instrucción de giro autorizada:</p><p style="white-space:pre-wrap">${esc(p.destination_instructions)}</p>`:'<p>Datos completos · listo para incluir.</p>';
        return `<article style="border:1px solid #dbe3ea;border-radius:10px;padding:12px;margin:8px 0"><label style="display:flex;gap:10px;align-items:center"><input type="checkbox" data-report-ref="${esc(p.report_ref)}" ${chosen.has(p.report_ref)&&eligible?'checked':''} ${eligible?'':'disabled'}><strong>${p.ally_transfer && paymentBusinessName(p) ? esc(paymentBusinessName(p))+' · ' : ''}${esc(p.beneficiary_name||p.concept)}</strong> · ${cop(p.valor)} · ${esc(p.report_kind)}${p.report_platform?' · '+esc(platformName(p.report_platform)):''}</label><small>${esc(p.concept||'')}${p.transfer_parts ? ' · Corte '+esc(date(p.cutoff_snapshot)) : ''}</small>${validation}${action}</article>`;
      }).join(''):'<p>No hay pagos autorizados para esta plataforma.</p>';
      dialog.querySelector('[data-selection-summary]').textContent=`${chosen.size} seleccionado(s) · ${cop(transfers.filter(p=>chosen.has(p.report_ref)).reduce((n,p)=>n+Number(p.valor||0),0))}`;
      dialog.querySelector('[data-generate-selected]').disabled=!chosen.size;
    };
    dialog.querySelector('[data-close-selection]').onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>dialog.remove());
    dialog.querySelector('[data-report-platform]').onchange=render;
    dialog.querySelector('[data-select-visible]').onclick=()=>{for(const p of visible())if(!reportMissing(p).length&&!pendingDestinationCorrection(p))chosen.add(p.report_ref);render();};
    dialog.addEventListener('change',event=>{const checkbox=event.target.closest('[data-report-ref]');if(!checkbox)return;if(checkbox.checked)chosen.add(checkbox.dataset.reportRef);else chosen.delete(checkbox.dataset.reportRef);render();});
    dialog.addEventListener('submit',async event=>{
      const form=event.target.closest('[data-destination-form]');if(!form)return;event.preventDefault();status('');
      const fields=new FormData(form),bank=fields.get('bank')==='Otro'?fields.get('other_bank'):fields.get('bank');
      try{window.KoraPaymentDestination.format(bank,fields.get('account_type'),fields.get('number'));
        const {error}=await sb.rpc('payment_destination_prepare',{p_kind:form.dataset.kind,p_item_id:form.dataset.id,p_document:fields.get('document'),p_bank:bank,p_account_type:fields.get('account_type'),p_number:fields.get('number')});
        if(error)throw error;dialog.close();await load();openPaymentSelection(authorizedReportRows());
      }catch(error){status(error?.message||'No se pudieron guardar los datos del pago.');}
    });
    dialog.querySelector('[data-generate-selected]').onclick=async()=>{
      const button=dialog.querySelector('[data-generate-selected]');if(button.disabled)return;
      const refs=new Set(transfers.filter(p=>chosen.has(p.report_ref)).flatMap(p=>transferMarker(p)?.refs||[p.report_ref]));
      const selected=rows.filter(p=>refs.has(p.report_ref));
      if(!selected.length)return status('Selecciona al menos un pago.');
      button.disabled=true;status('');
      try{
        const signatures=new Map(selected.map(p=>[p.report_ref,reportSignature(p)]));
        await load();
        const recovered=(data.dispatches||[]).find(d=>d.request_id===requestId);
        if(recovered){dialog.close();return renderPaymentReport(recovered.payment_dispatch_items.map(i=>i.snapshot),recovered);}
        const latest=authorizedReportRows().filter(p=>signatures.has(p.report_ref));
        if(latest.length!==selected.length||latest.some(p=>reportMissing(p).length||pendingDestinationCorrection(p)||reportSignature(p)!==signatures.get(p.report_ref)))
          throw Error('Algún pago cambió o ya tiene orden. Actualiza y consulta las órdenes guardadas.');
        const result=await sb.rpc('payment_dispatch_create',{p_request:requestId,p_rows:latest});
        if(result.error)throw result.error;
        const saved=result.data;dialog.close();
        renderPaymentReport(saved.payment_dispatch_items.map(i=>i.snapshot),saved);
        try{await load();}catch{notice('Orden guardada. Actualiza la lista; no vuelvas a emitirla.',true);}
      }catch(error){
        try{await load();const saved=(data.dispatches||[]).find(d=>d.request_id===requestId);
          if(saved){dialog.close();renderPaymentReport(saved.payment_dispatch_items.map(i=>i.snapshot),saved);return;}
        }catch{}
        status(error?.message||'No se pudo confirmar la emisión. Consulta las órdenes guardadas antes de reintentar.');
      }finally{button.disabled=false;}
    };
    render();dialog.showModal();
  }
  async function paymentReport() {
    if(financialAccessError)return notice('No se pudo verificar el acceso a gastos. Actualiza la página antes de generar una orden completa.',true);
    const button=$("#paymentReport");
    if(button.disabled)return;
    button.disabled=true;
    try { await load(); }
    catch { notice('No se pudo consultar la orden completa. No se generó un documento parcial; actualiza Tesorería.',true);return; }
    finally {button.disabled=false;}
    const rows=authorizedReportRows();
    if (!rows.length) {
      const current=window.CreditekPagosUnificados.currentDispatch(data.dispatches||[]);
      if(current)return renderPaymentReport(current.payment_dispatch_items.map(i=>i.snapshot),current);
      return notice(
        "No hay pagos nuevos para emitir. Consulta las órdenes guardadas; no vuelvas a montar pagos ya incluidos.",
        true,
      );
    }
    openPaymentSelection(rows);
  }
  function renderPaymentReport(rows) {
    const dispatch=arguments[1];
    if(!dispatch?.consecutive)throw Error('La orden debe estar guardada antes de imprimir.');
    const amendment=window.CreditekPagosUnificados.dispatchAmendment(dispatch);
    const now = new Date(dispatch.original_issued_at||dispatch.created_at),
      total = rows.reduce((n, p) => n + Number(p.valor || 0), 0),
      generated = new Intl.DateTimeFormat("es-CO", {
        dateStyle: "long",
        timeStyle: "short",
        timeZone: "America/Bogota",
      }).format(now),
      stamp = new Intl.DateTimeFormat("en-CA", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
        timeZone: "America/Bogota",
      })
        .formatToParts(now)
        .reduce((o, x) => ((o[x.type] = x.value), o), {}),
      reportId = `OP-${String(dispatch.consecutive).padStart(6,'0')}`,
      logo = new URL("../shared/branding/creditek-logo.png", location.href)
        .href;
    const liquidationRefs = [
      ...new Map(
        rows
          .filter((p) => p.liquidation_id)
          .map((p) => [
            p.liquidation_id,
            { id: p.liquidation_id, approvedAt: p.liquidations?.approved_at },
          ]),
      ).values(),
    ];
    try { rows=window.CreditekPagosUnificados.transferRows(rows,dispatch.payment_dispatch_items); }
    catch(error) { return notice(error.message,true); }
    rows=window.CreditekPagosUnificados.orderPaymentReportRows(rows,paymentBusinessName);
    const grouped=rows.some(p=>p.transfer_parts);
    const fileByLot=new Map();
    for(const line of rows) for(const part of line.transfer_parts || []) fileByLot.set(part.liquidation_id,(line.ally_transfer || line.executive_transfer).file_id);
    const files=new Set(rows.filter(p=>p.liquidation_id).map(p=>fileByLot.get(p.liquidation_id) || p.liquidation_id));
    // Render inside KORA: installed apps and popup blockers must not hide the order.
    const previousReport = document.getElementById('treasuryPaymentReportDialog');
    const previousTitle = previousReport?.dataset.pageTitle || document.title;
    previousReport?.remove();
    const printTitle = `Orden de pago ${reportId}`;
    const reportDialog = document.createElement('dialog');
    reportDialog.id = 'treasuryPaymentReportDialog';
    reportDialog.dataset.pageTitle = previousTitle;
    // Chromium uses the top-level title as the PDF filename when printing an iframe.
    document.title = printTitle;
    reportDialog.setAttribute('aria-label', 'Orden de pagos autorizados');
    reportDialog.style.cssText = 'width:96vw;max-width:1500px;padding:16px;border:1px solid #cbd5e1;border-radius:12px';
    reportDialog.innerHTML = '<button type="button" class="btn secondary" data-close-report>Cerrar orden</button><p>Revisa el destino y utiliza «Imprimir / Guardar PDF» al final de la orden. Esta es una orden guardada. Reimprimirla conserva su consecutivo y no genera otra orden.</p><iframe title="Orden de pagos autorizados para imprimir" style="width:100%;height:75vh;border:0"></iframe>';
    document.body.appendChild(reportDialog);
    reportDialog.querySelector('[data-close-report]').onclick = () => reportDialog.close();
    reportDialog.addEventListener('close', () => {
      if (document.getElementById(reportDialog.id) === reportDialog) document.title = previousTitle;
      reportDialog.remove();
    });
    reportDialog.showModal();
    const report = reportDialog.querySelector('iframe').contentWindow;
    if (!report)
      return notice("No fue posible abrir la orden. Cierra la vista e intenta nuevamente.", true);
    report.document.write(
      `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Orden de pago ${esc(reportId)}</title><style>
@page{size:A4 portrait;margin:10mm}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:Montserrat,Arial,sans-serif;color:#0B1E3D;margin:0}
.head{display:flex;justify-content:space-between;align-items:center;gap:14px;border-bottom:3px solid #00C4CC;padding-bottom:7px}
.brand{display:flex;align-items:center;gap:12px}.head img{width:105px;max-height:44px;object-fit:contain}
.head h1{margin:0;font-size:23px;line-height:1.15}.eyebrow{font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:#4b6b7e;margin-bottom:3px}
.meta{font-size:11px;color:#536176;line-height:1.3;text-align:right;max-width:290px}
.summary{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:8px 0;padding:6px 8px;border:1px solid #b7e9ec;border-radius:6px;background:#eefbfd;font-size:11px}
.summary strong{font-size:20px;margin-right:4px}.summary .money{font-size:20px}
table{width:100%;table-layout:fixed;border-collapse:collapse;font-size:11.5px;line-height:1.2}
thead{display:table-header-group}th{background:#0B1E3D;color:#fff;padding:6px 4px;text-align:left;font-size:10.5px;overflow-wrap:anywhere}
td{padding:3px 4px;border-bottom:1px solid #dfe5ec;vertical-align:top;overflow-wrap:anywhere}
tr{break-inside:avoid}.money{text-align:right;font-size:12px;font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums}
.payment-number{font-size:13px;font-weight:700}.account{font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}
.internal-ref{display:block;color:#64748b;font-size:8px;line-height:1.2;margin-top:2px}
.muted{display:block;color:#536176;font-size:11px;line-height:1.2}.total td{font-size:14px;font-weight:800;padding:6px 4px;border-top:2px solid #00C4CC;background:#eefbfd}
.trace{margin-top:6px;font-size:10.5px;line-height:1.2;color:#536176}.foot{display:flex;justify-content:space-between;gap:12px;margin-top:6px;padding-top:5px;border-top:1px solid #ccd6e0;font-size:10px;color:#536176}
.tools{position:sticky;bottom:0;display:flex;justify-content:flex-end;align-items:center;gap:10px;padding:10px 0;background:#fff}
.print-note{font-size:11px;max-width:330px}.no-print button{background:#00C4CC;color:#0B1E3D;border:0;border-radius:10px;padding:12px 18px;font-weight:800}
@media print{.no-print{display:none!important}}
</style></head><body>
<header class="head"><div class="brand"><img src="${esc(logo)}" alt="Creditek"><div><div class="eyebrow">Tesorería</div><h1>Orden de pagos ${esc(reportId)}</h1></div></div><div class="meta">${esc(generated)}<br>Responsable: ${esc(dispatch.issued_by_name || "Registro de orden anterior")}</div></header>
<p class="trace"><strong>${dispatch.payment_dispatch_items?.every(i=>i.reported_paid)?'GIROS YA REALIZADOS · NO VOLVER A PAGAR. Pendiente adjuntar soportes.':dispatch.grouped_ally_copy?'MISMA ORDEN · Giros de aliados agrupados. Verifica los giros anteriores para evitar pagos duplicados.':'ORDEN EMITIDA Y GUARDADA. Consultar o reimprimir conserva el mismo consecutivo.'}</strong></p>
${amendment.addedCount?`<p class="trace"><strong>MISMA ORDEN ACTUALIZADA · ${esc(new Intl.DateTimeFormat('es-CO',{dateStyle:'short',timeStyle:'short',timeZone:'America/Bogota'}).format(new Date(amendment.updatedAt)))}</strong><br>Se conservan ${amendment.originalCount} pagos anteriores y se agregan ${amendment.addedCount} por ${cop(amendment.addedTotal)}. No es una segunda orden. Antes de montar un giro, verifica si ya fue realizado; no repitas los pagos anteriores.<br>${esc(dispatch.note||'')}</p>`:''}
<section class="summary"><span><strong>${rows.length}</strong> ${grouped ? (rows.length===1?'giro':'giros') : 'pagos autorizados'}</span><span>${grouped ? files.size+(files.size===1?' lote':' lotes') : liquidationRefs.length+' liquidaciones'}</span><span>Total <strong class="money">${cop(total)}</strong></span></section>
<table><colgroup><col style="width:7%"><col style="width:33%"><col style="width:22.5%"><col style="width:23%"><col style="width:14.5%"></colgroup><thead><tr><th>N.º</th><th>Beneficiario</th><th>Cuenta destino</th><th>Concepto y fecha</th><th style="text-align:right">Valor</th></tr></thead><tbody>${rows.map((p, i) => {
        const holder = p.bank_snapshot.holder || p.beneficiary_name;
        const supplier = p.report_ref?.startsWith('BP-');
        const inclusion = amendment.addedCount ? `<span class="muted"><strong>${amendment.addedRefs.has(p.report_ref)?'AGREGADO EN ESTA ACTUALIZACIÓN':'YA INCLUIDO ANTES · VERIFICAR GIRO'}</strong></span>` : '';
        const destination = supplier
          ? `<strong>Instrucción autorizada</strong><span class="muted" style="white-space:pre-wrap">${esc(p.destination_instructions)}</span>`
          : `<span class="account">${esc(p.bank_snapshot.account_number)}</span><span class="muted">${esc(p.bank_snapshot.bank)} ${esc(p.bank_snapshot.account_type)}</span>`;
        const business = p.report_business || paymentBusinessName(p);
        const platform = p.liquidation_id ? platformName(p.platform_snapshot) : "";
        const concept = String(p.concept || "");
        // Only shorten known generated descriptions when their platform/date match.
        // Custom concepts and discrepancies stay complete; no accounting data changes.
        const credit = /^Pago de (\d+) créditos (.+?) [—/-] corte (\d{4}-\d{2}-\d{2})$/i.exec(concept);
        const bonus = /^Bonos y comisiones [—/-] (.+?) [—/-] corte (\d{4}-\d{2}-\d{2})$/i.exec(concept);
        const samePlatform = value => [platform, p.platform_snapshot].some(x => String(x || "").toLowerCase() === value.toLowerCase());
        const shortCredit = p.liquidation_id && credit && credit[3] === String(p.cutoff_snapshot) && samePlatform(credit[2]);
        const shortBonus = p.liquidation_id && bonus && bonus[2] === String(p.cutoff_snapshot) && samePlatform(bonus[1]);
        const label = shortCredit ? (credit[1] + " crédito" + (Number(credit[1]) === 1 ? "" : "s") + " " + platform) : shortBonus ? "Bonos y comisiones" : concept;
        const separateBusiness = business && business !== "No aplica" && String(business).trim().toLowerCase() !== String(holder || "").trim().toLowerCase();
        return `<tr><td><span class="payment-number">${i + 1}</span><span class="internal-ref" title="${esc((p.ally_transfer || p.executive_transfer)?.refs.join(', ') || p.report_ref)}">${p.ally_transfer && p.ally_transfer.refs.length===2 ? esc(p.ally_transfer.refs.map(ref=>ref.slice(-4).toUpperCase()).join(' · ')) : p.transfer_parts ? p.transfer_parts.length+' refs.' : 'Ref. '+esc(String(p.report_ref || "").slice(-4).toUpperCase())}</span></td><td>${separateBusiness ? `<strong>${esc(business)}</strong><span class="muted">${esc(holder)}</span>` : `<strong>${esc(holder)}</strong>`}<span class="muted">${esc(p.bank_snapshot.holder_identification || p.beneficiary_identification)}</span>${supplier?'<span class="muted">Proveedor acreedor · titular del giro en la instrucción autorizada</span>':''}</td><td>${destination}</td><td>${esc(label)}<span class="muted">${p.liquidation_id ? `${shortCredit ? "" : esc(platform) + " "}${date(p.cutoff_snapshot)}` : `${esc(p.report_kind)} ${esc(p.report_date)}`}</span>${inclusion}</td><td class="money">${cop(p.valor)}</td></tr>`;
      }).join("")}<tr class="total"><td colspan="4">${dispatch.payment_dispatch_items?.every(i=>i.reported_paid)?'TOTAL GIRADO INFORMADO':'TOTAL DE LA ORDEN'}</td><td class="money">${cop(total)}</td></tr></tbody></table>
<section class="trace">Orden emitida. Consulta el estado de los soportes en KORA. ${dispatch.original_reference?`Referencia original: ${esc(dispatch.original_reference)}. `:''} La referencia corta es interna, no un comprobante bancario.<details class="no-print"><summary>Trazabilidad KORA · referencias completas</summary>${rows.flatMap((line, i) => (line.transfer_parts || [line]).map(p=>`<div>${i + 1} · ${esc(p.report_ref)}${p.liquidation_id ? ` · LQ-${shortId(p.liquidation_id)}` : ""} · ${esc(p.concept)}${line.transfer_parts ? ` · ${cop(p.valor)}` : ""}</div>`)).join("")}</details></section>
<footer class="foot"><span>Creditek S.A.S. · NIT 901.259.859-0 · Valores en COP</span><span>${esc(reportId)}</span></footer>
<div class="tools no-print"><div class="print-note">Para un PDF limpio, desactiva “Encabezados y pies de página” en Más ajustes.</div><button onclick="window.print()">Imprimir / Guardar PDF</button></div></body></html>`,
    );
    report.document.close();
  }
  async function changeMovement(id, next) {
    let support = null;
    if (next === "pagado") {
      support = await askSupport("tesoreria");
      if (!support) return;
    }
    const { error } = await sb.rpc("tesoreria_cambiar_estado_movimiento", {
      p_id: id,
      p_status: next,
      p_support_path: support,
    });
    if (error)
      return notice(
        "No fue posible actualizar el movimiento. Verifica saldo, soporte y autorización.",
        true,
      );
    notice("Movimiento actualizado y auditado.");
    await load();
  }
  async function authorize(id) {
    const { error } = await sb.rpc("tesoreria_autorizar_movimiento", {
      p_id: id,
    });
    if (error)
      return notice("Solo Gerencia puede autorizar este movimiento.", true);
    notice("Movimiento autorizado.");
    await load();
  }
  function updateTypes() {
    const unit = $("#movementForm [name=unit]").value,
      type = $("#movementForm [name=type]");
    type.innerHTML = TYPES[unit]
      .map(([v, l]) => `<option value="${v}">${l}</option>`)
      .join("");
    type.onchange = toggleSupplier;
    toggleSupplier();
  }
  function toggleSupplier() {
    const show = $("#movementForm [name=type]").value === "pago_proveedor";
    $("#supplierWrap").classList.toggle("hidden", !show);
    $("#invoiceWrap").classList.toggle("hidden", !show);
  }
  function fillSuppliers() {
    if (!$("#movementForm")) return;
    $("#movementForm [name=supplier_id]").innerHTML =
      '<option value="">Selecciona</option>' +
      data.suppliers
        .map((x) => `<option value="${x.id}">${esc(x.nombre)}</option>`)
        .join("");
    fillInvoices();
  }
  function fillInvoices() {
    const supplier = $("#movementForm [name=supplier_id]").value;
    $("#movementForm [name=supplier_invoice_id]").innerHTML =
      '<option value="">Selecciona</option>' +
      data.invoices
        .filter((x) => !supplier || x.proveedor_id === supplier)
        .map(
          (x) =>
            `<option value="${x.id}">${esc(x.numero)} · ${cop(x.saldo)}</option>`,
        )
        .join("");
  }
  async function submitMovement(event) {
    event.preventDefault();
    const form = event.currentTarget,
      values = Object.fromEntries(new FormData(form)),
      file = form.elements.support.files[0];
    let support = null;
    if (file) {
      try {
        support = await upload(file, "tesoreria");
      } catch {
        return notice("No fue posible cargar el soporte privado.", true);
      }
    }
    const input = {
        unidad: values.unit,
        tipo: values.type,
        valor: Number(values.amount),
        saldo: Number(
          data.balances.find((x) => x.unit === values.unit)?.balance || 0,
        ),
      },
      check = window.CreditekTesoreriaTercerizacion.validarMovimiento(input);
    if (!check.ok)
      return notice(
        check.error === "saldo_insuficiente"
          ? "El valor supera el saldo disponible."
          : "El tipo no corresponde a la unidad económica.",
        true,
      );
    const params = {
      p_unit: values.unit,
      p_type: values.type,
      p_beneficiary: values.beneficiary,
      p_concept: values.concept,
      p_amount: Number(values.amount),
      p_destination_account: values.destination_account,
      p_date: values.movement_date,
      p_support_path: support,
      p_liquidation_id: null,
      p_supplier_id: values.supplier_id || null,
      p_supplier_invoice_id: values.supplier_invoice_id || null,
      p_idempotency_key: crypto.randomUUID(),
    };
    const { error } = await sb.rpc("tesoreria_registrar_movimiento", params);
    if (error)
      return notice(
        "No fue posible registrar el movimiento. Verifica saldo y campos obligatorios.",
        true,
      );
    $("#movementDialog").close();
    form.reset();
    notice("Movimiento preparado y auditado.");
    await load();
  }
  async function init() {
    if (initialized || !window.creditekSidebar?.sb) return;
    const route = new URLSearchParams(location.search);
    const historyEntry = ['historial','pagos-realizados'].includes(route.get('vista'));
    initialized = true;
    sb = window.creditekSidebar.sb;
    profile = window.creditekSidebar.perfil;
    try {
      const access = await sb.rpc('es_controlador_financiero');
      if(access.error)throw access.error;
      if (!access.error && access.data === true) {
        financialRecorder = window.CreditekPagosUnificados.createRecorder(sb);
        expenses = window.CreditekTesoreriaGastos.create({sb, profile, domain:window.KoraFinancialDomain, onSummary:summary=>window.CreditekTesoreriaGastos.paintIndicator($("#showExpenses"),summary)});
        $("#showExpenses").classList.remove("hidden");
        if (!historyEntry) expenses.refreshSummary();
      }
    } catch (error) { financialAccessError=true;console.error('No se pudo comprobar el acceso a gastos de Tesorería',error); }
    if(profile?.activo && ['gerencia','auditoria'].includes(profile.rol)) {
      cobros=window.CreditekCobrosPlataformas.create({sb,money:cop,canEdit:false,canVoid:false,
        readOnlyMessage:'Consulta de cobros. Los registros y confirmaciones bancarias se hacen en Banco Creditek.'});
      $("#showCobros").classList.remove("hidden");
    }
    if (!canViewOutgoing() && !cobros && !financialRecorder) {
      $("#accessDenied").classList.remove("hidden");
      return;
    }
    $("#pageContent").classList.remove("hidden");
    // The same server capability protects both the directory and its save RPC.
    try {
      const clientAccess = await sb.rpc('tiene_capacidad_aliados', {p_capacidad:'revisor'});
      if (!clientAccess.error && clientAccess.data === true) {
        clients = window.CreditekTesoreriaClientes.create({sb,profile});
        preparation = window.CreditekTesoreriaPreparacion.create({sb,onSaved:load});
        $("#showClients").classList.remove("hidden");
      }
    } catch (error) {
      console.error('No se pudo comprobar el acceso al directorio bancario', error);
    }
    if (route.get('vista') === 'cobros' && cobros) {
      treasuryView='cobros';render();await cobros.mount($("#cobrosContent"));return;
    }
    if (route.get('vista') === 'gastos' && expenses) { treasuryView='expenses';render();await expenses.mount($("#expensesContent"));return; }
    // Old preparation links now open the normal payment flow.
    if (route.get('vista') === 'preparacion') treasuryView='operational';
    if (route.get('vista') === 'clientes' && clients) {
      treasuryView='clients';render();await clients.mount($("#clientsContent"));
      if(route.get('origen'))clients.openOrigin(route.get('origen'));
      else if(route.get('beneficiario'))clients.openBeneficiary(route.get('beneficiario'));
      return;
    }
    if (!canViewOutgoing()) {
      $("#showOperational").classList.add("hidden");
      $("#showHistory").classList.add("hidden");
      $("#showSupplierPayments").classList.add("hidden");
      $("#showPaymentSupports").classList.add("hidden");
      $("#showStoreMovements").classList.add("hidden");
      treasuryView = cobros ? "cobros" : "expenses";
      render();
      if (cobros) await cobros.mount($("#cobrosContent"));
      else await expenses.mount($("#expensesContent"));
      return;
    }
    if (historyEntry) { treasuryView="history"; render(); return; }
    if (route.get("vista") === "pagos-proveedores" || location.hash === "#supplierPaymentsWorkspace") treasuryView="suppliers";
    if (route.get("vista") === "soportes") treasuryView="supports";
    try {
      await load();
    } catch (error) {
      console.error("Tesorería no pudo cargar", error);
      notice("No fue posible cargar Tesorería. Intenta nuevamente.", true);
    }
  }
  document.addEventListener("kora-sidebar-ready", init, { once: true });
  document.addEventListener('kora-supplier-payment-changed',async()=>{
    if(!sb)return;
    try{await load();}catch{notice('No fue posible actualizar los pagos autorizados. Pulsa Actualizar.',true);}
  });
  if (window.creditekSidebar?.sb) init();
  const todayBogota = window.CreditekTesoreriaTercerizacion.diaBogota();
  $("#metricMonth").value = todayBogota.slice(0, 7);
  $("#historyFrom").value = `${todayBogota.slice(0, 7)}-01`;
  $("#historyTo").value = todayBogota;
  $("#metricMonth").addEventListener("change", render);
  ["platform", "cutoff", "status"].forEach((id) =>
    $(`#${id}`).addEventListener("change", render),
  );
  $("#search").addEventListener("input", render);
  ["compensationStore", "compensationFrom", "compensationTo", "compensationPlatform", "compensationImei", "compensationAmount"].forEach(id =>
    $(`#${id}`).addEventListener("change", render),
  );
  function clearCompensationFilters() {
    ["compensationStore", "compensationFrom", "compensationTo", "compensationPlatform", "compensationImei", "compensationAmount"].forEach(id => { $(`#${id}`).value = ""; });
  }
  $("#compensationFrom").value = `${todayBogota.slice(0, 7)}-01`;
  $("#compensationTo").value = todayBogota;
  $("#clearCompensationFilters").onclick = () => { clearCompensationFilters(); render(); };
  $("#todayCompensations").onclick = () => {
    ["compensationFrom", "compensationTo"].forEach(id => { $(`#${id}`).value = window.CreditekTesoreriaTercerizacion.diaBogota(); });
    render();
  };
  $("#refresh").onclick = async () => {
    try {
      if (treasuryView === 'cobros') await cobros?.mount($("#cobrosContent"));
      else if (treasuryView === 'clients') await clients?.mount($("#clientsContent"));
      else if (treasuryView === 'expenses') await expenses?.mount($("#expensesContent"));
      else if (treasuryView === "history") resetHistory();
      else await load();
    } catch (error) {
      notice("No fue posible actualizar Tesorería. Se conserva la consulta anterior; intenta nuevamente.", true);
    }
  };
  $("#showCobros").onclick = async () => {
    if(!cobros)return;
    treasuryView='cobros';render();await cobros.mount($("#cobrosContent"));
  };
  $("#showClients").onclick = async () => {
    if (!clients) return;
    treasuryView = 'clients';
    render();
    await clients.mount($("#clientsContent"));
  };
  $("#showExpenses").onclick = async () => {
    if (!expenses) return;
    treasuryView = "expenses"; render(); await expenses.mount($("#expensesContent"));
  };
  $("#paymentReport").onclick = paymentReport;
  async function showPaymentView(view) {
    if (!canViewOutgoing()) return;
    const previo = treasuryView;
    if (previo === 'history' || view === 'history') resetHistory();
    treasuryView = view;
    try {
      if (view === 'history') { render(); return; }
      if (previo === 'history') expenses?.refreshSummary();
      await load();
    }
    catch { notice('No fue posible cargar los pagos. Pulsa Actualizar para reintentar.',true); }
  }
  $("#showOperational").onclick = () => showPaymentView('operational');
  $("#showSupplierPayments").onclick = () => showPaymentView('suppliers');
  $("#showPaymentSupports").onclick = () => showPaymentView('supports');
  $("#showHistory").onclick = () => showPaymentView('history');
  $("#showStoreMovements").onclick = () => showPaymentView('storeMovements');
  ["historyFrom","historyTo","historyKind"].forEach((id) => $("#" + id).onchange = resetHistory);
  ["historyFrom","historyTo","historySearch"].forEach(id => $("#"+id).addEventListener("input",resetHistory));
  $("#paymentHistoryForm").onsubmit = async event => {
    event.preventDefault();
    if (!canViewOutgoing() || treasuryView !== "history") return;
    const range = paymentHistoryRange();
    resetHistory();
    if (range.invalid || !range.from || !range.to || !$('#historyKind').value) return;
    const selection = {from:range.from,to:range.to,search:$("#historySearch").value.trim(),kind:$("#historyKind").value};
    const version = historyRevision;
    $("#historyStatus").textContent = 'Consultando…';
    try {
      const result = await loadHistorySlice(selection, () => version === historyRevision && treasuryView === 'history');
      if (version !== historyRevision || treasuryView !== "history") return;
      historyData = result; historySelection = selection; historyLoadedAt = new Date();
      renderPaymentHistory();
    } catch (error) {
      if (version === historyRevision && treasuryView === "history") $("#historyStatus").textContent = 'No se pudo completar la consulta. Pulsa Consultar para reintentar.';
    }
  };
  $("#findPaymentDispatches").onclick = async () => {
    $("#historyKind").value="dispatches"; resetHistory();
    await showPaymentView("history"); $("#historyFrom").focus();
  };
  $("#historyPrevious").onclick = () => {historyPage-=1;renderPaymentHistory();if($("#historyPrevious").disabled)$("#historyPage").focus();};
  $("#historyNext").onclick = () => {historyPage+=1;renderPaymentHistory();if($("#historyNext").disabled)$("#historyPage").focus();};
  $("#clearPaymentHistory").onclick = () => {
    $("#historyFrom").value = "";
    $("#historyTo").value = "";
    $("#historySearch").value = "";
    resetHistory();
  };
  $("#exportPaymentHistory").onclick = exportPaymentHistory;
  $("#openStoreLedger").onclick = () => {
    const selected = compensationView().rows.find(
      (x) => x.id === selectedCompensationId,
    );
    if (selected)
      location.href = `cuenta-corriente.html?tienda=${encodeURIComponent(selected.store_code)}&referencia=${encodeURIComponent(selected.id)}`;
  };
  $("#closePaymentSupport").onclick = closePaymentSupport;
  $("#paymentSupportForm").onsubmit = submitPaymentSupport;
  $("#paymentSupportFile").onchange = (event) => {
    const file = event.target.files[0],
      validation = validateSupport(file),
      selected = $("#paymentSupportSelected"),
      errorBox = $("#paymentSupportError");
    if (validation) {
      selected.classList.add("hidden");
      errorBox.textContent = validation;
      errorBox.classList.remove("hidden");
      return;
    }
    errorBox.classList.add("hidden");
    selected.textContent = `Archivo listo: ${file.name} · ${(file.size / 1024 / 1024).toFixed(2)} MB`;
    selected.classList.remove("hidden");
  };
  $("#paymentSupportModal").onclick = (event) => {
    if (event.target === $("#paymentSupportModal")) closePaymentSupport();
  };
  $("#closePaymentDetail").onclick = closePaymentDetail;
  $("#paymentDetailModal").onclick = (event) => {
    if (event.target === $("#paymentDetailModal")) closePaymentDetail();
  };
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if ($("#paymentSupportModal").classList.contains("show"))
      closePaymentSupport();
    else if ($("#paymentDetailModal").classList.contains("show"))
      closePaymentDetail();
  });
})();
