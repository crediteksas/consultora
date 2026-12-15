(function (global) {
  'use strict';

  const titulo = 'Compras por proveedor';
  const columnas = ['Proveedor', 'Documentos', 'Total comprado', 'Saldo pendiente actual'];
  const moneda = new Intl.NumberFormat('es-CO', {style: 'currency', currency: 'COP', maximumFractionDigits: 0, minimumFractionDigits: 0});
  const cantidad = new Intl.NumberFormat('es-CO');
  const fechaColombia = new Intl.DateTimeFormat('sv-SE', {timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit'});

  function periodo(opcion, desde, hasta, ahora = new Date()) {
    const hoy = fechaColombia.format(ahora);
    const [anio, mes, dia] = hoy.split('-').map(Number);
    // Usar UTC para hacer aritmética sobre el día civil ya convertido a Colombia.
    const fecha = (mesCalendario, diaCalendario) => new Date(Date.UTC(anio, mesCalendario - 1, diaCalendario));
    const iso = valor => valor.toISOString().slice(0, 10);
    switch (opcion) {
      case 'hoy': return {desde: hoy, hasta: hoy};
      case 'ayer': {
        const ayer = iso(fecha(mes, dia - 1));
        return {desde: ayer, hasta: ayer};
      }
      case 'semana':
      case 'semana_pasada': {
        const lunes = dia - (fecha(mes, dia).getUTCDay() + 6) % 7;
        if (opcion === 'semana') return {desde: iso(fecha(mes, lunes)), hasta: hoy};
        return {desde: iso(fecha(mes, lunes - 7)), hasta: iso(fecha(mes, lunes - 1))};
      }
      case 'ult3m': {
        const ultimoDia = fecha(mes - 2, 0).getUTCDate();
        return {desde: iso(fecha(mes - 3, Math.min(dia, ultimoDia) + 1)), hasta: hoy};
      }
      case 'anio': return {desde: anio + '-01-01', hasta: hoy};
      case 'anio_pasado': return {desde: (anio - 1) + '-01-01', hasta: (anio - 1) + '-12-31'};
      case 'mes': return {desde: hoy.slice(0, 7) + '-01', hasta: hoy};
      case 'mes_pasado': {
        const fin = iso(fecha(mes, 0));
        return {desde: fin.slice(0, 7) + '-01', hasta: fin};
      }
      case 'personalizado':
        if (!desde || !hasta || desde > hasta) throw new Error('Elige una fecha inicial y una final en orden.');
        return {desde, hasta};
      default: throw new Error('Selecciona el período del informe.');
    }
  }

  async function consultar(sb, rango) {
    const respuesta = await global.CreditekReportesQueryCache.todas(() => sb.from('facturas_proveedor')
      .select('id, proveedor_id, total, saldo, valor_remision_definitiva, proveedores:proveedor_id(nombre)')
      .gte('fecha', rango.desde).lte('fecha', rango.hasta).order('id'));
    if (respuesta?.error) throw respuesta.error;
    if (!Array.isArray(respuesta?.data)) throw new Error('Respuesta incompleta del informe de compras.');
    const proveedores = new Map();
    const total = {nombre: 'Total general', documentos: 0, comprado: 0, saldo: 0};
    for (const factura of respuesta.data) {
      const id = factura.proveedor_id;
      if (!proveedores.has(id)) {
        proveedores.set(id, {nombre: factura.proveedores?.nombre || String(id ?? 'Sin proveedor'), documentos: 0, comprado: 0, saldo: 0});
      }
      for (const fila of [proveedores.get(id), total]) {
        fila.documentos += 1;
        fila.comprado += Number(factura.valor_remision_definitiva ?? factura.total ?? 0);
        fila.saldo += Number(factura.saldo || 0);
      }
    }
    const filas = [...proveedores.values()].sort((a, b) => b.comprado - a.comprado || a.nombre.localeCompare(b.nombre, 'es'));
    return {rango, filas, total};
  }

  function informe({rango, filas, total}) {
    const valores = r => [r.nombre, r.documentos, r.comprado, r.saldo];
    return {
      title: titulo, logoCompleto: true, route: global.location.pathname + '#informe-compras',
      scope: {label: 'CREDITEK B2B'},
      filters: [['Desde', rango.desde], ['Hasta', rango.hasta],
        ['Documentos incluidos', 'Todos los documentos de proveedor del período, incluidos los saldos iniciales registrados como documentos.']],
      tables: [{heading: titulo, headers: columnas, columnTypes: ['text', 'number', 'currency', 'currency'],
        rows: filas.map(valores), totalRows: [valores(total)]}]
    };
  }

  function celdas(fila, datos, pie = false) {
    const valores = [datos.nombre, cantidad.format(datos.documentos), moneda.format(datos.comprado), moneda.format(datos.saldo)];
    valores.forEach((texto, i) => {
      const celda = document.createElement(pie && i === 0 ? 'th' : 'td');
      if (pie && i === 0) celda.scope = 'row';
      celda.textContent = texto;
      fila.appendChild(celda);
    });
  }

  function iniciar({sb, perfil}) {
    if (!['gerencia', 'auditoria'].includes(perfil?.rol)) return;
    const elemento = id => document.getElementById('compras-informe-' + id);
    const form = elemento('filtros'), seleccion = elemento('periodo');
    const desde = elemento('desde'), hasta = elemento('hasta'), boton = form.querySelector('[type="submit"]');
    const estado = elemento('estado'), resultado = elemento('resultado');
    const filas = elemento('filas'), pie = elemento('totales'), total = elemento('total');
    const excel = elemento('excel'), pdf = elemento('pdf');
    let actual = null, version = 0, abierto = false, exportando = false, previo;

    function botones() {
      excel.disabled = pdf.disabled = exportando || !actual?.filas.length;
    }

    function invalidar() {
      version++;
      actual = null;
      resultado.hidden = true;
      filas.replaceChildren();
      pie.replaceChildren();
      total.textContent = '';
      estado.textContent = '';
      boton.disabled = false;
      botones();
    }

    function filtros() {
      invalidar();
      const personalizado = seleccion.value === 'personalizado';
      elemento('rango').hidden = !personalizado;
      desde.required = hasta.required = personalizado;
      desde.disabled = hasta.disabled = !personalizado;
    }

    form.addEventListener('input', filtros);
    form.addEventListener('change', filtros);
    form.addEventListener('submit', async evento => {
      evento.preventDefault();
      if (!abierto || boton.disabled) return;
      invalidar();
      const turno = version;
      try {
        const rango = periodo(seleccion.value, desde.value, hasta.value);
        boton.disabled = true;
        estado.textContent = 'Consultando compras…';
        const datos = await consultar(sb, rango);
        if (turno !== version) return;
        actual = datos;
        for (const proveedor of datos.filas) {
          const fila = document.createElement('tr');
          celdas(fila, proveedor);
          filas.appendChild(fila);
        }
        celdas(pie, datos.total, true);
        total.textContent = moneda.format(datos.total.comprado);
        estado.textContent = datos.filas.length
          ? 'Del ' + rango.desde + ' al ' + rango.hasta
          : 'Sin documentos de proveedor para este período.';
        resultado.hidden = false;
      } catch (e) {
        if (turno === version) estado.textContent = e.message || 'No se pudo consultar el informe.';
      } finally {
        if (turno === version) { boton.disabled = false; botones(); }
      }
    });

    async function exportar(formato) {
      if (!abierto || exportando || !actual?.filas.length) return;
      const turno = version;
      let ventana;
      try {
        if (!global.KoraReportExport) throw new Error('Espera a que cargue el generador de informes y vuelve a intentar.');
        if (formato === 'pdf') {
          ventana = global.open('', '_blank');
          if (!ventana) throw new Error('Permite ventanas emergentes para generar el PDF.');
          ventana.opener = null;
        }
        exportando = true;
        botones();
        await global.KoraReportExport.exportData(informe(actual), {format: formato, profile: perfil, sb, popup: ventana});
      } catch (e) {
        ventana?.close();
        if (turno === version) estado.textContent = e.message || 'No se pudo generar el informe.';
      } finally {
        exportando = false;
        botones();
      }
    }
    excel.addEventListener('click', () => exportar('xlsx'));
    pdf.addEventListener('click', () => exportar('pdf'));

    // El menú de la cabecera también debe usar exclusivamente la consulta visible.
    const adaptador = {prepareExcel(snapshot) {
      if (!actual?.filas.length) throw new Error('Consulta un período con compras antes de exportar.');
      const datos = informe(actual);
      const tabla = {...datos.tables[0], kind: 'detail', explicitTotals: true};
      return {...snapshot, title: datos.title, route: datos.route, scope: datos.scope, notes: [], metrics: [],
        filters: [...datos.filters, ...snapshot.filters.filter(([k]) => k === 'Formato del informe')], tables: [tabla]};
    }};

    return {
      abrir() {
        if (abierto) return;
        previo = global.KoraReportData;
        global.KoraReportData = adaptador;
        abierto = true;
        filtros();
      },
      cerrar() {
        if (!abierto) return;
        if (global.KoraReportData === adaptador) {
          if (previo === undefined) delete global.KoraReportData;
          else global.KoraReportData = previo;
        }
        abierto = false;
        invalidar();
      }
    };
  }

  global.KoraComprasPorProveedor = Object.freeze({iniciar, periodo, consultar, informe});
})(typeof window !== 'undefined' ? window : globalThis);
