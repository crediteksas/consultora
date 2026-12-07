(function () {
  'use strict';
  const D = window.CreditekUtilidadDomain;
  const U = window.CreditekTableroUtilidad;
  const env = window.__KORA_ENV__;
  const SB = window.SB || window.supabase.createClient(env.KORA_ERP_SUPABASE_URL, env.KORA_ERP_SUPABASE_ANON_KEY);
  const moneyFmt = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
  const intFmt = new Intl.NumberFormat('es-CO');
  const money = valor => valor == null ? '—' : moneyFmt.format(valor);
  const porcentaje = valor => valor == null ? '—' : `${(valor * 100).toFixed(1)}%`;
  const fechaHoy = () => {
    const partes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const mapa = Object.fromEntries(partes.map(p => [p.type, p.value]));
    return `${mapa.year}-${mapa.month}-${mapa.day}`;
  };
  const estado = {
    filas: [],
    filtradas: [],
    comparacion: [],
    gastosGenerales: [],
    granularidad: 'dia',
    chart: null,
    tablasExpandidas: new Set(),
  };

  function toast(mensaje, error = false) {
    const el = document.getElementById('toast');
    el.textContent = mensaje;
    el.className = `fixed top-4 right-4 px-4 py-2 rounded shadow-lg text-white text-sm z-50 ${error ? 'bg-red-600' : 'bg-green-600'}`;
    setTimeout(() => el.classList.add('hidden'), 3500);
  }

  async function verificarAuth() {
    const { data: { session } } = await SB.auth.getSession();
    if (!session) { location.href = 'app.html'; return false; }
    const { data: rol, error } = await SB.rpc('rol_actual');
    if (error) throw error;
    document.getElementById('usuario-info').textContent = `${session.user.email || ''} · ${rol || 'sin rol'}`;
    if (!['gerencia', 'auditoria'].includes(rol)) {
      document.getElementById('auth-guard').classList.remove('hidden');
      return false;
    }
    const app = document.getElementById('app');
    app.classList.remove('hidden');
    app.classList.add('show');
    return true;
  }

  function rangoRapido(tipo) {
    const hoy = fechaHoy();
    const fecha = new Date(`${hoy}T12:00:00Z`);
    let desde = hoy;
    let hasta = hoy;
    if (tipo === 'semana') desde = D.moverDias(hoy, -((fecha.getUTCDay() || 7) - 1));
    if (tipo === 'mes') desde = `${hoy.slice(0, 7)}-01`;
    if (tipo === 'mes_anterior') {
      const anterior = D.moverMeses(`${hoy.slice(0, 7)}-01`, -1);
      desde = anterior;
      hasta = D.moverDias(`${hoy.slice(0, 7)}-01`, -1);
    }
    if (tipo === '30_dias') desde = D.moverDias(hoy, -29);
    document.getElementById('fecha-desde').value = desde;
    document.getElementById('fecha-hasta').value = hasta;
  }

  function filtros(rango) {
    return {
      desde: rango?.desde || document.getElementById('fecha-desde').value,
      hasta: rango?.hasta || document.getElementById('fecha-hasta').value,
      tienda: document.getElementById('filtro-tienda').value,
      referencia: document.getElementById('filtro-referencia').value,
    };
  }

  function llenarSelect(id, opciones) {
    const select = document.getElementById(id);
    const actual = select.value;
    const actualNombre = select.selectedOptions[0]?.textContent;
    const etiqueta = select.options[0].textContent;
    const unicas = new Map(opciones.filter(o => o.valor).map(o => [o.valor, o]));
    if (actual && !unicas.has(actual)) unicas.set(actual, { valor: actual, nombre: actualNombre });
    select.innerHTML = `<option value="">${etiqueta}</option>` +
      [...unicas.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
        .map(o => `<option value="${escapeHtml(o.valor)}">${escapeHtml(o.nombre)}</option>`).join('');
    select.value = actual;
  }

  function escapeHtml(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  }

  const resultados = document.getElementById('resultados-utilidad');
  let consulta = 0;
  function invalidar() {
    consulta++;
    resultados.hidden = true;
    document.getElementById('btn-aplicar').disabled = false;
    document.getElementById('btn-refresh').hidden = true;
    document.getElementById('ultima-actualizacion').textContent = '';
  }
  async function cargar() {
    invalidar();
    const actual = consulta;
    const desde = document.getElementById('fecha-desde').value;
    const hasta = document.getElementById('fecha-hasta').value;
    if (!desde || !hasta || desde > hasta) throw Error('Selecciona un rango de fechas válido.');
    document.getElementById('btn-aplicar').disabled = true;
    document.getElementById('ultima-actualizacion').textContent = 'Consultando…';
    try {
      const rangoCmp = D.rangoComparacion(document.getElementById('comparativo').value, desde, hasta);
      const consultaDesde = rangoCmp && rangoCmp.desde < desde ? rangoCmp.desde : desde;
      const consultaHasta = rangoCmp && rangoCmp.hasta > hasta ? rangoCmp.hasta : hasta;
      const [data, { data: tiendas, error: tiendasError }, gastosGenerales] = await Promise.all([
        U.rpcRows(SB, { start: consultaDesde }, consultaHasta),
        SB.from('origenes').select('codigo, nombre, tipo, activo').order('nombre'),
        U.authorizedExpenses(SB, 'b2b', consultaDesde, consultaHasta),
      ]);
      if (actual !== consulta) return;
      if (tiendasError) throw tiendasError;
      estado.gastosGenerales = gastosGenerales;
      const nombresTiendas = new Map((tiendas || []).map(t => [t.codigo, t.nombre]));
      estado.filas = (data || []).map(fila => ({
        ...fila,
        tienda_nombre: nombresTiendas.get(fila.tienda_codigo)?.trim() || 'Tienda sin nombre registrado',
        referencia_nombre: fila.producto_nombre?.trim() || 'Referencia sin nombre registrado',
        cantidad: Number(fila.cantidad), facturado: Number(fila.facturado),
        costo: Number(fila.costo), utilidad: Number(fila.facturado) - Number(fila.costo),
      }));
      const destinos = new Set(estado.filas.map(f => f.tienda_codigo));
      llenarSelect('filtro-tienda', (tiendas || []).filter(t => destinos.has(t.codigo) || (t.tipo === 'propia' && t.activo)).map(t => ({ valor: t.codigo, nombre: t.nombre })));
      llenarSelect('filtro-referencia', estado.filas.map(f => ({ valor: f.referencia, nombre: f.referencia_nombre })));
      resultados.hidden = false;
      aplicar();
      document.getElementById('btn-refresh').hidden = false;
      document.getElementById('ultima-actualizacion').textContent = `Actualizado ${new Date().toLocaleTimeString('es-CO', { hour:'2-digit', minute:'2-digit' })}`;
    } catch(error) {
      if (actual !== consulta) return;
      invalidar();
      throw error;
    } finally {
      if (actual === consulta) document.getElementById('btn-aplicar').disabled = false;
    }
  }

  function aplicar() {
    const base = filtros();
    if (!base.desde || !base.hasta || base.desde > base.hasta) throw new Error('El rango de fechas no es válido');
    estado.filtradas = D.filtrarFilas(estado.filas, base);
    const rangoCmp = D.rangoComparacion(document.getElementById('comparativo').value, base.desde, base.hasta);
    estado.comparacion = rangoCmp ? D.filtrarFilas(estado.filas, filtros(rangoCmp)) : [];
    estado.granularidad = D.granularidadAutomatica(base.desde, base.hasta);
    renderTodo(base, rangoCmp);
  }

  function delta(id, actual, previo, tipo = 'dinero', habilitado = true) {
    const el = document.getElementById(id);
    if (!habilitado) { el.textContent = 'Sin comparación'; return; }
    const resultado = D.comparar(actual, previo);
    if (!resultado.comparable) { el.textContent = 'Sin datos comparables'; return; }
    const formato = tipo === 'porcentaje' ? `${(resultado.diferencia * 100).toFixed(1)} pp` : money(resultado.diferencia);
    el.textContent = `${formato} · ${resultado.variacion >= 0 ? '+' : ''}${(resultado.variacion * 100).toFixed(1)}%`;
    el.className = `kpi-delta ${resultado.diferencia >= 0 ? 'text-green-700' : 'text-red-700'}`;
  }

  function resultadoNeto(filas, desde, hasta) {
    const margen = D.resumir(filas).utilidad;
    const gastos = estado.gastosGenerales.filter(g => g.date >= desde && g.date <= hasta).reduce((n, g) => n - g.value, 0);
    return { margen, gastos, neto: margen - gastos };
  }

  function sinDistribucion() {
    const { tienda, referencia } = filtros();
    return Boolean(tienda || referencia);
  }

  function renderKpis(rangoCmp) {
    const actual = D.resumir(estado.filtradas);
    const previo = rangoCmp ? D.resumir(estado.comparacion) : null;
    document.getElementById('kpi-facturado').textContent = money(actual.facturado);
    document.getElementById('kpi-costo').textContent = money(actual.costo);
    const base = filtros();
    const unidades = D.resumirUnidades(estado.filtradas);
    document.getElementById('kpi-accesorios').textContent = intFmt.format(unidades.accesorios);
    document.getElementById('kpi-celulares').textContent = intFmt.format(unidades.celulares);
    document.getElementById('unidades-nota').textContent = `Remisiones B2B · ${base.desde} a ${base.hasta}. No son ventas Retail ni inventario disponible.` +
      (unidades.sinClasificar ? ` Hay ${intFmt.format(unidades.sinClasificar)} unidades sin categoría reconocida, excluidas de estas dos tarjetas.` : '');
    const neto = resultadoNeto(estado.filtradas, base.desde, base.hasta);
    const netoPrevio = rangoCmp ? resultadoNeto(estado.comparacion, rangoCmp.desde, rangoCmp.hasta) : null;
    document.getElementById('kpi-utilidad').textContent = sinDistribucion() ? 'No disponible' : money(neto.neto);
    document.getElementById('kpi-utilidad-detalle').textContent = sinDistribucion()
      ? 'Los gastos generales y la nómina no se reparten por tienda o referencia.'
      : `Margen ${money(neto.margen)} − gastos autorizados ${money(neto.gastos)} (fecha de autorización).`;
    document.getElementById('kpi-margen').textContent = porcentaje(actual.margen);
    delta('delta-facturado', actual.facturado, previo?.facturado, 'dinero', !!rangoCmp);
    delta('delta-costo', actual.costo, previo?.costo, 'dinero', !!rangoCmp);
    delta('delta-utilidad', neto.neto, netoPrevio?.neto, 'dinero', !!rangoCmp && !sinDistribucion());
    delta('delta-margen', actual.margen, previo?.margen, 'porcentaje', !!rangoCmp);
    return actual;
  }

  function granularidadValida(tipo, desde, hasta) {
    const total = D.dias(desde, hasta);
    return tipo === 'dia' ? total <= 93 : tipo === 'semana' ? total >= 7 : total >= 28;
  }

  function renderChart(base) {
    document.querySelectorAll('[data-granularidad]').forEach(btn => {
      const tipo = btn.dataset.granularidad;
      btn.disabled = !granularidadValida(tipo, base.desde, base.hasta);
      btn.classList.toggle('opacity-40', btn.disabled);
      btn.classList.toggle('active', tipo === estado.granularidad);
    });
    const graficoDisponible = !sinDistribucion();
    const gastos = graficoDisponible ? estado.gastosGenerales.filter(g => g.date >= base.desde && g.date <= base.hasta).map(g => ({ id:`gasto-${g.source}-${g.id}`, fecha:g.date, facturado:0, costo:-g.value })) : [];
    const grupos = graficoDisponible ? D.serieAcumulada([...estado.filtradas, ...gastos], base.desde, base.hasta, estado.granularidad) : [];
    const esMes = base.desde.endsWith('-01') && base.desde.slice(0, 7) === base.hasta.slice(0, 7);
    document.getElementById('chart-title').textContent = `Utilidad neta B2B acumulada ${esMes ? 'del mes' : 'del período'}`;
    document.getElementById('chart-sub').textContent = graficoDisponible ? `Margen de remisiones menos gastos autorizados · ${base.desde} a ${base.hasta}` : 'Los gastos generales no se reparten por tienda o referencia.';
    if (estado.chart) estado.chart.destroy();
    estado.chart = null;
    document.getElementById('chart-container').classList.toggle('hidden', !grupos.length);
    document.getElementById('chart-empty').classList.toggle('hidden', !!grupos.length);
    const canvas = document.getElementById('chart-utilidad');
    canvas.setAttribute('aria-label', `Utilidad B2B acumulada del ${base.desde} al ${base.hasta}: ${money(grupos.at(-1)?.utilidad || 0)} pesos colombianos.`);
    if (!grupos.length) return;
    estado.chart = new Chart(canvas, {
      type: 'line',
      data: {
        labels: grupos.map(g => g.periodo),
        datasets: [{
          label:'Utilidad neta B2B acumulada', data:grupos.map(g => g.utilidad),
          borderColor:'#00C4CC', backgroundColor:'#00C4CC', borderWidth:3, tension:0,
          pointRadius:grupos.map((_, i) => i === grupos.length - 1 ? 4 : 0), pointHitRadius:12,
        }],
      },
      plugins: [{
        id: 'b2b-valor-final',
        afterDatasetsDraw(chart) {
          const punto = chart.getDatasetMeta(0).data.at(-1);
          if (!punto) return;
          const { ctx, chartArea: area } = chart;
          const texto = money(grupos.at(-1).utilidad);
          ctx.save();
          ctx.font = '600 13px sans-serif';
          const ancho = ctx.measureText(texto).width;
          const x = Math.max(area.left + 4, Math.min(punto.x - ancho / 2, area.right - ancho - 4));
          const y = punto.y - 14 < area.top + 14 ? punto.y + 22 : punto.y - 14;
          ctx.fillStyle = '#fff';
          ctx.fillRect(x - 3, y - 13, ancho + 6, 18);
          ctx.fillStyle = '#0B1E3D';
          ctx.textAlign = 'left';
          ctx.fillText(texto, x, y);
          ctx.restore();
        },
      }],
      options: {
        responsive:true, maintainAspectRatio:false, animation:false, interaction:{mode:'index',intersect:false},
        layout:{padding:{top:12,right:8}},
        plugins:{legend:{display:false},tooltip:{callbacks:{label: item => `Acumulado: ${money(item.parsed.y)}`}}},
        scales:{
          x:{grid:{display:false},ticks:{maxTicksLimit:7,maxRotation:0,callback:(_, i) => grupos[i].periodo.slice(5).split('-').reverse().join('/')}},
          y:{beginAtZero:true,grace:'15%',grid:{color:'#edf1f7'},ticks:{maxTicksLimit:5,callback:v=>money(v)}},
        },
      },
    });
  }

  const cabecera = titulo => `<tr class="bg-gray-100 text-left"><th class="px-4 py-2">${titulo}</th><th class="px-4 py-2 text-right">Facturado</th><th class="px-4 py-2 text-right">Costo real</th><th class="px-4 py-2 text-right">Margen de remisiones</th><th class="px-4 py-2 text-right">Margen %</th><th class="px-4 py-2 text-right">Participación</th></tr>`;
  function renderTabla(prefijo, titulo, filas) {
    document.getElementById(`thead-${prefijo}`).innerHTML = cabecera(titulo);
    const expandidas = estado.tablasExpandidas.has(prefijo);
    const visibles = expandidas ? filas : filas.slice(0, 5);
    const boton = document.querySelector(`[data-ver-todas="${prefijo}"]`);
    boton.textContent = expandidas ? 'Ver top 5' : 'Ver todas';
    boton.classList.toggle('invisible', filas.length <= 5);
    document.getElementById(`tbody-${prefijo}`).innerHTML = visibles.length ? visibles.map(f => `<tr><td><button type="button" class="kora-drilldown-link" data-b2b-dimension="${prefijo}" data-b2b-key="${escapeHtml(f.clave)}">${escapeHtml(f.nombre)}</button></td><td data-label="Facturado" class="text-right font-mono">${money(f.facturado)}</td><td data-label="Costo real" class="text-right font-mono">${money(f.costo)}</td><td data-label="Margen de remisiones" class="text-right font-mono">${money(f.utilidad)}</td><td data-label="Margen %" class="text-right">${porcentaje(f.margen)}</td><td data-label="Participación" class="text-right">${porcentaje(f.participacion)}</td></tr>`).join('') : '<tr><td colspan="6" class="text-center text-gray-400 py-6">Sin datos</td></tr>';
  }

  function renderMarcasCelulares() {
    const marcas = D.resumirCelularesPorMarca(estado.filtradas);
    const totales = marcas.reduce((suma, marca) => ({
      unidades: suma.unidades + marca.unidades,
      facturado: suma.facturado + marca.facturado,
      costo: suma.costo + marca.costo,
      margen: suma.margen + marca.margen,
    }), { unidades: 0, facturado: 0, costo: 0, margen: 0 });
    const marcasIdentificadas = marcas.filter(marca => marca.marca !== 'Marca por revisar');
    const lider = marcasIdentificadas[0];
    document.getElementById('brand-unidades').textContent = intFmt.format(totales.unidades);
    document.getElementById('brand-facturado').textContent = money(totales.facturado);
    document.getElementById('brand-margen').textContent = money(totales.margen);
    document.getElementById('brand-lider').textContent = lider ? `${lider.marca} · ${intFmt.format(lider.unidades)}` : '—';
    const maximo = Math.max(1, ...marcas.map(marca => marca.unidades));
    document.getElementById('brand-bars').innerHTML = marcas.length ? marcas.map(marca =>
      `<div><div class="brand-bar-label"><span>${escapeHtml(marca.marca)}</span><span>${intFmt.format(marca.unidades)}</span></div><div class="brand-bar-track"><div class="brand-bar-fill" style="width:${(marca.unidades / maximo * 100).toFixed(1)}%"></div></div></div>`
    ).join('') : '<p class="brand-note">No hay celulares despachados en este período.</p>';
    document.getElementById('brand-bars').setAttribute('aria-label', marcas.map(marca => `${marca.marca}: ${marca.unidades} unidades`).join('; ') || 'Sin celulares despachados');
    document.getElementById('brand-rows').innerHTML = marcas.length ? marcas.map(marca =>
      `<tr><td>${escapeHtml(marca.marca)}</td><td>${intFmt.format(marca.unidades)}</td><td>${money(marca.facturado)}</td><td>${money(marca.costo)}</td><td>${money(marca.margen)}</td><td>${porcentaje(marca.margenPorcentaje)}</td></tr>`
    ).join('') : '<tr><td colspan="6">Sin celulares despachados</td></tr>';
    document.getElementById('brand-total').innerHTML = `<tr><td>Total celulares</td><td>${intFmt.format(totales.unidades)}</td><td>${money(totales.facturado)}</td><td>${money(totales.costo)}</td><td>${money(totales.margen)}</td><td>${porcentaje(totales.facturado ? totales.margen / totales.facturado : null)}</td></tr>`;
    const pendientes = marcas.find(marca => marca.marca === 'Marca por revisar');
    const nota = document.getElementById('brand-note');
    nota.textContent = pendientes
      ? `${intFmt.format(pendientes.unidades)} celular(es) sin marca inequívoca en el nombre; figuran en «Marca por revisar». La marca se infiere de la referencia y el margen no reparte gastos generales.`
      : 'La marca se infiere del nombre de la referencia; el margen de remisión no reparte gastos generales.';
    nota.classList.toggle('attention', !!pendientes);
  }

  function renderTodo(base, rangoCmp) {
    const resumen = renderKpis(rangoCmp);
    renderChart(base);
    renderMarcasCelulares();
    const porTienda = D.agruparDimension(estado.filtradas, 'tienda_codigo', 'tienda_nombre');
    const porReferencia = D.agruparDimension(estado.filtradas, 'referencia', 'referencia_nombre')
      .sort((a, b) => b.utilidad - a.utilidad);
    renderTabla('tienda', 'Tienda', porTienda);
    renderTabla('referencia', 'Referencia', porReferencia);
    document.getElementById('resumen-rango').textContent = `${base.desde} a ${base.hasta}`;
    document.getElementById('res-dias').textContent = intFmt.format(D.dias(base.desde, base.hasta));
    document.getElementById('res-tiendas').textContent = intFmt.format(resumen.tiendas);
    document.getElementById('res-unidades').textContent = intFmt.format(resumen.unidades);
    document.getElementById('res-despachos').textContent = intFmt.format(resumen.despachos);
    document.getElementById('res-ticket').textContent = money(resumen.ticketPromedio);
  }

  function hojaResumen(base) {
    const r = D.resumir(estado.filtradas);
    const unidades = D.resumirUnidades(estado.filtradas);
    const ahora = new Intl.DateTimeFormat('es-CO', { dateStyle:'long', timeStyle:'short', timeZone:'America/Bogota' }).format(new Date());
    const id = `UTIL-${base.desde.replaceAll('-','')}-${base.hasta.replaceAll('-','')}-${String(estado.filtradas.length).padStart(4,'0')}`;
    return [
      ['CREDITEK S.A.S.'], ['Informe de utilidad'], ['Código de trazabilidad', id], ['Generado desde', 'KORA'], ['Fecha de generación', ahora],
      [], ['Rango', `${base.desde} a ${base.hasta}`],
      ['Tienda', document.getElementById('filtro-tienda').selectedOptions[0]?.textContent || 'Todas'],
      ['Referencia', document.getElementById('filtro-referencia').selectedOptions[0]?.textContent || 'Todas'],
      [], ['Indicador', 'Valor'], ['Facturado', r.facturado], ['Costo real', r.costo], ['Margen de remisiones', r.utilidad],
      ['Gastos generales autorizados', sinDistribucion() ? 'No distribuidos' : resultadoNeto(estado.filtradas, base.desde, base.hasta).gastos],
      ['Utilidad neta B2B', sinDistribucion() ? 'No disponible por filtro' : resultadoNeto(estado.filtradas, base.desde, base.hasta).neto],
      ['Margen %', r.margen], ['Días', D.dias(base.desde, base.hasta)], ['Tiendas', r.tiendas], ['Unidades', r.unidades],
      ['Unidades de accesorios', unidades.accesorios], ['Unidades de celulares', unidades.celulares], ['Unidades sin clasificar', unidades.sinClasificar],
      ['Despachos', r.despachos], ['Ticket promedio', r.ticketPromedio],
    ];
  }

  function filasExportacion(filas) {
    return filas.map(f => ({
      Fecha:f.fecha, Despacho:f.consecutivo, Tienda:f.tienda_nombre,
      Referencia:f.referencia_nombre, Cantidad:f.cantidad,
      Facturado:f.facturado, 'Costo real':f.costo, 'Margen de remisión':f.facturado - f.costo,
      'Margen %':f.facturado ? (f.facturado - f.costo) / f.facturado : null,
    }));
  }

  function hojaDimension(filas) {
    return filas.map(f => ({ Nombre:f.nombre, Facturado:f.facturado, 'Costo real':f.costo, 'Margen de remisiones':f.utilidad, 'Margen %':f.margen, Participación:f.participacion }));
  }

  function exportar() {
    if (resultados.hidden) return;
    const base = filtros();
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(hojaResumen(base)), 'Resumen');
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(filasExportacion(estado.filtradas)), 'Detalle');
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(hojaDimension(D.agruparDimension(estado.filtradas, 'tienda_codigo', 'tienda_nombre'))), 'Por tienda');
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(hojaDimension(D.agruparDimension(estado.filtradas, 'referencia', 'referencia_nombre'))), 'Por referencia');
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(D.resumirCelularesPorMarca(estado.filtradas).map(marca => ({
      Marca: marca.marca, Unidades: marca.unidades, Facturado: marca.facturado,
      'Costo real': marca.costo, 'Margen de remisión': marca.margen, 'Margen %': marca.margenPorcentaje,
    }))), 'Celulares por marca');
    // Cada hoja tiene su cierre. Margen ponderado por facturado, no promedio de tasas.
    for(const name of ['Detalle','Por tienda','Por referencia','Celulares por marca']){
      const sheet=libro.Sheets[name],filas=XLSX.utils.sheet_to_json(sheet),sum=key=>filas.reduce((n,f)=>n+Math.round(Number(f[key]||0)*100),0)/100;
      const facturado=sum('Facturado'),costo=sum('Costo real');
      const totals=Object.fromEntries(Object.keys(filas[0]||{}).map(key=>[key,'']));
      if(filas.length){totals[Object.keys(totals)[0]]='TOTAL';totals.Facturado=facturado;totals['Costo real']=costo;totals[name==='Por tienda'||name==='Por referencia'?'Margen de remisiones':'Margen de remisión']=facturado-costo;totals['Margen %']=facturado?(facturado-costo)/facturado:'No aplica';if(name==='Detalle')totals.Cantidad=sum('Cantidad');if(name==='Celulares por marca')totals.Unidades=sum('Unidades');XLSX.utils.sheet_add_json(sheet,[totals],{skipHeader:true,origin:-1});}
    }
    XLSX.writeFile(libro, `utilidad-creditek_${base.desde}_${base.hasta}.xlsx`);
  }

  function explorarB2B(kind, dimension, key) {
    const X=window.KoraSalesExplorer,base=filtros(),profit=kind==='profit';
    if(profit && sinDistribucion()){toast('Consulta todas las tiendas y referencias para explorar la utilidad neta, sin repartir gastos generales.',true);return;}
    const frozen=estado.filtradas.filter(r=>!dimension || ((dimension==='tienda'?r.tienda_codigo:r.referencia)||'Sin asignar')===key).map(r=>({...r}));
    X.open({title:profit?'Resultado B2B':'Despachos B2B',from:base.desde,to:base.hasta,valueLabel:profit?'Resultado registrado':'Facturado',note:'Mismos filtros del tablero B2B. El detalle por tienda muestra margen de remisiones; los gastos generales solo se descuentan en el consolidado.',load:async()=>{
      const rows=X.fromB2B(frozen,profit);
      if(profit && !base.tienda && !base.referencia)rows.push(...X.ledgerRows(estado.gastosGenerales.filter(e=>e.date>=base.desde&&e.date<=base.hasta),'Gasto general B2B'));
      return rows;
    }});
  }
  function enlazar() {
    document.addEventListener('click',event=>{const button=event.target.closest('[data-b2b-explore],[data-b2b-dimension]');if(button)explorarB2B(button.dataset.b2bExplore || 'sales',button.dataset.b2bDimension,button.dataset.b2bKey);});
    document.getElementById('btn-filtros-avanzados').addEventListener('click', () => {
      const panel = document.getElementById('panel-filtros-avanzados');
      const boton = document.getElementById('btn-filtros-avanzados');
      const abierto = panel.classList.toggle('hidden') === false;
      boton.classList.toggle('active', abierto);
      boton.setAttribute('aria-expanded', String(abierto));
    });
    document.querySelectorAll('[data-rapido]').forEach(btn => btn.addEventListener('click', () => {
      document.querySelectorAll('[data-rapido]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      if (btn.dataset.rapido !== 'personalizado') { rangoRapido(btn.dataset.rapido); invalidar(); }
    }));
    ['fecha-desde','fecha-hasta'].forEach(id=>document.getElementById(id).addEventListener('input', invalidar));
    ['fecha-desde','fecha-hasta'].forEach(id => document.getElementById(id).addEventListener('change', () => {
      invalidar();
      document.querySelectorAll('[data-rapido]').forEach(b => b.classList.toggle('active', b.dataset.rapido === 'personalizado'));
    }));
    document.getElementById('btn-aplicar').addEventListener('click', () => cargar().catch(e => toast(e.message, true)));
    document.getElementById('btn-refresh').addEventListener('click', () => cargar().catch(e => toast(e.message, true)));
    ['comparativo','filtro-tienda','filtro-referencia'].forEach(id => document.getElementById(id).addEventListener('change', invalidar));
    document.querySelectorAll('[data-granularidad]').forEach(btn => btn.addEventListener('click', () => {
      if (btn.disabled) return;
      estado.granularidad = btn.dataset.granularidad;
      renderChart(filtros());
    }));
    document.querySelectorAll('[data-ver-todas]').forEach(btn => btn.addEventListener('click', () => {
      const tabla = btn.dataset.verTodas;
      if (estado.tablasExpandidas.has(tabla)) estado.tablasExpandidas.delete(tabla);
      else estado.tablasExpandidas.add(tabla);
      renderTodo(filtros(), D.rangoComparacion(
        document.getElementById('comparativo').value,
        document.getElementById('fecha-desde').value,
        document.getElementById('fecha-hasta').value
      ));
    }));
    document.getElementById('btn-exportar').addEventListener('click', exportar);
  }

  document.getElementById('btn-error-retry')?.addEventListener('click', () => location.reload());

  (async () => {
    try {
      if (!await verificarAuth()) return;
      rangoRapido('mes');
      enlazar();
      const app = document.getElementById('app');
      app.dataset.koraReportSource='utilidad-b2b';
      app.koraReportData=()=>{if(resultados.hidden)throw Error('Consulta el período antes de exportar.');return {};};
      if (location.hash === '#dashboard') await cargar();
    } catch (error) {
      const mensaje = error?.message || 'Error desconocido';
      const panel = document.getElementById('error-utilidad');
      if (panel) {
        panel.classList.remove('hidden');
        panel.querySelector('[data-error-mensaje]').textContent =
          `No se pudo consultar la utilidad. ${mensaje}`;
      }
      toast(`No se pudo cargar Utilidad Creditek: ${mensaje}`, true);
    }
  })();
})();
