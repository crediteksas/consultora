(function (global) {
  'use strict';

  // El vencimiento aún depende de confirmar desde qué fecha se cuenta el plazo.
  const COMISION = 0.05;
  const PLAZO_DIAS = 30;

  function centavos(valor) {
    if ((typeof valor !== 'number' && typeof valor !== 'string') ||
        (typeof valor === 'string' && !/^\d+(?:\.\d{1,2})?$/.test(valor.trim()))) {
      throw new Error('Ingresa un valor financiado positivo, con máximo dos decimales.');
    }
    const numero = Number(valor);
    const resultado = Math.round(numero * 100);
    if (!Number.isFinite(numero) || numero <= 0 || !Number.isSafeInteger(resultado) ||
        Math.abs(resultado - numero * 100) > 0.000001) {
      throw new Error('Ingresa un valor financiado positivo, con máximo dos decimales.');
    }
    return resultado;
  }

  function calcular(valorFinanciado) {
    const bruto = centavos(valorFinanciado);
    // 5% equivale a dividir entre 20; si hay medio centavo se redondea hacia arriba.
    const comision = Math.floor(bruto / 20) + (bruto % 20 >= 10 ? 1 : 0);
    return Object.freeze({
      valorFinanciado: bruto / 100,
      comision: comision / 100,
      netoEstimado: (bruto - comision) / 100,
      plazoDias: PLAZO_DIAS,
    });
  }

  function venta(total, aporte = 0) {
    if (!Number.isSafeInteger(total) || !Number.isSafeInteger(aporte) ||
        aporte < 0 || aporte >= total) throw new Error('El aporte debe ser menor que la venta y estar en pesos enteros.');
    return { total, aporte, ...calcular(total - aporte) };
  }

  function voucher(value) {
    const id = String(value ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9-]{0,59}$/.test(id)) throw new Error('Revisa el número de voucher.');
    return id;
  }

  // Contrato provisional para pruebas. No se interpretan separadores de miles.
  function leerCorte(texto) {
    const [cabecera, ...lineas] = texto.trim().split(/\r?\n/);
    const sep = cabecera.includes(';') ? ';' : ',';
    if (cabecera.toLowerCase().split(sep).map(s => s.trim()).join(',') !== 'voucher,financiado,neto' ||
        !lineas.length || lineas.length > 5000) throw new Error('Usa voucher,financiado,neto y de 1 a 5.000 filas.');
    return lineas.map((linea, i) => {
      const cols = linea.split(sep).map(s => s.trim());
      try {
        if (cols.length !== 3) throw new Error('Se requieren tres columnas.');
        return { voucher: voucher(cols[0]), financiado: centavos(cols[1])/100, neto: centavos(cols[2])/100 };
      } catch (e) { throw new Error('Fila ' + (i+2) + ' · ' + e.message); }
    });
  }

  function cruzar(ventas, filas) {
    const porId = new Map(ventas.map(v => [v.voucher, v]));
    const vistos = new Set(), repetidos = new Set();
    for (const f of filas) {
      if (vistos.has(f.voucher)) repetidos.add(f.voucher);
      vistos.add(f.voucher);
    }
    const resultado = filas.map(f => {
      const v = porId.get(f.voucher);
      const incidencia = repetidos.has(f.voucher) ? 'Voucher repetido' :
        !v ? 'Sin venta disponible' : v.lote ? 'Ya incluida en un lote' :
        Number(v.financiado) !== f.financiado ? 'Financiado distinto' :
        Number(v.neto) !== f.neto ? 'Neto distinto' : '';
      return { ...f, incidencia };
    });
    for (const v of ventas) {
      if (!v.lote && !vistos.has(v.voucher)) resultado.push({ voucher:v.voucher, incidencia:'Fuera del archivo' });
    }
    return resultado;
  }

  global.CreditekBrillaLiquidacion = Object.freeze({ COMISION, PLAZO_DIAS, calcular, venta, voucher, leerCorte, cruzar });
})(typeof window !== 'undefined' ? window : globalThis);
