(function () {
  "use strict";
  const view = document.body.dataset.aliadosView;
  // Keep old bookmarks working without maintaining a second dashboard.
  if (view === "reports") {
    window.location.replace("aliados-dashboard.html");
    return;
  }
  const $ = (s) => document.querySelector(s);
  const esc = (v) =>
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
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(Number(v) || 0);
  const date = (v) => (v ? String(v).slice(0, 10) : "—");
  const approvalDay = (value) => value ? new Intl.DateTimeFormat('en-CA', {timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value)) : '';
  const badge = (v) =>
    `<span class="badge ${esc(v)}">${esc(String(v || "—").replaceAll("_", " "))}</span>`;
  const sum = (xs, key) => xs.reduce((n, x) => n + Number(x[key] || 0), 0);
  let db = {},
    sb,
    profile, expensePersonPicker=null, expenseSaving=false;
  const reportPrefix = {dashboard:'dashboard',executives:'executive',platforms:'platform',bonuses:'bonus'}[view];
  let reportRevision = 0, reportLoaded = false;
  const OPERATION_CUTOFF = "2026-09-01";

  function rows(items, columns, headers) {
    return items.length
      ? items
          .map(
            (item) =>
              `<tr>${columns.map((c, index) => `<td${headers ? ` data-label="${esc(headers[index])}"` : ""}>${c(item)}</td>`).join("")}</tr>`,
          )
          .join("")
      : `<tr><td colspan="20"><div class="empty">No hay información disponible para los filtros seleccionados.</div></td></tr>`;
  }
  function table(head, body) {
    const labels = { 'Utilidad disponible':'Resultado calculado', 'Utilidad disponible nueva':'Resultado generado antes del cierre' };
    return `<div class="table-wrap"><table><thead><tr>${head.map((x) => `<th>${esc(labels[x] || x)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
  }
  function metrics(items) {
    $("#metrics").innerHTML = items
      .map(
        ([label, value, component]) =>
          `<div class="metric"${component ? ` data-explore-component="${esc(component)}"` : ""}><small>${esc(label)}</small><strong>${esc(value)}</strong></div>`,
      )
      .join("");
  }
  function execName(id) {
    return (
      db.executives.find((x) => x.id === id)?.nombre ||
      "Ejecutivo Creditek no registrado"
    );
  }
  function allyName(id) {
    return (
      db.allies.find((x) => x.id === id)?.nombre_comercial ||
      "Aliado no formalizado"
    );
  }
  function platformName(v) {
    return v === "alo"
      ? "ALO Credit"
      : v === "payjoy"
        ? "PayJoy"
        : v === "krediya"
          ? "Krediya"
          : v === "ecredit"
            ? "eCredit"
            : v || "—";
  }
  function schemeName(v) {
    return (
      {
        tiered_por_aliado: "Escalonado por aliado",
        fijo: "Bono fijo",
        fijo_mas_override: "Bono fijo con ajuste autorizado",
        fijo_universal: "Bono fijo universal",
      }[v] ||
      v ||
      "Sin política"
    );
  }
  function relationshipCount(xs, key, id) {
    return xs.filter((x) => x[key] === id).length;
  }
  function operationsForAlly(a) {
    const origins = new Set(
      db.sites
        .filter((s) => s.aliado_id === a.id && s.origen_codigo)
        .map((s) => s.origen_codigo),
    );
    return db.operations.filter((o) => origins.has(o.origen_codigo));
  }
  function filters() {
    const q = ($("#q")?.value || "").toLowerCase();
    const state = $("#state")?.value || "";
    return { q, state };
  }
  function businessType(o) {
    return o.modelo_negocio || o.tipo_establecimiento || "";
  }
  function establishmentKey(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }
  function historicalMatchesOwnStore(item) {
    const key = establishmentKey(item?.establecimiento);
    return Boolean(
      key &&
        (db.origins || []).some(
          (origin) =>
            origin.tipo === "propia" &&
            establishmentKey(origin.nombre) === key,
        ),
    );
  }
  function paymentValue(o) {
    return Number(
      o.pago_aliado ?? o.pago_neto_beneficiario ?? o.pago_neto_tienda ?? 0,
    );
  }
  function historicalUtilityOriginal(item) {
    return Number(
      item.utilidad_final_historica ?? item.utilidad_neta_historica ?? 0,
    );
  }
  function historicalUtilityClosed(item) {
    return Number(item.resultado_cerrado_historico || 0);
  }
  function historicalUtilityAvailable(item) {
    return historicalUtilityOriginal(item) - historicalUtilityClosed(item);
  }
  function operationUtilityAvailable(item) {
    return (
      Number(item.utilidad_creditek || 0) - Number(item.resultado_cerrado || 0)
    );
  }
  function originFor(code) {
    return (
      db.origins.find((x) => x.codigo === code) ||
      db.sites.find((x) => x.origen_codigo === code) ||
      null
    );
  }
  function operationName(o) {
    return (
      o.origen_nombre ||
      o.establishment_name ||
      originFor(o.origen_codigo)?.nombre ||
      o.origen_codigo ||
      "Sin establecimiento"
    );
  }
  function operationCity(o) {
    const originCity = db.origins.find(x => x.codigo === o.origen_codigo)?.ciudad?.trim();
    if (originCity) return originCity;
    const cities = [...new Set(db.sites.filter(x => x.origen_codigo === o.origen_codigo)
      .map(x => x.ciudad?.trim()).filter(Boolean))];
    if (cities.length) return cities.length === 1 ? cities[0] : "";
    const sites = db.sites.filter(x => x.origen_codigo === o.origen_codigo);
    // Un titular compartido no implica que sus locales estén en la misma ciudad.
    const singleSiteCities = sites.flatMap(s => {
      const codes = new Set(db.sites.filter(x => x.aliado_id === s.aliado_id).map(x => x.origen_codigo).filter(Boolean));
      const city = (db.allies || []).find(a => a.id === s.aliado_id)?.ciudad_principal?.trim();
      return codes.size === 1 && city ? [city] : [];
    });
    const key = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/^A\s+/, "").replace(/[^A-Z0-9]/g, "");
    const names = [o.establishment_name, ...sites.map(s => s.nombre), db.origins.find(x => x.codigo === o.origen_codigo)?.nombre].map(key).filter(Boolean);
    const originalCities = (db.allies || []).filter(a => names.includes(key(a.nombre_comercial)))
      .map(a => a.ciudad_principal?.trim()).filter(Boolean);
    const resolved = [...new Set([...singleSiteCities, ...originalCities])];
    return resolved.length === 1 ? resolved[0] : "";
  }
  function operationProvision(o) {
    const value = o.policy_snapshot?.krediya_v2?.provision;
    return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
  }
  function liquidationForOperation(o) {
    return db.liquidations.find((x) => x.id === o.liquidation_id);
  }
  function bogotaDay(v) {
    if (!v) return "—";
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Bogota",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date(v))
      .reduce((out, part) => {
        out[part.type] = part.value;
        return out;
      }, {});
    return `${parts.year}-${parts.month}-${parts.day}`;
  }
  function operationSaleDay(o) {
    return bogotaDay(o.operation_at);
  }
  function operationIsCurrent(o) {
    return (
      bogotaDay(liquidationForOperation(o)?.created_at) >= OPERATION_CUTOFF
    );
  }
  function option(value, label) {
    return `<option value="${esc(value)}">${esc(label)}</option>`;
  }
  function bogotaDateParts(value = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Bogota",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(value)
      .reduce((out, part) => {
        out[part.type] = part.value;
        return out;
      }, {});
    return {
      today: `${parts.year}-${parts.month}-${parts.day}`,
      monthStart: `${parts.year}-${parts.month}-01`,
    };
  }
  function previousYearDay(value) {
    if (!value) return "";
    const [year, month, day] = String(value)
        .slice(0, 10)
        .split("-")
        .map(Number),
      lastDay = new Date(year - 1, month, 0).getDate();
    return `${year - 1}-${String(month).padStart(2, "0")}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
  }
  function setCurrentMonthDashboardRange(force = false) {
    const from = $("#dashboardFrom"),
      to = $("#dashboardTo");
    if (!from || !to) return;
    const range = bogotaDateParts();
    if (force || !from.value) from.value = range.monthStart;
    if (force || !to.value) to.value = range.today;
  }

  async function safe(request, required = true) {
    const { data, error } = await request;
    if (error) {
      if (required) throw error;
      return [];
    }
    return data || [];
  }
  async function allRows(table, columns, orderKey = 'id', filter = q=>q) {
    const result = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await filter(sb.from(table).select(columns))
        .order(orderKey)
        .range(from, from + 999);
      if (error) throw error; // Never present an incomplete page of credits as the complete month.
      if (!Array.isArray(data)) throw Error("La consulta no devolvió una lista verificable.");
      result.push(...data);
      if (data.length < 1000) return result;
    }
  }
  async function load(revision) {
    const financialPermission=['dashboard','executives'].includes(view)?sb.rpc('es_controlador_financiero').then(({data,error})=>{if(error)throw error;return data===true;}):Promise.resolve(false);
    const [
      allies,
      sites,
      links,
      documents,
      history,
      executives,
      origins,
      platforms,
      liquidations,
      operations,
      bonuses,
      beneficiaries,
      payments,
      incidents,
      historicalCredits,
      expenses,
      financialExpenses,
      financialExpensesReadable,
      addiLiquidations,
      platformGoals,
      reversions,
    ] = await Promise.all([
      allRows("aliados", "*"),
      allRows("aliados_sedes", "*"),
      reportPrefix ? [] : allRows("aliados_plataformas", "*"),
      reportPrefix ? [] : allRows("aliados_documentos", "*"),
      reportPrefix ? [] : allRows("aliados_estado_historial", "*"),
      allRows("ejecutivos", "*"),
      allRows("origenes", "codigo,nombre,tipo,ciudad,activo,ejecutivo_id", "codigo"),
      allRows("liquidation_platforms", "*"),
      allRows("liquidations", "*"),
      allRows("liquidation_operations", "*"),
      allRows("liquidation_bonuses", "*"),
      allRows("liquidation_beneficiaries", "*"),
      allRows("payment_orders", "*"),
      allRows("liquidation_incidents", "*"),
      allRows(
        "creditos_historicos_plataforma",
        "id,plataforma,codigo_credito,fecha_credito,monto_credito,establecimiento,vendedor,tipo_establecimiento,ejecutivo_historico_id,valor_comercial_historico,pagamos_historico,pago_neto_historico,bonos_historicos,utilidad_antes_bonos_historica,utilidad_neta_historica,gasto_financiero_historico,gasto_operativo_referencia_historico,provision_historica,utilidad_final_historica,resultado_cerrado_historico,cierre_utilidad_at,cierre_utilidad_motivo,calculo_historico_estado,historico_inicial,pagado_antes_inicio,requiere_soporte,fecha_inicio_operacion",
      ),
      allRows("aliados_gastos_operativos", "*"),
      financialPermission.then(allowed=>allowed&&(!reportPrefix||revision===reportRevision)?allRows('financial_entries','id,entry_type,business_unit,store_code,scope,approved_at,amount,status,category,concept,beneficiary_document,due_date,paid_at','id',q=>q.eq('business_unit','aliados').eq('entry_type','gasto').eq('scope','business_general')):[]),
      financialPermission,
      ["dashboard","executives"].includes(view) ? sb.rpc('addi_liquidaciones_listar').then(({data,error}) => { if(error) throw error; if(!Array.isArray(data)) throw Error('Respuesta incompleta de Addi'); return data; }) : [],
      allRows("aliados_metas_plataforma", "*"),
      allRows("aliados_reversiones", "*"),
    ]);
    if (reportPrefix && revision !== reportRevision) return;
    db = {
      allies,
      sites,
      links,
      documents,
      history,
      executives,
      origins,
      platforms,
      liquidations,
      operations,
      reversions,
      // Los devengos anulados se conservan en la base y auditoría, no en totales vigentes.
      bonuses: bonuses.filter((b) => !["anulado", "rechazado"].includes(b.estado)).concat(CreditekReversiones.bonusEntries(reversions)),
      beneficiaries,
      payments,
      incidents,
      historicalCredits,
      expenses,
      financialExpenses,
      financialExpensesReadable,
      addiLiquidations,
      platformGoals,
    };
    if (reportPrefix) reportLoaded = true;
    if (view === "dashboard") populateDashboardFilters();
    if (view === "bonuses") populateBonusFilters();
    if (view === "expenses") {populateExpenseForm();
      expensePersonPicker=window.KoraFinancialBeneficiary.mount($("#expensePersonPicker"),sb);
    }
    render();
    if (view === "expenses") document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));
  }

  // Reporting is independent of payment eligibility. Match only the lender's
  // credit identifier: an IMEI or a date alone is not a unique credit.
  function dashboardOperations() {
    const key = CreditekReversiones.key;
    const records = new Map();
    for (const o of CreditekReversiones.reportingOperations(db.operations,db.reversions)) records.set(key(o), o);
    for (const h of db.historicalCredits || []) {
      const existing = records.get(`${h.plataforma}|${String(h.codigo_credito).trim().toLowerCase()}`);
      if (existing) continue; // The reviewed liquidation takes precedence over its imported copy.
      const origins = (db.origins || []).filter(o => establishmentKey(o.nombre) === establishmentKey(h.establecimiento));
      const origin = origins.length === 1 ? origins[0] : null;
      const o = {
        id: `historical|${h.id}`, external_id: h.codigo_credito, plataforma: h.plataforma,
        operation_at: h.fecha_credito, establishment_name: h.establecimiento,
        origen_codigo: origin?.codigo, tipo_establecimiento: h.tipo_establecimiento,
        ejecutivo_id: h.ejecutivo_historico_id, monto_base: h.monto_credito,
        valor_comercial: h.valor_comercial_historico, pagamos: h.pagamos_historico,
        pago_neto_beneficiario: h.pago_neto_historico, bonos_aplicados: h.bonos_historicos,
        utilidad_creditek: h.utilidad_final_historica ?? h.utilidad_neta_historica,
        resultado_cerrado: h.resultado_cerrado_historico, historical: h,
      };
      records.set(key(o), o);
    }
    for(const row of db.addiLiquidations || []){
      if(row.estado!=='aprobada')continue;
      const o={id:`addi:${row.id}`,external_id:`addi:${row.venta_id}`,plataforma:'addi',operation_at:row.fecha_venta,
        origen_codigo:row.tienda_codigo,tipo_establecimiento:'propia',reconocida:true,
        monto_base:row.credito_bruto,pago_neto_tienda:row.pago_tienda,
        bonos_aplicados:0,utilidad_creditek:row.utilidad_creditek};
      records.set(key(o),o);
    }
    return [...records.values()];
  }
  function dashboardBreakdown(o) {
    const number = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
    const snap = o.policy_snapshot?.krediya_v2, h = o.historical;
    const net = number(o.utilidad_creditek), bonus = number(o.bonos_aplicados);
    const financial = number(h ? h.gasto_financiero_historico : snap?.gasto_financiero) ?? (o.plataforma !== 'krediya' ? 0 : null);
    const provision = number(h ? h.provision_historica : snap?.provision) ?? (o.plataforma !== 'krediya' ? 0 : null);
    // The legacy field "utilidad_bruta" already deducts bonuses and bank cost.
    // Reconstruct the opening margin from recorded components, not that label.
    const complete = [net, bonus, financial, provision].every(v => v !== null);
    const reconstructed = complete ? net + bonus + financial + provision : null;
    const gross = o.plataforma === 'krediya' && number(o.valor_comercial) !== null && number(o.pagamos) !== null
      ? Number(o.valor_comercial) - Number(o.pagamos) : reconstructed;
    const reconciled = !complete || gross === null || Math.abs(gross - reconstructed) <= 0.02;
    const missing = [[net,'utilidad'],[bonus,'bonificación'],[financial,'gasto financiero'],[provision,'provisión']].filter(([v])=>v===null).map(([,label])=>label);
    return {net, bonus, financial, provision, complete: complete && reconciled, gross,
      reviewReason: missing.length ? 'Falta registrar: '+missing.join(', ') : !reconciled ? 'El margen no coincide con el desglose registrado' : ''};
  }
  function dashboardGoalCharts(ops, selection) {
    const {from,to,platform,business,executive,establishment,city,paymentState} = selection;
    const header = '<section class="card dashboard-goals"><div class="head"><div><h2>Cumplimiento del presupuesto</h2><p class="muted">Créditos de liquidaciones por fecha de venta · tiendas propias y aliados. No depende de la fecha de pago.</p></div><a class="btn secondary" href="aliados-presupuesto.html">Ver presupuesto</a></div>';
    if (business || executive || establishment || city || paymentState) return header + '<p class="muted">Las metas cargadas son globales por plataforma. Quita los filtros de canal, ejecutivo, tienda, ciudad o pago para comparar la misma población; no se asigna la meta global a una sola tienda.</p></section>';
    const goals = (db.platformGoals || []).filter(g => g.estado === 'vigente' && (!platform || g.plataforma === platform) && (!from || g.periodo_hasta >= from) && (!to || g.periodo_desde <= to));
    if (!goals.length) return header + '<p class="muted">No hay presupuesto cargado para este periodo y plataforma. No se interpreta una meta ausente como cero.</p></section>';
    const items = goals.map(g => {
      const credits = ops.filter(o => o.plataforma === g.plataforma && operationSaleDay(o) >= g.periodo_desde && operationSaleDay(o) <= g.periodo_hasta && (o.reconocida === true || o.historical || o.utilidad_creditek != null));
      const actual = CreditekReversiones.creditCount(credits), target = Number(g.meta_creditos);
      const pct = target > 0 ? actual / target * 100 : null;
      const label = `${platformName(g.plataforma)}: ${actual} de ${target} créditos`;
      const visibleFrom = from && from > g.periodo_desde ? from : g.periodo_desde;
      const visibleTo = to && to < g.periodo_hasta ? to : g.periodo_hasta;
      return `<article class="dashboard-goal"><div class="dashboard-goal-heading"><h3>${esc(platformName(g.plataforma))}</h3><strong>${actual} de ${target} <small>créditos</small></strong></div><p class="muted">Meta: ${esc(g.periodo_desde)} a ${esc(g.periodo_hasta)} · Avance: ${esc(visibleFrom)} a ${esc(visibleTo)}</p><div class="dashboard-goal-track" role="img" aria-label="${esc(label)}"><span style="width:${pct == null ? 0 : Math.max(0,Math.min(pct,100))}%"></span></div><div class="dashboard-goal-heading"><span>${pct == null ? 'Meta no válida' : `${pct.toLocaleString('es-CO',{maximumFractionDigits:1})}% de cumplimiento`}</span><span>${actual >= target ? `Meta alcanzada · ${actual-target} adicionales` : `Faltan ${target-actual}`}</span></div></article>`;
    }).join('');
    return header + '<p class="muted">Turquesa: logrado · gris: faltante. Se conserva la meta completa, sin prorratearla ni cambiarla. Los incentivos no se suman a la utilidad.</p><div class="dashboard-goal-list">' + items + '</div></section>';
  }
  function dashboardExpenses({from,to,business,platform,executive,establishment,city,paymentState}) {
    const financial = (db.financialExpenses || [])
      .filter(x => x.business_unit === 'aliados' && x.entry_type === 'gasto')
      .filter(x => x.scope === 'business_general')
      .map(x => ({id:`financial:${x.id}`, estado:x.status,
        // El gasto afecta la utilidad cuando Gerencia lo autoriza, no al pagarlo.
        fecha:approvalDay(x.approved_at),
        origen_codigo:x.store_code, valor:x.amount, general:true, category:x.category, concepto:x.concept,
        beneficiario_documento:x.beneficiary_document, dueDay:x.due_date, paidDay:approvalDay(x.paid_at)}));
    const seen = new Set();
    let unallocated = 0;
    const rows = [...(db.expenses || []).map(x=>({...x,fecha:x.fecha_causacion_historica || approvalDay(x.aprobado_at),id:x.id ? `legacy:${x.id}` : null})), ...financial].filter(x => {
      if (x.id && seen.has(x.id)) return false;
      if (x.id) seen.add(x.id);
      const day = date(x.fecha), origin = originFor(x.origen_codigo);
      if (!['aprobado','pagado'].includes(x.estado) || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < OPERATION_CUTOFF || (from && day < from) || (to && day > to)) return false;
      // Un gasto general del negocio no se distribuye arbitrariamente por plataforma/canal.
      if (x.general && (business || platform || executive || establishment || city || paymentState)) {
        unallocated += Number(x.valor);
        return false;
      }
      return (!platform || x.plataforma === platform) &&
        (!executive || origin?.ejecutivo_id === executive) &&
        (!establishment || x.origen_codigo === establishment) &&
        (!city || origin?.ciudad === city) &&
        (!business || origin?.tipo === business || (!origin && business === 'aliado'));
    });
    return {rows, unallocated, restricted:db.financialExpensesReadable === false};
  }
  function renderDashboard(selection) {
    const reportCop = value => `<span data-kora-report-value="${esc(new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:2,maximumFractionDigits:2}).format(value))}">${cop(value)}</span>`;
    if(db.loadError) return;
    globalThis.KoraDatePicker?.sync();
    const {from,to,business,platform,executive,establishment,city,paymentState} = selection?.report === true ? selection : {
      from:$("#dashboardFrom").value,to:$("#dashboardTo").value,
      business:$("#dashboardBusiness").value,platform:$("#dashboardPlatform").value,
      executive:$("#dashboardExecutive").value,establishment:$("#dashboardEstablishment").value,city:$("#dashboardCity").value,paymentState:""
    };
    const ops = dashboardOperations().filter((o) => {
      const day = operationSaleDay(o);
      return (
        (!from || day >= from) &&
        (!to || day <= to) &&
        (!business || businessType(o) === business) &&
        (!platform || o.plataforma === platform) &&
        (!executive || o.ejecutivo_id === executive) &&
        (!paymentState || (paymentState === 'historico_cerrado'
          ? o.historical?.pagado_antes_inicio === true
          : o.liquidation_id && db.payments.some(p=>p.liquidation_id===o.liquidation_id && p.estado===paymentState))) &&
        (!establishment || o.origen_codigo === establishment || o.establishment_name === establishment) &&
        (!city || operationCity(o) === city)
      );
    });
    const selectedCreditKeys = new Set(ops.filter(o=>o.external_id).map(o=>`${o.plataforma}|${String(o.external_id).trim().toLowerCase()}`));
    const historical = (db.historicalCredits || []).filter(
      (x) =>
        x.historico_inicial &&
        x.pagado_antes_inicio &&
        selectedCreditKeys.has(`${x.plataforma}|${String(x.codigo_credito).trim().toLowerCase()}`),
    );
    const expenseSelection = dashboardExpenses({from,to,business,platform,executive,establishment,city,paymentState});
    const newUtility = ops.filter(o=>dashboardBreakdown(o).complete).reduce((n, x) => n + operationUtilityAvailable(x), 0),
      expenseTotal = sum(expenseSelection.rows, "valor");
    const breakdown = ops.map(dashboardBreakdown);
    const complete = breakdown.every(x => x.complete);
    const confirmed = breakdown.filter(x => x.complete);
    const pendingCount = breakdown.length-confirmed.length;
    const component = field => confirmed.reduce((n, x) => n + x[field], 0);
    const amount = value => complete ? cop(value) : confirmed.length ? cop(value)+' · parcial' : 'Sin valores confirmados';
    const finalUtility = component('net') - expenseTotal;
    const closedUtility = sum(ops.filter(o=>dashboardBreakdown(o).complete), 'resultado_cerrado');
    metrics([
      ["Créditos del periodo", CreditekReversiones.creditCount(ops), "credits"],
      ["Utilidad bruta del negocio", amount(component('gross')), "gross"],
      ["Ventas del periodo", cop(sum(ops, "monto_base")), "sales"],
      ["Bonificaciones del periodo", amount(component('bonus')), "bonus"],
      ["Gastos financieros del periodo", amount(component('financial')), "financial"],
      ["Gastos aplicados a esta vista", cop(expenseTotal), "expenses"],
      ["Provisión calculada del periodo", amount(component('provision')), "provision"],
      [expenseSelection.unallocated || expenseSelection.restricted ? "Utilidad antes de gastos generales" : "Utilidad final del periodo", amount(finalUtility), "net"],
    ]);
    const grouped = [
      ...ops
        .reduce((map, o) => {
          const key = `${businessType(o)}|${o.origen_codigo || operationName(o)}|${o.ejecutivo_id || ""}`,
            current = map.get(key) || {
              type: businessType(o),
              code: o.origen_codigo,
              name: operationName(o),
              city: operationCity(o),
              executiveId: o.ejecutivo_id,
              ops: 0,
              sales: 0,
              payment: 0,
              utility: 0,
              provision: 0,
              provisionMissing: false,
              complete: true,
            };
          current.ops += o.reversion_id ? -1 : 1;
          current.complete &&= dashboardBreakdown(o).complete;
          current.sales += Number(o.monto_base || 0);
          current.payment += paymentValue(o);
          current.utility += operationUtilityAvailable(o);
          current.provision += dashboardBreakdown(o).provision ?? 0;
          current.provisionMissing ||= dashboardBreakdown(o).provision === null;
          map.set(key, current);
          return map;
        }, new Map())
        .values(),
    ].sort((a, b) => b.sales - a.sales);
    const historicalByPlatform = [
      ...historical
        .reduce((map, x) => {
          const current = map.get(x.plataforma) || {
            platform: x.plataforma,
            count: 0,
            value: 0,
            payment: 0,
            gross: 0,
            financial: 0,
            provision: 0,
            net: 0,
            closed: 0,
            available: 0,
            pending: 0,
          };
          current.count++;
          current.value += Number(x.monto_credito || 0);
          current.payment += Number(x.pago_neto_historico || 0);
          current.gross += Number(x.utilidad_antes_bonos_historica || 0);
          current.financial += Number(x.gasto_financiero_historico || 0);
          current.provision += Number(x.provision_historica || 0);
          current.net += historicalUtilityOriginal(x);
          current.closed += historicalUtilityClosed(x);
          current.available += historicalUtilityAvailable(x);
          if (String(x.calculo_historico_estado || "").startsWith("pendiente"))
            current.pending++;
          map.set(x.plataforma, current);
          return map;
        }, new Map())
        .values(),
    ].sort((a, b) => b.value - a.value);
    const filterSummary = `${ops.filter(o=>!o.reversion_id).length} créditos por fecha de venta · ${ops.filter(o=>o.reversion_id).length} anulaciones por fecha de ajuste · ${[...new Set(ops.map(o => platformName(o.plataforma)))].join(', ')}. Incluye históricos sin duplicar créditos ni generar pagos. Los créditos netos descuentan las anulaciones; los cobros y cruces no generan nueva utilidad.`;
    if($("#dashboardFilterSummary")) $("#dashboardFilterSummary").textContent = filterSummary;
    const operationHeaders = ["Tipo", "Establecimiento", "Ciudad", "Ejecutivo", "Operaciones", "Ventas", "Pago", "Provisión", "Resultado antes de gastos operativos", "Asociación"];
    $("#content").innerHTML =
`<details class="card"><summary>Consultar histórico cerrado</summary><h2>Histórico inicial — ya pagado y cerrado</h2><p class="muted">Los cálculos originales permanecen para auditoría. Todo resultado anterior al 1 de septiembre de 2026 fue retirado y su saldo disponible es cero. No genera órdenes de pago ni exige soportes. En Krediya, la comisión operativa histórica está incluida en esa provisión, sin duplicar el descuento.</p>${table(["Plataforma", "Créditos", "Valor financiado", "Pago beneficiarios", "Resultado final", "Resultado cerrado", "Disponible", "Pendientes"], rows(historicalByPlatform, [(x) => esc(platformName(x.platform)), (x) => x.count, (x) => cop(x.value), (x) => reportCop(x.payment), (x) => cop(x.net), (x) => cop(x.closed), (x) => cop(x.available), (x) => x.pending]))}</details><section class="card" id="operaciones-periodo" data-kora-report-summary="omit"><h2>Operaciones del periodo</h2><p class="muted" data-kora-report-note>El resultado por establecimiento es anterior a gastos operativos; consulta la utilidad después de gastos en el resumen por plataforma. La provisión mostrada ya está descontada de la utilidad. Es una reserva calculada; no acredita que el dinero esté separado en una cuenta bancaria.</p>${table(operationHeaders, rows(grouped, [(x) => badge(x.type === "propia" ? "propia" : "aliado"), (x) => esc(x.name), (x) => esc(x.city || "Ciudad pendiente"), (x) => esc(execName(x.executiveId)), (x) => x.ops, (x) => reportCop(x.sales), (x) => reportCop(x.payment), (x) => x.provisionMissing ? "Pendiente de calcular" : reportCop(x.provision), (x) => x.complete ? reportCop(x.utility) : "No disponible · revisar datos", (x) => (x.type === "aliado" ? badge(db.sites.some((s) => s.origen_codigo === x.code && s.aliado_id) ? "asociado" : "pendiente_asociacion") : "—")], operationHeaders))}</section>`;
    const reconciliation = [
      ['Utilidad bruta del negocio', component('gross')],
      ['Menos: bonificaciones', -component('bonus')],
      ['Menos: gastos financieros', -component('financial')],
      ['Menos: gastos operativos aprobados', -expenseTotal],
      ['Menos: provisión calculada', -component('provision')],
      [expenseSelection.unallocated || expenseSelection.restricted ? 'Utilidad antes de gastos generales' : 'Utilidad final del periodo', finalUtility],
      ['Menos: resultado ya cerrado / retirado', -closedUtility],
      ['Resultado no cerrado (no equivale a saldo bancario)', newUtility - expenseTotal],
    ];
    const formatExact = v => complete ? reportCop(v) : confirmed.length ? reportCop(v)+'<small>Parcial: solo operaciones confirmadas</small>' : 'Sin valores confirmados';
    const historicalExpenses = expenseSelection.rows.filter(x=>x.fecha_causacion_historica);
    const historicalExpensesHtml = historicalExpenses.length ? `<div data-kora-report-kind="detail" data-kora-report-heading="Gastos históricos ya pagados" data-kora-report-summary="omit"><h3>Gastos históricos ya pagados</h3><p class="muted">Distribución contable autorizada por Gerencia. No son pagos nuevos ni modifican Banco, caja o cierres anteriores.</p>${table(['Fecha contable','Concepto','Valor','Autorización real'],rows(historicalExpenses,[x=>esc(x.fecha_causacion_historica),x=>esc(x.concepto),x=>reportCop(x.valor),x=>esc(approvalDay(x.aprobado_at))]))}</div>` : '';
    const reconciliationHtml = `<section class="card" data-kora-report-kind="summary"><h2>Cómo se obtiene la utilidad</h2><p class="muted">Margen de la liquidación, no ganancia del inventario Retail. Incluye gastos de Aliados autorizados, sin retiros de utilidad. Cada gasto se resta en la fecha de su autorización, aunque el pago bancario sea posterior; las regularizaciones históricas ya pagadas usan su fecha contable explícita y conservan la autorización real. No incluye costos sin registrar. La comisión operativa de referencia del histórico Krediya está incluida en su provisión, no se descuenta otra vez.</p>${expenseSelection.restricted ? '<p class="muted" data-kora-report-note>Los gastos generales requieren permiso financiero; esta vista no acredita la utilidad neta final.</p>' : expenseSelection.unallocated ? `<p class="muted" data-kora-report-note>${cop(expenseSelection.unallocated)} de gastos generales de Aliados no se distribuyen por estos filtros. Consulta «Propios y aliados» y todos los filtros para ver la utilidad final del negocio.</p>` : ''}${complete ? '' : '<p class="muted" data-kora-report-note>Desglose parcial: hay créditos sin cálculo completo. No se interpreta un dato faltante como cero.</p>'}${table(['Concepto','Valor'],rows(reconciliation,[x=>esc(x[0]),x=>x[0]==='Menos: gastos operativos aprobados'?reportCop(x[1]):formatExact(x[1])]))}${historicalExpensesHtml}</section>`;
    const platforms = [...new Set([...ops.map(o => o.plataforma), ...expenseSelection.rows.map(e => e.plataforma).filter(Boolean)])].map(platform => {
      const credits = ops.filter(o => o.plataforma === platform);
      const components = credits.map(dashboardBreakdown);
      return {
        platform, count:CreditekReversiones.creditCount(credits), sales:sum(credits,'monto_base'),
        expenses:sum(expenseSelection.rows.filter(e => e.plataforma === platform),'valor'),
        complete:components.every(x => x.complete),
        bonuses:components.filter(x=>x.complete).reduce((total, x) => total + x.bonus, 0),
        utility:components.filter(x=>x.complete).reduce((total, x) => total + x.net, 0),
        confirmed:components.filter(x=>x.complete).length,
      };
    });
    const platformSummary = `<section class="card" id="resumen-plataformas" data-kora-report-kind="summary" data-kora-report-single-total="omit"><h2>Resumen por plataforma</h2><p class="muted" data-kora-report-note>Utilidad de liquidaciones: antes de gastos operativos. La utilidad neta los descuenta por plataforma. Los gastos generales se descuentan en el consolidado.</p>${table(['Plataforma','Créditos','Valor financiado','Bonos','Utilidad de liquidaciones','Gastos operativos','Utilidad neta'],rows(platforms,[x=>esc(platformName(x.platform)),x=>x.count,x=>reportCop(x.sales),x=>x.complete?reportCop(x.bonuses):x.confirmed?reportCop(x.bonuses)+'<small>Parcial</small>':'Sin valores confirmados',x=>x.complete?reportCop(x.utility):x.confirmed?reportCop(x.utility)+'<small>Parcial</small>':'Sin valores confirmados',x=>reportCop(x.expenses),x=>x.complete?`<strong class="kora-profit-highlight">${reportCop(x.utility-x.expenses)}</strong>`:x.confirmed?reportCop(x.utility-x.expenses)+'<small>Parcial</small>':'Sin valores confirmados']))}</section>`;
    const pending = ops.filter((o,i)=>!breakdown[i].complete);
    const reviewHtml = pending.length ? `<section class="card kora-review-list" data-kora-report-kind="detail" data-kora-report-heading="Operaciones por revisar"><h2>Operaciones por revisar (${pendingCount})</h2><p data-kora-report-note>Los indicadores muestran únicamente ${confirmed.length} operaciones con desglose confirmado. Se descuentan los gastos completos del periodo contra la utilidad solo de las operaciones confirmadas, una sola vez. El resultado parcial no es la utilidad total.</p>${table(['Fecha','Establecimiento','Plataforma','Crédito','Qué falta revisar'],rows(pending,[o=>esc(operationSaleDay(o)),o=>esc(operationName(o)),o=>esc(platformName(o.plataforma)),o=>esc(o.external_id || o.id),o=>esc(dashboardBreakdown(o).reviewReason || 'Desglose incompleto')]))}</section>` : '';
    $("#content").innerHTML = reviewHtml + `<section class="card"><p>Periodo de ventas visible: ${esc(from || 'Desde el inicio')} a ${esc(to || 'hoy')}. ${esc(filterSummary)}</p>${paymentState ? '<p>El estado de pago selecciona lotes con órdenes en ese estado; no confirma el pago individual de cada crédito. Los gastos corresponden al periodo, no al estado del pago.</p>' : ''}</section>` + dashboardGoalCharts(ops,{from,to,platform,business,executive,establishment,city,paymentState}) + platformSummary + reconciliationHtml + '<p class="muted">El resultado por operación no descuenta actas gerenciales de retiro mensual. Consulta el disponible por retirar en Tablero.</p>' + $("#content").innerHTML;
    if(globalThis.KoraSalesExplorer){
      const names=new Map(db.origins.map(o=>[o.codigo,o.nombre]));
      Array.from($("#metrics").children).forEach(metric=>{
        const strong=metric.querySelector('strong'),label=metric.querySelector('small')?.textContent || "Indicador",component=metric.dataset.exploreComponent;
        if(!strong || !component)return;
        const button=document.createElement('button');button.type='button';button.className='kora-summary-open';button.setAttribute('aria-label','Explorar '+label);strong.replaceWith(button);button.append(strong);button.insertAdjacentHTML('beforeend','<span class="kora-drilldown-hint">Ver detalle →</span>');
        button.onclick=()=>globalThis.KoraSalesExplorer.open({title:label,from:from||OPERATION_CUTOFF,to:to||bogotaDateParts().today,valueLabel:component==='credits'||component==='sales'?'Valor financiado':label,partialTotals:!['credits','sales','expenses'].includes(component),note:'Mismos filtros del resumen. Los gastos generales no se asignan arbitrariamente a una tienda o plataforma.',load:async()=>{
          const X=globalThis.KoraSalesExplorer,rows=component==='expenses'?[]:X.fromOperations(ops,names,!['credits','sales'].includes(component),value=>operationSaleDay({operation_at:value}));
          if(!['credits','sales','expenses'].includes(component))rows.forEach(row=>{const operation=ops.find(o=>String(o.id)===row.id);const part=dashboardBreakdown(operation);row.amount=part.complete?X.cents(part[component]):null;row.reviewReason=part.reviewReason;});
          if(component==='expenses' || component==='net')rows.push(...X.ledgerRows(expenseSelection.rows.map(e=>({id:e.id,date:e.fecha,store:e.origen_codigo,value:(component==='expenses'?1:-1)*Number(e.valor)})),component==='expenses'?'Gasto aplicado':'Gasto autorizado',names));
          return rows;
        }});
      });
    }
  }
  function restoreOption(select, oldValue, oldText) {
    if (!oldValue) return;
    if (![...select.options].some(item => item.value===oldValue)) select.add(new Option(oldText,oldValue));
    select.value=oldValue;
  }
  function populateDashboardFilters() {
    const selects = ["dashboardPlatform","dashboardExecutive","dashboardEstablishment","dashboardCity"].map(id => $("#"+id));
    const previous = selects.map(select => [select.value, select.selectedOptions[0]?.text]);
    const platforms = [
        ...new Set(
          [...db.operations, ...(db.historicalCredits || [])]
            .map((x) => x.plataforma)
            .filter(Boolean),
        ),
      ].sort(),
      executives = db.executives
        .filter((x) => x.activo)
        .sort((a, b) => a.nombre.localeCompare(b.nombre)),
      establishments = [
        ...new Map([
          ...db.operations
            .filter((x) => x.origen_codigo)
            .map((x) => [x.origen_codigo, operationName(x)]),
          ...(db.historicalCredits || [])
            .filter((x) => x.establecimiento)
            .map((x) => [x.establecimiento, x.establecimiento]),
        ]).entries(),
      ].sort((a, b) => a[1].localeCompare(b[1])),
      cities = [
        ...new Set(dashboardOperations().map(operationCity).filter(Boolean)),
      ].sort();
    $("#dashboardPlatform").innerHTML =
      option("", "Todas las plataformas") +
      platforms.map((x) => option(x, platformName(x))).join("");
    $("#dashboardExecutive").innerHTML =
      option("", "Todos los ejecutivos") +
      executives.map((x) => option(x.id, x.nombre)).join("");
    $("#dashboardEstablishment").innerHTML =
      option("", "Todos los establecimientos") +
      establishments.map(([value, label]) => option(value, label)).join("");
    $("#dashboardCity").innerHTML =
      option("", "Todas las ciudades") +
      cities.map((x) => option(x, x)).join("");
    selects.forEach((select,i) => restoreOption(select,...previous[i]));
  }
  function renderAllies() {
    const { q } = filters(),
      historical = (db.historicalCredits || []).filter(
        (x) => x.tipo_establecimiento === "aliado",
      ),
      list = [
        ...historical
          .reduce((m, x) => {
            const v = m.get(x.establecimiento) || {
              name: x.establecimiento,
              credits: 0,
              sales: 0,
              platforms: new Set(),
              executiveId: x.ejecutivo_historico_id,
            };
            v.credits++;
            v.sales += Number(x.monto_credito || 0);
            v.platforms.add(platformName(x.plataforma));
            v.executiveId = v.executiveId || x.ejecutivo_historico_id;
            m.set(x.establecimiento, v);
            return m;
          }, new Map())
          .values(),
      ].filter((x) => !q || x.name.toLowerCase().includes(q));
    metrics([
      ["Establecimientos históricos", list.length],
      ["Créditos históricos aliados", historical.length],
      ["Sedes del formulario", db.sites.length],
      ["Fichas de cliente", db.allies.length],
    ]);
    $("#content").innerHTML =
      `<div class="card"><p class="muted">El ejecutivo es el responsable comercial de Creditek. El vendedor reportado por la plataforma pertenece al establecimiento y no se usa como ejecutivo.</p></div>${table(["Establecimiento", "Plataformas", "Créditos", "Valor financiado", "Ejecutivo Creditek", "Estado / acción"], rows(list, [(x) => esc(x.name), (x) => esc([...x.platforms].join(", ")), (x) => x.credits, (x) => cop(x.sales), (x) => esc(execName(x.executiveId)), (x) => x.executiveId ? badge("vinculado") : `<div class="review-cell">${badge("requiere_revision")}<a class="btn primary" href="aliados-calidad.html?establecimiento=${encodeURIComponent(x.name)}">Gestionar</a></div>`]))}`;
  }
  function openAlly(id) {
    const a = db.allies.find((x) => x.id === id);
    if (!a) return;
    const ops = operationsForAlly(a);
    $("#modalBody").innerHTML =
      `<div class="head"><div><h2>${esc(a.nombre_comercial)}</h2><div class="muted">${esc(a.razon_social || a.identificacion)}</div></div>${badge(a.estado)}</div><div class="section"><b>Propietario:</b> ${esc(a.propietario)} · <b>Ejecutivo:</b> ${esc(execName(a.ejecutivo_id))} · <b>Ciudad:</b> ${esc(a.ciudad_principal)}</div><div class="section"><h2>Sedes</h2>${
        db.sites
          .filter((s) => s.aliado_id === id)
          .map((s) => `<div>${esc(s.nombre)} · ${esc(s.ciudad)}</div>`)
          .join("") || '<div class="muted">Sin sedes asociadas.</div>'
      }</div><div class="section"><h2>Resultado</h2><div>${ops.length} operaciones · ${cop(sum(ops, "monto_base"))} en ventas</div></div><div class="actions section"><button class="btn ${a.estado === "activo" ? "danger" : "primary"}" id="stateAction">${a.estado === "activo" ? "Suspender" : "Reactivar"}</button></div>`;
    $("#modal").classList.add("show");
    $("#stateAction").onclick = () => changeState(a);
  }
  async function changeState(a) {
    const reason = prompt(
      `Motivo obligatorio para ${a.estado === "activo" ? "suspender" : "reactivar"} a ${a.nombre_comercial}:`,
    );
    if (!reason) return;
    if (reason.trim().length < 5)
      return notice("El motivo debe tener al menos cinco caracteres.", true);
    const rpc =
      a.estado === "activo" ? "aliados_suspendender" : "aliados_reactivar";
    const { error } = await sb.rpc(rpc, {
      p_id: a.id,
      p_motivo: reason.trim(),
    });
    if (error)
      return notice(
        "No fue posible actualizar el estado. Verifica tus permisos.",
        true,
      );
    $("#modal").classList.remove("show");
    notice("Estado actualizado y auditado.");
    await load();
  }
  function renderExecutives() {
    let toolbar = $("#executiveToolbar");
    if (!toolbar) {
      toolbar = document.createElement("section");
      toolbar.id = "executiveToolbar";
      toolbar.className = "toolbar card";
      toolbar.innerHTML =
        '<label>Fecha de venta desde<input id="executiveFrom" class="control" type="date"></label><label>Fecha de venta hasta<input id="executiveTo" class="control" type="date"></label><button id="executiveCurrentMonth" class="btn secondary" type="button">Mes vigente</button>';
      $("#metrics").before(toolbar);
      const range = bogotaDateParts();
      $("#executiveFrom").value = range.monthStart;
      $("#executiveTo").value = range.today;
      ["executiveFrom", "executiveTo"].forEach((id) =>
        $("#" + id).addEventListener("change", renderExecutives),
      );
      $("#executiveCurrentMonth").addEventListener("click", () => {
        const current = bogotaDateParts();
        $("#executiveFrom").value = current.monthStart;
        $("#executiveTo").value = current.today;
        renderExecutives();
      });
    }
    const from = $("#executiveFrom").value,
      to = $("#executiveTo").value,
      periodOps = db.operations.filter((o) => {
        const day = operationSaleDay(o);
        return (
          operationIsCurrent(o) && (!from || day >= from) && (!to || day <= to)
        );
      }),
      periodLiquidationIds = new Set(periodOps.map((o) => o.liquidation_id)),
      activeExecutives = db.executives.filter((e) => e.activo),
      activeIds = new Set(activeExecutives.map((e) => e.id)),
      list = activeExecutives.map((e) => {
        const ops = periodOps.filter((o) => o.ejecutivo_id === e.id),
          bonusNew = sum(
            db.bonuses.filter(
              (b) =>
                periodLiquidationIds.has(b.liquidation_id) &&
                db.beneficiaries.find((y) => y.id === b.beneficiary_id)
                  ?.ejecutivo_id === e.id,
            ),
            "valor",
          );
        return { e, ops, bonusNew };
      }),
      ownStoreOps = periodOps.filter((o) => o.tipo_establecimiento === "propia" && !activeIds.has(o.ejecutivo_id)),
      unassignedOps = periodOps.filter((o) => o.tipo_establecimiento !== "propia" && !activeIds.has(o.ejecutivo_id)),
      pending = (db.historicalCredits || []).filter(
        (h) => h.tipo_establecimiento === "aliado" && !h.ejecutivo_historico_id,
      ).length;
    if (ownStoreOps.length)
      list.push({ e: { nombre: "Tiendas propias · Retail" }, ops: ownStoreOps, bonusNew: 0 });
    if (unassignedOps.length)
      list.push({
        e: { nombre: "Sin ejecutivo asignado" },
        ops: unassignedOps,
        bonusNew: 0,
      });
    metrics([
      ["Ejecutivos activos", activeExecutives.length],
      [`Operaciones · ${from} a ${to}`, periodOps.length],
      [`Ventas · ${from} a ${to}`, cop(sum(periodOps, "monto_base"))],
      [
        `Bonos · ${from} a ${to}`,
        cop(list.reduce((n, x) => n + x.bonusNew, 0)),
      ],
      ["Ventas sin ejecutivo", unassignedOps.length],
    ]);
    const pendingAction = pending
      ? `<div class="card"><div class="head"><div><h2>${pending} créditos anteriores requieren asociación</h2><p class="muted">Esta revisión pertenece al histórico y no altera los resultados del periodo seleccionado.</p></div><a class="btn primary" href="aliados-calidad.html">Revisar pendientes</a></div></div>`
      : "";
    $("#content").innerHTML =
      `<div class="card"><p class="muted"><b>Periodo de ventas visible:</b> ${esc(from)} a ${esc(to)}. Todos los indicadores y filas de esta tabla corresponden exclusivamente a ventas del periodo seleccionado.</p></div>${table(["Ejecutivo Creditek", "Política de bono vigente", `Operaciones ${from}–${to}`, `Ventas ${from}–${to}`, `Bonos ${from}–${to}`], rows(list, [(x) => esc(x.e.nombre), (x) => esc(schemeName(x.e.esquema_comision?.tipo)), (x) => x.ops.length, (x) => cop(sum(x.ops, "monto_base")), (x) => cop(x.bonusNew)]))}${pendingAction}`;
  }

  function openExecutiveSales(key) {
    const from=$("#executiveFrom").value,to=$("#executiveTo").value;
    const active=new Set(db.executives.filter(e=>e.activo).map(e=>e.id));
    const executive=db.executives.find(e=>e.id===key && e.activo);
    if(!executive && !['__retail__','__unassigned__'].includes(key))return;
    const ops=db.operations.filter(o=>operationIsCurrent(o)&&operationSaleDay(o)>=from&&operationSaleDay(o)<=to).filter(o=>executive?o.ejecutivo_id===key:key==='__retail__'?o.tipo_establecimiento==='propia'&&!active.has(o.ejecutivo_id):o.tipo_establecimiento!=='propia'&&!active.has(o.ejecutivo_id));
    const names=new Map(db.origins.map(o=>[o.codigo,o.nombre]));
    const title=executive?.nombre || (key==='__retail__'?'Tiendas propias · Retail':'Sin ejecutivo asignado');
    window.KoraSalesExplorer.open({title:'Ventas de '+title,from,to,note:'Mismas operaciones y fechas de la tarjeta seleccionada. Las referencias no registradas aparecen como «Referencia no informada».',load:async()=>window.KoraSalesExplorer.fromOperations(ops,names,false,value=>operationSaleDay({operation_at:value}))});
  }

  let executiveProfitModel=null,executiveProfitFilter='',executiveProfitMode='summary';
  function renderExecutiveProfit() {
    const P=window.KoraExecutiveProfit;if(!P)return;
    let section=$('#executiveProfit');if(!section){section=document.createElement('section');section.id='executiveProfit';section.className='card executive-profit';$('#content').prepend(section);}
    const from=$('#executiveFrom').value,to=$('#executiveTo').value;
    $('#profitExecutiveField').classList.toggle('hidden',db.financialExpensesReadable!==true);
    if(db.financialExpensesReadable!==true){executiveProfitModel=null;section.innerHTML='<h2>Rentabilidad por ejecutivo</h2><p role="alert">Necesitas permiso financiero para consultar nómina y gastos. Las ventas siguen disponibles; no se interpreta la falta de acceso como un costo de cero.</p>';return;}
    try{
      const ops=dashboardOperations().map(o=>({...o,day:operationSaleDay(o),reference:window.KoraSalesExplorer.reference(o),store:operationName(o)}));
      const costs=dashboardExpenses({from,to,business:'',platform:'',executive:'',establishment:'',city:'',paymentState:''});
      const model=P.build({executives:db.executives,beneficiaries:db.beneficiaries,operations:ops,expenses:costs.rows,from,to,financialReadable:true});executiveProfitModel=model;
      if(executiveProfitFilter&&!model.rows.some(g=>g.id===executiveProfitFilter))executiveProfitFilter='';
      const report=P.report(model,{executive:executiveProfitFilter,mode:executiveProfitMode}),summary=report.tables[0];
      const format=(value,type)=>value==null?'No disponible':type==='currency'?cop(value):String(value);
      section.innerHTML=`<div class="head"><div><h2>Rentabilidad por ejecutivo</h2><p class="muted">${esc(from)} a ${esc(to)} · resultado de operaciones menos nómina y gastos identificados.</p></div></div><div class="toolbar executive-profit-tools"><label>Formato del informe<select id="profitMode" class="control"><option value="summary">Resumido</option><option value="detailed">Detallado</option></select></label><button type="button" class="btn primary" data-profit-export="xlsx">Descargar Excel</button><button type="button" class="btn secondary" data-profit-export="pdf">Generar PDF</button></div><p class="muted" data-kora-report-note>El margen ya descuenta los bonos de cada operación. Aquí se restan una sola vez las quincenas y otros gastos aprobados del ejecutivo. La fecha del costo es la autorización; la fecha bancaria se muestra aparte.</p><div data-kora-report-kind="summary">${table(summary.headers,rows([...summary.rows,...summary.totalRows],summary.headers.map((_,col)=>row=>esc(format(row[col],summary.columnTypes[col])))))}</div><p class="muted" data-kora-report-note>Los gastos sin identificación única quedan en «Sin ejecutivo» y no se reparten. El resultado individual no incluye esos gastos generales ni costos sin registrar.</p><div class="executive-profit-costs"><h3>Quincenas y otros gastos incluidos</h3>${table(['Ejecutivo','Fecha del costo','Concepto','Costo aprobado','Estado','Fecha de pago'],rows(model.details.filter(r=>r.kind!=='operation'&&(!executiveProfitFilter||r.executiveId===executiveProfitFilter)),[r=>esc(r.executive),r=>esc(r.day),r=>esc(r.concept),r=>r.amount==null?'No disponible':cop(-P.pesos(r.amount)),r=>esc(r.status),r=>esc(r.paidDay||'Pendiente')]))}</div>`;
      $('#profitExecutive').innerHTML='<option value="">Todos · incluye gastos sin asignar</option>'+model.rows.map(g=>option(g.id,g.name)).join('');
      $('#profitExecutive').value=executiveProfitFilter;$('#profitMode').value=executiveProfitMode;
      $('#profitMode').onchange=event=>{executiveProfitMode=event.target.value;};
      section.querySelectorAll('[data-profit-export]').forEach(button=>button.onclick=async()=>{
        const popup=button.dataset.profitExport==='pdf'?window.open('','_blank'):null;if(popup)popup.opener=null;
        button.disabled=true;try{if(!window.KoraReportExport)throw Error('Espera a que cargue el generador de informes y vuelve a intentar.');const data=P.report(executiveProfitModel,{executive:executiveProfitFilter,mode:executiveProfitMode});await window.KoraReportExport.exportData(data,{format:button.dataset.profitExport,profile,sb,popup});notice('Informe de rentabilidad generado.');}catch(error){popup?.close();notice(error.message||'No se pudo generar el informe.',true);}finally{button.disabled=false;}
      });
    }catch(error){executiveProfitModel=null;section.innerHTML='<h2>Rentabilidad por ejecutivo</h2><p role="alert">No se pudo verificar toda la rentabilidad. Revisa las fechas y actualiza; no se muestra un resultado parcial.</p>';}
  }

  function renderExecutiveCards() {
    let toolbar = $("#executiveToolbar");
    if (!toolbar) {
      toolbar = document.createElement("section");
      toolbar.id = "executiveToolbar";
      toolbar.className = "toolbar card";
      toolbar.innerHTML =
        '<label>Fecha de venta desde<input id="executiveFrom" class="control" type="date"></label><label>Fecha de venta hasta<input id="executiveTo" class="control" type="date"></label><label id="profitExecutiveField" class="hidden">Ejecutivo para rentabilidad<select id="profitExecutive" class="control"><option value="">Todos · incluye gastos sin asignar</option></select></label><button id="executiveCurrentMonth" class="btn secondary" type="button">Mes vigente</button>';
      $("#metrics").before(toolbar);
      const range = bogotaDateParts();
      $("#executiveFrom").value = range.monthStart;
      $("#executiveTo").value = range.today;

      $("#profitExecutive").onchange=event=>{executiveProfitFilter=event.target.value;};
      $("#executiveCurrentMonth").onclick = () => {
        const current = bogotaDateParts();
        $("#executiveFrom").value = current.monthStart;
        $("#executiveTo").value = current.today;
        resetReport();
      };
    }
    if (!reportLoaded) return;
    const from = $("#executiveFrom").value,
      to = $("#executiveTo").value,
      periodOps = db.operations.filter((o) => {
        const day = operationSaleDay(o);
        return (
          operationIsCurrent(o) && (!from || day >= from) && (!to || day <= to)
        );
      }),
      periodLiquidationIds = new Set(periodOps.map((o) => o.liquidation_id)),
      activeExecutives = db.executives.filter((e) => e.activo),
      activeIds = new Set(activeExecutives.map((e) => e.id)),
      list = activeExecutives.map((e) => {
        const ops = periodOps.filter((o) => o.ejecutivo_id === e.id),
          bonusNew = sum(
            db.bonuses.filter(
              (b) =>
                periodLiquidationIds.has(b.liquidation_id) &&
                db.beneficiaries.find((y) => y.id === b.beneficiary_id)
                  ?.ejecutivo_id === e.id,
            ),
            "valor",
          );
        return { e, ops, bonusNew };
      }),
      ownStoreOps = periodOps.filter((o) => o.tipo_establecimiento === "propia" && !activeIds.has(o.ejecutivo_id)),
      unassignedOps = periodOps.filter((o) => o.tipo_establecimiento !== "propia" && !activeIds.has(o.ejecutivo_id)),
      pending = (db.historicalCredits || []).filter(
        (h) => h.tipo_establecimiento === "aliado" && !h.ejecutivo_historico_id,
      ).length;
    if (ownStoreOps.length)
      list.push({ e: { nombre: "Tiendas propias · Retail" }, ops: ownStoreOps, bonusNew: 0 });
    if (unassignedOps.length)
      list.push({
        e: { nombre: "Sin ejecutivo asignado" },
        ops: unassignedOps,
        bonusNew: 0,
      });
    metrics([
      ["Ejecutivos activos", activeExecutives.length],
      [`Créditos vendidos · ${from} a ${to}`, periodOps.length],
      [`Valor vendido · ${from} a ${to}`, cop(sum(periodOps, "monto_base"))],
      [
        `Bonos · ${from} a ${to}`,
        cop(list.reduce((n, x) => n + x.bonusNew, 0)),
      ],
      ["Ventas sin ejecutivo", unassignedOps.length],
    ]);
    const cards = list
      .map((item) => {
        const byPlatform = [
            ...item.ops
              .reduce((map, o) => {
                const current = map.get(o.plataforma) || {
                  id: o.plataforma,
                  count: 0,
                  sales: 0,
                };
                current.count++;
                current.sales += Number(o.monto_base || 0);
                map.set(o.plataforma, current);
                return map;
              }, new Map())
              .values(),
          ].sort((a, b) => b.count - a.count),
          platforms = byPlatform.length
            ? byPlatform
                .map(
                  (p) =>
                    `<div class="executive-platform"><span>${esc(platformName(p.id))}</span><strong>${p.count} crédito${p.count === 1 ? "" : "s"}</strong><small>${cop(p.sales)}</small></div>`,
                )
                .join("")
            : '<div class="empty compact">Sin ventas en este periodo</div>';
        return `<article class="card executive-card"><div class="head"><div><h2><button type="button" class="kora-drilldown-link" data-executive-sales="${esc(item.e.id || (item.e.nombre === 'Tiendas propias · Retail' ? '__retail__' : '__unassigned__'))}">${esc(item.e.nombre)}</button></h2><p class="muted">${esc(schemeName(item.e.esquema_comision?.tipo))}</p></div><span class="executive-total">${item.ops.length} crédito${item.ops.length === 1 ? "" : "s"}</span></div><div class="executive-summary"><div><small>Valor vendido</small><strong>${cop(sum(item.ops, "monto_base"))}</strong></div><div><small>Bonos del periodo</small><strong>${cop(item.bonusNew)}</strong></div></div><h3>Ventas por plataforma</h3><div class="executive-platforms">${platforms}</div><button type="button" class="btn primary" data-executive-sales="${esc(item.e.id || (item.e.nombre === 'Tiendas propias · Retail' ? '__retail__' : '__unassigned__'))}">Ver ventas y referencias →</button>${item.e.id?`<button type="button" class="btn secondary" data-executive-profit="${esc(item.e.id)}">Ver rentabilidad y quincenas →</button>`:""}</article>`;
      })
      .join("");
    const pendingAction = pending
      ? `<div class="card"><div class="head"><div><h2>${pending} créditos anteriores requieren asociación</h2><p class="muted">Esta revisión pertenece al histórico y no altera los resultados del periodo seleccionado.</p></div><a class="btn primary" href="aliados-calidad.html">Revisar pendientes</a></div></div>`
      : "";
    $("#content").innerHTML =
      `<div class="card"><p class="muted"><b>Periodo de ventas visible:</b> ${esc(from)} a ${esc(to)}. Cada tarjeta muestra exclusivamente las ventas asignadas al ejecutivo y su distribución por plataforma.</p></div><section class="executive-grid">${cards}</section>${pendingAction}`;
    renderExecutiveProfit();
  }
  function renderPlatforms() {
    let toolbar = $("#platformToolbar");
    if (!toolbar) {
      toolbar = document.createElement("section");
      toolbar.id = "platformToolbar";
      toolbar.className = "toolbar card";
      toolbar.innerHTML =
        '<label>Fecha de venta desde<input id="platformFrom" class="control" type="date"></label><label>Fecha de venta hasta<input id="platformTo" class="control" type="date"></label><label>Tipo de negocio<select id="platformBusiness" class="control"><option value="">Propias y aliados</option><option value="propia">Solo tiendas propias</option><option value="aliado">Solo aliados</option></select></label><button id="platformCurrentMonth" class="btn secondary" type="button">Mes vigente</button><button id="platformAllHistory" class="btn secondary" type="button">Todo el histórico</button>';
      $("#metrics").before(toolbar);
      const range = bogotaDateParts();
      $("#platformFrom").value = range.monthStart;
      $("#platformTo").value = range.today;
      ["platformFrom", "platformTo", "platformBusiness"].forEach((id) =>
        $("#" + id).addEventListener("change", render),
      );
      $("#platformCurrentMonth").addEventListener("click", () => {
        const current = bogotaDateParts();
        $("#platformFrom").value = current.monthStart;
        $("#platformTo").value = current.today;
        render();
      });
      $("#platformAllHistory").addEventListener("click", () => {
        const dates = [
          ...(db.historicalCredits || []).map((x) => date(x.fecha_credito)),
          ...db.operations.map(operationSaleDay),
        ]
          .filter((x) => x && x !== "—")
          .sort();
        if (dates.length) {
          $("#platformFrom").value = dates[0];
          $("#platformTo").value = dates.at(-1);
        }
        render();
      });
    }
    const from = $("#platformFrom").value,
      to = $("#platformTo").value,
      business = $("#platformBusiness").value,
      historical = (db.historicalCredits || []).filter((x) => {
        const day = date(x.fecha_credito);
        return (
          x.historico_inicial &&
          x.pagado_antes_inicio &&
          (!from || day >= from) &&
          (!to || day <= to) &&
          (!business || x.tipo_establecimiento === business)
        );
      }),
      ops = db.operations.filter((x) => {
        const day = operationSaleDay(x);
        return (
          operationIsCurrent(x) &&
          (!from || day >= from) &&
          (!to || day <= to) &&
          (!business || businessType(x) === business)
        );
      }),
      ids = [
        ...new Set(
          [
            ...db.platforms.filter((x) => x.activo).map((x) => x.id),
            ...ops.map((x) => x.plataforma),
            ...historical.map((x) => x.plataforma),
          ].filter(Boolean),
        ),
      ],
      defined = ids.map((id) => {
        const platformHistorical = historical.filter(
            (x) => x.plataforma === id,
          ),
          platformOps = ops.filter((x) => x.plataforma === id),
          liquidationIds = new Set(platformOps.map((x) => x.liquidation_id));
        return {
          id,
          name:
            db.platforms.find((x) => x.id === id)?.nombre || platformName(id),
          historical: platformHistorical,
          ops: platformOps,
          liqs: db.liquidations.filter(
            (x) => x.plataforma === id && liquidationIds.has(x.id),
          ),
        };
      });
    metrics([
      ["Plataformas activas", defined.length],
      [`Créditos cerrados · ${from} a ${to}`, historical.length],
      [`Operaciones por fecha de venta · ${from} a ${to}`, ops.length],
      [
        `Liquidaciones incluidas · ${from} a ${to}`,
        defined.reduce((n, x) => n + x.liqs.length, 0),
      ],
    ]);
    $("#content").innerHTML =
      `<div class="card"><p class="muted"><b>Periodo de ventas visible:</b> ${esc(from)} a ${esc(to)} · <b>Negocio:</b> ${business === "propia" ? "solo tiendas propias" : business === "aliado" ? "solo aliados" : "tiendas propias y aliados"}. “Créditos cerrados” son ventas anteriores ya pagadas y cargadas como base inicial; su resultado fue retirado y su saldo disponible es cero. “Operaciones por fecha de venta” usa la fecha real de cada venta. La fecha de creación de la liquidación únicamente determina si pertenece a la operación nueva de KORA.</p></div>${table(["Plataforma", "Estado", `Créditos cerrados ${from}–${to}`, "Valor financiado cerrado", "Resultado generado (ya retirado)", "Saldo histórico disponible", `Operaciones por fecha de venta ${from}–${to}`, "Ventas por fecha de venta", "Utilidad disponible nueva", "Liquidaciones incluidas"], rows(defined, [(p) => esc(p.name), (p) => badge("activa"), (p) => p.historical.length, (p) => cop(sum(p.historical, "monto_credito")), (p) => cop(p.historical.reduce((n, x) => n + historicalUtilityOriginal(x), 0)), (p) => cop(p.historical.reduce((n, x) => n + historicalUtilityAvailable(x), 0)), (p) => p.ops.length, (p) => cop(sum(p.ops, "monto_base")), (p) => cop(p.ops.reduce((n, x) => n + operationUtilityAvailable(x), 0)), (p) => p.liqs.length]))}`;
  }

  function renderPlatformCards() {
    let toolbar = $("#platformToolbar");
    if (!toolbar) {
      toolbar = document.createElement("section");
      toolbar.id = "platformToolbar";
      toolbar.className = "toolbar card";
      toolbar.innerHTML =
        '<label>Fecha de venta desde<input id="platformFrom" class="control" type="date"></label><label>Fecha de venta hasta<input id="platformTo" class="control" type="date"></label><label>Tipo de negocio<select id="platformBusiness" class="control"><option value="">Propias y aliados</option><option value="propia">Solo tiendas propias</option><option value="aliado">Solo aliados</option></select></label><button id="platformCurrentMonth" class="btn secondary" type="button">Mes vigente</button><a href="aliados-dashboard.html" class="btn secondary">Consultar base histórica</a>';
      $("#metrics").before(toolbar);
      const range = bogotaDateParts();
      $("#platformFrom").value = range.monthStart;
      $("#platformTo").value = range.today;

      $("#platformCurrentMonth").onclick = () => {
        const current = bogotaDateParts();
        $("#platformFrom").value = current.monthStart;
        $("#platformTo").value = current.today;
        resetReport();
      };
    }
    if (!reportLoaded) return;
    const from = $("#platformFrom").value,
      to = $("#platformTo").value,
      business = $("#platformBusiness").value,
      ops = db.operations.filter((o) => {
        const day = operationSaleDay(o);
        return (
          operationIsCurrent(o) &&
          (!from || day >= from) &&
          (!to || day <= to) &&
          (!business || businessType(o) === business)
        );
      }),
      totalSales = sum(ops, "monto_base"),
      active = db.platforms.filter((p) => p.activo),
      cards = active.map((p) => {
        const platformOps = ops.filter((o) => o.plataforma === p.id),
          liquidationIds = new Set(platformOps.map((o) => o.liquidation_id)),
          liqs = db.liquidations.filter((l) => liquidationIds.has(l.id)),
          payments = db.payments.filter((x) =>
            liquidationIds.has(x.liquidation_id),
          ),
          incidents = db.incidents.filter(
            (x) => liquidationIds.has(x.liquidation_id) && x.estado === 'abierta'
              && (!x.operation_id || platformOps.some(o=>o.id===x.operation_id)),
          ),
          sales = sum(platformOps, "monto_base"),
          origins = [
            ...new Set(
              platformOps.map((o) => o.origen_codigo || operationName(o)),
            ),
          ],
          ownOrigins = [
            ...new Set(
              platformOps
                .filter((o) => businessType(o) === "propia")
                .map((o) => o.origen_codigo || operationName(o)),
            ),
          ],
          allyOrigins = [
            ...new Set(
              platformOps
                .filter((o) => businessType(o) === "aliado")
                .map((o) => o.origen_codigo || operationName(o)),
            ),
          ],
          pendingLiqs = liqs.filter(
            (l) => !["aprobada", "pagada", "conciliada"].includes(l.estado),
          ),
          lastLiq = [...liqs].sort((a, b) =>
            date(b.periodo_hasta).localeCompare(date(a.periodo_hasta)),
          )[0],
          pendingPayments = payments.filter(
            (x) =>
              !["pagado", "conciliado", "historico_pagado"].includes(x.estado),
          ),
          byOrigin = [
            ...platformOps
              .reduce((map, o) => {
                const key = o.origen_codigo || operationName(o),
                  current = map.get(key) || {
                    name: operationName(o),
                    type: businessType(o),
                    count: 0,
                    sales: 0,
                  };
                current.count++;
                current.sales += Number(o.monto_base || 0);
                map.set(key, current);
                return map;
              }, new Map())
              .values(),
          ].sort((a, b) => b.sales - a.sales);
        return {
          p,
          platformOps,
          liqs,
          sales,
          origins,
          ownOrigins,
          allyOrigins,
          pendingLiqs,
          lastLiq,
          pendingPayments,
          incidents,
          byOrigin,
        };
      }),
      totalOperations = ops.length,
      totalPending = cards.reduce((n, x) => n + x.pendingLiqs.length, 0),
      totalAlerts = cards.reduce((n, x) => n + x.incidents.length, 0);
    metrics([
      ["Plataformas activas", active.length],
      [`Créditos vendidos · ${from} a ${to}`, totalOperations],
      [`Valor vendido · ${from} a ${to}`, cop(totalSales)],
      ["Liquidaciones pendientes", totalPending],
      ["Alertas abiertas", totalAlerts],
    ]);
    const cardHtml = cards
      .map((x) => {
        const share = totalSales ? Math.round((x.sales / totalSales) * 100) : 0,
          average = x.platformOps.length ? x.sales / x.platformOps.length : 0,
          status = x.incidents.length
            ? "con_novedad"
            : x.pendingLiqs.length
              ? "pendiente"
              : "activa",
          details = x.byOrigin.length
            ? table(
                ["Establecimiento", "Tipo", "Créditos", "Valor vendido"],
                rows(x.byOrigin, [
                  (r) => esc(r.name),
                  (r) => esc(r.type === "propia" ? "Tienda propia" : "Aliado"),
                  (r) => r.count,
                  (r) => cop(r.sales),
                ]),
              )
            : '<div class="empty compact">Sin operaciones en el periodo.</div>';
        return `<details class="card platform-card"><summary><div><h2>${esc(x.p.nombre || platformName(x.p.id))}</h2><span>${badge(status)}</span></div><strong>${x.platformOps.length} crédito${x.platformOps.length === 1 ? "" : "s"}</strong></summary><div class="platform-card-metrics"><div><small>Valor vendido</small><strong>${cop(x.sales)}</strong></div><div><small>Participación</small><strong>${share}%</strong></div><div><small>Ticket promedio</small><strong>${cop(average)}</strong></div><div><small>Establecimientos</small><strong>${x.origins.length}</strong><span>${x.ownOrigins.length} propias · ${x.allyOrigins.length} aliados</span></div><div><small>Liquidaciones</small><strong>${x.liqs.length}</strong><span>${x.pendingLiqs.length} pendientes</span></div><div><small>Última liquidación</small><strong>${x.lastLiq ? date(x.lastLiq.periodo_hasta) : "Sin liquidar"}</strong></div><div><small>Pagos por gestionar</small><strong>${x.pendingPayments.length}</strong></div><div><small>Novedades abiertas</small><strong>${x.incidents.length}</strong><span>${new Set(x.incidents.map(i=>i.operation_id).filter(Boolean)).size} créditos afectados</span><details><summary style="cursor:pointer">Gestionar novedades</summary>${x.liqs.filter(l=>x.incidents.some(i=>i.liquidation_id===l.id)).map(l=>`<p><a class="btn secondary" href="aliados-liquidaciones.html?lote=${encodeURIComponent(l.id)}&tab=incidents">Gestionar ${x.incidents.filter(i=>i.liquidation_id===l.id).length} novedades · ${esc(date(l.fecha_corte))}</a></p>`).join('') || '<p>Sin novedades abiertas.</p>'}</details></div></div><div class="section"><h3>Detalle por establecimiento</h3>${details}</div></details>`;
      })
      .join("");
    $("#content").innerHTML =
      `<div class="card"><p class="muted"><b>Periodo operativo:</b> ${esc(from)} a ${esc(to)} · <b>Negocio:</b> ${business === "propia" ? "solo tiendas propias" : business === "aliado" ? "solo aliados" : "tiendas propias y aliados"}. Los valores corresponden a la fecha real de venta. Abre una plataforma para consultar el detalle. La utilidad y el cumplimiento se consultan en Dashboard Aliados; las metas se administran en Presupuesto.</p></div><section class="platform-grid">${cardHtml}</section>`;
  }

  function renderPlatformGoals() {
    const from = $("#budgetFrom")?.value || $("#platformFrom")?.value || "",
      to = $("#budgetTo")?.value || $("#platformTo")?.value || "",
      goals = (db.platformGoals || []).filter(
        (g) =>
          g.estado === "vigente" &&
          (!from || g.periodo_hasta >= from) &&
          (!to || g.periodo_desde <= to),
      );
    const html = goals
      .map((g) => {
        const visibleFrom =
            from && from > g.periodo_desde ? from : g.periodo_desde,
          visibleTo = to && to < g.periodo_hasta ? to : g.periodo_hasta,
          actual = db.operations.filter(
            (o) =>
              o.plataforma === g.plataforma &&
              operationIsCurrent(o) &&
              operationSaleDay(o) >= visibleFrom &&
              operationSaleDay(o) <= visibleTo,
          ).length,
          priorFrom = previousYearDay(visibleFrom),
          priorTo = previousYearDay(visibleTo),
          prior = (db.historicalCredits || []).filter(
            (h) =>
              h.plataforma === g.plataforma &&
              date(h.fecha_credito) >= priorFrom &&
              date(h.fecha_credito) <= priorTo,
          ).length,
          growth = prior ? Math.round(((actual - prior) / prior) * 100) : null,
          target = Number(g.meta_creditos),
          remaining = Math.max(target - actual, 0),
          pct = Math.min(Math.round((actual / target) * 100), 100),
          extra = Math.max(actual - target, 0),
          potential =
            actual >= target
              ? Number(g.incentivo_base) +
                extra * Number(g.valor_credito_adicional)
              : 0,
          fpd = g.fpd7_max_pct == null ? "No aplica" : `${g.fpd7_max_pct}%`,
          training = g.capacitacion_at
            ? ` <b>Capacitación:</b> ${esc(new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", dateStyle: "long" }).format(new Date(g.capacitacion_at)))}.`
            : "";
        return `<section class="card platform-goal"><div class="head"><div><h2>Meta ${esc(platformName(g.plataforma))}</h2><p class="muted">Seguimiento por fecha real de venta · ${esc(g.periodo_desde)} a ${esc(g.periodo_hasta)}</p></div>${badge(g.estado)}</div><div class="goal-metrics"><div><small>Avance</small><strong>${actual} / ${target}</strong><span>${pct}% · faltan ${remaining}</span></div><div><small>Mismo periodo año anterior</small><strong>${prior}</strong><span>${priorFrom} a ${priorTo}</span></div><div><small>Crecimiento interanual</small><strong>${growth == null ? "Sin base" : `${growth > 0 ? "+" : ""}${growth}%`}</strong><span>${actual - prior > 0 ? "+" : ""}${actual - prior} créditos</span></div><div><small>Incentivo base</small><strong>${cop(g.incentivo_base)}</strong><span>al cumplir ${target} créditos</span></div><div><small>Crédito adicional</small><strong>${cop(g.valor_credito_adicional)}</strong><span>por crédito sobre la meta</span></div><div><small>FPD7 máximo</small><strong>${fpd}</strong><span>${g.fpd7_max_pct == null ? "sin condición registrada" : "resultado actual pendiente de fuente"}</span></div><div><small>Incentivo potencial</small><strong>${cop(potential)}</strong><span>no contabilizado como utilidad</span></div></div><div class="goal-progress"><span style="width:${pct}%"></span></div><p class="muted"><b>Condición:</b> el incentivo solo se confirma después de validar todas las reglas registradas.${training}</p></section>`;
      })
      .join("");
    if (html) $("#content").insertAdjacentHTML("afterbegin", html);
    else if (view === "budget")
      $("#content").insertAdjacentHTML(
        "afterbegin",
        '<section class="card empty">No hay metas cargadas para el periodo seleccionado.</section>',
      );
  }

  function renderPlatformGoalManager() {
    if (profile?.rol !== "gerencia") return;
    const range = bogotaDateParts(),
      monthEnd = `${range.monthStart.slice(0, 8)}${String(new Date(Number(range.monthStart.slice(0, 4)), Number(range.monthStart.slice(5, 7)), 0).getDate()).padStart(2, "0")}`,
      platforms = db.platforms
        .filter((x) => x.activo)
        .map((x) => option(x.id, x.nombre))
        .join("");
    $("#content").insertAdjacentHTML(
      "afterbegin",
      `<section class="card goal-manager"><div class="head"><div><h2>Administrar presupuesto</h2><p class="muted">Registra las condiciones oficiales de cada plataforma. Cada cambio conserva trazabilidad.</p></div><button id="toggleGoalForm" class="btn primary" type="button">+ Cargar o actualizar meta</button></div><form id="platformGoalForm" class="form-grid section hidden"><label>Plataforma<select id="goalPlatform" class="control" required>${platforms}</select></label><label>Meta de créditos<input id="goalCredits" class="control" type="number" min="1" step="1" required></label><label>Periodo desde<input id="goalFrom" class="control" type="date" value="${range.monthStart}" required></label><label>Periodo hasta<input id="goalTo" class="control" type="date" value="${monthEnd}" required></label><label>Incentivo base<input id="goalBaseIncentive" class="control" type="number" min="0" step="1" value="0" required></label><label>Valor por crédito adicional<input id="goalAdditionalIncentive" class="control" type="number" min="0" step="1" value="0" required></label><label>FPD7 máximo (%)<input id="goalFpd7" class="control" type="number" min="0" max="100" step="0.01" placeholder="Opcional"></label><label>Fuente o comunicación<input id="goalSource" class="control" maxlength="180" value="Registro de Gerencia" required></label><label class="span-2">Referencia de la fuente<input id="goalSourceReference" class="control" maxlength="250" placeholder="Correo, acta o enlace"></label><label class="span-2">Notas<textarea id="goalNotes" class="control" rows="3" maxlength="1000"></textarea></label><div class="span-2 actions"><button class="btn primary" type="submit">Guardar meta</button><button id="cancelGoalForm" class="btn secondary" type="button">Cancelar</button></div></form></section>`,
    );
    const form = $("#platformGoalForm");
    $("#toggleGoalForm").onclick = () => form.classList.toggle("hidden");
    $("#cancelGoalForm").onclick = () => form.classList.add("hidden");
    form.addEventListener("submit", savePlatformGoal);
  }

  function renderBudget() {
    let toolbar = $("#budgetToolbar");
    if (!toolbar) {
      toolbar = document.createElement("section");
      toolbar.id = "budgetToolbar";
      toolbar.className = "toolbar card";
      toolbar.innerHTML =
        '<label>Periodo desde<input id="budgetFrom" class="control" type="date"></label><label>Periodo hasta<input id="budgetTo" class="control" type="date"></label><button id="budgetCurrentMonth" class="btn secondary" type="button">Mes vigente</button>';
      $("#metrics").before(toolbar);
      const range = bogotaDateParts();
      $("#budgetFrom").value = range.monthStart;
      $("#budgetTo").value = range.today;
      ["budgetFrom", "budgetTo"].forEach((id) =>
        $("#" + id).addEventListener("change", render),
      );
      $("#budgetCurrentMonth").onclick = () => {
        const current = bogotaDateParts();
        $("#budgetFrom").value = current.monthStart;
        $("#budgetTo").value = current.today;
        render();
      };
    }
    const from = $("#budgetFrom").value,
      to = $("#budgetTo").value,
      priorFrom = previousYearDay(from),
      priorTo = previousYearDay(to),
      goals = (db.platformGoals || []).filter(
        (g) =>
          g.estado === "vigente" &&
          g.periodo_hasta >= from &&
          g.periodo_desde <= to,
      ),
      actual = goals.reduce(
        (total, g) =>
          total +
          db.operations.filter(
            (o) =>
              o.plataforma === g.plataforma &&
              operationIsCurrent(o) &&
              operationSaleDay(o) >=
                (g.periodo_desde > from ? g.periodo_desde : from) &&
              operationSaleDay(o) <=
                (g.periodo_hasta < to ? g.periodo_hasta : to),
          ).length,
        0,
      ),
      goalPlatforms = new Set(goals.map((g) => g.plataforma)),
      prior = (db.historicalCredits || []).filter(
        (h) =>
          goalPlatforms.has(h.plataforma) &&
          date(h.fecha_credito) >= priorFrom &&
          date(h.fecha_credito) <= priorTo,
      ).length,
      growth = prior ? Math.round(((actual - prior) / prior) * 100) : null,
      target = goals.reduce(
        (total, g) => total + Number(g.meta_creditos || 0),
        0,
      ),
      potential = goals.reduce((total, g) => {
        const count = db.operations.filter(
          (o) =>
            o.plataforma === g.plataforma &&
            operationIsCurrent(o) &&
            operationSaleDay(o) >=
              (g.periodo_desde > from ? g.periodo_desde : from) &&
            operationSaleDay(o) <=
              (g.periodo_hasta < to ? g.periodo_hasta : to),
        ).length;
        return (
          total +
          (count >= Number(g.meta_creditos)
            ? Number(g.incentivo_base || 0) +
              Math.max(count - Number(g.meta_creditos), 0) *
                Number(g.valor_credito_adicional || 0)
            : 0)
        );
      }, 0);
    metrics([
      ["Plataformas con meta", goals.length],
      ["Créditos vendidos", actual],
      ["Meta de créditos", target],
      [
        "Cumplimiento",
        target ? `${Math.round((actual / target) * 100)}%` : "Sin meta",
      ],
      [`Créditos ${priorFrom} a ${priorTo}`, prior],
      [
        "Variación interanual",
        `${actual - prior > 0 ? "+" : ""}${actual - prior}`,
      ],
      [
        "Crecimiento interanual",
        growth == null ? "Sin base" : `${growth > 0 ? "+" : ""}${growth}%`,
      ],
      ["Incentivo potencial", cop(potential)],
    ]);
    $("#content").innerHTML =
      '<section class="card"><p class="muted"><b>Periodo analizado:</b> ' +
      esc(from) +
      " a " +
      esc(to) +
      ". El avance usa la fecha real de venta y el crecimiento compara exactamente el mismo periodo del año anterior. El incentivo es una proyección y no se contabiliza como utilidad hasta que la plataforma lo confirme.</p></section>";
    renderPlatformGoals();
    renderPlatformGoalManager();
    $("#content").dataset.koraReportSource='presupuesto-aliados';
    $("#content").koraReportData=()=>({filters:[['Negocio','Aliados'],['Periodo del presupuesto',`${from} a ${to}`]],tables:goals.length?[{heading:'Metas vigentes de plataformas',kind:'detail',headers:['Plataforma','Periodo de la meta','Meta créditos','Incentivo base COP','Incentivo por crédito adicional COP'],rows:goals.map(goal=>[platformName(goal.plataforma),`${goal.periodo_desde} a ${goal.periodo_hasta}`,Number(goal.meta_creditos),Number(goal.incentivo_base||0),Number(goal.valor_credito_adicional||0)]),sumColumns:[2]}]:[]});
  }

  async function savePlatformGoal(event) {
    event.preventDefault();
    const fpd = $("#goalFpd7").value,
      payload = {
        p_plataforma: $("#goalPlatform").value,
        p_periodo_desde: $("#goalFrom").value,
        p_periodo_hasta: $("#goalTo").value,
        p_meta_creditos: Number($("#goalCredits").value),
        p_incentivo_base: Number($("#goalBaseIncentive").value),
        p_valor_credito_adicional: Number($("#goalAdditionalIncentive").value),
        p_fpd7_max_pct: fpd === "" ? null : Number(fpd),
        p_fuente: $("#goalSource").value.trim(),
        p_fuente_referencia: $("#goalSourceReference").value.trim() || null,
        p_notas: $("#goalNotes").value.trim() || null,
      };
    const { error } = await sb.rpc("aliados_guardar_meta_plataforma", payload);
    if (error) return notice(error.message, true);
    notice(
      `Meta de ${platformName(payload.p_plataforma)} guardada y auditada.`,
    );
    await load();
  }
  function renderQuality() {
    const allyOps = db.operations.filter((o) => o.modelo_negocio === "aliado"),
      requestedEstablishment = new URLSearchParams(location.search).get("establecimiento"),
      pending = [
        ...(db.historicalCredits || [])
          .filter(
            (x) =>
              x.tipo_establecimiento === "aliado" &&
              !x.ejecutivo_historico_id &&
              !historicalMatchesOwnStore(x),
          )
          .reduce((m, x) => {
            const v = m.get(x.establecimiento) || {
              name: x.establecimiento,
              count: 0,
              platforms: new Set(),
              sellers: new Set(),
            };
            v.count++;
            v.platforms.add(platformName(x.plataforma));
            if (x.vendedor) v.sellers.add(x.vendedor);
            m.set(x.establecimiento, v);
            return m;
          }, new Map())
          .values(),
      ].filter((x) => !requestedEstablishment || x.name === requestedEstablishment);
    metrics([
      [
        "Créditos sin ejecutivo Creditek",
        pending.reduce((n, x) => n + x.count, 0),
      ],
      ["Establecimientos para revisar", pending.length],
      ["Operaciones evaluables", allyOps.length],
      ["Sin información de calidad", allyOps.length],
    ]);
    const options = db.executives
      .filter((x) => x.activo)
      .map((x) => option(x.id, x.nombre))
      .join("");
    $("#content").innerHTML =
      `<div class="card"><h2>Históricos sin ejecutivo Creditek</h2><p class="muted">Solo aparecen establecimientos cuyo histórico no coincide todavía con un origen que tenga ejecutivo. “Vendedor fuente” es personal del comercio, no el ejecutivo de Creditek.</p>${table(["Establecimiento", "Plataformas", "Vendedor del comercio", "Créditos", "Ejecutivo Creditek", "Acción"], rows(pending, [(x) => esc(x.name), (x) => esc([...x.platforms].join(", ")), (x) => esc([...x.sellers].join(", ") || "—"), (x) => x.count, (x) => `<select class="control" id="historical-exec-${encodeURIComponent(x.name)}"><option value="">Seleccionar ejecutivo</option>${options}</select>`, (x) => `<button class="btn primary" data-historical-associate="${esc(x.name)}">Vincular histórico</button>`]))}</div><div class="card"><h2>Calidad y ventas</h2><p class="muted">Sin política configurada. Las operaciones se conservan sin asignarles calidad cero.</p></div>`;
    document
      .querySelectorAll("[data-historical-associate]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            associateHistorical(b.dataset.historicalAssociate)),
      );
  }
  async function associateHistorical(establishment) {
    if (historicalMatchesOwnStore({ establecimiento: establishment })) {
      return notice(
        "Este establecimiento pertenece a Creditek Retail y no admite ejecutivo de Aliados.",
        true,
      );
    }
    const select = document.getElementById(
        `historical-exec-${encodeURIComponent(establishment)}`,
      ),
      executiveId = select?.value;
    if (!executiveId) return notice("Selecciona un ejecutivo.", true);
    const { data, error } = await sb.rpc("aliados_asociar_historico", {
      p_establecimiento: establishment,
      p_ejecutivo_id: executiveId,
    });
    if (error) return notice(error.message, true);
    notice(`${data} crédito(s) asociados y auditados.`);
    await load();
  }
  function populateBonusFilters() {
    const platform = $("#bonusPlatform"), executive = $("#bonusExecutive");
    const oldPlatform = [platform.value,platform.selectedOptions[0]?.text], oldExecutive = [executive.value,executive.selectedOptions[0]?.text];
    const platforms = [...new Set(db.liquidations.map(row => row.plataforma).filter(Boolean))].sort();
    const executives = db.executives.filter(row => row.activo).sort((a,b) => a.nombre.localeCompare(b.nombre));
    platform.innerHTML = option("", "Todas las plataformas") + platforms.map(id => option(id,platformName(id))).join("");
    executive.innerHTML = option("", "Todos los ejecutivos") + executives.map(row => option(row.id,row.nombre)).join("");
    restoreOption(platform,...oldPlatform); restoreOption(executive,...oldExecutive);
  }
  function renderBonuses() {
    let toolbar = $("#bonusToolbar");
    if (!toolbar) {
      toolbar = document.createElement("section");
      toolbar.id = "bonusToolbar";
      toolbar.className = "toolbar card";
      toolbar.innerHTML = `<label>Fecha de venta desde<input id="bonusFrom" class="control" type="date"></label><label>Fecha de venta hasta<input id="bonusTo" class="control" type="date"></label><label>Plataforma<select id="bonusPlatform" class="control">${option("", "Todas las plataformas")}</select></label><label>Ejecutivo<select id="bonusExecutive" class="control">${option("", "Todos los ejecutivos")}</select></label><label>Estado<select id="bonusState" class="control"><option value="">Todos los estados</option><option value="aprobado">Aprobado</option><option value="pendiente">Pendiente</option><option value="pagada">Pagado</option></select></label><button id="bonusCurrentMonth" class="btn secondary" type="button">Mes vigente</button>`;
      $("#metrics").before(toolbar);
      const range = bogotaDateParts();
      $("#bonusFrom").value = range.monthStart;
      $("#bonusTo").value = range.today;
      $("#bonusCurrentMonth").addEventListener("click", () => {
        const current = bogotaDateParts();
        $("#bonusFrom").value = current.monthStart;
        $("#bonusTo").value = current.today;
        resetReport();
      });
    }
    if (!reportLoaded) return;
    const from = $("#bonusFrom").value,
      to = $("#bonusTo").value,
      platform = $("#bonusPlatform").value,
      executive = $("#bonusExecutive").value,
      state = $("#bonusState").value;
    const items = db.bonuses
      .filter((b) => !["anulado", "rechazado"].includes(b.estado))
      .map((b) => {
        const liquidation = db.liquidations.find(
            (x) => x.id === b.liquidation_id,
          ),
          beneficiary = db.beneficiaries.find((x) => x.id === b.beneficiary_id),
          ops = [...db.operations,...CreditekReversiones.entries(db.reversions)].filter(
            (o) =>
              o.id === b.operation_id &&
              o.liquidation_id === b.liquidation_id && operationIsCurrent(o),
          ),
          days = ops
            .map(operationSaleDay)
            .filter((x) => x && x !== "—")
            .sort();
        return {
          b,
          liquidation,
          beneficiary,
          operation: ops[0],
          day: days[0] || "—",
          current: ops.length > 0,
        };
      })
      .filter(
        (x) =>
          x.current &&
          (!from || x.day >= from) &&
          (!to || x.day <= to) &&
          (!platform || x.liquidation?.plataforma === platform) &&
          (!executive || x.beneficiary?.ejecutivo_id === executive) &&
          (!state || x.b.estado === state),
      );
    const approved = items.filter((x) => x.b.estado === "aprobado"),
      pending = items.filter((x) => x.b.estado === "pendiente"),
      paid = items.filter((x) => x.b.estado === "pagada");
    metrics([
      [
        `Bonificaciones · ${from} a ${to}`,
        cop(
          sum(
            items.map((x) => x.b),
            "valor",
          ),
        ),
      ],
      ["Créditos con bono", new Set(items.filter(x=>!x.b.reversion_id).map((x) => x.b.operation_id)).size],
      ["Bonos por beneficiario", items.length],
      [
        "Aprobadas",
        `${approved.length} · ${cop(
          sum(
            approved.map((x) => x.b),
            "valor",
          ),
        )}`,
      ],
      [
        "Pendientes",
        `${pending.length} · ${cop(
          sum(
            pending.map((x) => x.b),
            "valor",
          ),
        )}`,
      ],
      [
        "Pagadas",
        `${paid.length} · ${cop(
          sum(
            paid.map((x) => x.b),
            "valor",
          ),
        )}`,
      ],
    ]);
    const groups = new Map();
    items.forEach(x => {
      const key = x.b.beneficiary_id || 'sin-beneficiario';
      if (!groups.has(key)) groups.set(key, {name:x.beneficiary?.nombre || 'Sin beneficiario',total:0,count:0});
      const group = groups.get(key);
      group.total += Number(x.b.valor || 0); group.count++;
    });
    const ranked = [...groups.values()].sort((a,b) => b.total-a.total);
    const maximum = Math.max(1,...ranked.map(x=>Math.abs(x.total)));
    const policyReview = items.filter(x => x.liquidation?.plataforma === 'krediya' &&
      (x.b.tipo_bono === 'automatico_override' ||
       (['krediya_operacion','krediya_gestion'].includes(x.b.tipo_bono) && x.operation?.tipo_establecimiento === 'propia')));
    const chartRow = x => `<div style="margin:14px 0"><div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><span>${esc(x.name)} <small class="muted">· ${x.count} bonos</small></span><strong>${cop(x.total)}</strong></div><div aria-hidden="true" style="height:8px;background:#eef3f8;border-radius:6px;margin-top:6px;overflow:hidden"><div style="height:100%;background:${x.total<0?'#b45309':'#087f8c'};width:${Math.abs(x.total)/maximum*100}%"></div></div></div>`;
    $("#content").innerHTML =
      `${policyReview.length ? `<div class="notice">Krediya: ${policyReview.length} bonos anteriores requieren conciliación con la regla corregida. Se conservan los importes registrados; no se han anulado pagos.</div>` : ""}<section class="card"><h2>Bonificaciones del periodo</h2><p class="muted">${esc(from)} a ${esc(to)} · ${ranked.length} beneficiarios · Valores en pesos colombianos. Los bonos históricos ya pagados permanecen conservados para auditoría.</p><h3>Total por beneficiario</h3>${ranked.length ? ranked.slice(0,6).map(chartRow).join('') : '<p>No hay bonificaciones con estos filtros.</p>'}${ranked.length>6?`<details><summary>Ver los ${ranked.length-6} beneficiarios restantes</summary>${ranked.slice(6).map(chartRow).join('')}</details>`:''}<details style="margin-top:20px"><summary style="cursor:pointer;padding:12px 0;font-weight:600">Consultar detalle · ${items.length} registros</summary><div style="max-height:420px;overflow:auto">${table(["Fecha de venta", "Beneficiario", "Tipo", "Plataforma", "Concepto", "Valor", "Estado"], rows(items, [(x) => esc(x.day), (x) => esc(x.beneficiary?.nombre), (x) => esc(x.beneficiary?.tipo), (x) => esc(platformName(x.liquidation?.plataforma)), (x) => esc(x.b.motivo || x.b.tipo_bono), (x) => cop(x.b.valor), (x) => badge(x.b.estado)]))}</div></details></section>`;
  }
  function populateExpenseForm() {
    const select = $("#expenseOrigin");
    if (select)
      select.innerHTML =
        option("", "General") +
        db.origins
          .filter((x) => x.tipo === "aliado")
          .sort((a, b) => a.nombre.localeCompare(b.nombre))
          .map((x) => option(x.codigo, x.nombre))
          .join("");
    if ($("#expenseDate"))
      $("#expenseDate").value = approvalDay(new Date());
  }
  function renderExpenses() {
    const approved = db.expenses.filter((x) => x.estado === "aprobado"),
      pending = db.expenses.filter((x) => x.estado === "pendiente");
    metrics([
      ["Gastos registrados", db.expenses.length],
      ["Valor aprobado", cop(sum(approved, "valor"))],
      ["Pendientes de aprobación", pending.length],
      ["Valor pendiente", cop(sum(pending, "valor"))],
    ]);
    $("#content").innerHTML = table(
      [
        "Fecha",
        "Plataforma",
        "Establecimiento",
        "Concepto",
        "Beneficiario / cuenta",
        "Valor",
        "Soporte",
        "Estado",
        "Tesorería",
        "Acción",
      ],
      rows(db.expenses, [
        (x) => date(x.fecha),
        (x) => esc(platformName(x.plataforma)),
        (x) => esc(originFor(x.origen_codigo)?.nombre || "General"),
        (x) => `${esc(x.concepto)}${x.fecha_causacion_historica ? `<br><small>Regularización histórica · ya pagado · autorización ${esc(approvalDay(x.aprobado_at))}</small>` : ''}`,
        (x) => `${esc(x.beneficiario)}<br><small>${esc(x.cuenta_destino)}</small>`,
        (x) => cop(x.valor),
        (x) => (x.soporte_path ? "Adjunto" : "—"),
        (x) => badge(x.estado),
        (x) => (x.fecha_causacion_historica ? "Ya pagado · sin nuevo giro" : x.treasury_movement_id ? badge("pendiente", "Enviado a Tesorería") : "—"),
        (x) =>
          x.estado === "pendiente" && profile?.rol === "gerencia"
            ? `<button class="btn primary" data-expense-approve="${x.id}">Aprobar</button> <button class="btn danger" data-expense-reject="${x.id}">Rechazar</button>`
            : "—",
      ]),
    );
    document
      .querySelectorAll("[data-expense-approve]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            decideExpense(b.dataset.expenseApprove, "aprobado")),
      );
    document
      .querySelectorAll("[data-expense-reject]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            decideExpense(b.dataset.expenseReject, "rechazado")),
      );
  }
  async function decideExpense(id, state) {
    const { error } = await sb.rpc("aliados_decidir_gasto", {
      p_id: id,
      p_estado: state,
    });
    if (error) return notice(error.message, true);
    notice(`Gasto ${state}.`);
    await load();
  }
  async function saveExpense(event) {
    event.preventDefault();
    if(expenseSaving)return;
    expenseSaving=true;
    const submit=event.target.querySelector('button[type="submit"]');submit.disabled=true;
    try {
    if(!expensePersonPicker)throw Error('Espera a que carguen las personas.');
    const person=await (await expensePersonPicker).resolve();
    const file = $("#expenseSupport").files[0];
    let path = "";
    if (file) {
      if (file.size > 10 * 1024 * 1024)
        return notice("El soporte supera 10 MB.", true);
      const ext = (file.name.split(".").pop() || "pdf").toLowerCase();
      path = `aliados/gastos/${crypto.randomUUID()}.${ext}`;
      const uploaded = await sb.storage
        .from("soportes")
        .upload(path, file, { upsert: false });
      if (uploaded.error)
        return notice(
          `No fue posible adjuntar el soporte: ${uploaded.error.message}`,
          true,
        );
    }
    const { error } = await sb.rpc("aliados_registrar_gasto_v2", {
      p_fecha: $("#expenseDate").value,
      p_plataforma: $("#expensePlatform").value,
      p_origen_codigo: $("#expenseOrigin").value,
      p_concepto: $("#expenseConcept").value,
      p_descripcion: $("#expenseDescription").value,
      p_valor: Number($("#expenseValue").value),
      p_beneficiario: person.name,
      p_documento: person.document,
      p_banco: person.bank,
      p_tipo_cuenta: person.accountType,
      p_numero_cuenta: person.number,
      p_soporte_path: path,
    });
    if (error) return notice(error.message, true);
    event.target.reset();
    notice("Gasto registrado. Al aprobarse se enviará a Tesorería para autorizar y soportar el pago.");
    await load();
    }catch(error){notice(error.message,true);}
    finally{expenseSaving=false;submit.disabled=false;}
  }
  function renderReports() {
    if(db.loadError) return;
    let toolbar = $("#reportToolbar");
    if (!toolbar) {
      toolbar = document.querySelector(".toolbar.card");
      toolbar.id = "reportToolbar";
      const platforms = [
          ...new Set(dashboardOperations().map((x) => x.plataforma).filter(Boolean)),
        ].sort(),
        executives = db.executives
          .filter((x) => x.activo)
          .sort((a, b) => a.nombre.localeCompare(b.nombre)),
        states = [
          ...new Set(db.payments.map((x) => x.estado).filter(Boolean)),
        ].sort();
      toolbar.innerHTML = `<label>Fecha de venta desde<input id="reportFrom" class="control" type="date"></label><label>Fecha de venta hasta<input id="reportTo" class="control" type="date"></label><label>Plataforma<select id="reportPlatform" class="control">${option("", "Todas las plataformas")}${platforms.map((x) => option(x, platformName(x))).join("")}</select></label><label>Ejecutivo<select id="reportExecutive" class="control">${option("", "Todos los ejecutivos")}${executives.map((x) => option(x.id, x.nombre)).join("")}</select></label><label>Tipo de establecimiento<select id="reportBusiness" class="control"><option value="">Propios y aliados</option><option value="aliado">Aliados</option><option value="propia">Tiendas propias</option></select></label><label>Estado de pago del lote<select id="reportPaymentState" class="control">${option("", "Todos los estados")}${option("historico_cerrado","Histórico pagado y cerrado")}${states.map((x) => option(x, String(x).replaceAll("_", " "))).join("")}</select></label><button id="reportCurrentMonth" class="btn secondary" type="button">Mes vigente</button>`;
      const range = bogotaDateParts();
      $("#reportFrom").value = range.monthStart;
      $("#reportTo").value = range.today;
      [
        "reportFrom",
        "reportTo",
        "reportPlatform",
        "reportExecutive",
        "reportPaymentState",
        "reportBusiness",
      ].forEach((id) => $("#" + id).addEventListener("change", renderReports));
      $("#reportCurrentMonth").addEventListener("click", () => {
        const current = bogotaDateParts();
        $("#reportFrom").value = current.monthStart;
        $("#reportTo").value = current.today;
        renderReports();
      });
    }
    const from = $("#reportFrom").value,
      to = $("#reportTo").value,
      platform = $("#reportPlatform").value,
      executive = $("#reportExecutive").value,
      paymentState = $("#reportPaymentState").value;
    renderDashboard({report:true,from,to,platform,executive,paymentState,
      business:$("#reportBusiness").value,establishment:"",city:""});
  }
  function render() {
    if(db.loadError) return;
    (
      ({
        dashboard: renderDashboard,
        allies: renderAllies,
        executives: renderExecutiveCards,
        platforms: renderPlatformCards,
        budget: renderBudget,
        quality: renderQuality,
        bonuses: renderBonuses,
        expenses: renderExpenses,
        reports: renderReports,
      })[view] || renderDashboard
    )();
  }
  function notice(message, error = false) {
    const n = $("#notice");
    n.textContent = message;
    n.className = `notice${error ? " error" : ""}`;
    n.classList.remove("hidden");
    setTimeout(() => n.classList.add("hidden"), 5000);
  }
  function resetReport() {
    reportRevision++;
    reportLoaded=false;
    executiveProfitModel=null;
    $("#metrics").replaceChildren();
    $("#content").replaceChildren();
    if ($("#dashboardFilterSummary")) $("#dashboardFilterSummary").textContent="";
    if ($("#reportStatus")) $("#reportStatus").textContent="";
    if ($("#consultAliados")) $("#consultAliados").disabled=false;
    $("#modal")?.classList.remove("show");
  }
  async function consultReport() {
    resetReport();
    const revision=reportRevision, from=$("#"+reportPrefix+"From").value, to=$("#"+reportPrefix+"To").value;
    if (!from || !to || from>to || $("#"+reportPrefix+"From").closest(".toolbar").querySelector('[aria-invalid="true"]')) {
      $("#reportStatus").textContent="Selecciona un período válido.";
      return;
    }
    $("#consultAliados").disabled=true;
    $("#reportStatus").textContent="Consultando…";
    try {
      await load(revision);
      if (revision===reportRevision) $("#reportStatus").textContent="";
    } catch(error) {
      if (revision!==reportRevision) return;
      console.error("No se pudo consultar el informe",error);
      resetReport();
      $("#content").innerHTML='<section class="card" role="alert"><h2>Informe no disponible</h2><p>Vuelve a pulsar Consultar.</p></section>';
    } finally {
      if (revision===reportRevision) $("#consultAliados").disabled=false;
    }
  }
  function prepareReport() {
    if ($("#consultAliados")) return;
    if (view==="dashboard") { setCurrentMonthDashboardRange(); globalThis.KoraDatePicker?.sync(); }
    else render(); // Create the period controls; results wait for Consultar.
    const toolbar=$("#"+reportPrefix+"From").closest(".toolbar");
    toolbar.insertAdjacentHTML("beforeend",'<button type="button" id="consultAliados" class="btn primary">Consultar</button><span id="reportStatus" role="status"></span>');
    toolbar.addEventListener("input",resetReport);
    toolbar.addEventListener("change",resetReport);
    $("#consultAliados").addEventListener("click",consultReport);
  }
  async function init() {
    if (!window.creditekSidebar?.sb) return;
    sb = window.creditekSidebar.sb;
    profile = window.creditekSidebar.perfil;
    if (!profile?.es_operador_aliados && profile?.rol !== "gerencia") {
      $("#accessDenied").classList.remove("hidden");
      return;
    }
    $("#pageContent").classList.remove("hidden");
    if (view === 'budget') window.KoraPresupuestosNav?.montar(document.querySelector('[data-presupuestos-negocios]'), profile);
    try {
      if (view === 'allies' && window.CreditekTesoreriaClientes && new URLSearchParams(location.search).get('vista') !== 'actividad') {
        const access=await sb.rpc('tiene_capacidad_aliados',{p_capacidad:'revisor'});
        if(access.error)throw access.error;
        if(access.data===true){
          document.querySelector('.toolbar').classList.add('hidden');
          $("#metrics").classList.add('hidden');
          const directory=window.CreditekTesoreriaClientes.create({sb,profile});
          await directory.mount($("#content"));
          return;
        }
      }
      if (reportPrefix) prepareReport();
      else await load();
    } catch (e) {
      console.error("Aliados V1.1 no pudo cargar", e);
      db = {loadError:true};
      $("#metrics").innerHTML = "";
      $("#content").innerHTML = '<section class="card" role="alert"><h2>Informe no disponible</h2><p>No se pudieron cargar todos los datos. No se muestran totales parciales ni ceros como resultado. Recarga para volver a intentar.</p></section>';
    }
  }
  document.addEventListener('click', event => { const button=event.target.closest('[data-executive-sales]');if(button)openExecutiveSales(button.dataset.executiveSales); });
  document.addEventListener('click',event=>{const button=event.target.closest('[data-executive-profit]');if(button){executiveProfitFilter=button.dataset.executiveProfit;renderExecutiveProfit();$('#executiveProfit')?.scrollIntoView({block:'start',behavior:'smooth'});}});
  document.addEventListener("kora-sidebar-ready", init, { once: true });
  if (window.creditekSidebar?.sb) init();
  $("#q")?.addEventListener("input", () => view === "allies" && renderAllies());
  $("#state")?.addEventListener(
    "change",
    () => view === "allies" && renderAllies(),
  );
  $("#modalClose")?.addEventListener("click", () =>
    $("#modal").classList.remove("show"),
  );
  $("#expenseForm")?.addEventListener("submit", saveExpense);
  $("#dashboardClear")?.addEventListener("click", () => {
    [
      "dashboardFrom",
      "dashboardTo",
      "dashboardBusiness",
      "dashboardPlatform",
      "dashboardExecutive",
      "dashboardEstablishment",
      "dashboardCity",
    ].forEach((id) => {
      $("#" + id).value = "";
    });
    globalThis.KoraDatePicker?.sync();
    resetReport();
  });
})();
