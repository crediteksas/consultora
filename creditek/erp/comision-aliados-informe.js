(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.KoraComisionAliados=api;})(typeof globalThis==='undefined'?window:globalThis,function(){
'use strict';
const value=x=>x===null||x===undefined||x===''?null:Number(x);
const pesos=x=>{const n=value(x);if(n===null||!Number.isFinite(n))return null;return Math.sign(n)*Math.round(Math.abs(n));};
const sum=values=>values.some(x=>pesos(x)===null)?null:values.reduce((n,x)=>n+pesos(x),0);
const date=x=>!x?'':/^\d{4}-\d{2}-\d{2}$/.test(x)?x:new Date(x).toLocaleDateString('en-CA',{timeZone:'America/Bogota'});
const active=x=>x.estado==='activo';
const state=x=>String(x||'').trim().toLowerCase();
const cancelled=x=>['anulado','anulada','rechazado','rechazada','cancelado','cancelada'].includes(state(x));
const cents=x=>{const n=value(x);return n!==null&&Number.isFinite(n)&&Number.isSafeInteger(Math.round(n*100))?Math.round(n*100):null;};
const paid=x=>['pagado','conciliado'].includes(state(x.estado))&&!!x.fecha_pagada&&!x.historico_inicial;
const uniq=(rows,label)=>{const seen=new Set();for(const r of rows){if(!r.id||seen.has(r.id))throw Error('Datos duplicados o sin identificación en '+label);seen.add(r.id);}return rows;};
function build(raw,from,to){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)throw Error('Revisa el período');
 const liquidations=uniq(raw.liquidations||[],'liquidaciones'), operations=uniq(raw.liquidation_operations||[],'operaciones'), orders=uniq(raw.payment_orders||[],'pagos'), items=uniq(raw.payment_items||[],'conceptos de pago'), expected=uniq(raw.cobros_expected||[],'cobros'), deposits=new Map(uniq(raw.cobros_deposits||[],'abonos').map(d=>[d.id,d])), allocations=uniq(raw.cobros_allocations||[],'aplicaciones'), reversions=uniq(raw.aliados_reversiones||[],'reversiones');
 const account=v=>String(v||'').replace(/[^0-9]/g,'');
 const internal=new Set((raw.banco_creditek_cuentas||[]).map(a=>account(a.numero_cuenta)).filter(Boolean));
 const isInternal=p=>internal.has(account(p.bank_snapshot?.account_number));
 const results=[], receipts=[], payments=[], warnings=[];
 for(const l of liquidations){
  if(!l.fecha_corte||l.fecha_corte<from||l.fecha_corte>to||!l.approved_at||['anulada','rechazada','cancelada'].includes(l.estado))continue;
  const ops=operations.filter(o=>o.liquidation_id===l.id&&o.reconocida&&o.tipo_establecimiento==='aliado');
  if(!ops.length){if(Number(l.operaciones_aliados)>0)warnings.push({'Liquidación':l.id,Plataforma:l.plataforma,Corte:l.fecha_corte,Observación:'Faltan operaciones de aliados: no se calculó la utilidad'});continue;}
  const es=expected.filter(e=>e.liquidation_id===l.id&&active(e)&&e.fuente_tipo!=='estimacion_venta');
  const applications=allocations.filter(a=>active(a)&&es.some(e=>e.id===a.expected_id)&&active(deposits.get(a.deposit_id)||{}));
  const candidates=orders.filter(p=>p.liquidation_id===l.id&&state(p.payment_kind)==='aliado'&&!cancelled(p.estado));
  const classified=p=>{const lines=items.filter(i=>i.payment_order_id===p.id);return lines.length>0&&lines.every(i=>i.concepto==='pago_aliado'&&ops.some(o=>o.id===i.operation_id)&&cents(i.valor)!==null&&cents(i.valor)>=0)&&cents(p.valor)!==null&&cents(p.valor)>0&&lines.reduce((n,i)=>n+cents(i.valor),0)===cents(p.valor);};
  const linkedOrders=candidates.filter(classified), unclassified=candidates.filter(p=>!classified(p));
  const hasReversion=reversions.some(r=>r.liquidation_id===l.id||ops.some(o=>o.id===r.original_operation_id));
  const utility=hasReversion||ops.some(o=>!o.ejecutivo_id)?null:sum(ops.map(o=>o.utilidad_creditek));
  const gaps=[];
  if(linkedOrders.some(isInternal))gaps.push('Traslados internos excluidos del total girado');
  if(!es.length)gaps.push('Sin cobro vinculado');
  if(!linkedOrders.length)gaps.push('Sin órdenes de aliado vinculadas');
  if(orders.some(p=>p.liquidation_id===l.id&&!p.payment_kind))gaps.push('Orden sin clasificación: revisar beneficiario');
  if(unclassified.length)gaps.push('Orden con conceptos mezclados o ajustes: revisar antes de atribuir el giro');
  if(utility===null)gaps.push('Utilidad sin calcular');
  if(ops.some(o=>!o.ejecutivo_id))gaps.push('Utilidad provisional: falta ejecutivo');
  if(hasReversion)gaps.push('Anulación o reversión: revisar ajuste');
  if(linkedOrders.some(o=>['pagado','conciliado'].includes(state(o.estado))&&!paid(o)))gaps.push('Pago histórico o sin fecha real: revisar');
  const recibidos=es.length?sum(applications.map(a=>a.importe)):null;
  const giro=sum(linkedOrders.filter(p=>paid(p)&&!isInternal(p)).map(p=>p.valor));
  results.push({'Liquidación':l.id,Plataforma:l.plataforma,Corte:l.fecha_corte,'Fecha de aprobación':date(l.approved_at),'Operaciones de aliados':ops.length,'Cobro esperado del corte completo':es.length?sum(es.map(e=>e.importe)):null,'Recibido aplicado al corte completo':recibidos,'Giros a aliados registrados':unclassified.length||!linkedOrders.length?null:giro,'Pagos a aliados pendientes':unclassified.length||!linkedOrders.length?null:sum(linkedOrders.filter(p=>!isInternal(p)&&!['pagado','conciliado'].includes(state(p.estado))).map(p=>p.valor)),'Utilidad de Creditek en aliados':utility,Estado:gaps.length?gaps.join(' · '):'Datos vinculados; revisar soportes'});
  for(const a of applications){const d=deposits.get(a.deposit_id);receipts.push({'Liquidación':l.id,Plataforma:l.plataforma,Corte:l.fecha_corte,'Fecha de abono':d.fecha||'Sin fecha','Valor aplicado al corte':pesos(a.importe),'Referencia':d.referencia||'Sin referencia',Soporte:d.soporte||'Sin soporte','ID aplicación':a.id,'ID abono':d.id});}
  for(const p of linkedOrders)payments.push({'Liquidación':l.id,Plataforma:l.plataforma,Corte:l.fecha_corte,Beneficiario:p.bank_snapshot?.holder||'Sin identificar',Estado:p.estado,'Fecha de giro':p.fecha_pagada||'Sin fecha',Valor:pesos(p.valor),Soporte:p.soporte_path||'Sin soporte','ID pago':p.id,Evidencia:isInternal(p)?'Traslado interno: no sumado':paid(p)?'Pago registrado':'Pendiente o por validar'});
  for(const p of unclassified)payments.push({'Liquidación':l.id,Plataforma:l.plataforma,Corte:l.fecha_corte,Beneficiario:p.bank_snapshot?.holder||'Sin identificar',Estado:p.estado,'Fecha de giro':p.fecha_pagada||'Sin fecha',Valor:pesos(p.valor),Soporte:p.soporte_path||'Sin soporte','ID pago':p.id,Evidencia:'Orden mixta o ajustada: no sumada; revisar'});
  for(const note of gaps)warnings.push({'Liquidación':l.id,Plataforma:l.plataforma,Corte:l.fecha_corte,Observación:note});
 }
 const unlinkedExpected=expected.filter(e=>active(e)&&!e.liquidation_id&&e.corte>=from&&e.corte<=to);
 if(unlinkedExpected.length)warnings.push({'Liquidación':'Sin vincular',Observación:`${unlinkedExpected.length} cobros esperados del período no tienen liquidación vinculada; no se incluyeron en los cortes.`});
 for(const d of deposits.values()){
  if(!active(d)||!d.fecha||d.fecha<from||d.fecha>to)continue;
  const used=sum(allocations.filter(a=>active(a)&&a.deposit_id===d.id&&expected.some(e=>e.id===a.expected_id&&active(e))).map(a=>a.importe));
  const total=pesos(d.importe);
  if(total===null||used===null||used>total)warnings.push({'Liquidación':'Abono por conciliar',Plataforma:d.plataforma,Corte:d.fecha,Observación:'El abono tiene importes incompletos o aplicaciones mayores que el valor; revisar.'});
  else if(total>used)warnings.push({'Liquidación':'Abono por conciliar',Plataforma:d.plataforma,Corte:d.fecha,'Valor sin aplicar':total-used,Observación:'El saldo de este abono no está asignado a un corte y no se incluyó como cobro aplicado.','ID abono':d.id});
 }
 const sourceKeys=new Set(operations.map(o=>`${String(o.plataforma||'').toLowerCase()}|${String(o.external_id||'').trim().toLowerCase()}`));
 const historic=(raw.creditos_historicos_plataforma||[]).filter(h=>h.fecha_credito>=from&&h.fecha_credito<=to&&h.tipo_establecimiento!=='propia'&&!['anulado','cancelado','consulta'].includes(h.estado)&&!sourceKeys.has(`${String(h.plataforma||'').toLowerCase()}|${String(h.codigo_credito||'').trim().toLowerCase()}`));
 if(historic.length)warnings.push({'Liquidación':'Histórico por validar',Observación:`${historic.length} créditos históricos no vinculados a operaciones; no se incluyeron ni se asumió que fueron pagados.`});
 if(results.length){const keys=['Cobro esperado del corte completo','Recibido aplicado al corte completo','Giros a aliados registrados','Pagos a aliados pendientes','Utilidad de Creditek en aliados'];results.push({'Liquidación':'TOTAL CORTES VINCULADOS','Operaciones de aliados':results.reduce((n,r)=>n+r['Operaciones de aliados'],0),...Object.fromEntries(keys.map(k=>[k,sum(results.map(r=>r[k]))])),Estado:'Total de cortes vinculados, no total fiscal completo. Revisa pendientes e históricos.'});}
 return {results,receipts,payments,warnings,notes:[{Concepto:'Período',Detalle:`Cortes de liquidaciones entre ${from} y ${to}; los cobros y pagos pueden tener fechas fuera de ese período.`},{Concepto:'Ingresos',Detalle:'Los cobros se muestran por corte completo y pueden incluir Retail y Aliados. No se atribuye el abono íntegro a Aliados ni se vuelve a sumar por operación.'},{Concepto:'Utilidad',Detalle:'Utilidad de Creditek guardada en las operaciones de Aliados; es un cálculo de liquidación, no confirma efectivo ni determina por sí sola la base fiscal. Las anulaciones y datos provisionales requieren revisión.'},{Concepto:'Pagos',Detalle:'Pagos a aliados con fecha real; los pendientes e históricos sin fecha se muestran por separado. Bonos de ejecutivos no son giros a aliados.'},{Concepto:'Control',Detalle:'Consulta de KORA para revisión contable; no modifica saldos ni sustituye la conciliación bancaria.'}]};
}
return {build,pesos};
});
