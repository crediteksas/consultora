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
    return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Certificado de retención en la fuente · Creditek</title>
<style>
*{box-sizing:border-box}
body{margin:0;color:#0b1e3d;background:#eef2f6;font:15px/1.45 system-ui,sans-serif}
main{max-width:820px;margin:24px auto;padding:clamp(16px,5vw,48px);background:white}
header{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-bottom:28px}
.encabezado{flex:1;padding:20px 40px 20px 18px;border-radius:0 60px 60px 0;background:#f0f4f6}
header img{width:116px;max-width:22%;height:auto}
h1{margin:5px 0 8px;font-size:clamp(21px,4vw,30px);line-height:1.15}
h2{margin:20px 0 8px;font-size:17px}
p,dl,dd{margin:0}
.borrador{font-weight:700;color:#843d06;font-size:12px}
.datos div{display:grid;grid-template-columns:minmax(110px,33%) 1fr;padding:7px 0;gap:12px;border-bottom:1px solid #dbe3ed}
dt,.nota,.concepto{color:#415668}
dd,td:first-child,footer{overflow-wrap:anywhere}
.concepto,.nota{font-size:13px}
table{width:100%;margin:8px 0 10px;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
th,td{padding:8px 4px;text-align:left;border-bottom:1px solid #dbe3ed}
thead th{border-bottom:2px solid #00838b}
.numero{text-align:right}
.total{background:#edf4f6;font-weight:700}
.continuacion{display:none}
.validacion{margin-top:18px}
.firmas{display:flex;flex-wrap:wrap;gap:20px 40px;margin:18px 0 24px}
.firmas p{flex:1;min-width:140px}
.campo{display:block;height:26px;border-bottom:1px solid #738398}
footer{padding:9px 0;border-top:3px solid #00838b;font-size:13px}
footer strong{display:block}
button{margin-top:18px;padding:12px 16px;border:0;border-radius:8px;background:#0b1e3d;color:white;cursor:pointer}
@media screen and (max-width:520px){
  main{margin:0}header{gap:8px}.encabezado{padding:12px 20px 12px 10px}
  table{font-size:11px}th,td{padding:6px 2px}
}
@page{size:A4;margin:16mm}
@media print{
  body{background:white;font-size:10pt;print-color-adjust:exact;-webkit-print-color-adjust:exact}
  main{max-width:none;margin:0;padding:0}button{display:none}
  h1{font-size:22pt}h2{break-after:avoid}.concepto{break-after:avoid}
  .continuacion{display:table-row}.continuacion th{text-align:left;color:#415668;border:0;font-size:8pt;font-weight:500}
  thead{display:table-header-group}tr,.datos div,.validacion,footer{break-inside:avoid}
}
</style>
</head>
<body><main>
<header>
  <div class="encabezado">
    <p class="borrador">BORRADOR · Sin validez como certificado emitido</p>
    <h1>Certificado de retención en la fuente</h1>
    <p>Año gravable ${escape(anio)}</p>
  </div>
  <img src="${escape(logo)}" alt="Creditek">
</header>
<h2>Datos del beneficiario</h2>
<dl class="datos">
  <div><dt>Razón social</dt><dd>${escape(proveedor.nombre)}</dd></div>
  <div><dt>NIT</dt><dd>${escape(proveedor.nit)}</dd></div>
  <div><dt>Ciudad de consignación</dt><dd>${escape(ciudad)}</dd></div>
</dl>
<h2 id="detalle">Retenciones por factura</h2>
<p class="concepto">Retención en la fuente a proveedor · Pesos colombianos (COP)</p>
<table aria-labelledby="detalle">
  <thead>
    <tr class="continuacion"><th colspan="5">BORRADOR · ${escape(proveedor.nombre)} · Año gravable ${escape(anio)}</th></tr>
    <tr><th scope="col">Factura</th><th scope="col">Fecha de retención</th><th scope="col" class="numero">Base gravable</th><th scope="col" class="numero">Tarifa</th><th scope="col" class="numero">Valor retenido</th></tr>
  </thead>
  <tbody>
${resultado.filas.map(f => `    <tr><td>${escape(f.folio)}</td><td>${escape(f.fecha)}</td><td class="numero">${money(f.base)}</td><td class="numero">${cop.format(f.tarifa)} %</td><td class="numero">${money(f.valor)}</td></tr>`).join('\n')}
    <tr class="total"><th scope="row" colspan="2">Total</th><td class="numero">${money(resultado.base)}</td><td></td><td class="numero">${money(resultado.valor)}</td></tr>
  </tbody>
</table>
<div class="validacion">
  <p class="nota">Antes de emitir, Contabilidad debe confirmar el concepto, el monto del pago sujeto a retención y las cifras del detalle.</p>
  <div class="firmas">
    <p>Fecha de expedición<span class="campo"></span></p>
    <p>Firma del pagador o agente retenedor<span class="campo"></span></p>
  </div>
  <footer><strong>CREDITEK S.A.S. · NIT 901.259.859-0</strong>${escape(direccion)}</footer>
</div>
</main></body></html>`;
  }

  global.KoraCertificadoRetencion = Object.freeze({datos, documento});
})(window);
