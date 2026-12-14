(function(root){
'use strict';
const rows=(d,k)=>d[k]||[], index=(d,k,key='id')=>new Map(rows(d,k).map(x=>[x[key],x]));
const cents=v=>{if(v===null||v===undefined||v==='')return null;const n=Number(v);if(!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100)))throw Error('Importe inválido');return Math.round(n*100)};
const amount=v=>{const n=cents(v);return n===null?null:n/100};
const date=v=>!v?'': /^\d{4}-\d{2}-\d{2}$/.test(v)?v:new Date(v).toLocaleDateString('en-CA',{timeZone:'America/Bogota'});
const norm=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
const nameKey=v=>norm(v).replace(/[^a-z0-9]/g,'');
const key=(p,c)=>norm(p)+'|'+String(c||'').trim();
const paid=p=>['pagado','conciliado'].includes(p.estado||p.status);
const inRange=(v,f,t)=>{const x=date(v);return !!x&&x>=f&&x<=t};
const sum=(rs,k)=>rs.reduce((s,r)=>s+(cents(r[k])||0),0)/100;
// Resolve only a unique named destination from this credit's preserved source sheets.
// These are historical instructions, not evidence of a bank payment.
function sourceHistoricalParty(h){
 const candidates=[];
 for(const reconstruction of h.datos_origen?.reconstrucciones_correo_2026||[]){
  for(const sheet of reconstruction.hojas_de_giro_originales||[]){
   let columns=null;
   for(const row of sheet.rows||[]){
    const column=label=>Object.keys(row).find(k=>nameKey(row[k])===label);
    const store=column('tienda'),holder=column('nombredeaquiengiramos'),document=column('cedula');
    if(store&&holder&&document){columns={store,holder,document,bank:column('banco'),account:column('ctaahorros')};continue;}
    if(!columns||!nameKey(h.establecimiento)||nameKey(row[columns.store])!==nameKey(h.establecimiento))continue;
    const name=String(row[columns.holder]||'').trim(),doc=String(row[columns.document]||'').trim().replace(/\.0$/, '');
    if(!name||!/^\d{5,15}$/.test(doc))continue;
    candidates.push({Tercero:name,Identificación:doc,Banco:row[columns.bank]||'',Cuenta:String(row[columns.account]||'').trim().replace(/\.0$/, ''),'Fuente identidad':'Hoja de giro histórica; no acredita pago bancario','Archivo identidad':sheet.file||'','Correo identidad':sheet.mail||''});
   }
  }
 }
 const unique=new Map(candidates.map(p=>[JSON.stringify([nameKey(p.Tercero),p.Identificación,p.Cuenta]),p]));
 return unique.size===1?[...unique.values()][0]:null;
}
// Historical credit dates are interpreted in Colombia. Calendar arithmetic uses UTC
// on the local day to avoid using the browser's local time zone.
function calendarDay(value){
 const s=String(value??'').trim(),match=/^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(s);
 if(!match)return '';
 const d=new Date(match[1]+'T00:00:00Z');
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==match[1])return '';
 if(s===match[1])return s;
 return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)&&Number.isFinite(Date.parse(s))?date(s):'';
}
function historicalPaymentDates(h,isAlly){
 const sale=calendarDay(h.fecha_credito);
 const supplied=[h.datos_origen?.fecha_real_pago,h.politica_historica_snapshot?.fecha_pago_bancario]
  .filter(v=>v!==undefined&&v!==null&&String(v).trim()!=='');
 const bankDays=[...new Set(supplied.map(calendarDay).filter(Boolean))];
 const bank=bankDays.length===1?bankDays[0]:'';
 const problem=bankDays.length>1?'Fechas bancarias contradictorias':!bank&&supplied.length?'Fecha bancaria informada ilegible':
  !bank&&!sale?'Fecha del crédito ausente o ilegible':'';
 let estimated='',basis='Sin regla de calendario';
 if(bank)basis='Fecha real de pago registrada';
 else if(problem)basis=problem;
 else if(!isAlly)basis='Tipo de establecimiento por confirmar';
 else{
  const d=new Date(sale+'T00:00:00Z'),p=nameKey(h.plataforma);
  const weekly=['alo','alocredit','krediya'].includes(p),offset=p==='payjoy'?1:weekly?(7-d.getUTCDay())%7+4:0;
  if(offset){
   d.setUTCDate(d.getUTCDate()+offset);estimated=d.toISOString().slice(0,10);
   basis=p==='payjoy'?'Estimada: día calendario siguiente':'Estimada: jueves posterior al corte del domingo';
  }
 }
 return {problem,fields:{'Fecha del crédito':sale,'Fecha real pago':bank||(supplied.length?'Por validar':'No informada'),
  'Fecha estimada de pago':estimated||null,'Criterio fecha':basis,'Fecha para el informe':bank||estimated||null}};
}
function coveredCredits(d,orders=index(d,'payment_orders'),operations=index(d,'liquidation_operations')){
 const covered=new Set();
 for(const item of rows(d,'payment_items')){
  const order=orders.get(item.payment_order_id),op=operations.get(item.operation_id);
  if(order&&paid(order)&&order.payment_kind==='aliado'&&op)covered.add(key(op.plataforma,op.external_id));
 }
 return covered;
}
function historicalOrigin(h,origins,operations){
 const snap=h.politica_historica_snapshot||{},raw=h.datos_origen||{};
 const code=snap.origen_codigo||raw.origen_codigo||(typeof snap.origen_asociado==='string'?snap.origen_asociado:'');
 if(code)return {origin:origins.find(o=>o.codigo===code),linked:true};
 const name=nameKey(h.establecimiento);
 if(!name)return {linked:false};
 const matches=origins.filter(o=>[o.nombre,...(Array.isArray(o.aliases)?o.aliases:[])]
   .some(n=>typeof n==='string'&&nameKey(n)===name));
 if(matches.length)return {origin:matches.length===1?matches[0]:undefined,linked:true};
 const platform=norm(h.plataforma);
 const codes=new Set(operations.filter(o=>platform&&norm(o.plataforma)===platform&&nameKey(o.establishment_name)===name)
   .map(o=>o.origen_codigo||''));
 const [only]=codes;
 return {origin:codes.size===1&&only?origins.find(o=>o.codigo===only):undefined,linked:codes.size>0};
}
function build(d,from,to,{calendarioHistorico=false}={}){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)throw Error('Revisa el período');
 const P=index(d,'payment_orders'),B=index(d,'liquidation_beneficiaries'),V=index(d,'proveedores'),F=index(d,'financial_entries'),T=index(d,'treasury_movements'),A=index(d,'banco_creditek_cuentas'),D=index(d,'cobros_deposits'),S=index(d,'banco_creditek_pagos_proveedor'),O=index(d,'liquidation_operations'),L=index(d,'liquidations'),AB=index(d,'abonos_clientes_b2b_destino'),M=index(d,'banco_creditek_movimientos');
 const dispatch=index(d,'payment_dispatches');
 const internalAccounts=new Set(rows(d,'banco_creditek_cuentas').map(x=>String(x.numero_cuenta||'').replace(/\D/g,'' )).filter(Boolean));
 const isInternal=v=>internalAccounts.has(String(v||'').replace(/\D/g,''));
 function orderRefs(id){return rows(d,'payment_dispatch_items').filter(x=>x.snapshot?.id===id).map(x=>{const a=dispatch.get(x.dispatch_id);return a?'OP-'+String(a.consecutive).padStart(6,'0'):x.dispatch_id}).join(' · ')}
 function party(p){const b=B.get(p.beneficiary_id)||{},s=p.bank_snapshot||{};return {Tercero:s.holder||b.nombre||'Sin identificar',Identificación:s.holder_identification||b.identificacion||'',Banco:s.bank||'',Cuenta:s.account_number||'',Comercio:p.business_snapshot?.name||'',"Fuente identidad":s.holder?'Snapshot del pago':'Ficha actual; validar identidad histórica'}}
 const ledger=rows(d,'banco_creditek_movimientos').filter(m=>inRange(m.fecha,from,to)).sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))||a.id.localeCompare(b.id)).map(m=>{
  const original=m.tipo==='reverso_pago_aliado'&&m.fuente_tabla==='banco_creditek_movimientos'?M.get(m.fuente_id):null;
  const p=['payment_orders','payment_orders_reintento'].includes(m.fuente_tabla)?P.get(m.fuente_id):original?.fuente_tabla==='payment_orders'?P.get(original.fuente_id):null,f=m.fuente_tabla==='financial_entries'?F.get(m.fuente_id):null,t=m.fuente_tabla==='treasury_movements'?T.get(m.fuente_id):null,s=S.get(m.solicitud_id),v=V.get(s?.proveedor_id),dep=m.fuente_tabla==='cobros_deposits'?D.get(m.fuente_id):null,ab=m.fuente_tabla==='abonos_clientes_b2b_destino'?AB.get(m.fuente_id):null,ac=A.get(m.cuenta_id)||{};
  const delta=cents(m.saldo_despues)!==null&&cents(m.saldo_antes)!==null?(cents(m.saldo_despues)-cents(m.saldo_antes))/100:null;
  return {ID:m.id,Fecha:m.fecha,'Fecha efectiva':date(m.ocurrido_at),'Registro UTC':m.created_at,Tipo:m.tipo,Tercero:p?party(p).Tercero:f?.beneficiary||t?.beneficiary||v?.nombre||dep?.plataforma||ab?.cliente_codigo||'Sin identificar',Identificación:p?party(p).Identificación:f?.beneficiary_document||t?.beneficiary_document||v?.nit||'',Concepto:m.tipo==='reverso_pago_aliado'?m.referencia:(p?.concept||f?.concept||t?.concept||s?.concepto||m.referencia),'Cuenta Banco':ac.numero_cuenta||'','Banco origen/destino tercero':p?party(p).Banco:dep?.banco||'','Cuenta tercero':p?party(p).Cuenta:f?.destination_account||t?.destination_account||dep?.cuenta_ultimos4||'Sin dato registrado',Entrada:delta===null?null:Math.max(0,delta),Salida:delta===null?null:Math.max(0,-delta),'Variación registrada':delta,'Importe fuente':amount(m.monto),'Saldo antes':amount(m.saldo_antes),'Saldo después':amount(m.saldo_despues),'Orden de pago':p?orderRefs(p.id):'','Facturas aplicadas':s?rows(d,'banco_creditek_aplicaciones_proveedor').filter(x=>x.solicitud_id===s.id).map(x=>{const inv=rows(d,'facturas_proveedor').find(f=>f.id===x.factura_id);return (inv?.numero||x.factura_id)+' · '+x.monto}).join(' | '):'',Referencia:m.referencia||'',Soporte:m.soporte_path||p?.soporte_path||f?.support_path||s?.soporte_path||'Sin soporte',Fuente:m.fuente_tabla||(s?'banco_creditek_pagos_proveedor':'banco_creditek_movimientos'),'ID fuente':m.fuente_id||m.solicitud_id||m.id,'Registrado por':m.registrado_por};
 });
 const expected=rows(d,'cobros_expected').filter(e=>inRange(e.corte||e.fecha_esperada,from,to));
 const reconc=expected.map(e=>{const alloc=rows(d,'cobros_allocations').filter(a=>a.expected_id===e.id&&a.estado==='activo'&&D.get(a.deposit_id)?.estado==='activo');const applied=alloc.reduce((s,a)=>s+(cents(a.importe)||0),0)/100;return {ID:e.id,Plataforma:e.plataforma,Corte:e.corte,'Fecha esperada':e.fecha_esperada,Concepto:e.concepto,Estado:e.estado,'Fuente esperado':e.fuente_tipo,Esperado:e.estado==='activo'&&e.fuente_tipo!=='estimacion_venta'?amount(e.importe):null,'Base estimada o anulada':e.estado!=='activo'||e.fuente_tipo==='estimacion_venta'?amount(e.importe):null,'Confirmado aplicado':applied,'Diferencia esperado menos aplicado':e.estado==='activo'&&e.fuente_tipo!=='estimacion_venta'&&cents(e.importe)!==null?(cents(e.importe)-(cents(applied)||0))/100:null,'ID abonos':alloc.map(a=>a.deposit_id).join(' · '),'Fechas abonos':alloc.map(a=>D.get(a.deposit_id).fecha||'Sin fecha bancaria').join(' · '),'Cuentas abonos':alloc.map(a=>{const r=D.get(a.deposit_id);return [r.banco,r.cuenta_ultimos4].filter(Boolean).join(' ')||'Sin cuenta informada'}).join(' · '),'Evidencia abonos':alloc.map(a=>D.get(a.deposit_id).fuente_tipo).join(' · '),Soportes:alloc.map(a=>D.get(a.deposit_id).soporte||'Sin soporte').join(' · '),'Liquidación ID':e.liquidation_id||'','Nota':'Aplicaciones no equivalen a extracto conciliado; revisar evidencia bancaria'}});
 const relevantDep=new Set(rows(d,'cobros_allocations').filter(a=>expected.some(e=>e.id===a.expected_id)).map(a=>a.deposit_id));
 const deposits=rows(d,'cobros_deposits').filter(a=>inRange(a.fecha,from,to)||relevantDep.has(a.id)).map(a=>{const applied=rows(d,'cobros_allocations').filter(x=>x.deposit_id===a.id&&x.estado==='activo').reduce((s,x)=>s+(cents(x.importe)||0),0)/100;return {ID:a.id,Plataforma:a.plataforma,Fecha:a.fecha,Estado:a.estado,Importe:amount(a.importe),'Aplicado todos los cortes':applied,'Sin aplicar':(cents(a.importe)-cents(applied))/100,Banco:a.banco||'No informado',Cuenta:a.cuenta_ultimos4||'No informada',Referencia:a.referencia,Soporte:a.soporte,Fuente:a.fuente_tipo,'Registro UTC':a.created_at,'En período por fecha':inRange(a.fecha,from,to)?'Sí':'No; vinculado a corte del período'}});
 const details=[],pending=[],excluded=[];
 const covered=coveredCredits(d,P,O);
 const base=(source,id,when,who,value,evidence,extras={})=>({Fuente:source,ID:id,Fecha:date(when),...who,Valor:amount(value),Evidencia:evidence,...extras});
 for(const p of rows(d,'payment_orders')){
  if(!paid(p))continue;const when=p.fecha_pagada||p.cutoff_snapshot; if(when&&!inRange(when,from,to))continue;
  const r=base('payment_orders',p.id,when,party(p),p.valor,p.historico_inicial?'Histórico declarado; pendiente cruce bancario':p.soporte_path?'Pago registrado con soporte':'Pago registrado sin soporte',{'Fecha real pago':date(p.fecha_pagada),'Fecha corte':p.cutoff_snapshot,'Orden de pago':orderRefs(p.id),'Liquidación ID':p.liquidation_id,Plataforma:p.platform_snapshot,Concepto:p.concept,Soporte:p.soporte_path||'',Estado:p.estado,'Criterio fecha':p.fecha_pagada?'Fecha pago registrada':'Corte; fecha real no informada'});
  if(isInternal(p.bank_snapshot?.account_number)){excluded.push({...r,Motivo:'Traslado interno a Banco Creditek; no giro externo'});continue;}
  if(!r.Identificación||!p.fecha_pagada||p.historico_inicial)pending.push(r);else details.push(r);
 }
 for(const s of rows(d,'banco_creditek_pagos_proveedor')){if(!s.pagado_at||!inRange(s.fecha_pago||s.pagado_at,from,to))continue;const v=V.get(s.proveedor_id)||{};const r=base('banco_creditek_pagos_proveedor',s.id,s.fecha_pago||s.pagado_at,{Tercero:v.nombre||'Sin identificar',Identificación:v.nit||'',Banco:'',Cuenta:'No registrada'},s.monto,s.estado==='pagado'?'Pago proveedor registrado':'Registro sustituido/rechazado; revisar sin volver a sumar',{Concepto:s.concepto,Soporte:s.soporte_path,Estado:s.estado,Referencia:s.referencia_bancaria});(s.estado!=='pagado'?excluded:r.Identificación?details:pending).push(r);}
 for(const f of rows(d,'financial_entries')){if(!paid(f)||(f.paid_at&&!inRange(f.paid_at,from,to)))continue;const r=base('financial_entries',f.id,f.paid_at,{Tercero:f.beneficiary,Identificación:f.beneficiary_document,Cuenta:f.destination_account},f.amount,f.support_path?'Pago registrado con soporte':'Pago registrado sin soporte',{Concepto:f.concept,Categoría:f.category,Tipo:f.entry_type,Soporte:f.support_path,'Desde Banco Creditek':f.pagado_desde_banco_creditek?'Sí':'No; consultar origen'});if(isInternal(f.destination_account))excluded.push({...r,Motivo:'Cuenta interna; revisar reparto sin sumar giro externo'});else (r.Identificación&&f.paid_at?details:pending).push(r);}
 for(const t of rows(d,'treasury_movements')){if(!paid(t)||t.direction!=='debit'||(t.movement_date&&!inRange(t.movement_date,from,to)))continue;
 if(t.type==='pago_proveedor'&&!t.payment_order_id&&!t.compensation_id){const v=V.get(t.supplier_id)||{};pending.push(base('treasury_movements',t.id,t.movement_date,{Tercero:v.nombre||t.beneficiary,Identificación:v.nit||t.beneficiary_document,Cuenta:t.destination_account},t.amount,'Pago proveedor de Tesorería; validar origen y cruce con Banco',{Concepto:t.concept,Soporte:t.support_path,'Factura ID':t.supplier_invoice_id,Estado:t.status}));continue;}
 if(t.payment_order_id||t.compensation_id||t.type!=='gasto_administrativo'){excluded.push(base('treasury_movements',t.id,t.movement_date,{Tercero:t.beneficiary,Identificación:t.beneficiary_document},t.amount,'Registro de tesorería no sumado',{Motivo:t.payment_order_id?'Representado por orden de pago '+t.payment_order_id:t.compensation_id?'Compensación interna '+t.compensation_id:'Tipo '+t.type+'; revisar origen, no presumir giro externo'}));continue;}const r=base('treasury_movements',t.id,t.movement_date,{Tercero:t.beneficiary,Identificación:t.beneficiary_document,Cuenta:t.destination_account},t.amount,t.support_path?'Gasto registrado con soporte':'Gasto sin soporte',{Concepto:t.concept,Soporte:t.support_path});if(isInternal(t.destination_account))excluded.push({...r,Motivo:'Cuenta interna; no giro externo'});else (r.Identificación&&t.movement_date?details:pending).push(r);}
 const origins=rows(d,'origenes');
 for(const h of rows(d,'creditos_historicos_plataforma')){
  const snap=h.politica_historica_snapshot||{},raw=h.datos_origen||{};
  const {origin}=historicalOrigin(h,origins,rows(d,'liquidation_operations'));
  const bens=rows(d,'liquidation_beneficiaries').filter(b=>origin&&b.origen_codigo===origin.codigo&&b.activo);const b=bens.length===1?bens[0]:{};
  const identity=!b.id?sourceHistoricalParty(h):null;
  const r=base('creditos_historicos_plataforma',h.id,h.fecha_credito,{Tercero:b.nombre||'Tercero por identificar',Identificación:b.identificacion||'',Comercio:h.establecimiento,'Fuente identidad':b.id?'Ficha actual asociada; validar titular histórico':'Sin asociación inequívoca',...(identity||{})},h.pago_neto_historico,'Histórico declarado por Gerencia; sin comprobante bancario',{'Crédito':h.codigo_credito,Plataforma:h.plataforma,'Fecha real pago':raw.fecha_real_pago||snap.fecha_pago_bancario||'No informada','Criterio fecha':'Fecha del crédito; no acredita fecha de giro',Archivo:h.archivo_origen,'Correo fuente':raw.gmail_message_id||'',Estado:h.estado,'Estado cálculo':h.calculo_historico_estado,'Liquidación fuente':raw.liquidacion_origen_id||''});
  let reason='';if(covered.has(key(h.plataforma,h.codigo_credito)))reason='Crédito ya vinculado a orden pagada; no duplicar';else if((h.tipo_establecimiento||origin?.tipo)==='propia')reason='Tienda propia; no presumir pago a tercero';else if(['anulado','cancelado','consulta'].includes(h.estado))reason='Estado requiere revisión; no presumir giro vigente';else if(!h.pagado_antes_inicio)reason='No está marcado pagado antes del inicio';
  if(reason||!calendarioHistorico){
   if(h.fecha_credito&&!inRange(h.fecha_credito,from,to))continue;
  }else{
   const {fields:dates,problem}=historicalPaymentDates(h,(h.tipo_establecimiento||origin?.tipo)==='aliado');
   // Unresolved dates remain discoverable once, using the sale as a reference.
   const reference=dates['Fecha para el informe']||dates['Fecha del crédito'];
   if(reference&&!inRange(reference,from,to))continue;
   Object.assign(r,dates,{Fecha:reference});
   if(problem){
    // No eligible date: display the issue without assigning its value to every query.
    if(!reference)r.Valor=null;
    r.Evidencia='Por validar: '+problem+(reference?' · visible por fecha del crédito, sin sumar':' · sin período asignable ni importe imputado');
    pending.push(r);continue;
   }
  }
  if(reason)excluded.push({...r,Motivo:reason});else pending.push(r);
 }
 const group=new Map(); for(const r of details){const k=String(r.Identificación);let g=group.get(k);if(!g){g={Identificación:k,Tercero:r.Tercero,'Pagos registrados':0,'Con soporte':0,'Sin soporte':0,Registros:0};group.set(k,g);}g['Pagos registrados']=(cents(g['Pagos registrados'])+(cents(r.Valor)||0))/100;const col=r.Soporte?'Con soporte':'Sin soporte';g[col]=(cents(g[col])+(cents(r.Valor)||0))/100;g.Registros++;}
 const historical=new Map();for(const r of pending.filter(x=>x.Evidencia.startsWith('Histórico'))){const k=r.Identificación||norm(r.Comercio)||r.ID;const g=historical.get(k)||{Identificación:r.Identificación,Tercero:r.Tercero,Comercio:r.Comercio,'Histórico reconstruido':0,'Sin importe':0,'Sin fecha crédito':0,Registros:0};if(r.Fecha)g['Histórico reconstruido']=(cents(g['Histórico reconstruido'])+(cents(r.Valor)||0))/100;if(r.Valor===null)g['Sin importe']++;if(!(r['Fecha del crédito']??r.Fecha))g['Sin fecha crédito']++;g.Registros++;historical.set(k,g);}
 const reconciliationSummary=[...new Set(reconc.map(r=>r.Plataforma))].map(p=>{const rs=reconc.filter(r=>r.Plataforma===p&&r.Esperado!==null);return {Plataforma:p,Esperado:sum(rs,'Esperado'),'Confirmado aplicado':sum(rs,'Confirmado aplicado'),'Diferencia esperado menos aplicado':sum(rs,'Diferencia esperado menos aplicado'),'Filas estimadas o anuladas separadas':reconc.filter(r=>r.Plataforma===p&&r.Esperado===null).length}});
 const sources=Object.entries(d).map(([table,rs])=>({Fuente:table,Registros:rs.length,'Cobertura':'Consulta completa paginada; fechas filtradas en informes'}));
 return {calendarioHistorico,historicalDetails:pending.filter(r=>r.Evidencia.startsWith('Histórico')),incomplete:pending.filter(r=>!r.Evidencia.startsWith('Histórico')),ledger,reconciliationSummary,reconc,deposits,details,pending,excluded,summary:[...group.values()],historical:[...historical.values()],sources,bankSummary:[{Desde:from,Hasta:to,Movimientos:ledger.length,'Movimientos sin saldos':ledger.filter(r=>r['Variación registrada']===null).length,Entradas:sum(ledger,'Entrada'),Salidas:sum(ledger,'Salida'),'Variación neta':sum(ledger,'Variación registrada'),'Nota':'Incluye aperturas y ajustes identificados por tipo. Orden de registro; fechas efectivas pueden ser retroactivas. No equivale a extracto conciliado.'}]};
}
const api={build,cents,date,inRange,historicalPaymentDates,historicalOrigin,coveredCredits,creditKey:key};if(typeof module!=='undefined')module.exports=api;else root.KoraFinancialReports=api;
})(typeof window!=='undefined'?window:globalThis);
