(function(root){
  'use strict';
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const business={retail:'Retail',b2b:'B2B',aliados:'Aliados',tercerizacion:'Aliados'};
  const approved=row=>row.status==='aprobado'&&!!row.approved_by&&!!row.approved_at&&!row.paid_at&&!row.support_path;
  const storeFunded=row=>row.entry_type==='retiro_utilidad'&&row.business_unit==='retail';
  function account(value){const parts=String(value||'').split(' · ').map(s=>s.trim());return {bank:parts.length===3?parts[0]:'',account_type:parts.length===3?parts[1]:'',account_number:parts.length===3&&/^\d{6,20}$/.test(parts[2])?parts[2]:''};}
  const supplierApproved=row=>row.estado==='autorizado'&&!!row.autorizado_por&&!!row.autorizado_at&&!row.pagado_at&&!row.pagado_por&&!row.soporte_path;
  function dispatchAmendment(dispatch){
    const items=dispatch?.payment_dispatch_items||[];
    const added=items.filter(i=>i.snapshot?.dispatch_addition?.added_at);
    return {addedRefs:new Set(added.map(i=>i.report_ref)),addedCount:added.length,
      originalCount:items.length-added.length,
      addedTotal:added.reduce((n,i)=>n+Number(i.snapshot.valor||0),0),
      updatedAt:added.map(i=>i.snapshot.dispatch_addition.added_at).sort((a,b)=>Date.parse(b)-Date.parse(a))[0]||null};
  }
  function currentDispatch(dispatches,now=new Date()){
    const day=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
    const matches=dispatches.filter(d=>!d.legacy&&d.created_at&&day(d.created_at)===day(now));
    return matches.length===1?matches[0]:null;
  }
  function orderPaymentReportRows(rows,businessName=()=>null){
    const collator=new Intl.Collator('es',{sensitivity:'base',numeric:true});
    return rows.map((payment,index)=>{
      const holder=String(payment.bank_snapshot?.holder||payment.beneficiary_name||'').trim();
      const business=payment.liquidation_id?String(businessName(payment)||payment.report_business||'').trim():'';
      const label=business&&business.toLocaleLowerCase('es-CO')!=='no aplica'
        ?business:String(payment.beneficiary_name||holder||payment.concept||'').trim();
      return {payment,index,label,holder,account:String(payment.bank_snapshot?.account_number||'').trim()};
    }).sort((a,b)=>collator.compare(a.label,b.label)||collator.compare(a.holder,b.holder)
      ||collator.compare(a.account,b.account)||a.index-b.index).map(item=>item.payment);
  }
  function supplierRows(rows){return rows.filter(supplierApproved).map(row=>({
    id:row.id,report_ref:`BP-${row.id}`,report_kind:'Abono a proveedor',report_business:'B2B',report_platform:'',
    report_date:new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(row.autorizado_at)),
    beneficiary_name:row.proveedores?.nombre||'',beneficiary_identification:row.proveedores?.nit||'',
    bank_snapshot:{},destination_instructions:row.concepto||'',valor:row.monto,concept:'Abono a proveedor desde Banco Creditek',
  }));}
  function supplierCards(rows,money,issued=new Set()){return supplierRows(rows).map(row=>`<article class="preparation-card"><h3>${esc(row.beneficiary_name)}</h3><p><strong>${esc(money(row.valor))}</strong> · Autorizado · pendiente de giro</p><p style="white-space:pre-wrap">${esc(row.destination_instructions)}</p><p>${issued.has(row.report_ref)?'Ya incluido en una orden. Consulta la misma orden; no vuelvas a girarlo.':'Disponible en Generar orden de pagos.'}</p><a class="btn secondary" href="?vista=pagos-proveedores#supplierPaymentsWorkspace">Registrar soporte del giro realizado</a></article>`).join('');}
  function reportRows(payments,entries,movements,ready,issued=new Set(),supplierPayments=[]){
    const result=payments.filter(p=>p.estado==='programado'&&ready(p).ready).map(p=>({...p,report_ref:`PO-${p.id}`,report_kind:'Liquidación',report_platform:p.platform_snapshot||p.liquidations?.plataforma||''}));
    for(const row of entries.filter(row=>approved(row)&&!storeFunded(row))) result.push({
      id:row.id,report_ref:`FIN-${row.id}`,report_kind:row.category==='nomina'?'Nómina':row.entry_type==='retiro_utilidad'?'Retiro':'Gasto',
      report_business:business[row.business_unit]||row.business_unit,report_date:row.due_date,report_platform:'',
      beneficiary_name:row.beneficiary,beneficiary_identification:row.beneficiary_document,bank_snapshot:account(row.destination_account),valor:row.amount,concept:row.concept,
    });
    for(const row of movements.filter(r=>r.direction==='debit'&&r.status==='programado'&&r.authorized_by&&!r.support_path)) result.push({
      id:row.id,report_ref:`TM-${row.id}`,report_kind:'Gasto de Tesorería',report_business:business[row.unit]||row.unit,report_date:row.movement_date,report_platform:row.aliados_gastos_operativos?.plataforma||'',
      beneficiary_name:row.beneficiary,beneficiary_identification:row.beneficiary_document,bank_snapshot:account(row.destination_account),valor:row.amount,concept:row.concept,
    });
    result.push(...supplierRows(supplierPayments));
    const seen=new Set();return result.filter(row=>{if(issued.has(row.report_ref)||seen.has(row.report_ref))return false;seen.add(row.report_ref);return true;});
  }
  function cards(entries,money){return entries.filter(approved).map(row=>`<article class="preparation-card"><h3>${esc(row.concept)}</h3><p>${esc(business[row.business_unit]||row.business_unit)} · ${esc(row.due_date)} · ${esc(row.category==='nomina'?'Nómina':'Gasto / retiro')}</p><p><strong>${esc(row.beneficiary)}</strong> · ${esc(row.beneficiary_document)}</p><p>Cuenta destino: ${esc(row.destination_account||'No informada')}</p><p>Valor: <strong>${esc(money(row.amount))}</strong></p><p class="approval-ok">Autorizado · pendiente de pago y soporte. No requiere otra aprobación.</p><div class="actions">${row.entry_type==='retiro_utilidad'&&row.business_unit==='retail'?'<a class="btn primary" href="cuenta-corriente.html#retail">Validar soportes de tiendas</a>':`<button class="btn primary" data-financial-support="${esc(row.id)}">Adjuntar soporte y registrar pago</button>`}</div></article>`).join('');}
  function createRecorder(sb){
    const busy=new Set(),attempts=new Map();
    const read=async id=>{const r=await sb.from('financial_entries').select('*').eq('id',id).single();if(r.error)throw r.error;return r.data;};
    async function record(id,file,fromBank,paymentDate){
      if(busy.has(id))throw new Error('El soporte ya se está procesando.');
      busy.add(id);
      try{
        const row=await read(id),previous=attempts.get(id);
        if(storeFunded(row))throw new Error('Este retiro se paga desde las tiendas. Valida sus instrucciones; no registres otro giro central.');
        if(!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate||'')||Number.isNaN(Date.parse(paymentDate+'T12:00:00Z'))||new Date(paymentDate+'T12:00:00Z').toISOString().slice(0,10)!==paymentDate||paymentDate>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()))throw new Error('Indica la fecha real del giro, sin fechas futuras.');
        if(previous&&previous.paymentDate!==paymentDate)throw new Error('Conserva la fecha del intento; actualiza antes de cambiarla.');
        if(typeof fromBank!=='boolean')throw new Error('Indica si el pago salió de Banco Creditek.');
        if(previous&&previous.fromBank!==fromBank)throw new Error('Conserva el origen de fondos en este intento; actualiza antes de cambiarlo.');
        if(row.status==='pagado'&&previous&&row.support_path===previous.path&&row.pagado_desde_banco_creditek===fromBank)return row;
        if(!approved(row))throw new Error('El gasto ya fue pagado o no está aprobado. Actualiza Tesorería.');
        const mime={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png'};
        if(!file||!mime[file.type]||!file.size||file.size>10*1024*1024)throw new Error('Selecciona un PDF, JPG o PNG de hasta 10 MB.');
        // Keep an uncertain attempt's support. Never delete evidence after a lost RPC response.
        let path=previous?.path;
        if(!path){path=`finanzas/${root.crypto.randomUUID()}.${mime[file.type]}`;const upload=await sb.storage.from('soportes').upload(path,file,{contentType:file.type,upsert:false});if(upload.error)throw upload.error;attempts.set(id,{path,fromBank,paymentDate});}
        const result=await sb.rpc('finanzas_registrar_pago_real',{p_id:id,p_support_path:path,p_desde_banco_creditek:fromBank,p_fecha_pago:paymentDate});
        if(!result.error&&result.data?.status==='pagado'&&result.data?.support_path===path&&result.data?.pagado_desde_banco_creditek===fromBank)return result.data;
        const confirmed=await read(id);
        if(confirmed.status==='pagado'&&confirmed.support_path===path&&confirmed.pagado_desde_banco_creditek===fromBank)return confirmed;
        throw result.error||new Error('No se confirmó el pago. Conservamos el soporte; actualiza antes de reintentar.');
      }catch(error){
        // A network exception may happen after the server committed the payment.
        if(attempts.has(id)&&attempts.get(id).paymentDate===paymentDate&&attempts.get(id).fromBank===fromBank){try{const confirmed=await read(id),attempt=attempts.get(id);if(confirmed.status==='pagado'&&confirmed.support_path===attempt.path&&confirmed.pagado_desde_banco_creditek===attempt.fromBank)return confirmed;}catch{}}
        throw error;
      }finally{busy.delete(id);}
    }
    return {record};
  }
  const api={approved,account,reportRows,orderPaymentReportRows,cards,createRecorder,supplierApproved,supplierRows,supplierCards,dispatchAmendment,currentDispatch};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.CreditekPagosUnificados=api;
})(typeof window==='undefined'?globalThis:window);
