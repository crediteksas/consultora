(function(root) {
  'use strict';
  const reports = typeof module === 'object' ? require('./reportes-financieros-domain.js') : root.KoraFinancialReports;
  const platformName = name => ({payjoy:'PayJoy', krediya:'KrediYA', alo:'Aló Credit'})[name] || name;
  const clean = value => String(value ?? '').trim();

  function store(code, name, client, active, historical = false) {
    return {
      codigo: code, tienda: name, cliente: client || name, activo: active, historica: historical,
      girado: 0, giros: 0, historico: 0, total: 0
    };
  }

  function portfolio(data, executiveId) {
    const clients = new Map(data.aliados.map(a => [a.id, a]));
    const sites = new Map();
    for (const site of data.aliados_sedes) {
      if (!site.origen_codigo) continue;
      if (sites.has(site.origen_codigo)) throw Error('Una tienda aparece en varias fichas de aliados.');
      sites.set(site.origen_codigo, site);
    }
    const stores = new Map();
    for (const origin of data.origenes) {
      if (origin.tipo !== 'aliado') continue;
      const site = sites.get(origin.codigo);
      const client = clients.get(site?.aliado_id);
      if ((client?.ejecutivo_id ?? origin.ejecutivo_id) !== executiveId) continue;
      const name = clean(site?.nombre) || clean(origin.nombre) || origin.codigo;
      stores.set(origin.codigo, store(origin.codigo, name, clean(client?.nombre_comercial), origin.activo));
    }
    return stores;
  }

  function build(data, transfers, executive) {
    if (!executive?.id || !executive.nombre) throw Error('Elige un ejecutivo.');
    const {from, to} = transfers;
    const stores = portfolio(data, executive.id);
    const orders = new Set();
    const detalle = [];
    const historicos = [];
    const pendientes = [];
    let orderCents = 0, historyCents = 0;
    for (const row of transfers.detail) {
      const site = stores.get(row.Código);
      if (!site) continue;
      const cents = reports.cents(row.Valor);
      if (cents === null) throw Error('Revisa el valor de un giro antes de exportar.');
      orderCents += cents;
      site.girado += cents;
      site.giros++;
      orders.add(row['ID pago']);
      detalle.push({
        codigo: site.codigo, tienda: site.tienda, fecha: row.Fecha, valor: cents / 100,
        plataforma: platformName(row.Plataforma), pago: row['ID pago']
      });
    }

    // Una orden pagada fuera del período también reemplaza el histórico del crédito.
    const covered = reports.coveredCredits(data);
    const seen = new Set();
    for (const h of data.creditos_historicos_plataforma) {
      if (!h.pagado_antes_inicio || ['anulado','cancelado','consulta'].includes(h.estado)) continue;
      if (!clean(h.codigo_credito) || !clean(h.plataforma) || h.tipo_establecimiento === 'propia') continue;
      const key = reports.creditKey(h.plataforma, h.codigo_credito);
      if (covered.has(key)) continue;
      if (seen.has(key)) throw Error('Crédito histórico repetido en una plataforma. Revisa la fuente.');
      seen.add(key);
      const {origin, linked} = reports.historicalOrigin(h, data.origenes, data.liquidation_operations);
      if (origin && origin.tipo !== 'aliado') continue;
      if (h.tipo_establecimiento && h.tipo_establecimiento !== 'aliado') continue;
      let site = stores.get(origin?.codigo);
      const name = clean(h.establecimiento);
      // Solo se usa el ejecutivo histórico si no hay vínculo ni coincidencia ambigua.
      if (!site && (origin || h.ejecutivo_historico_id !== executive.id)) continue;
      const cents = reports.cents(h.pago_neto_historico);
      const {fields, problem} = reports.historicalPaymentDates(h, true);
      const fecha = fields['Fecha para el informe'];
      // La fecha del crédito solo ubica una alerta. Nunca sustituye la de pago en los totales.
      const referencia = fecha || fields['Fecha del crédito'];
      if (referencia && (referencia < from || referencia > to)) continue;
      const motivos = [];
      if (!site && (linked || !name || h.tipo_establecimiento !== 'aliado')) motivos.push('Tienda sin identificar o ambigua');
      if (cents === null || cents <= 0) motivos.push('Valor ausente o no positivo');
      if (problem || !fecha) motivos.push(problem || fields['Criterio fecha']);
      if (motivos.length) {
        pendientes.push({
          Tienda: site?.tienda || name || 'Sin identificar', Plataforma: platformName(h.plataforma),
          Referencia: fecha || (referencia ? 'Crédito del ' + referencia : 'Sin fecha'),
          Motivo: motivos.join(' · '), Valor: cents === null ? null : cents / 100
        });
        continue;
      }
      if (!site) {
        const code = 'historico:' + name.toLocaleLowerCase('es-CO');
        if (!stores.has(code)) stores.set(code, store(code, name, name, null, true));
        site = stores.get(code);
      }
      const notes = [fields['Criterio fecha']];
      if (site.historica) notes.push('Solo figura en la cartera histórica');
      else if (h.ejecutivo_historico_id && h.ejecutivo_historico_id !== executive.id) {
        notes.push('La tienda cambió de ejecutivo. Se usa la cartera actual');
      }
      historyCents += cents;
      site.historico += cents;
      historicos.push({
        codigo: site.codigo, tienda: site.tienda, plataforma: platformName(h.plataforma),
        fecha, valor: cents / 100, registros: 1, nota: notes.join(' · ')
      });
    }
    const tiendas = [...stores.values()].map(site => ({
      ...site, total: (site.girado + site.historico) / 100,
      girado: site.girado / 100, historico: site.historico / 100
    })).sort((a,b) => b.total - a.total || a.tienda.localeCompare(b.tienda,'es'));
    const chronological = (a,b) => a.fecha.localeCompare(b.fecha) || a.tienda.localeCompare(b.tienda,'es');
    return {
      nombre: executive.nombre, desde: from, hasta: to, tiendas, pendientes,
      detalle: detalle.sort(chronological), historicos: historicos.sort(chronological),
      ordenes: orders.size, registros: historicos.length, totalOrdenes: orderCents / 100,
      totalHistorico: historyCents / 100, total: (orderCents + historyCents) / 100
    };
  }

  if (typeof module === 'object') module.exports = {build};
  else root.KoraGirosEjecutivo = {build};
})(globalThis);
