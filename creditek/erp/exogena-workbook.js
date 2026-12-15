(function(root){'use strict';
const platform=v=>({krediya:'KrediYA',payjoy:'PayJoy',alo:'Aló Credit',alocredit:'Aló Credit'}[String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z]/g,'')]||v||'Sin plataforma');
const cents=v=>{if(v===null||v===undefined||v==='')return null;const n=Math.round(Number(v)*100);if(!Number.isSafeInteger(n))throw Error('Importe inválido');return n;};
const day=v=>!v?'':/^\d{4}-\d{2}-\d{2}$/.test(v)?v:new Date(v).toLocaleDateString('en-CA',{timeZone:'America/Bogota'});
const voided=l=>['anulado','anulada','cancelado','cancelada','rechazado','rechazada'].includes(String(l.estado||'').toLowerCase());
const total=(rs,k)=>rs.some(r=>cents(r[k])===null)?null:rs.reduce((s,r)=>s+cents(r[k]),0)/100;
const clean=(rs,keys)=>rs.map(r=>Object.fromEntries(keys.map(k=>[k,r[k]??'Sin dato'])));
function monthly(rs,destination=false){const groups=new Map();for(const r of rs){const month=day(r.Fecha)?day(r.Fecha).slice(0,7):'Sin fecha';const key=JSON.stringify([r.Identificación?['identity',String(r.Identificación).trim()]:['row',r.Fuente,r.ID],month,...(destination?[r.Banco||'',r.Cuenta||'']:[])]);let g=groups.get(key);if(!g){g={Identificación:r.Identificación?String(r.Identificación).trim():'Sin identificar',Persona:r.Tercero,Mes:month,...(destination?{Banco:r.Banco||'Sin dato',Cuenta:r.Cuenta||'Sin dato'}:{}),Total:0,Registros:0,'Importes pendientes':0};groups.set(key,g);}if(cents(r.Valor)===null)g['Importes pendientes']++;else g.Total+=cents(r.Valor);g.Registros++;}return [...groups.values()].map(g=>({...g,Total:g['Importes pendientes']?null:g.Total/100,'Total conocido':g.Total/100})).sort((a,b)=>String(a.Persona).localeCompare(String(b.Persona),'es')||a.Mes.localeCompare(b.Mes));}
function historicalMonthly(records){
 const groups=new Map();
 for(const r of records){
  const basis=r['Criterio fecha']||'Fecha de referencia';
  if(!groups.has(basis))groups.set(basis,[]);
  const when=Object.hasOwn(r,'Fecha para el informe')?r['Fecha para el informe']:r.Fecha;
  groups.get(basis).push({...r,Fecha:when});
 }
 return [...groups].flatMap(([basis,rs])=>monthly(rs).map(({Mes,...r})=>({...r,'Mes para el informe':Mes,'Criterio fecha':basis})));
}
// La ficha pertenece al establecimiento. Nunca completar la identidad del titular con ella.
function allyDirectory(report,raw){
 const domain=typeof module==='object'?require('./reportes-financieros-domain.js'):root.KoraFinancialReports;
 const text=value=>String(value??'').trim();
 const partners=new Map((raw.aliados||[]).map(a=>[a.id,a]));
 const sites=new Map();
 for(const site of raw.aliados_sedes||[]){
   if(!site.origen_codigo)continue;
   // Un origen ambiguo no permite asignar ninguna de sus fichas.
   sites.set(site.origen_codigo,sites.has(site.origen_codigo)?null:site);
 }
 const groups=new Map();
 function add(code,name,document,source,unlinkedKey){
   const key=code?'sede:'+code:'sin-ficha:'+unlinkedKey;
   if(!groups.has(key))groups.set(key,{code,name,docs:new Set(),sources:new Set()});
   const g=groups.get(key);
   g.sources.add(source);
   if(text(document))g.docs.add(text(document));
 }
 for(const r of report.allyTransfers?.detail||[]){
   if(r.Código)add(r.Código,r.Tienda,r['Identificación original']||r.Identificación,'Giro');
 }
 const old=new Map((raw.creditos_historicos_plataforma||[]).map(h=>[h.id,h]));
 for(const row of report.historicalDetails||[]){
   const h=old.get(row.ID);
   if(!h)continue;
   const {origin}=domain.historicalOrigin(h,raw.origenes||[],raw.liquidation_operations||[]);
   if(origin?origin.tipo!=='aliado':h.tipo_establecimiento!=='aliado')continue;
   // Una ficha actual no demuestra quién recibió el pago en el pasado.
   const doc=text(row['Fuente identidad']).startsWith('Hoja de giro histórica')?text(row.Identificación):'';
   add(origin?.codigo,h.establecimiento,doc,'Histórico',
     JSON.stringify([h.plataforma,h.establecimiento||h.id,doc]));
 }
 return [...groups.values()].map(g=>{
   const site=sites.get(g.code),a=site?.aliado_id?partners.get(site.aliado_id):undefined;
   const id=text(a?.identificacion),address=text(site?.direccion),mail=text(a?.email),phone=text(a?.telefono);
   const mobile=/^(?:57)?3\d{9}$/.test(phone.replace(/[+\s()-]/g,''))?phone:'';
   const missing=[!id&&'Identificación',!address&&'Dirección',!mail&&'Correo',!mobile&&'Celular'].filter(Boolean);
   const docs=[...g.docs];
   const base=n=>n.replace(/\.|\s/g,'').replace(/-\d$/,'');
   const check=site===null?'Sede duplicada · verificar':!a?'Sin ficha vinculada':docs.length>1?'Varios documentos de pago':
     !id||!docs.length?'Verificar identidad':id===docs[0]?'Mismo documento':
     /^\d+$/.test(base(id))&&base(id)===base(docs[0])?'Misma base · verificar DV':
     'Verificar documento y titular';
   return {Tienda:text(site?.nombre)||text(g.name)||'Sin identificar',
     'Aliado comercial':text(a?.nombre_comercial),'Razón social':text(a?.razon_social),
     'NIT / documento del aliado':id,'Dirección de la sede':address,Municipio:text(site?.ciudad),
     Correo:mail,Celular:mobile,'Faltantes de ficha':missing.join(', ')||'—',
     'Documento en pagos o históricos':docs.join(' / '),Revisión:check,Origen:[...g.sources].join(' y '),
     'Código de tienda':g.code||'','Ficha comercial':a?'Actual, a la fecha de consulta':'Sin asignar'};
 }).sort((a,b)=>a.Tienda.localeCompare(b.Tienda,'es'));
}
function personTotals(details,historical){
 const groups=new Map();
 for(const [records,column] of [[details,'Pagos registrados'],[historical,'Históricos declarados conocidos']])for(const r of records){
  const id=String(r.Identificación||'').trim();if(!id)continue;
  let g=groups.get(id);if(!g){g={Identificación:id,Persona:String(r.Tercero||'Sin nombre'),'Pagos registrados':0,'Históricos declarados conocidos':0,'Importes pendientes':0};groups.set(id,g);}
  const value=cents(r.Valor);if(value===null)g['Importes pendientes']++;else g[column]+=value;
 }
 return [...groups.values()].map(g=>({...g,'Pagos registrados':g['Pagos registrados']/100,'Históricos declarados conocidos':g['Históricos declarados conocidos']/100,'Total conocido del período':(g['Pagos registrados']+g['Históricos declarados conocidos'])/100,Estado:g['Importes pendientes']?'Incompleto: faltan importes':g['Históricos declarados conocidos']?'Incluye históricos declarados; ver detalle':'Pagos registrados'})).sort((a,b)=>a.Persona.localeCompare(b.Persona,'es')||a.Identificación.localeCompare(b.Identificación));
}
function sections(report,raw){for(const [name,rs] of [['pagos',report.details],['abonos',report.deposits],['cobros',report.reconc]]){const ids=rs.filter(r=>r.ID).map(r=>(r.Fuente||'')+'|'+r.ID);if(new Set(ids).size!==ids.length)throw Error('Registros duplicados en '+name);}
const from=report.period.from,to=report.period.to;const within=d=>d&&day(d)>=from&&day(d)<=to;
const liquidations=(raw.liquidations||[]).filter(l=>within(l.fecha_corte));
const platforms=[...new Set(['KrediYA','PayJoy','Aló Credit',...report.details.map(r=>platform(r.Plataforma)),...report.historicalDetails.map(r=>platform(r.Plataforma)),...liquidations.map(l=>platform(l.plataforma)),...report.deposits.map(d=>platform(d.Plataforma))])];
const incomes=platforms.map(p=>{const ls=liquidations.filter(l=>platform(l.plataforma)===p),es=report.reconc.filter(e=>e.Esperado!==null&&ls.some(l=>!voided(l)&&l.id===e['Liquidación ID'])),ds=report.deposits.filter(d=>platform(d.Plataforma)===p&&d.Estado==='activo'&&d['En período por fecha']==='Sí');const covered=new Set(es.map(e=>e['Liquidación ID']).filter(Boolean));return {Plataforma:p,'Liquidaciones en el período':ls.length,'Anuladas o rechazadas (no sumadas)':ls.filter(voided).length,'Liquidaciones sin cobro esperado vinculado':ls.filter(l=>!voided(l)&&!covered.has(l.id)).length,'Cobertura':ls.some(l=>!voided(l)&&!covered.has(l.id))?'Incompleta: faltan cobros vinculados':'Cortes vinculados consultados','Esperado vinculado conocido':es.length?total(es,'Esperado'):null,'Otros cobros no vinculados':report.reconc.filter(e=>platform(e.Plataforma)===p&&!ls.some(l=>l.id===e['Liquidación ID'])).length,'Ingresos registrados por fecha bancaria':total(ds,'Importe'),'Aplicado a cortes del período':es.length?total(es,'Confirmado aplicado'):null,'Diferencia esperado menos aplicado':es.length?total(es,'Diferencia esperado menos aplicado'):null};});
const selectedIds=new Set(liquidations.map(l=>l.id));
const operations=(raw.liquidation_operations||[]).filter(o=>selectedIds.has(o.liquidation_id));
const historicalClients=(raw.creditos_historicos_plataforma||[]).filter(h=>within(h.fecha_credito));
const paymentKeys=['Fecha','Identificación','Tercero','Comercio','Plataforma','Banco','Cuenta','Concepto','Valor'];
const detail=report.details.map(r=>({...r,Plataforma:platform(r.Plataforma)}));
const historical=report.historicalDetails.map(r=>({...r,Plataforma:platform(r.Plataforma)}));
const otherPayments=detail.filter(r=>r.Plataforma==='Sin plataforma');
const byPlatform=platforms.filter(p=>p!=='Sin plataforma').map(p=>{const hs=historical.filter(r=>r.Plataforma===p);return {Plataforma:p,'Pagos registrados':total(detail.filter(r=>r.Plataforma===p),'Valor'),'Histórico conocido (separado)':hs.length&&hs.every(r=>cents(r.Valor)===null)?null:total(hs.filter(r=>cents(r.Valor)!==null),'Valor'),'Históricos sin importe':hs.filter(r=>cents(r.Valor)===null).length,'Históricos por validar':hs.length};});
const otherSummary=[...new Set(otherPayments.map(r=>r.Fuente))].map(source=>({Concepto:({'banco_creditek_pagos_proveedor':'Pagos a proveedores','financial_entries':'Otros registros financieros','treasury_movements':'Gastos administrativos','payment_orders':'Órdenes sin plataforma: revisar'})[source]||'Otros pagos por revisar',Registros:otherPayments.filter(r=>r.Fuente===source).length,Total:total(otherPayments.filter(r=>r.Fuente===source),'Valor')}));
const otherHistorical=historical.filter(r=>r.Plataforma==='Sin plataforma');
return [
...allySections(report),
...(report.allyDirectory?[['Datos de aliados',report.allyDirectory]]:[]),
['Totales por persona',personTotals(detail,historical)],['Totales sin identificar',clean([...detail.map(r=>({...r,Tipo:'Pago registrado'})),...historical.map(r=>({...r,Tipo:'Histórico declarado'}))].filter(r=>!String(r.Identificación||'').trim()),['Tipo',...paymentKeys,'Crédito','Evidencia'])],['Personas por mes',monthly(detail)],['Destinos por mes',monthly(detail,true)],['Pagos por persona',report.summary],
['Pagos por plataforma',byPlatform],['Otros pagos resumen',otherSummary],['Otros pagos detalle',clean(otherPayments,paymentKeys)],['Otros historicos por mes',historicalMonthly(otherHistorical)],['Detalle de pagos',clean(detail,paymentKeys)],
['Ingresos por plataforma',incomes],
['Liquidaciones',liquidations.map(l=>{const es=report.reconc.filter(e=>!voided(l)&&e['Liquidación ID']===l.id&&e.Esperado!==null);return {Plataforma:platform(l.plataforma),Corte:l.fecha_corte,Estado:l.estado,'Esperado registrado':es.length?total(es,'Esperado'):null,'Confirmado aplicado':es.length?total(es,'Confirmado aplicado'):null,'Cobertura':voided(l)?'Anulada o rechazada; no sumada':es.length?'Con cobro vinculado':'Sin cobro esperado vinculado'};})],
['Clientes liquidaciones',operations.map(o=>({Plataforma:platform(o.plataforma),Crédito:o.external_id,Cliente:o.cliente_nombre||'Sin dato',Identificación:o.cliente_documento||'Sin dato',Comercio:o.establishment_name,'Valor del crédito':cents(o.monto_credito)===null?null:cents(o.monto_credito)/100}))],
['Clientes historicos',historicalClients.map(h=>({Plataforma:platform(h.plataforma),Crédito:h.codigo_credito,Fecha:h.fecha_credito,Cliente:h.cliente_nombre||'Sin dato',Identificación:h.cliente_documento||'Sin dato',Comercio:h.establecimiento,Estado:h.estado,'Valor crédito (no giro)':cents(h.monto_credito)===null?null:cents(h.monto_credito)/100,'Ya en liquidaciones':(raw.liquidation_operations||[]).some(o=>platform(o.plataforma)===platform(h.plataforma)&&String(o.external_id)===String(h.codigo_credito))?'Sí; no sumar de nuevo':'No vinculado'}))],
['Historicos por mes',historicalMonthly(historical)],['Detalle historico',clean(historical,[...paymentKeys,'Crédito','Fecha del crédito','Fecha real pago','Fecha estimada de pago','Fecha para el informe','Criterio fecha'])],
['Por validar',clean(report.incomplete,[...paymentKeys,'Crédito','Fecha del crédito','Fecha real pago','Criterio fecha','Evidencia'])],
['Trazabilidad',[
...report.details.map(r=>({Sección:'Pagos registrados',...r})),...report.pending.map(r=>({Sección:'Por validar / histórico',...r})),...report.excluded.map(r=>({Sección:'Exclusiones',...r})),...report.reconc.map(r=>({Sección:'Cobros esperados',...r})),...report.deposits.map(r=>({Sección:'Abonos',...r})),...clean(liquidations,['id','plataforma','fecha_corte','estado']).map(r=>({...r,Sección:'Liquidaciones'})),...clean(historicalClients,['id','codigo_credito','plataforma','fecha_credito']).map(r=>({...r,Sección:'Clientes históricos'})),...clean(operations,['id','liquidation_id','external_id','plataforma']).map(r=>({...r,Sección:'Clientes liquidaciones'})),...(report.ledger||[]).map(r=>({...r,Sección:'Libro Banco'})),...report.sources.map(r=>({...r,Sección:'Cobertura'}))
]],
['Notas',[...(report.allyTransfers?.notes||[]),{Concepto:'Totales por persona',Detalle:'Una fila por identificación en todo el período, sin separar cuentas, meses ni plataformas. Incluye otras fuentes e históricos; no equivale al subtotal Giros por tercero, limitado a giros externos de aliados. No sumar ambas vistas. Total conocido suma pagos registrados e históricos declarados ya depurados por el informe; no equivale a total bancario confirmado. Los registros sin identificación se presentan aparte, sin unir personas por nombre.'},{Concepto:'Consulta UTC',Detalle:report.consultedAt||'No informada'},{Concepto:'Período',Detalle:from+' a '+to},{Concepto:'Conciliación entre hojas',Detalle:'Pagos por persona = pagos registrados por plataforma + otros pagos. Detalle de pagos contiene ambos grupos; Otros pagos detalle es una vista del mismo detalle, no se suma otra vez. Los históricos se mantienen separados. Otros históricos por mes está incluido en Históricos por mes; Personas por mes y Destinos por mes agrupan el mismo detalle. No sumar estas vistas entre sí.'},{Concepto:'Pagos',Detalle:'Totales por fecha real registrada. No modifica pagos, saldos ni movimientos.'},{Concepto:'Históricos',Detalle:report.calendarioHistorico?'El detalle conserva la fecha del crédito. Una fecha bancaria válida tiene prioridad. PayJoy se estima al día calendario siguiente. Para Aló Credit y KrediYA, la semana de ventas cierra el domingo y se paga el jueves posterior. Otras plataformas sin regla se muestran por fecha del crédito como referencia. Las fechas bancarias ilegibles o contradictorias quedan por validar sin sumar. Sin fecha válida de crédito ni de pago, el aviso no tiene período ni importe asignados. La hoja Clientes historicos se filtra por fecha del crédito.':'Declarados por Gerencia, separados de pagos registrados. Mes del crédito: no acredita mes del giro. Importes ausentes no se convierten en cero.'},{Concepto:'Ingresos',Detalle:'Ingresos activos por fecha bancaria, contados una vez. Aplicado corresponde a cortes seleccionados, incluso si el abono tiene otra fecha. Una liquidación no demuestra recepción bancaria.'},{Concepto:'Cobertura',Detalle:'Todas las liquidaciones del período consultadas. Sin cobro vinculado se indica sin dato, no cero. No certifica cobertura anual completa ni archivo listo para DIAN.'},{Concepto:'Terceros',Detalle:'El comprador del crédito no equivale al destinatario del giro. La identidad histórica requiere validación.'}]]];}
function allySections(report){return report.allyTransfers?(typeof module!=='undefined'?require('./giros-aliados-periodo.js'):root.KoraGirosAliados).sections(report.allyTransfers):[];}
async function workbook(ExcelJS,report,raw,logo,customSections){if(!logo.width||!logo.height)throw Error('Dimensiones del logo inválidas');const wb=new ExcelJS.Workbook();wb.creator='KORA · Creditek';const image=wb.addImage({base64:logo.base64,extension:'png'});for(const [name,rs] of (customSections||sections(report,raw))){const data=rs.length?rs:[{Resultado:'Sin registros para el período'}],keys=[...new Set(data.flatMap(r=>Object.keys(r)))],ws=wb.addWorksheet(name,{views:[{showGridLines:false}]});ws.columns=keys.map(k=>({width:name==='Notas'&&k==='Detalle'?100:/Total|Valor|Importe|registrado|aplicado/i.test(k)?24:30}));ws.addImage(image,{tl:{col:0,row:0},ext:{width:180,height:180*logo.height/logo.width}});ws.getRow(1).height=60;ws.getCell(3,1).value=name==='Totales por persona'?'Información exógena · Totales por persona':name;ws.getCell(3,1).font={bold:true,size:16,color:{argb:'FF102641'}};ws.getCell(4,1).value=report.period.from+' a '+report.period.to;const head=ws.getRow(6);head.values=keys;head.height=45;head.eachCell(c=>{c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF102641'}};c.font={bold:true,color:{argb:'FFFFFFFF'}};c.alignment={wrapText:true,vertical:'middle'};});for(const r of data){const row=ws.addRow(keys.map(k=>r[k]===null?'Sin dato':typeof r[k]==='object'?JSON.stringify(r[k]):r[k]??''));row.height=name==='Notas'?75:42;row.eachCell(c=>{c.font={bold:r.Estado==='TOTAL GIROS EXTERNOS REGISTRADOS',name:'Calibri',size:11,color:{argb:'FF102641'}};c.alignment={wrapText:true,vertical:'middle'};if(typeof c.value==='number')c.numFmt=customSections&&/^(Cobro esperado|Recibido aplicado|Giros a aliados|Pagos a aliados|Utilidad de Creditek|Valor aplicado|Valor sin aplicar|Valor$|Total girado$)/.test(keys[c.col-1])?'"$" #,##0;[Red]-"$" #,##0':Number.isInteger(c.value)?'#,##0;[Red]-#,##0':'#,##0.00;[Red]-#,##0.00';if(['Giros por tienda','Giros por tercero','Detalle giros del período','Giros por validar','Giros excluidos'].includes(name)&&['Total girado','Valor','Importe total del pago'].includes(keys[c.col-1])&&typeof c.value==='number')c.numFmt='"$" #,##0.00;[Red]-"$" #,##0.00';if(row.number%2)c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFEAF9FA'}};});}if(name==='Totales por persona'&&rs.length){const footer=ws.addRow(keys.map(k=>k==='Persona'?'TOTAL GENERAL CONOCIDO':k==='Identificación'?'':k==='Estado'?(rs.some(r=>r['Importes pendientes'])?'Incompleto: faltan importes; ver pendientes':'Identificados; sin identificar en hoja separada'):rs.reduce((sum,r)=>sum+(cents(r[k])||0),0)/100));footer.height=42;footer.eachCell((c,col)=>{c.font={bold:true,color:{argb:'FF102641'}};c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFCEF2F3'}};c.alignment={wrapText:true,vertical:'middle'};if(typeof c.value==='number')c.numFmt=keys[col-1]==='Importes pendientes'?'#,##0':'#,##0.00;[Red]-#,##0.00';});}ws.autoFilter={from:{row:6,column:1},to:{row:6+data.length,column:keys.length}};}return wb;}
async function download(report,raw){if(!document.getElementById('annualDownload'))throw Error('No se encontró el panel de descarga');if(!root.ExcelJS)throw Error('No se cargó el generador Excel. Recarga e inténtalo de nuevo.');const response=await fetch('/creditek/shared/branding/creditek-logo.png');if(!response.ok)throw Error('No se pudo cargar el logo');const blob=await response.blob();const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(blob);});const img=new Image();img.src=base64;await img.decode();const wb=await workbook(root.ExcelJS,report,raw,{base64,width:img.naturalWidth,height:img.naturalHeight});const file=new Blob([await wb.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});const url=URL.createObjectURL(file),a=document.createElement('a');a.href=url;a.download=`KORA-Exogena-${report.period.from}-${report.period.to}.xlsx`;a.textContent='Guardar Excel de exógena';const box=document.getElementById('annualDownload');box.replaceChildren(a);box.hidden=false;a.click();setTimeout(()=>URL.revokeObjectURL(url),3600000);}
async function downloadCommission(report,raw){
 if(!root.ExcelJS)throw Error('No se cargó el generador Excel. Recarga e inténtalo de nuevo.');
 const data=root.KoraComisionAliados.build(raw,report.period.from,report.period.to);
 const response=await fetch('/creditek/shared/branding/creditek-logo.png');if(!response.ok)throw Error('No se pudo cargar el logo');
 const blob=await response.blob();const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(blob);});const img=new Image();img.src=base64;await img.decode();
 const sheets=[...allySections(report),['Comisión por liquidación',data.results],['Cobros aplicados',data.receipts],['Giros por corte',data.payments],['Pendientes',data.warnings],['Notas',[...(report.allyTransfers?.notes||[]),...data.notes]]];
 const wb=await workbook(root.ExcelJS,report,raw,{base64,width:img.naturalWidth,height:img.naturalHeight},sheets);
 const file=new Blob([await wb.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),url=URL.createObjectURL(file),a=document.createElement('a');a.href=url;a.download=`KORA-Comision-Aliados-${report.period.from}-${report.period.to}.xlsx`;a.click();setTimeout(()=>URL.revokeObjectURL(url),3600000);
}
async function girosLogo(){
 if(!root.ExcelJS)throw Error('No se cargó el generador Excel. Recarga e inténtalo de nuevo.');

 const response=await fetch('/creditek/shared/branding/creditek-logo.png');if(!response.ok)throw Error('No se pudo cargar el logo');
 const blob=await response.blob();const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(blob);});const img=new Image();img.src=base64;await img.decode();
 return {base64,width:img.naturalWidth,height:img.naturalHeight};
}
async function saveGiros(wb,filename){
 const file=new Blob([await wb.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
 const url=URL.createObjectURL(file),a=document.createElement('a');
 a.href=url;
 a.download=filename;
 a.click();
 setTimeout(()=>URL.revokeObjectURL(url),3600000);
}
async function liquidadoWorkbook(ExcelJS,report,logo){
 const wb=await workbook(ExcelJS,report,{},logo,report.sheets);
 wb.eachSheet(ws=>{
   ws.getColumn(1).width=44;
   ws.eachRow((row,i)=>{
     if(i<=6)return;
     row.eachCell(c=>{
       if(typeof c.value==='number')c.numFmt='"$" #,##0.00;[Red]-"$" #,##0.00';
       if(row.getCell(1).value==='TOTAL')c.font={...c.font,bold:true};
     });
   });
 });
 return wb;
}
async function downloadLiquidado(report){
 const wb=await liquidadoWorkbook(root.ExcelJS,report,await girosLogo());
 await saveGiros(wb,`KORA-Liquidaciones-Aliados-${report.period.from}-${report.period.to}.xlsx`);
}
async function downloadGiros(report,raw){
 const logo=await girosLogo();
 const sheets=[...allySections(report),['Notas',report.allyTransfers.notes]];
 const wb=await workbook(root.ExcelJS,report,raw,logo,sheets);
 await saveGiros(wb,`KORA-Giros-Aliados-${report.period.from}-${report.period.to}.xlsx`);
}

function executiveSections(portfolio){
 const {tiendas,detalle,historicos,total:acumulado,totalOrdenes,totalHistorico,ordenes,registros}=portfolio;
 if(![acumulado,totalOrdenes,totalHistorico].every(Number.isFinite) ||
    total(tiendas,'total')!==acumulado || total(detalle,'valor')!==totalOrdenes ||
    total(historicos,'valor')!==totalHistorico || cents(totalOrdenes)+cents(totalHistorico)!==cents(acumulado)){
   throw Error('El detalle de los giros no coincide con el acumulado. Vuelve a consultar.');
 }
 const clients=new Map();
 for(const t of tiendas){
   const name=String(t.cliente||t.tienda).trim(),key=name.toLocaleUpperCase('es-CO');
   const group=clients.get(key)||{name,stores:0,amount:0};
   group.stores++;
   group.amount+=cents(t.total);
   clients.set(key,group);
 }
 const byAmount=(a,b)=>b[2]-a[2]||a[0].localeCompare(b[0],'es');
 const paymentNumbers=new Map();
 const payments=detalle.map(d=>{
   if(!paymentNumbers.has(d.pago))paymentNumbers.set(d.pago,paymentNumbers.size+1);
   return [d.fecha,d.tienda,platform(d.plataforma),paymentNumbers.get(d.pago),d.valor];
 });
 const history=historicos.map(h=>[h.fecha,h.tienda,platform(h.plataforma),h.registros,h.nota||'',h.valor]);
 const note=`El total incluye ${ordenes} giros con orden y ${registros} créditos históricos declarados pagados sin orden. Las fechas históricas se estiman cuando falta la fecha bancaria.`;
 return [
   {name:'Por tienda',title:'Giros por tienda',widths:[41,41,33],note,
    headers:['Cliente comercial','Tienda','Total acumulado (COP)'],amount:acumulado,
    rows:tiendas.map(t=>[t.cliente||t.tienda,t.tienda,t.total]).sort(byAmount)},
   {name:'Por cliente',title:'Giros por cliente',widths:[51,29,35],note,
    headers:['Cliente comercial','N.º de tiendas','Total acumulado (COP)'],amount:acumulado,
    rows:[...clients.values()].map(c=>[c.name,c.stores,c.amount/100]).sort(byAmount)},
   {name:'Detalle',title:'Giros con orden',widths:[22,40,23,17,27],amount:totalOrdenes,
    headers:['Fecha de giro','Tienda','Plataforma','N.º de giro','Valor (COP)'],rows:payments,
    note:'Los giros se numeran dentro del informe. Si una orden cubre varias tiendas, cada fila muestra el importe que corresponde a esa tienda.'},
   {name:'Histórico declarado',title:'Histórico declarado',widths:[23,38,20,15,44,27],amount:totalHistorico,
    headers:['Fecha de referencia','Tienda','Plataforma','Créditos','Notas','Valor (COP)'],rows:history,
    note:'Estos pagos ya se incluyen en el acumulado. Si falta la fecha bancaria, se estima según el calendario de la plataforma.'}
 ];
}

function executiveWorkbook(ExcelJS,portfolio,logo){
 const sheets=executiveSections(portfolio);
 const wb=new ExcelJS.Workbook();
 wb.creator='KORA · Creditek';
 const image=wb.addImage({base64:logo.base64,extension:'png'});
 const navy='FF0B1E3D',teal='FF007D85',white='FFFFFFFF';
 const fill=argb=>({type:'pattern',pattern:'solid',fgColor:{argb}});
 const currency='"$" #,##0.00;[Red]-"$" #,##0.00;"$" 0.00';
 for(const [index,sheet] of sheets.entries()){
   const summary=index<2;
   const ws=wb.addWorksheet(sheet.name,{views:[{showGridLines:false,state:'frozen',ySplit:10}],
     pageSetup:{orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'10:10'}});
   ws.columns=sheet.widths.map(width=>({width}));
   const end=sheet.headers.length;
   ws.addImage(image,{tl:{col:0,row:0},ext:{width:110,height:110*logo.height/logo.width}});
   ws.getRow(1).height=22;
   ws.getRow(2).height=20;
   function banner(row,text,size,color,height){
     ws.mergeCells(row,1,row,end);
     const cell=ws.getCell(row,1);
     cell.value=text;
     cell.font={bold:row===3,size,color:{argb:color}};
     cell.alignment={vertical:'middle',wrapText:true,indent:1};
     ws.getRow(row).height=height;
   }
   banner(3,sheet.title+' · '+portfolio.nombre,18,navy,34);
   banner(4,portfolio.desde+' a '+portfolio.hasta+' · Todas las plataformas',11,teal,23);
   banner(9,sheet.note,10,navy,36);
   const last=10+sheet.rows.length;
   const letter=ws.getColumn(end).letter;
   function metric(left,right,label,value){
     for(const n of [6,7]){
       if(left!==right)ws.mergeCells(n,left,n,right);
       const cell=ws.getCell(n,left);
       cell.value=n===6?label:value;
       cell.fill=fill(navy);
       cell.font={bold:true,size:n===6?10:16,color:{argb:white}};
       cell.alignment={vertical:'middle',indent:1};
       ws.getRow(n).height=n===6?22:28;
     }
   }
   // ExcelJS drops a cached result of zero on import. Keep empty periods readable.
   const amount=sheet.amount===0?0:{formula:`ROUND(SUM(${letter}11:${letter}${last}),2)`,result:sheet.amount};
   metric(1,summary?1:2,summary?'TOTAL ACUMULADO · COP':'TOTAL DE ESTA HOJA · COP',amount);
   ws.getCell('A7').numFmt=currency;
   if(summary){
     metric(2,2,'CLIENTES',sheets[1].rows.length);
     metric(3,3,'TIENDAS',portfolio.tiendas.length);
   }else{
     metric(3,end,index===2?'GIROS DISTINTOS':'CRÉDITOS HISTÓRICOS',index===2?portfolio.ordenes:portfolio.registros);
   }
   const head=ws.getRow(10);
   head.values=sheet.headers;
   head.height=28;
   head.eachCell(c=>{
     c.fill=fill(teal);
     c.font={bold:true,color:{argb:white}};
     c.alignment={vertical:'middle',indent:1};
   });
   for(const data of sheet.rows){
     const row=ws.addRow(data);
     row.height=summary?30:44;
     row.eachCell((cell,col)=>{
       if(row.number%2===0)cell.fill=fill('FFF2F7F8');
       cell.font={bold:col===end,size:11,color:{argb:navy}};
       cell.alignment={vertical:'middle',wrapText:true,indent:1};
       if(col===end)cell.numFmt=currency;
     });
   }
   if(last>10)ws.autoFilter={from:{row:10,column:1},to:{row:last,column:end}};
   else banner(11,'Sin registros en el período seleccionado.',11,navy,28);
   if(index===3 && portfolio.pendientes?.length){
     banner(Math.max(last,11)+2,'Históricos por revisar · excluidos del total',12,navy,30);
     for(const p of portfolio.pendientes){
       const r=ws.addRow([p.Referencia,p.Tienda,p.Plataforma,1,p.Motivo,p.Valor??'Sin dato']);
       r.height=48;
       r.alignment={vertical:'middle',wrapText:true};
       r.getCell(end).numFmt=currency;
     }
   }
 }
 return wb;
}

async function downloadExecutive(portfolio){
 const logo=await girosLogo();
 const wb=executiveWorkbook(root.ExcelJS,portfolio,logo);
 const name=portfolio.nombre.replace(/[^\p{L}\p{N}]+/gu,'-');
 await saveGiros(wb,`KORA-Giros-${name}-${portfolio.desde}-${portfolio.hasta}.xlsx`);
}
const api={downloadLiquidado,liquidadoWorkbook,platform,sections,monthly,personTotals,allyDirectory,workbook,download,downloadCommission,downloadGiros,executiveSections,executiveWorkbook,downloadExecutive};if(typeof module!=='undefined')module.exports=api;else root.KoraExogenaWorkbook=api;
})(typeof window!=='undefined'?window:globalThis);
