(function (global) {
  'use strict';

  const bucket = 'proveedores-soportes-privados';
  const claveFolio = valor => String(valor || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const camposResumen = ['descontada', 'historica', 'documental', 'calculada', 'acumulado'];
  const alcance = 'Incluye las facturas de proveedores con regla de ReteFuente, incluso si la regla se desactivó. Excluye las remisiones y las retenciones de proveedores ajenos al grupo.';
  const notas = [
    'KORA agrupa la ReteFuente por fecha de retención. Los soportes y cálculos se agrupan por fecha de emisión archivada; si solo existe una compra operativa se usa su fecha registrada. Todos los importes están en COP.',
    'Cada folio aporta una sola vez al acumulado. Se prioriza el registro de KORA, seguido del documento y finalmente el cálculo. Los valores que el emisor informa y los cálculos requieren conciliación para acreditar el descuento.',
    'Los importes desconocidos y los documentos contradictorios sin registro operativo quedan pendientes. El acumulado es un informe de trabajo.',
  ];

  function centavos(valor) {
    if (valor == null || !/^\d+(\.\d{1,2})?$/.test(String(valor))) return null;
    const resultado = Math.round(Number(valor) * 100);
    return Number.isSafeInteger(resultado) ? resultado : null;
  }

  function reteXml(factura) {
    const hijos = (n, nombre) => Array.from(n?.children || []).filter(e => e.localName === nombre && e.namespaceURI ===
      'urn:oasis:names:specification:ubl:schema:xsd:' + (['TaxAmount','ID'].includes(nombre) ? 'CommonBasicComponents-2' : 'CommonAggregateComponents-2'));
    let suma = 0n, hayImporte = false;
    for (const grupo of hijos(factura,'WithholdingTaxTotal')) {
      for (const linea of hijos(grupo,'TaxSubtotal')) {
        const categoria = hijos(linea,'TaxCategory')[0];
        const esquema = hijos(categoria,'TaxScheme')[0];
        if (hijos(esquema,'ID')[0]?.textContent.trim() !== '06') continue;
        const importe = hijos(linea,'TaxAmount')[0];
        const str = importe?.textContent.trim();
        if (importe?.getAttribute('currencyID') !== 'COP' || !/^\d{1,16}(?:\.\d{1,20})?$/.test(str || '')) throw new Error('El importe XML de ReteFuente requiere revisión.');
        const [entero, decimal=''] = str.split('.');
        suma += BigInt(entero)*100n + BigInt(decimal.padEnd(2,'0').slice(0,2)) + (Number(decimal[2] || 0) >= 5 ? 1n : 0n);
        hayImporte = true;
      }
    }
    if (suma > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('El importe XML excede el rango admitido.');
    return hayImporte ? Number(suma) : null;
  }

  // Un mismo CUFE puede tener un número interno y un folio fiscal diferentes.
  function agrupar(documentos) {
    const claves = new Map();
    const grupos = new Set();
    for (const doc of documentos) {
      const folios = [doc.folio, doc.folioXml].map(claveFolio).filter(Boolean).map(folio => doc.proveedor_id + '/' + folio);
      const ids = [...folios, ...(doc.cufe ? ['cufe/' + doc.cufe.toLowerCase()] : [])];
      const encontrados = [...new Set(ids.map(id => claves.get(id)).filter(Boolean))];
      const grupo = encontrados.shift() || {docs:[], ids:new Set()};
      grupos.add(grupo);
      for (const anterior of encontrados) {
        grupo.docs.push(...anterior.docs);
        for (const id of anterior.ids) grupo.ids.add(id);
        grupos.delete(anterior);
      }
      grupo.docs.push(doc);
      for (const id of ids) grupo.ids.add(id);
      for (const id of grupo.ids) claves.set(id, grupo);
    }
    return [...grupos].map(grupo => grupo.docs);
  }

  function identidades(documentos) {
    const grupos = [];
    for (const docs of agrupar(documentos)) {
      if (new Set(docs.map(d => d.proveedor_id)).size > 1) throw new Error('Un CUFE figura bajo dos proveedores. Revisa el archivo antes de totalizar.');
      const compras = docs.filter(d => d.operativa);
      const cufes = new Set(docs.map(d => d.cufe?.toLowerCase()).filter(Boolean));
      if ((compras.length > 1 || cufes.size > 1) && compras.length) {
        // Aunque el enlace documental sea contradictorio, cada registro real conserva su importe.
        for (const compra of compras) grupos.push({docs:[compra], aviso:'Hay otro registro con un identificador coincidente.'});
        const soportes = docs.filter(d => !d.operativa);
        if (soportes.length) grupos.push({docs:soportes, dudosa:true, aviso:'Identificadores de factura contradictorios.'});
      } else {
        grupos.push({docs, dudosa:cufes.size > 1});
      }
    }

    const comprasPorProveedor = new Map();
    for (const {docs} of grupos) {
      const compra = docs.find(d => d.operativa);
      if (!compra) continue;
      if (!comprasPorProveedor.has(compra.proveedor_id)) comprasPorProveedor.set(compra.proveedor_id, []);
      // Un CUFE acreditado por el grupo también identifica la factura operativa.
      comprasPorProveedor.get(compra.proveedor_id).push({...compra, cufe:docs.find(d => d.cufe)?.cufe});
    }
    const sufijo = folio => claveFolio(folio).match(/\d+$/)?.[0].replace(/^0+(?=\d)/,'') || '';
    for (const grupo of grupos) {
      if (grupo.dudosa || grupo.docs.some(d => d.operativa)) continue;
      const candidatas = new Set();
      const cufe = grupo.docs.find(d => d.cufe)?.cufe?.toLowerCase();
      for (const doc of grupo.docs) {
        for (const compra of comprasPorProveedor.get(doc.proveedor_id) || []) {
          if (cufe && compra.cufe && cufe !== compra.cufe.toLowerCase()) continue;
          const sDoc = sufijo(doc.folio), sCompra = sufijo(compra.folio);
          const totalCompra = centavos(compra.total), totalDoc = centavos(doc.total);
          const mismoTotal = totalCompra != null && totalCompra === totalDoc;
          const dias = Math.abs(Date.parse(doc.fecha) - Date.parse(compra.fecha)) / 86400000;
          // El sufijo también se comprueba al archivar en KORA. La mera coincidencia de
          // proveedor, importe de retención o fechas nunca basta para reunir dos facturas.
          const sufijoCompatible = sDoc && sDoc === sCompra && (mismoTotal || dias <= 7 || totalCompra == null || totalDoc == null);
          // Un mismo bruto con identidad fiscal incompleta requiere cotejo incluso entre años.
          if (sufijoCompatible || mismoTotal ||
              ((!sDoc || !sCompra) && (totalCompra == null || totalDoc == null) && dias <= 7)) {
            candidatas.add(compra.folio || '(sin folio)');
          }
        }
      }
      if (candidatas.size) {
        grupo.dudosa = true;
        grupo.aviso = 'Posible coincidencia con compra KORA '+[...candidatas].join(', ')+'. Cotejar CUFE o folio fiscal antes de sumar.';
      }
    }
    return grupos;
  }

  function periodoConsulta(anio, mesDesde = '01', mesHasta = '12') {
    if (!/^\d{4}$/.test(anio)) throw new Error('Selecciona un año válido.');
    const mesValido = mes => typeof mes === 'string' && /^(0[1-9]|1[0-2])$/.test(mes);
    if (!mesValido(mesDesde) || !mesValido(mesHasta)) throw new Error('Selecciona meses válidos.');
    if (mesDesde > mesHasta) throw new Error('El mes inicial debe ser anterior o igual al mes final.');
    const inicio = anio + '-' + mesDesde, fin = anio + '-' + mesHasta;
    return {
      anual: mesDesde === '01' && mesHasta === '12',
      incluye(fecha) {
        const mes = fecha?.slice(0, 7);
        return mes >= inicio && mes <= fin;
      }
    };
  }

  function analizar({docs, dudosa, aviso}, periodo) {
    const avisos = new Set(docs.flatMap(d => d.aviso ? [d.aviso] : []));
    const cufes = [...new Set(docs.map(d => d.cufe?.toLowerCase()).filter(Boolean))];
    const operativas = docs.filter(d => d.operativa);
    if (aviso || dudosa) avisos.add(aviso || 'Identidad ambigua: revisa los CUFE y folios.');
    const registros = operativas.flatMap(d => d.retenciones || []).filter(r => r.tipo === 'ReteFuente');
    const vigentes = registros.filter(r => periodo.incluye(r.fecha));
    const delPeriodo = docs.filter(d => periodo.incluye(d.fecha));
    if (!delPeriodo.length && !vigentes.length) return null;

    const primero = docs.find(d => !d.operativa) || docs[0];
    const fechasDocumentales = new Set(docs.filter(d => !d.operativa).map(d => d.fecha));
    const mismaEmision = fechasDocumentales.size <= 1;
    const emisionDelPeriodo = periodo.incluye(primero.fecha);
    const explicitos = [...new Set(docs.map(d => d.documental).filter(v => v != null))];
    const calculos = [...new Set(docs.map(d => d.calculada).filter(v => v != null))];
    const documental = explicitos.length === 1 ? explicitos[0] : null;
    const calculada = calculos.length === 1 ? calculos[0] : null;
    const ceroRegistrado = delPeriodo.some(d => d.operativa && centavos(d.snapshot?.valor) === 0);
    const fechasCeroFuera = operativas.filter(d => !periodo.incluye(d.fecha) && centavos(d.snapshot?.valor) === 0).map(d => d.fecha);
    const registroOperativo = vigentes.length > 0 || (ceroRegistrado && !registros.length);
    let descontada = 0, historica = 0;
    for (const r of vigentes) {
      const valor = centavos(r.valor);
      if (valor == null || typeof r.descontada_al_registrar !== 'boolean') throw new Error('Registro de ReteFuente inválido en el folio ' + primero.folio + '.');
      if (r.descontada_al_registrar) descontada += valor;
      else historica += valor;
    }
    const operativa = descontada + historica;
    if (explicitos.length > 1) avisos.add('Los importes de los soportes difieren.');
    if (calculos.length > 1) avisos.add('Hay cálculos distintos.');
    // El total del soporte no es comparable con una parte de sus retenciones.
    const registroCompleto = registroOperativo && vigentes.length === registros.length;
    if (registroCompleto && documental != null && documental !== operativa) avisos.add('El documento difiere del importe registrado en KORA.');
    if (calculada != null && ((documental != null && calculada !== documental) || (registroCompleto && operativa !== calculada))) avisos.add('El cálculo difiere del importe documentado o registrado.');
    const unidad = periodo.anual ? 'año' : 'período';
    const registradaFuera = 'Registrada en otro ' + unidad;
    let origen = 'Pendiente', valor = null;
    if (dudosa) {
      origen = 'Revisar identidad';
    } else if (registroOperativo) {
      origen = 'KORA'; valor = operativa;
    } else if (registros.length || fechasCeroFuera.length) {
      origen = registradaFuera; avisos.add('Consultar el ' + unidad + ' de la retención registrada.');
    } else if (!mismaEmision) {
      origen = 'Revisar soportes'; avisos.add('Las fechas de emisión de las fuentes documentales difieren.');
    } else if (!emisionDelPeriodo) {
      origen = 'Documentada en otro ' + unidad;
    } else if (explicitos.length > 1) {
      origen = 'Revisar soportes';
    } else if (documental != null) {
      origen = 'Según documento'; valor = documental;
    } else if (calculada != null) {
      origen = 'Calculada'; valor = calculada;
    } else {
      avisos.add('Sin importe de ReteFuente verificado.');
    }

    const evidencias = new Set();
    for (const d of docs) {
      for (const evidencia of [d.fuente,d.pdf_path,d.xml_path]) if (evidencia) evidencias.add(evidencia);
    }
    const registrosDetalle = periodo.anual || origen === registradaFuera ? registros : vigentes;
    const fechasRetencion = origen === registradaFuera && !registros.length ? fechasCeroFuera : registrosDetalle.map(r => r.fecha);
    for (const r of registrosDetalle) if (r.referencia) evidencias.add(r.referencia);
    const mostrarSoporte = periodo.anual || (mismaEmision && emisionDelPeriodo);
    return {proveedor_id:primero.proveedor_id, folio:primero.folioXml || primero.folio,
      folios:[...new Set(docs.flatMap(d => [d.folio, d.folioXml]).filter(Boolean))].join(' / '),
      cufe:cufes.join(' / '), fecha:primero.fecha, fechasRetencion:[...new Set(fechasRetencion)].sort().join(', '),
      operativa:registroOperativo ? operativa : null, descontada, historica,
      documental:mostrarSoporte ? documental : null, calculada:mostrarSoporte ? calculada : null, origen, valor,
      evidencia:[...evidencias].join(' · '), observacion:[...avisos].join(' '),
      pendientes:valor == null && ![registradaFuera,'Documentada en otro ' + unidad].includes(origen) ? 1 : 0};
  }

  function resumir(proveedores, documentos, anio, mesDesde = '01', mesHasta = '12') {
    const periodo = periodoConsulta(anio, mesDesde, mesHasta);
    // Las cartas anuales necesitan el NIT de todo el grupo, incluso de proveedores sin folios en estos meses.
    const resumen = proveedores.map(p => ({id:p.id,nombre:p.nombre,nit:p.nit,folios:0,pendientes:0,
      descontada:0,historica:0,documental:0,calculada:0,acumulado:0})).sort((a,b) => a.nombre.localeCompare(b.nombre,'es'));
    const porId = new Map(resumen.map(p => [p.id,p]));
    const detalle = [];
    for (const grupo of identidades(documentos)) {
      const fila = analizar(grupo, periodo);
      if (!fila) continue;
      const p = porId.get(fila.proveedor_id);
      if (!p) throw new Error('Un folio corresponde a un proveedor que no se pudo consultar.');
      p.folios++;
      p.pendientes += fila.pendientes;
      if (fila.origen === 'KORA') { p.descontada += fila.descontada; p.historica += fila.historica; }
      if (fila.origen === 'Según documento') p.documental += fila.valor;
      if (fila.origen === 'Calculada') p.calculada += fila.valor;
      p.acumulado += fila.valor ?? 0;
      detalle.push({...fila, nombre:p.nombre});
    }
    detalle.sort((a,b) => a.nombre.localeCompare(b.nombre,'es') || a.fecha.localeCompare(b.fecha) || a.folio.localeCompare(b.folio));
    return {resumen, detalle};
  }

  function proveedoresDelGrupo({sb,leerTodas}) {
    return leerTodas(() => sb.from('proveedores')
      .select('id,nombre,nit,proveedores_retencion_automatica!inner(proveedor_id)').order('id'));
  }

  async function cargar({sb, leerTodas, origenCompras, anio, mesDesde = '01', mesHasta = '12', leerIdentidad}) {
    const periodo = periodoConsulta(anio, mesDesde, mesHasta);
    const compra = 'id,proveedor_id,numero,fecha,total,retencion_automatica_snapshot,factura_proveedor_evidencia(cufe,pdf_path,xml_path)';
    const retencion = 'id,tipo,fecha,valor,referencia,descontada_al_registrar';
    const proveedores = await proveedoresDelGrupo({sb,leerTodas});
    if (!proveedores.length) return {resumen:[], detalle:[]};
    const ids = proveedores.map(p => p.id);
    const [facturas, archivo, suplemento] = await Promise.all([
      // Una retención registrada en enero puede corresponder a un soporte de diciembre.
      leerTodas(() => sb.from('facturas_proveedor').select(compra+',retenciones_factura_proveedor('+retencion+')')
        .in('proveedor_id',ids).or(origenCompras).gt('total',0).order('id')),
      leerTodas(() => sb.from('facturas_recibidas_documentales').select('id,cufe,folio,proveedor_id,fecha_emision,total,pdf_path,xml_path')
        .in('proveedor_id',ids).order('id')),
      leerTodas(() => sb.from('proveedor_folios_documentales').select('proveedor_id,cufe,folio,fecha_emision,total,retefuente_documental,retefuente_calculada,fuente,pdf_path')
        .in('proveedor_id',ids).order('cufe')),
    ]);
    const documentos = facturas.map(f => {
      const evidencia = f.factura_proveedor_evidencia;
      if (Array.isArray(evidencia) && evidencia.length > 1) throw new Error('Hay más de una identidad fiscal en la compra '+f.numero+'.');
      return {...(Array.isArray(evidencia) ? evidencia[0] : evidencia),
        proveedor_id:f.proveedor_id,folio:f.numero,fecha:f.fecha,total:f.total,
        operativa:true,retenciones:f.retenciones_factura_proveedor,snapshot:f.retencion_automatica_snapshot};
    });
    for (const d of archivo) documentos.push({...d,fecha:d.fecha_emision});
    for (const d of suplemento) documentos.push({...d,fecha:d.fecha_emision,
      documental:centavos(d.retefuente_documental),calculada:centavos(d.retefuente_calculada)});

    const conXml = agrupar(documentos)
      .filter(docs => docs.some(d => periodo.incluye(d.fecha) || d.retenciones?.some(r => r.tipo === 'ReteFuente' && periodo.incluye(r.fecha))))
      .flatMap(docs => docs.filter(d => d.xml_path));
    const nitPorId = new Map(proveedores.map(p => [p.id, String(p.nit || '').split('-')[0].replace(/\D/g,'')]));
    let siguiente = 0;
    async function leerSiguiente() {
      while (siguiente < conXml.length) {
        const doc = conXml[siguiente++];
        try {
          const {data,error} = await sb.storage.from(bucket).download(doc.xml_path);
          if (error || !data) throw new Error('No se pudo descargar el XML.');
          const texto = await data.text();
          if (/<!DOCTYPE|<!ENTITY/i.test(texto)) throw new Error('El XML contiene declaraciones no admitidas.');
          const identidad = leerIdentidad(texto, true);
          if (identidad.cufe !== doc.cufe || identidad.nit_emisor !== nitPorId.get(doc.proveedor_id) ||
              (!doc.operativa && (claveFolio(identidad.folio) !== claveFolio(doc.folio) || identidad.fecha_emision !== doc.fecha ||
                Number(doc.total) !== identidad.total))) throw new Error('El XML no coincide con el documento registrado.');
          doc.folioXml = identidad.folio;
          doc.documental = reteXml(identidad.raiz);
          if (doc.documental == null) doc.aviso = 'XML sin importe expreso de ReteFuente.';
        } catch (error) {
          doc.aviso = 'XML pendiente de verificación: ' + error.message;
        }
      }
    }
    await Promise.all(Array.from({length:Math.min(4,conXml.length)}, leerSiguiente));
    return resumir(proveedores,documentos,anio,mesDesde,mesHasta);
  }

  const cop = v => v == null ? null : v / 100;
  function tablas(datos, id) {
    const resumen = datos.resumen.filter(p => !id || p.id === id);
    const detalle = datos.detalle.filter(f => !id || f.proveedor_id === id);
    const totales = ['folios', ...camposResumen, 'pendientes'].map(k => resumen.reduce((s,p) => s+p[k],0));
    const fila = (nombre, folios, importes, pendientes) => [nombre,folios,...importes.map(cop),pendientes];
    return [
      {heading:'Por proveedor', headers:['Proveedor','Folios','Descontada en KORA','Histórica en KORA','Según documento','Calculada','Acumulado identificado','Pendientes'],
        columnTypes:['text','number',...camposResumen.map(() => 'currency'),'number'],
        rows:resumen.map(p => fila(p.nombre,p.folios,camposResumen.map(k => p[k]),p.pendientes)),
        totalRows:[fila('Total',totales[0],totales.slice(1,-1),totales.at(-1))]},
      {heading:'Evidencia por folio',headers:['Proveedor','Folio / alias','CUFE','Fecha del documento','Fecha(s) de retención','Descontada en KORA','Histórica en KORA','Según documento','Calculada','Fuente del acumulado','Valor incluido','Evidencia','Observación'],
        columnTypes:['text','text','text','text','text','currency','currency','currency','currency','text','currency','text','text'],
        rows:detalle.map(f=>[f.nombre,f.folios,f.cufe,f.fecha,f.fechasRetencion,cop(f.operativa == null ? null : f.descontada),
          cop(f.operativa == null ? null : f.historica),cop(f.documental),cop(f.calculada),f.origen,cop(f.valor),f.evidencia,f.observacion])},
    ];
  }

  const meses = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
  function textoPeriodo(anio, desde, hasta) {
    if (desde === '01' && hasta === '12') return 'Año completo '+anio;
    if (desde === hasta) return meses[Number(desde)-1]+' de '+anio;
    return meses[Number(desde)-1]+' a '+meses[Number(hasta)-1].toLowerCase()+' de '+anio;
  }

  function csv(datos, anio, proveedorId, mesDesde = '01', mesHasta = '12') {
    const filas = [['KORA · Retención en la fuente por proveedor'], ['Año',anio],
      ['Período',textoPeriodo(anio,mesDesde,mesHasta)], [alcance], ...notas.map(n => [n])];
    for (const tabla of tablas(datos, proveedorId)) {
      filas.push([], [tabla.heading], tabla.headers);
      for (const fila of [...tabla.rows, ...(tabla.totalRows || [])]) {
        filas.push(fila.map((v,i) => v != null && tabla.columnTypes[i] === 'currency' ? v.toFixed(2).replace('.',',') : v));
      }
    }
    const celda = valor => {
      if (valor == null) return '';
      let texto = String(valor);
      if (/^\s*[=+@-]|^[\t\r\n]/.test(texto)) texto = "'" + texto;
      return '"' + texto.replace(/"/g, '""') + '"';
    };
    return '\uFEFF' + filas.map(f => f.map(celda).join(';')).join('\r\n');
  }

  function iniciar(opciones) {
    const dialogo = document.getElementById('retenciones-anuales');
    const form = dialogo.querySelector('form'), anio = form.elements.anio, proveedor = form.elements.proveedor;
    const {mesDesde, mesHasta} = form.elements;
    meses.forEach((nombre,i) => {
      const numero = String(i+1).padStart(2,'0');
      mesDesde.add(new Option(nombre,numero));
      mesHasta.add(new Option(nombre,numero));
    });
    const estado = dialogo.querySelector('[role="status"]'), detalle = dialogo.querySelector('details');
    const resumen = dialogo.querySelector('[data-resumen]'), panel = dialogo.querySelector('[data-detalle]');
    const boton = accion => dialogo.querySelector('[data-accion="'+accion+'"]');
    let datos, periodoConsultado, pagina = 0, consulta = 0, generandoExcel = false;
    function limpiar() {
      consulta++; datos = null; pagina = 0;
      resumen.replaceChildren(); panel.replaceChildren();
      detalle.open = false; detalle.hidden = true; boton('exportar').disabled = true;
      boton('excel').disabled = true;
      proveedor.disabled = true;
      estado.textContent = '';
    }
    function renderTabla(contenedor, tabla, filas) {
      const t = document.createElement('table');
      t.className = 'w-full text-sm text-left';
      t.setAttribute('aria-label', tabla.heading);
      const cabecera = t.createTHead().insertRow();
      for (const titulo of tabla.headers) {
        const th = document.createElement('th'); th.scope = 'col'; th.textContent = titulo; cabecera.append(th);
      }
      const cuerpo = t.createTBody();
      function agregar(destino, fila) {
        const tr = destino.insertRow();
        fila.forEach((valor,i) => {
          const celda = tr.insertCell();
          celda.textContent = valor == null || valor === '' ? '—' : tabla.columnTypes[i] === 'currency' ? opciones.money(valor) : valor;
        });
      }
      for (const fila of filas) agregar(cuerpo, fila);
      if (tabla.totalRows) for (const fila of tabla.totalRows) agregar(t.createTFoot(), fila);
      contenedor.replaceChildren(t);
    }
    function mostrar() {
      if (!datos) return;
      const [porProveedor, evidencia] = tablas(datos,proveedor.value);
      renderTabla(resumen,porProveedor,porProveedor.rows);
      const n = evidencia.rows.length, tamano = 25;
      const desde = pagina * tamano;
      renderTabla(panel,evidencia,evidencia.rows.slice(desde, desde + tamano));
      detalle.hidden = !n;
      boton('anterior').disabled = !pagina;
      boton('siguiente').disabled = desde + tamano >= n;
      dialogo.querySelector('[data-pagina]').textContent = n ? (desde+1)+'–'+Math.min(desde+tamano,n)+' de '+n : '';
      const total = porProveedor.totalRows[0];
      const parrafo = document.createElement('p');
      parrafo.className = 'text-sm my-2';
      parrafo.textContent = alcance + ' ' + notas[1];
      resumen.prepend(parrafo);
      estado.textContent = textoPeriodo(periodoConsultado.anio,periodoConsultado.mesDesde,periodoConsultado.mesHasta)
        + ' · ' + n + ' folios · '+ total.at(-1) +' pendientes de valor o identidad.';
      boton('exportar').disabled = !n;
      boton('excel').disabled = !n || generandoExcel;
    }
    function abrir() {
      if (!opciones.tieneAcceso() || dialogo.open) return;
      limpiar();
      anio.value = new Intl.DateTimeFormat('es-CO',{year:'numeric',timeZone:'America/Bogota'}).format(new Date());
      mesDesde.value = '01'; mesHasta.value = '12';
      proveedor.replaceChildren(new Option('Todos los proveedores del grupo',''));
      dialogo.showModal();
    }
    document.getElementById('btn-retenciones-anuales').addEventListener('click', abrir);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (!opciones.tieneAcceso()) return;
      limpiar();
      const solicitud = consulta, periodo = {anio:anio.value,mesDesde:mesDesde.value,mesHasta:mesHasta.value};
      estado.textContent = 'Consultando registros y soportes del período…';
      try {
        const resultado = await cargar({...opciones,...periodo});
        if (solicitud !== consulta) return;
        datos = resultado; periodoConsultado = periodo;
        const proveedorAnterior = proveedor.value;
        proveedor.replaceChildren(new Option('Todos los proveedores del grupo',''));
        for (const p of datos.resumen) proveedor.add(new Option(p.nombre,p.id));
        if (datos.resumen.some(p => p.id === proveedorAnterior)) proveedor.value = proveedorAnterior;
        proveedor.disabled = false;
        mostrar();
      } catch (error) {
        if (solicitud === consulta) estado.textContent = 'No se pudo completar el informe. '+error.message;
      }
    });
    anio.addEventListener('input', limpiar);
    mesDesde.addEventListener('change', limpiar);
    mesHasta.addEventListener('change', limpiar);
    proveedor.addEventListener('change', () => { pagina = 0; mostrar(); });
    boton('anterior').addEventListener('click', () => { pagina--; mostrar(); });
    boton('siguiente').addEventListener('click', () => { pagina++; mostrar(); });
    boton('cerrar').addEventListener('click', () => dialogo.close());
    boton('cartas').addEventListener('click', () => {
      if (dialogo.open && opciones.tieneAcceso()) {
        opciones.abrirCartas({anio:anio.value, proveedorId:proveedor.disabled ? '' : proveedor.value, lista:datos?.resumen});
      }
    });
    dialogo.addEventListener('close', limpiar);
    function consultaVigente() {
      return datos && opciones.tieneAcceso() && dialogo.open && anio.value === periodoConsultado.anio
        && mesDesde.value === periodoConsultado.mesDesde && mesHasta.value === periodoConsultado.mesHasta;
    }
    function nombreArchivo() {
      const {anio:ejercicio, mesDesde:desde, mesHasta:hasta} = periodoConsultado;
      let sufijo = '';
      if (desde === hasta) sufijo = '-'+desde;
      else if (desde !== '01' || hasta !== '12') sufijo = '-'+desde+'_a_'+hasta;
      return 'KORA-retenciones-'+ejercicio+sufijo;
    }
    boton('excel').addEventListener('click', async () => {
      if (!consultaVigente() || generandoExcel || boton('excel').disabled) return;
      const solicitud = consulta, id = proveedor.value;
      const isCurrent = () => consultaVigente() && solicitud === consulta && proveedor.value === id;
      generandoExcel = true;
      boton('excel').disabled = true;
      try {
        const {anio,mesDesde,mesHasta} = periodoConsultado;
        await global.CreditekRetencionesExcel.descargar({
          tablas:tablas(datos,id), periodo:textoPeriodo(anio,mesDesde,mesHasta),
          proveedor:proveedor.selectedOptions[0].text, archivo:nombreArchivo()+'.xlsx',
          alcance, notas, isCurrent
        });
      } catch (error) {
        if (isCurrent()) estado.textContent = 'No se pudo generar el Excel. '+error.message;
      } finally {
        generandoExcel = false;
        boton('excel').disabled = !consultaVigente() || boton('exportar').disabled;
      }
    });
    boton('exportar').addEventListener('click', () => {
      if (!consultaVigente()) return;
      const {anio:ejercicio, mesDesde:desde, mesHasta:hasta} = periodoConsultado;
      const url = URL.createObjectURL(new Blob([csv(datos,ejercicio,proveedor.value,desde,hasta)],{type:'text/csv;charset=utf-8'}));
      const link = document.createElement('a');
      link.href = url; link.download = nombreArchivo()+'.csv'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    return abrir;
  }

  global.CreditekRetencionesAnuales = Object.freeze({cargar, proveedoresDelGrupo, resumir, reteXml, tablas, csv, iniciar});
})(globalThis);
