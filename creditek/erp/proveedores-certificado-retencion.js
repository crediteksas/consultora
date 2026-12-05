(function (global) {
  'use strict';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
  const cop = new Intl.NumberFormat('es-CO', {minimumFractionDigits:2, maximumFractionDigits:2});
  const money = cents => '$ ' + cop.format(cents / 100);

  function datos(facturas, anio) {
    if (!/^\d{4}$/.test(String(anio))) throw new Error('Selecciona un año gravable válido.');
    const filas = facturas.flatMap(factura => (factura.retenciones_factura_proveedor || [])
      .filter(retencion => retencion.tipo === 'ReteFuente' && retencion.descontada_al_registrar === true && String(retencion.fecha).slice(0,4) === String(anio))
      .map(retencion => {
        const base = Math.round(Number(retencion.base) * 100);
        const valor = Math.round(Number(retencion.valor) * 100);
        const tarifa = Number(retencion.tarifa_porcentaje);
        if (!Number.isSafeInteger(base) || !Number.isSafeInteger(valor) || base <= 0 || valor <= 0 ||
            valor > base || !Number.isFinite(tarifa) || tarifa <= 0 || tarifa > 100) {
          throw new Error('Hay una retención con importes inválidos. Revisa el registro antes de generar el borrador.');
        }
        return {folio:factura.numero, fecha:retencion.fecha, base, valor, tarifa};
      })).sort((a,b) => a.fecha.localeCompare(b.fecha));
    if (!filas.length) throw new Error('Este proveedor no tiene ReteFuente descontada en el año seleccionado.');
    const totales = filas.reduce((suma, fila) => ({
      base:suma.base + fila.base, valor:suma.valor + fila.valor
    }), {base:0, valor:0});
    if (!Number.isSafeInteger(totales.base) || !Number.isSafeInteger(totales.valor)) {
      throw new Error('El total del certificado excede el importe admitido.');
    }
    return {filas, ...totales};
  }

  function documento({proveedor, anio, ciudad, direccion, facturas, logo}) {
    if (![proveedor?.nombre, proveedor?.nit, ciudad, direccion].every(valor => String(valor ?? '').trim())) {
      throw new Error('Completa el NIT del proveedor, la ciudad de consignación y la dirección de Creditek.');
    }
    const resultado = datos(facturas, anio);
    return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Certificado de retención en la fuente · Creditek</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#0b1e3d;background:#eef2f6;font:15px/1.5 system-ui,sans-serif}
main{max-width:800px;margin:24px auto;background:white;padding:clamp(20px,5vw,48px)}
header{border-bottom:3px solid #00c4cc;padding-bottom:16px}header img{width:128px;height:auto}
h1{font-size:clamp(23px,5vw,32px);line-height:1.15}h2{font-size:20px}p{margin:8px 0}
.badge{font-weight:700;color:#843d06}.total{background:#edf5fb;padding:16px;border-radius:12px;font-size:20px}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{border-bottom:1px solid #dbe3ed;padding:8px;text-align:left}td:nth-child(n+3){text-align:right}
.firma{margin-top:40px}button{border:0;border-radius:8px;padding:12px 16px;background:#0b1e3d;color:white;cursor:pointer}
@page{margin:16mm}@media print{body{background:white}main{max-width:none;margin:0;padding:0}button{display:none}.anexo{break-before:page}tr{break-inside:avoid}}
</style>
<main>
<header><img src="${escape(logo)}" alt="Creditek"><p><strong>CREDITEK S.A.S.</strong> · NIT 901259859</p><p>${escape(direccion)}</p></header>
<p class="badge">BORRADOR · Sin validez como certificado emitido</p>
<h1>Certificado de retención en la fuente</h1>
<p><strong>Año gravable</strong> ${escape(anio)} · <strong>Ciudad de consignación</strong> ${escape(ciudad)}</p>
<p><strong>Proveedor</strong> ${escape(proveedor.nombre)} · <strong>NIT</strong> ${escape(proveedor.nit)}</p>
<h2>Resumen de las retenciones registradas</h2>
<p>Concepto de retención: retención en la fuente a proveedor.</p>
<p>Base registrada: <strong>${money(resultado.base)} COP</strong></p>
<p class="total">Total retenido · <strong>${money(resultado.valor)} COP</strong></p>
<p>Antes de emitir, Contabilidad debe confirmar el concepto y monto del pago sujeto a retención y las cifras del anexo.</p>
<p class="firma">Fecha de expedición: ____________________</p>
<p>Firma del pagador o agente retenedor: ____________________</p>
<button type="button" onclick="window.print()">Imprimir / guardar PDF</button>
<section class="anexo">
<h2>Anexo · Retenciones por factura</h2>
<table><thead><tr><th>Factura</th><th>Fecha de retención</th><th>Base COP</th><th>Tarifa</th><th>Retenido COP</th></tr></thead><tbody>
${resultado.filas.map(f => `<tr><td>${escape(f.folio)}</td><td>${escape(f.fecha)}</td><td>${money(f.base)}</td><td>${cop.format(f.tarifa)} %</td><td>${money(f.valor)}</td></tr>`).join('')}
</tbody></table></section></main></html>`;
  }

  global.KoraCertificadoRetencion = Object.freeze({datos, documento});
})(window);
