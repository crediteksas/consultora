(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PayjoyReview = api;
})(typeof globalThis === 'object' ? globalThis : this, function() {
  'use strict';
  const anchors = new Map([
    [0,'DEVICE_TAG'], [1,'FINANCEORDERID'], [4,'DIA DE LA VENTA'], [5,'TIENDA'],
    [6,'FECHA DE VENC 1ERA CTA PAGO'], [7,'FECHA DE VENC 2DA CTA PAGO'],
    [8,'FECHA DE VENC 3ERA CTA PAGO'], [9,'FECHA DE VENC 4TA CTA PAGO'],
    [11,'DIA DEL PAGO'], [12,'MEDIO DE PAGO'], [13,'CUOTA 14SENAL'],
    [18,'PAYMENTS_SCHEDULED'], [19,'MISSING_PAYMENTS']
  ]);
  function day(v) {
    let date;
    if (v instanceof Date && Number.isFinite(v.getTime())) date = v.toISOString().slice(0,10);
    else if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 2958465 && v !== 60)
      date = new Date(Date.UTC(1899,11,30) + (v < 60 ? v + 1 : v) * 86400000).toISOString().slice(0,10);
    else if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) date = v;
    else return null;
    const parsed = new Date(date + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === date ? date : null;
  }
  function money(v) {
    if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? v : null;
    if (typeof v !== 'string' || !/^\d+(?:\.0{1,2})?$/.test(v.trim())) return null;
    const n = Number(v.trim()); return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  function count(v) {
    if (typeof v === 'string' && /^\d+$/.test(v.trim())) v = Number(v.trim());
    return Number.isSafeInteger(v) && v >= 0 ? v : null;
  }
  function text(v) { return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''; }
  function key(v) { return text(v).toLowerCase(); }

  // Deliberately materialize only occupied cells, not the sheet's inflated !ref.
  function rowsFromWorksheet(sheet, xlsx) {
    if (!sheet || !xlsx || !xlsx.utils || typeof xlsx.utils.decode_cell !== 'function') throw Error('Hoja no válida.');
    const rows = new Map();
    for (const [address, cell] of Object.entries(sheet)) {
      if (address.startsWith('!') || !/^[A-Z]+[1-9][0-9]*$/.test(address) || !cell || cell.v == null) continue;
      const {r,c} = xlsx.utils.decode_cell(address);
      if (c >= 54) continue;
      if (r >= 100000) throw Error('El archivo contiene filas fuera del límite de revisión.');
      if (cell.t === 'e') throw Error(`Error de Excel en fila ${r+1}.`);
      if (!rows.has(r)) rows.set(r, Array(54).fill(null));
      rows.get(r)[c] = cell.v;
      if (rows.size > 10000) throw Error('Archivo demasiado grande para esta revisión.');
    }
    if (!rows.has(0)) throw Error('No se encontró la cabecera.');
    return [...rows.entries()].sort((a,b)=>a[0]-b[0]).map(([row, cells]) => ({ row:row+1, cells }));
  }
  function inspect(indexedRows, cutoff) {
    const cut = day(cutoff);
    if (!cut) throw Error('Indica una fecha de corte válida.');
    if (!Array.isArray(indexedRows) || indexedRows.length < 2 || indexedRows[0].row !== 1) throw Error('No se encontraron datos.');
    const header = indexedRows[0].cells;
    for (const [i,name] of anchors) if (text(header[i]) !== name) throw Error(`Formato no reconocido en columna ${i+1}.`);
    const seenDevice = new Set(), seenOrder = new Set(), items = [];
    let missingDate = 0, missingEqualsScheduled = 0;
    for (const entry of indexedRows.slice(1)) {
      const row=entry.cells;
      if (!Array.isArray(row)) throw Error(`Fila ${entry.row} inválida.`);
      if (row.every(v => v == null || v === '')) continue;
      const device=text(row[0]), financeOrder=text(row[1]);
      if (!device || !financeOrder) throw Error(`Faltan identificadores en fila ${entry.row}.`);
      if (seenDevice.has(key(device)) || seenOrder.has(key(financeOrder))) throw Error(`Identificador repetido en fila ${entry.row}.`);
      seenDevice.add(key(device)); seenOrder.add(key(financeOrder));
      const saleDate=day(row[4]), dueDates=[6,7,8,9].map(i=>day(row[i]));
      const installment=money(row[13]), scheduled=count(row[18]), missing=count(row[19]);
      const missingUnreported = row[19] == null || (typeof row[19] === 'string' && row[19].trim() === '');
      if (!saleDate || dueDates.some(x=>!x) || installment===null || scheduled===null || (missing===null && !missingUnreported)) throw Error(`Datos incompletos o inválidos en fila ${entry.row}.`);
      if (saleDate>cut || dueDates.some((v,i)=>v<saleDate || (i>0 && v<=dueDates[i-1])) || (missing!==null && missing>scheduled))
        throw Error(`Fechas o conteos inconsistentes en fila ${entry.row}.`);
      if (!row[11]) missingDate++;
      if (scheduled===missing) missingEqualsScheduled++;
      items.push({sourceRow:entry.row,device,financeOrder,origin:text(row[5]),saleDate,dueDates,installmentPesos:installment,
        reportedScheduled:scheduled,reportedMissing:missing,paymentState:'no_confirmado',arrearsState:'no_confirmada'});
    }
    if (!items.length) throw Error('No hay créditos.');
    const ambiguousColumns = header.filter(x=>text(x)==='LOCK_PRODUCT').length>1;
    return {cutoff:cut,cutoffSource:'ingresado_no_verificado',count:items.length,originCount:new Set(items.map(x=>x.origin).filter(Boolean)).size,
      missingPaymentDate:missingDate,missingEqualsScheduled,ambiguousColumns,items};
  }

  // Caller must supply independently authorized read-only observations. No link is written.
  function matchOperations(snapshot, operations) {
    if (!Array.isArray(operations)) throw Error('Lista de operaciones inválida.');
    const byKey=new Map();
    for (const op of operations) {
      if (!op || key(op.platform)!=='payjoy' || op.recognized!==true || op.approved!==true || op.frozen!==true || !text(op.id) || !text(op.externalId)) continue;
      const k=key(op.externalId); if (!byKey.has(k)) byKey.set(k,[]); byKey.get(k).push(op.id);
    }
    return snapshot.items.map(item=>{
      const ids=byKey.get(key(item.device)) || [];
      return {device:item.device,status:ids.length===1?'unica':ids.length?'ambigua':'sin_coincidencia',operationId:ids.length===1?ids[0]:null};
    });
  }
  function compare(oldCut,newCut) {
    if (!oldCut || !newCut || !day(oldCut.cutoff) || !day(newCut.cutoff) || oldCut.cutoff>=newCut.cutoff) throw Error('Selecciona dos cortes de fechas diferentes y en orden.');
    const old=new Map(oldCut.items.map(x=>[key(x.device),x]));
    const recent=new Map(newCut.items.map(x=>[key(x.device),x]));
    const results=[];
    for (const item of newCut.items) {
      const prior=old.get(key(item.device));
      if (!prior) { results.push({device:item.device,state:'nuevo'}); continue; }
      if (key(prior.financeOrder)!==key(item.financeOrder)) { results.push({device:item.device,state:'identidad_por_revisar'}); continue; }
      const changes=[];
      if (prior.reportedMissing!==item.reportedMissing) {
        changes.push(prior.reportedMissing===null || item.reportedMissing===null ? 'disponibilidad_del_conteo' : 'conteo_reportado');
      }
      if (prior.reportedScheduled!==item.reportedScheduled) changes.push('cuotas_programadas');
      if (prior.installmentPesos!==item.installmentPesos) changes.push('cuota');
      if (prior.dueDates.join('|')!==item.dueDates.join('|')) changes.push('vencimientos');
      if (changes.length) results.push({device:item.device,state:'datos_cambiados',changes});
    }
    for (const item of oldCut.items) if (!recent.has(key(item.device))) results.push({device:item.device,state:'ausente'});
    return {changes:results,interpretation:'Los cambios no confirman pagos ni mora.'};
  }
  return {day,money,rowsFromWorksheet,inspect,matchOperations,compare};
});
