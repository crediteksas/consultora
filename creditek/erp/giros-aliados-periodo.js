(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.KoraGirosAliados=api;})(typeof globalThis==='undefined'?window:globalThis,function(){
'use strict';
const text=v=>String(v??'').trim();
const digits=v=>text(v).replace(/[^0-9]/g,'');
const money=v=>{if(v===null||v===undefined||v===''||!Number.isFinite(Number(v)))return null;const n=Math.round(Number(v)*100);return Number.isSafeInteger(n)?n:null;};
const day=v=>{const s=text(v);if(!s)return '';if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s;if(!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s))return '';const d=new Date(s);return Number.isNaN(d.valueOf())?'':d.toLocaleDateString('en-CA',{timeZone:'America/Bogota'});};
const state=v=>text(v).toLowerCase();
const cancelled=v=>['anulado','anulada','rechazado','rechazada','cancelado','cancelada'].includes(state(v));
// Only an explicitly separated final digit is a DV. Never infer it from length.
const identity=v=>{const raw=text(v).toUpperCase(),nit=raw.match(/^([\d. ]+)-(\d)$/);return nit?{base:nit[1].replace(/[ .]/g,''),dv:nit[2],raw}:{base:raw.replace(/[ .]/g,''),dv:'',raw};};
const unique=(rs,label)=>{const ids=new Set();for(const r of rs){if(!r.id||ids.has(r.id))throw Error('Datos duplicados o sin ID: '+label);ids.add(r.id);}return rs;};
function build(raw,from,to){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)throw Error('Revisa el período');
 for(const name of ['payment_orders','payment_items','liquidation_operations','banco_creditek_cuentas'])if(!Array.isArray(raw[name]))throw Error('Falta consultar '+name);
 const orders=unique(raw.payment_orders,'pagos'), items=unique(raw.payment_items,'conceptos'), operations=new Map(unique(raw.liquidation_operations,'operaciones').map(o=>[o.id,o]));
 const internal=new Set(raw.banco_creditek_cuentas.map(a=>digits(a.numero_cuenta)).filter(Boolean));
 const lines=new Map();for(const i of items){if(!lines.has(i.payment_order_id))lines.set(i.payment_order_id,[]);lines.get(i.payment_order_id).push(i);}
 const detail=[],pending=[],excluded=[];
 const within=d=>d&&d>=from&&d<=to;
 for(const p of orders){
  if(['ejecutivo','proveedor'].includes(state(p.payment_kind)))continue;
  const when=day(p.fecha_pagada),reference=when||day(p.cutoff_snapshot);
  if(reference&&!within(reference))continue;
  const row={'ID pago':p.id,Fecha:when||'Sin fecha real',Tienda:text(p.business_snapshot?.name)||'Sin tienda',Código:text(p.business_snapshot?.code),Tercero:text(p.bank_snapshot?.holder)||'Sin identificar',Identificación:text(p.bank_snapshot?.holder_identification),Plataforma:p.platform_snapshot||'Sin plataforma',Valor:money(p.valor)===null?null:money(p.valor)/100,Estado:p.estado||'Sin estado',Soporte:p.soporte_path||'Sin soporte'};
  const reject=(reason,target=pending)=>target.push({...row,Motivo:reason});
  if(cancelled(p.estado)){reject('Orden anulada o rechazada; no sumada',excluded);continue;}
  if(state(p.payment_kind)!=='aliado'){reject('Orden sin clasificar; validar beneficiario');continue;}
  if(!['pagado','conciliado'].includes(state(p.estado))){reject('Pendiente de pago; no sumado');continue;}
  if(!when){reject('Sin fecha de pago registrada; no se puede ubicar en el período');continue;}
  const account=digits(p.bank_snapshot?.account_number);
  if(account&&internal.has(account)){reject('Traslado interno a Banco Creditek; no giro externo',excluded);continue;}
  if(!account){reject('Falta cuenta de destino; no se puede descartar traslado interno');continue;}
  const parts=lines.get(p.id)||[],amount=money(p.valor);
  if(amount===null||amount<=0){reject('Importe ausente o no positivo; revisar');continue;}
  if(!parts.length||parts.some(i=>money(i.valor)===null||money(i.valor)<0)||parts.reduce((s,i)=>s+money(i.valor),0)!==amount){reject('Conceptos sin vincular o importe distinto de la orden');continue;}
  const ops=parts.map(i=>operations.get(i.operation_id));
  if(ops.every(o=>o?.tipo_establecimiento==='propia')){reject('Orden de tienda propia; no atribuida a aliados',excluded);continue;}
  if(ops.some(o=>o?.tipo_establecimiento==='propia')){reject('Orden mixta de tiendas propias y aliadas; revisar atribución');continue;}
  if(parts.some((i,j)=>!(i.concepto==='pago_aliado'||(i.concepto==='ajuste_accesorios_alo'&&state(p.platform_snapshot)==='alo'&&state(ops[j]?.plataforma)==='alo'))||!ops[j]?.reconocida||ops[j]?.tipo_establecimiento!=='aliado'||ops[j]?.liquidation_id!==p.liquidation_id)){reject('Conceptos mixtos, ajustes u operaciones sin clasificación comprobada');continue;}
  if(ops.some(o=>!text(o.origen_codigo))){reject('Operación sin código de tienda; revisar atribución');continue;}
  if(!identity(row.Identificación).base||row.Tercero==='Sin identificar'){reject('Falta identidad en el registro del pago; validar tercero');continue;}
  row.Observaciones=[p.historico_inicial?'Pago histórico registrado en KORA':'',!text(p.soporte_path)?'Sin soporte adjunto':'',parts.some(i=>i.concepto==='ajuste_accesorios_alo')?'Incluye ajuste de accesorios Aló':''].filter(Boolean).join(' · ');
  const perStore=new Map();parts.forEach((part,j)=>{const o=ops[j],code=text(o.origen_codigo);let group=perStore.get(code);if(!group){group={names:new Set(),cents:0};perStore.set(code,group);}group.names.add(text(o.establishment_name)||code);group.cents+=money(part.valor);});
  for(const [code,g] of perStore){if(!g.cents)continue;detail.push({...row,Código:code,Tienda:row.Código===code&&row.Tienda!=='Sin tienda'?row.Tienda:[...g.names].sort()[0],Valor:g.cents/100,'Comercio del destino':row.Tienda,'Importe total del pago':amount/100,'Atribución':'Importe de conceptos vinculados a operaciones de esta tienda','Identificación original':row.Identificación,Identificación:identity(row.Identificación).base,DV:identity(row.Identificación).dv,'Identidad fiscal':'Titular registrado del giro; validar con RUT'});}

 }
 // Conflicting explicit DVs cannot be consolidated silently. Quarantine whole payments.
 const dvs=new Map();for(const r of detail){if(!dvs.has(r.Identificación))dvs.set(r.Identificación,new Set());if(r.DV)dvs.get(r.Identificación).add(r.DV);}
 const conflicts=new Set(detail.filter(r=>dvs.get(r.Identificación).size>1).map(r=>r['ID pago']));
 const quarantined=new Set();for(let i=detail.length-1;i>=0;i--){const r=detail[i];if(conflicts.has(r['ID pago'])){if(!quarantined.has(r['ID pago'])){pending.push({...r,Valor:r['Importe total del pago'],Motivo:'DV inconsistente para la misma identificación; validar tercero'});quarantined.add(r['ID pago']);}detail.splice(i,1);}}
 const aggregate=(store)=>{const groups=new Map();for(const r of detail){const id=r.Identificación;const key=store?r.Código:id;let g=groups.get(key);if(!g){g={names:new Set(),storeNames:new Map(),parties:new Set(),docs:new Set(),dvs:new Set(),ids:new Set(),cents:0};groups.set(key,g);}g.names.add(r.Tienda);if(!g.storeNames.has(r.Código))g.storeNames.set(r.Código,r.Tienda);g.parties.add(r.Tercero);g.docs.add(id);if(r.DV)g.dvs.add(r.DV);g.ids.add(r['ID pago']);g.cents+=money(r.Valor);}
 return [...groups].map(([key,g])=>({...store?{'Tienda aliada':[...g.names].sort()[0],'Total girado':g.cents/100,'Número de giros':g.ids.size,Código:key,'Terceros registrados':[...g.parties].sort().join(' / '),Identificaciones:[...g.docs].sort().join(' / ')}:{'Tercero registrado':[...g.parties].sort().join(' / '),'Total girado':g.cents/100,'Número de giros':g.ids.size,Identificación:key,DV:[...g.dvs].sort().join(' / '),Tiendas:[...g.storeNames.values()].sort().join(' / ')},'Número de giros':g.ids.size,'Total girado':g.cents/100,Estado:store?'Giros externos registrados':'Identidad fiscal por validar con RUT'})).sort((a,b)=>b['Total girado']-a['Total girado']);};
 const total=detail.reduce((s,r)=>s+money(r.Valor),0)/100;
 return {from,to,stores:aggregate(true),thirdParties:aggregate(false),detail,pending,excluded,total,count:new Set(detail.map(r=>r['ID pago'])).size,notes:[{Concepto:'Período de giros',Detalle:`${from} a ${to}, inclusive, por fecha de pago registrada en America/Bogota; independiente del corte de liquidación.`},{Concepto:'Total',Detalle:'Órdenes de aliado pagadas o conciliadas, externas, con fecha de pago, importe, identidad y tienda vinculados. Incluye pagos históricos registrados y ajustes positivos de accesorios Aló vinculados a operaciones Aló. Histórico y falta de soporte son observaciones, no exclusiones. Un giro con varias tiendas se distribuye por el importe exacto de sus conceptos; no por el comercio del destino bancario. Las dos vistas resumen los mismos giros; no se suman entre sí. Un pago puede contarse en varias tiendas; el total de giros cuenta pagos distintos. Se muestran giros brutos, sin netear reintegros ni ajustes negativos, que requieren validación.'},{Concepto:'Alcance entre vistas',Detalle:'Las hojas Giros incluyen pagos históricos registrados con fecha y ajustes de accesorios Aló pagados. Las demás vistas del anual y de comisión conservan sus reglas: pueden mostrar históricos separados o ajustes por revisar. No sumar las vistas entre sí.'},{Concepto:'Tercero',Detalle:'Identificación y nombre conservados en el pago. El titular bancario no acredita por sí solo al tercero fiscal; validar con RUT antes de presentar exógena. No se agrupa por nombre. Solo se separa el DV escrito con guion; no se infiere un DV ausente ni se certifica su validez. DVs explícitos contradictorios quedan pendientes.'},{Concepto:'Pendientes',Detalle:'Fechas con hora sin zona explícita, faltantes y órdenes programadas o pendientes se muestran separados y no se suman. Sin fecha se usa el corte solo como referencia; sin ambas fechas se muestra para revisión.'},{Concepto:'Traslados internos',Detalle:'Destinos que coinciden con cuentas de Banco Creditek se excluyen. No se borran ni se modifican pagos o saldos.'}]};
}
function sections(r){const totals=(rs,label)=>rs.length?[...rs,{[label]:'TOTAL DEL PERÍODO','Número de giros':r.count,'Total girado':r.total,Estado:'TOTAL GIROS EXTERNOS REGISTRADOS'}]:rs;return [['Giros por tienda',totals(r.stores,'Tienda aliada')],['Giros por tercero',totals(r.thirdParties,'Tercero registrado')],['Detalle giros del período',r.detail],['Giros por validar',r.pending],['Giros excluidos',r.excluded]];}
return {build,sections,day};
});
