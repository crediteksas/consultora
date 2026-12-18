(function (global) {
  'use strict';
  const B = global.CreditekBrillaLiquidacion;
  const el = id => document.getElementById(id);
  const money = n => '$ ' + Number(n).toLocaleString('es-CO', { maximumFractionDigits:2 });
  const tipos = { 'application/pdf':'pdf', 'image/jpeg':'jpg', 'image/png':'png' };

  const hoy = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Bogota'}).format(new Date());
  function aviso() {
    const entrega = el('brEntrega').value;
    const vigencia = el('brFecha').value;
    const mensajes = [];
    if (entrega && entrega < hoy()) mensajes.push('Entrega anterior. Quedará en revisión, sin mover caja ni inventario hasta su contabilización. Los cierres se conservan.');
    if (vigencia && entrega && entrega !== vigencia) mensajes.push('El voucher indica otra fecha. Verifica el soporte.');
    el('brAlerta').textContent = mensajes.join(' ');
    el('brAlerta').hidden = !mensajes.length;
  }
  document.addEventListener('change', e => {
    if (['brFecha','brEntrega'].includes(e.target.id)) aviso();
  });

  function limpiar() {
    mostrar(false);
    el('brAlerta').hidden = true;
    el('brEntrega').max = hoy();
    el('brEntrega').value = '';
    for (const id of ['brVoucher','brFecha','brArchivo','brCuotas']) el(id).value = '';
  }

  function mostrar(activo, total) {
    const aporte = Number(el('creditoInicial').value || 0);
    const medio = el('addiMedio').value;
    el('brVenta').hidden = !activo;
    document.querySelector('[for="addiMedio"]').textContent = activo ? 'Medio de pago del aporte' : '¿Cómo recibió la tienda la inicial?';
    document.querySelector('[for="addiReferencia"]').textContent = activo ? 'Referencia del aporte' : 'Referencia del pago de la inicial';
    if (!activo) {
      if (el('creditoValorEsperado').dataset.financiera === 'brilla') {
        el('creditoValorEsperado').value = '';
        el('creditoValorEsperado').readOnly = false;
        el('creditoInicialLabel').textContent = 'Cuota inicial';
        el('creditoValorEsperadoLabel').textContent = 'Valor esperado de la financiera';
        el('creditoPlazo').closest('.campo').style.display = '';
      }
      return;
    }
    el('creditoInicialLabel').textContent = 'Aporte del cliente · $0 si financia todo';
    el('creditoValorEsperadoLabel').textContent = 'Financiado por Brilla';
    el('creditoValorEsperado').readOnly = true;
    el('creditoValorEsperado').value = '';
    el('creditoPlazo').closest('.campo').style.display = 'none';
    el('addiLiquidacionVista').hidden = true;
    el('addiMedioGrupo').style.display = aporte > 0 ? '' : 'none';
    el('addiReferenciaGrupo').style.display = aporte > 0 && medio && medio !== 'efectivo' ? '' : 'none';
    try {
      const v = B.venta(total, aporte);
      el('creditoValorEsperado').value = String(v.valorFinanciado);
      el('brNeto').innerHTML = '<div>Venta completa<strong>' + money(total) +
        '</strong></div><div>Costo operativo · 5 %<strong>' + money(v.comision) +
        '</strong></div><div>Por cobrar a Brilla<strong>' + money(v.netoEstimado) + '</strong></div>';
    } catch (e) { el('brNeto').textContent = e.message; }
  }

  function leer(total, aporte) {
    B.venta(total, aporte);
    const medio = aporte ? el('addiMedio').value : null;
    const ref = aporte && medio !== 'efectivo' ? el('addiReferencia').value.trim() : null;
    if (aporte && (!medio || (medio !== 'efectivo' && !ref))) throw new Error('Completa el medio y la referencia del aporte.');
    const voucher = B.voucher(el('brVoucher').value);
    const vigencia = el('brFecha').value;
    const fecha_entrega = el('brEntrega').value;
    if (!fecha_entrega || fecha_entrega > hoy()) throw new Error('Indica la fecha real de entrega, hasta hoy.');
    const cuotas = Number(el('brCuotas').value);
    if (!vigencia || !Number.isInteger(cuotas) || cuotas < 1 || cuotas > 999) throw new Error('Completa fecha y cuotas del voucher.');
    const archivo = el('brArchivo').files[0];
    if (!archivo || !tipos[archivo.type] || !archivo.size || archivo.size > 10485760) throw new Error('Adjunta el voucher en PDF, JPG o PNG de hasta 10 MB.');
    return { archivo, campos:{ voucher, vigencia, fecha_entrega, plazo_meses:cuotas,
      medio_pago_complementario:medio, referencia_pago_complementario:ref } };
  }

  async function adjuntar(sb, solicitud, archivo) {
    const { data:{ session } } = await sb.auth.getSession();
    if (!session) throw new Error('Se venció la sesión. Ingresa a KORA para reintentar.');
    const bytes = await archivo.arrayBuffer();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
      b => b.toString(16).padStart(2,'0')).join('');
    const ruta = session.user.id + '/' + solicitud + '/' + hash + '.' + tipos[archivo.type];
    const { error } = await sb.storage.from('brilla-vouchers').upload(ruta, archivo, { upsert:false });
    // El servidor comprueba propiedad, ruta y existencia incluso en un reintento.
    if (error && String(error.statusCode) !== '409') throw new Error('No se pudo guardar el voucher. Vuelve a intentar.');
    return ruta;
  }

  async function verVoucher(sb, boton) {
    const destino = window.open('about:blank', '_blank');
    if (!destino) return alert('Permite abrir una pestaña para consultar el voucher.');
    destino.opener = null;
    boton.disabled = true;
    try {
      const {data,error} = await sb.storage.from('brilla-vouchers').createSignedUrl(boton.dataset.brSoporte, 60);
      if (error || !data?.signedUrl || new URL(data.signedUrl).protocol !== 'https:') throw new Error();
      destino.location.replace(data.signedUrl);
    } catch {
      destino.close();
      alert('No se pudo consultar el voucher. Revisa tu sesión y los permisos antes de aprobar.');
    } finally { boton.disabled = false; }
  }

  global.KoraBrillaVenta = { verVoucher, hoy, mostrar, limpiar, leer, adjuntar };
})(window);
