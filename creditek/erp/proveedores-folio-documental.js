(function (global) {
  'use strict';
  const TABLA = 'proveedor_folios_documentales';
  const BUCKET = 'proveedores-soportes-privados';
  const COLUMNAS = 'id,proveedor_id,folio,cufe,fecha_emision,total,retefuente_documental,retefuente_calculada,fuente,pdf_path,pdf_sha256,archivo_historico_id';
  const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  const claveFolio = folio => folio.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  function nit(valor) {
    const texto = String(valor || '').trim();
    return /^[\d.\s]+(?:\s*-\s*\d)?$/.test(texto) ? texto.split('-')[0].replace(/\D/g, '') : '';
  }

  function importe(valor) {
    if (!/^\d{1,14}(?:\.\d{1,2})?$/.test(String(valor))) throw new Error('Escribe los importes en pesos con hasta dos decimales.');
    const numero = Number(valor);
    if (!Number.isSafeInteger(Math.round(numero * 100))) throw new Error('El importe excede la precisión admitida.');
    return numero;
  }

  function validar(proveedor, datos) {
    if (!UUID.test(proveedor?.id) || !nit(proveedor.nit) || nit(datos.emisor) !== nit(proveedor.nit) || nit(datos.receptor) !== '901259859')
      throw new Error('Verifica el NIT del proveedor seleccionado y el de Creditek en el documento.');
    const folio = String(datos.folio || '').trim(), cufe = String(datos.cufe || '').trim().toLowerCase();
    const fuente = String(datos.fuente || '').trim(), fecha = String(datos.fecha || '');
    const fechaUTC = new Date(fecha + 'T00:00:00Z');
    const hoy = new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Bogota'}).format(new Date());
    if (!claveFolio(folio) || folio.length > 80 || !/^[a-f0-9]{96}$/.test(cufe)) throw new Error('Verifica el folio y los 96 caracteres hexadecimales del CUFE.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !Number.isFinite(fechaUTC.getTime()) || fechaUTC.toISOString().slice(0,10) !== fecha || fecha > hoy)
      throw new Error('Verifica la fecha de emisión.');
    const total = importe(datos.total), valor = importe(datos.retencion);
    if (!(total > 0) || valor > total) throw new Error('La retención debe estar entre cero y el total de la factura.');
    if (!fuente || fuente.length > 500 || datos.verificada !== true) throw new Error('Indica la fuente y confirma que verificaste los datos.');
    if (!['calculo','pdf'].includes(datos.modo) || (datos.modo === 'pdf') !== Boolean(datos.archivo))
      throw new Error('Adjunta el PDF para registrar una retención documental o selecciona cálculo sin original.');
    return {p_proveedor_id:proveedor.id, p_folio:folio, p_cufe:cufe, p_fecha_emision:fecha, p_total:total,
      p_retefuente_documental:datos.modo === 'pdf' ? valor : null, p_retefuente_calculada:datos.modo === 'calculo' ? valor : null,
      p_fuente:fuente, p_pdf_sha256:null, p_archivo_historico_id:null};
  }

  async function huellaPDF(blob) {
    if (!blob || !blob.size || blob.size > 20e6 || !/^%PDF-\d\.\d/.test(await blob.slice(0,8).text()) ||
        !(await blob.slice(-1024).text()).includes('%%EOF')) throw new Error('Selecciona un PDF original válido de hasta 20 MB.');
    const bytes = await global.crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,'0')).join('');
  }

  function resultado({data,error}) {
    if (error) throw new Error(error.message);
    return data;
  }

  function verificarIdentidad(fila, p) {
    if (fila && (fila.proveedor_id !== p.p_proveedor_id || fila.cufe !== p.p_cufe || claveFolio(fila.folio) !== claveFolio(p.p_folio)
      || fila.fecha_emision !== p.p_fecha_emision || Number(fila.total) !== p.p_total))
      throw new Error('El CUFE o folio ya existe con otros datos. Revisa el archivo del proveedor.');
  }

  async function registrar(sb, proveedor, datos, sigueActivo) {
    const comprobarSeleccion = () => { if (!sigueActivo()) throw new Error('Vuelve a seleccionar el proveedor.'); };
    comprobarSeleccion();
    const p = validar(proveedor, datos);
    if (datos.archivo) p.p_pdf_sha256 = await huellaPDF(datos.archivo);
    const filtro = 'cufe.eq.' + p.p_cufe + ',and(proveedor_id.eq.' + proveedor.id + ',folio_clave.eq.' + claveFolio(p.p_folio) + ')';
    const [actual, historico] = await Promise.all([
      sb.from(TABLA).select(COLUMNAS).or(filtro).maybeSingle(),
      sb.from('facturas_recibidas_documentales').select('id,proveedor_id,cufe,folio,fecha_emision,total,pdf_path').or(filtro).maybeSingle()
    ]);
    const previo = resultado(actual), anterior = resultado(historico);
    verificarIdentidad(previo, p);
    verificarIdentidad(anterior, p);
    if (previo?.pdf_sha256 && previo.pdf_sha256 !== p.p_pdf_sha256) throw new Error('Ya existe un PDF verificado para el folio. Conserva el original registrado.');
    comprobarSeleccion();
    let path = null;
    if (datos.archivo) {
      const storage = sb.storage.from(BUCKET);
      // Si ya hay un PDF histórico, cotejar sus bytes y enlazar el mismo original.
      p.p_archivo_historico_id = previo?.pdf_path ? previo.archivo_historico_id : anterior?.id ?? null;
      path = p.p_archivo_historico_id ? 'compras/evidencia/historico/' + p.p_archivo_historico_id + '.pdf'
        : 'compras/evidencia/complementario/' + proveedor.id + '/' + p.p_cufe + '/' + p.p_pdf_sha256 + '.pdf';
      if ((previo?.pdf_path && previo.pdf_path !== path) || (p.p_archivo_historico_id && anterior?.pdf_path !== path))
        throw new Error('La ruta del PDF archivado difiere de la del folio.');
      if (!previo?.pdf_path && !p.p_archivo_historico_id) {
        const {error} = await storage.upload(path, datos.archivo, {upsert:false, contentType:'application/pdf'});
        if (error && Number(error.statusCode ?? error.status) !== 409 && error.code !== 'Duplicate')
          throw new Error('No se pudo subir el PDF: ' + error.message);
      }
      const copia = resultado(await storage.download(path));
      if (await huellaPDF(copia) !== p.p_pdf_sha256) throw new Error('El PDF del archivo no coincide con el original seleccionado.');
    }
    comprobarSeleccion();
    const id = resultado(await sb.rpc('registrar_folio_documental_proveedor', p));
    if (!UUID.test(id)) throw new Error('El servidor no confirmó el folio. Puedes reintentar.');
    const fila = resultado(await sb.from(TABLA).select(COLUMNAS).eq('proveedor_id', proveedor.id).eq('id', id).single());
    verificarIdentidad(fila, p);
    const coincide = (a,b) => (a === null || b === null) ? a === b : Number(a) === b;
    if (!fila || fila.fuente !== p.p_fuente || fila.archivo_historico_id !== p.p_archivo_historico_id ||
        fila.pdf_path !== path || fila.pdf_sha256 !== p.p_pdf_sha256 ||
        !coincide(fila.retefuente_documental, p.p_retefuente_documental) || !coincide(fila.retefuente_calculada, p.p_retefuente_calculada))
      throw new Error('No se pudo confirmar la evidencia y los importes guardados. Consulta el archivo antes de reintentar.');
    return fila;
  }

  function conectar({panel, sb, proveedorActual, esCentral, leerTodas, abrirSoporte, money}) {
    const form = panel.querySelector('form'), campos = form.elements;
    const boton = form.querySelector('[type=submit]'), estado = panel.querySelector('[data-estado]'), lista = panel.querySelector('[data-lista]');
    let seleccionado = null, revision = 0, ocupado = false, consulta = 0;
    function mostrarModo() {
      const conPdf = campos.modo.value === 'pdf';
      panel.querySelector('[data-archivo]').hidden = !conPdf;
      campos.archivo.disabled = !conPdf;
      campos.archivo.required = conPdf;
      if (!conPdf) campos.archivo.value = '';
      campos.verificada.checked = false;
      panel.querySelector('[data-tipo-importe]').textContent = conPdf ? 'ReteFuente en el PDF (COP)' : 'ReteFuente calculada sin original (COP)';
    }
    async function listar() {
      const turno = ++consulta, id = seleccionado;
      if (!panel.open || !esCentral() || !id) return;
      try {
        const filas = await leerTodas(() => sb.from(TABLA).select(COLUMNAS).eq('proveedor_id', id).order('fecha_emision',{ascending:false}).order('id'));
        if (turno !== consulta || id !== proveedorActual()?.id) return;
        lista.replaceChildren();
        for (const fila of filas) {
          const item = document.createElement('li');
          item.textContent = fila.folio + ' · ' + fila.fecha_emision + ' · ' + (fila.retefuente_documental != null
            ? 'ReteFuente documental ' + money(fila.retefuente_documental) : 'ReteFuente calculada sin original ' + money(fila.retefuente_calculada)) + ' ';
          if (fila.pdf_path) {
            const ver = document.createElement('button'); ver.type = 'button'; ver.className = 'underline'; ver.textContent = 'Ver PDF';
            ver.addEventListener('click', () => { if (esCentral() && id === proveedorActual()?.id) void abrirSoporte(fila.pdf_path); });
            item.append(ver);
          }
          lista.append(item);
        }
      } catch (error) {
        if (turno === consulta && id === proveedorActual()?.id) estado.textContent = 'No se pudo consultar el archivo: ' + error.message;
      }
    }
    panel.addEventListener('toggle', listar);
    campos.modo.addEventListener('change', mostrarModo);
    form.addEventListener('input', event => { if (event.target !== campos.verificada) campos.verificada.checked = false; });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const turno = revision, proveedor = proveedorActual();
      const vigente = () => esCentral() && revision === turno && proveedor?.id === seleccionado && proveedorActual()?.id === seleccionado;
      if (!proveedor || !vigente() || ocupado) return;
      ocupado = boton.disabled = true;
      const datos = Object.fromEntries(new FormData(form));
      datos.verificada = campos.verificada.checked;
      datos.archivo = campos.archivo.disabled ? null : campos.archivo.files[0];
      estado.textContent = 'Verificando el folio…';
      try {
        const fila = await registrar(sb, proveedor, datos, vigente);
        if (!vigente()) return;
        form.reset(); mostrarModo();
        estado.textContent = fila.folio + (fila.pdf_path ? ' · PDF verificado y archivado.' : ' · Cálculo guardado, pendiente de soporte original.');
        await listar();
      } catch (error) {
        if (vigente()) estado.textContent = error.message;
      } finally {
        if (vigente()) ocupado = boton.disabled = false;
      }
    });
    return {seleccionar(id) {
      if (seleccionado !== id) {
        seleccionado = id; revision++; consulta++; ocupado = false;
        form.reset(); mostrarModo(); estado.textContent = ''; lista.replaceChildren();
      }
      boton.disabled = ocupado || !esCentral() || id !== proveedorActual()?.id;
      if (!boton.disabled) void listar();
    }};
  }
  global.CreditekFolioDocumental = Object.freeze({registrar, conectar});
})(typeof window === 'undefined' ? globalThis : window);
