(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CreditekReportesHistorico = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function mesesEntre(desde, hasta) {
    const meses = [];
    for (let mes = desde; mes <= hasta;) {
      meses.push(mes);
      const [anio, numero] = mes.split('-').map(Number);
      mes = numero === 12 ? String(anio + 1).padStart(4, '0') + '-01' : mes.slice(0,5) + String(numero + 1).padStart(2,'0');
    }
    return meses;
  }

  function anterior(mes) {
    return String(Number(mes.slice(0,4)) - 1).padStart(4,'0') + mes.slice(4);
  }

  function rangosCrecimiento(meses, hoy) {
    const necesarios = [...new Set(meses.flatMap(m => [anterior(m),m]))].sort();
    const rangos = [];
    for (const mes of necesarios) {
      if (mes > hoy.slice(0,7)) continue;
      const anio = Number(mes.slice(0,4)), numero = Number(mes.slice(5));
      const ultimo = rangos.at(-1);
      if (ultimo?.anio === anio && ultimo.ultimo === numero - 1) ultimo.ultimo = numero;
      else rangos.push({ anio, primero:numero, ultimo:numero });
    }
    return rangos;
  }

  function compararMeses(ventas, historicoMensual, meses, hoy) {
    const porMes = new Map();
    const vigente = hoy.slice(0,7), dia = Number(hoy.slice(8));
    function tienda(mes, codigo) {
      if (!porMes.has(mes)) porMes.set(mes, new Map());
      const tiendas = porMes.get(mes);
      if (!tiendas.has(codigo)) tiendas.set(codigo, {});
      return tiendas.get(codigo);
    }
    for (const v of ventas) {
      const fecha = String(v.fecha || '').slice(0,10);
      if (fecha > hoy) continue;
      const fila = tienda(fecha.slice(0,7), v.tienda_codigo);
      fila.operativo = (fila.operativo || 0) + Number(v.total || 0);
      fila.alDia = (fila.alDia || 0) + (Number(fecha.slice(8)) <= dia ? Number(v.total || 0) : 0);
    }
    for (const h of historicoMensual) {
      const fila = tienda(h.anio + '-' + String(h.mes).padStart(2,'0'), h.tienda_codigo);
      if (h.venta_total != null) fila.cierre = Number(h.venta_total);
      if (h.venta_total_dia != null) fila.diario = Number(h.venta_total_dia);
    }

    function valor(mes, parcial, politica) {
      if (mes > vigente) return { total:null, fuente:'futuro' };
      const filas = [...(porMes.get(mes)?.values() || [])];
      const dias = Math.min(dia, new Date(Date.UTC(Number(mes.slice(0,4)), Number(mes.slice(5)), 0)).getUTCDate());
      const origenes = new Set();
      let total = null;
      // En la serie publicada de 2026, un mes operativo sustituye al mensual completo.
      const soloOperativo = politica === 'serie-2026' && filas.some(f=>f.operativo != null);
      for (const fila of filas) {
        const cierre = parcial ? (fila.diario == null ? null : fila.diario * dias) : fila.cierre;
        const operativo = parcial ? fila.alDia : fila.operativo;
        const preferirOperativo = soloOperativo || (politica === 'vigente' && operativo != null);
        if (!preferirOperativo && cierre != null) {
          origenes.add('histórico mensual'); total = (total || 0) + cierre;
        } else if (operativo != null && politica !== 'base-2025' && (preferirOperativo || fila.cierre == null)) {
          origenes.add('ventas operativas'); total = (total || 0) + operativo;
        } else if (parcial && fila.cierre != null && !soloOperativo) {
          return {total:null,fuente:'sin fuente cargada'};
        }
      }
      return { total, fuente: [...origenes].join(' e ') || 'sin fuente cargada' };
    }
    return meses.map(mes => {
      const serie2026 = mes.startsWith('2026-');
      const base = valor(anterior(mes), mes === vigente, serie2026 ? 'base-2025' : 'cierre');
      const actual = valor(mes, !serie2026 && mes === vigente, serie2026 ? 'serie-2026' : mes === vigente ? 'vigente' : 'cierre');
      const delta = base.total && actual.total != null ? (actual.total - base.total) / base.total * 100 : null;
      return { mes, base:base.total, actual:actual.total, fuente:actual.fuente, delta };
    });
  }

  // Compatibilidad con los consumidores que aún piden la serie de 2026.
  function serie2026(ventas, historicoMensual, mesActual) {
    const corte = new Date(Date.UTC(2026,mesActual,0)).toISOString().slice(0,10);
    return compararMeses(ventas || [], historicoMensual || [], mesesEntre('2026-01','2026-12'), corte)
      .map((fila,i)=>({mes:i+1,total:fila.actual,fuente:fila.fuente}));
  }

  return Object.freeze({ mesesEntre, rangosCrecimiento, compararMeses, serie2026 });
});
