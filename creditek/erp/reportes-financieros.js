(function(){'use strict';
const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const bank=$('bankIncome');
if(bank)window.KoraBankIncome=start;
else {
  const env=window.__KORA_ENV__;
  start(supabase.createClient(env.KORA_ERP_SUPABASE_URL,env.KORA_ERP_SUPABASE_ANON_KEY));
}
function start(sb){
const root=bank||document;
const tables={
 banco_creditek_movimientos:'*',banco_creditek_cuentas:'*',banco_creditek_pagos_proveedor:'*',banco_creditek_aplicaciones_proveedor:'*',
 proveedores:'id,nombre,nit',facturas_proveedor:'id,proveedor_id,numero,fecha,saldo',
 payment_orders:'*',payment_items:'*',liquidation_beneficiaries:'id,nombre,identificacion,origen_codigo,activo',
 payment_dispatch_items:'id,dispatch_id,snapshot',payment_dispatches:'id,consecutive',
 liquidation_operations:'id,liquidation_id,plataforma,external_id,operation_at,establishment_name,origen_codigo,cliente_documento,cliente_nombre,monto_credito,tipo_establecimiento,reconocida,ejecutivo_id,utilidad_creditek',liquidations:'id,plataforma,fecha_corte,estado,approved_at,operaciones_aliados',aliados_reversiones:'id,liquidation_id,original_operation_id',
 financial_entries:'*',treasury_movements:'*',abonos_clientes_b2b_destino:'*',
 cobros_expected:'*',cobros_deposits:'*',cobros_allocations:'*',
 origenes:'codigo,nombre,tipo,activo,aliases',
 creditos_historicos_plataforma:'id,plataforma,codigo_credito,fecha_credito,cliente_nombre,cliente_documento,monto_credito,estado,establecimiento,archivo_origen,pago_neto_historico,historico_inicial,pagado_antes_inicio,tipo_establecimiento,calculo_historico_estado,politica_historica_snapshot,datos_origen'
};let report=null,raw=null,stamp='',busy=false,sessionEpoch=0;
const executiveColumns = {
  payment_orders:'id,liquidation_id,valor,estado,fecha_pagada,payment_kind,cutoff_snapshot,platform_snapshot,bank_snapshot',
  payment_items:'id,payment_order_id,operation_id,concepto,valor',
  liquidation_operations:'id,liquidation_id,plataforma,external_id,establishment_name,origen_codigo,tipo_establecimiento,reconocida',
  banco_creditek_cuentas:'id,numero_cuenta',
  origenes:'codigo,nombre,tipo,activo,aliases,ejecutivo_id',
  aliados:'id,nombre_comercial,ejecutivo_id',
  aliados_sedes:'id,aliado_id,origen_codigo,nombre',
  creditos_historicos_plataforma:[
    'id,plataforma,codigo_credito,fecha_credito,estado,establecimiento,pago_neto_historico',
    'tipo_establecimiento,pagado_antes_inicio,ejecutivo_historico_id',
    'origen:datos_origen->>origen_codigo,fecha_real:datos_origen->>fecha_real_pago',
    'origen_snapshot:politica_historica_snapshot->>origen_codigo',
    'asociado:politica_historica_snapshot->origen_asociado',
    'fecha_banco:politica_historica_snapshot->>fecha_pago_bancario'
  ].join(',')
};
const fuentes = {
  ingresos: [],
  liquidado: [],
  executive: Object.keys(executiveColumns),
  giros: ['payment_orders','payment_items','liquidation_operations','banco_creditek_cuentas'],
  bank: ['banco_creditek_movimientos','banco_creditek_cuentas','banco_creditek_pagos_proveedor','banco_creditek_aplicaciones_proveedor',
    'facturas_proveedor','proveedores','payment_orders','liquidation_beneficiaries','payment_dispatch_items','payment_dispatches',
    'financial_entries','treasury_movements','cobros_deposits','abonos_clientes_b2b_destino'],
  reconciliation: ['cobros_expected','cobros_deposits','cobros_allocations'],
  commission: ['liquidations','liquidation_operations','payment_orders','payment_items','cobros_expected','cobros_deposits',
    'cobros_allocations','aliados_reversiones','creditos_historicos_plataforma','banco_creditek_cuentas'],
  annual: Object.keys(tables),
  review: Object.keys(tables),
};
function disable(value){
  root.querySelectorAll('[data-export]').forEach(button=>{
    button.hidden = !report || button.dataset.export !== $('kind').value;
    button.disabled = value || button.hidden;
  });
}
function limpiar(){
  report=null; raw=null;
  $('results').hidden=true;
  if(!bank){$('annualDownload').replaceChildren(); $('annualDownload').hidden=true;}
  $('coverage').replaceChildren(); $('preview').replaceChildren();
  window.KoraBankReview?.reset();
  disable(true);
}
function bloquear(value){
  busy=value;
  for(const id of ['load','kind','from','to','incomePlatform']) if($(id))$(id).disabled=value;
  if(!bank)$('support-file').disabled=value;
  if(!bank)$('executive').disabled=value || $('kind').value!=='executive';
}
async function all(table,columns){let out=[],expected=null;for(let start=0;;start+=500){let q=sb.from(table).select(columns,{count:'exact'});if(table==='banco_creditek_aplicaciones_proveedor')q=q.order('solicitud_id').order('orden').order('factura_id');else q=q.order(table==='origenes'?'codigo':'id');q=q.range(start,start+499);const {data,error,count}=await q;if(error)throw Error(table+': '+error.message);if(expected!==null&&count!==expected)throw Error('Los datos cambiaron durante la consulta. Vuelve a consultar.');expected=count;out.push(...data);if(data.length<500){if(out.length!==expected)throw Error('Consulta incompleta de '+table);return out;}}}
function showTable(title,rs,open=false){if(!rs.length)return `<p>${esc(title)}: sin registros para el período.</p>`;const keys=[...new Set(rs.flatMap(r=>Object.keys(r)))];return `<details${open?' open':''}><summary>${esc(title)} · ${rs.length} registros</summary><p>${open?'Resumen completo del período.':'Vista previa: primeros 30. Excel incluye todos los registros.'}</p><div class="scroll"><table><thead><tr>${keys.map(k=>'<th>'+esc(k)+'</th>').join('')}</tr></thead><tbody>${(open?rs:rs.slice(0,30)).map(r=>'<tr>'+keys.map(k=>'<td>'+esc(typeof r[k]==='number'&&/Total girado|^Valor$|^Importe total del pago$/.test(k)?new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:0,maximumFractionDigits:0}).format(r[k]):r[k]??'Sin dato')+'</td>').join('')+'</tr>').join('')}</tbody></table></div></details>`}
function showGiros(g){
 const currency=new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:0,maximumFractionDigits:0});
 return `<p>Giros del ${esc(g.from)} al ${esc(g.to)}, por fecha del pago. Solo tiendas aliadas. Pantalla en pesos enteros; Excel conserva los centavos.</p><div class="cards"><article><small>Total girado registrado</small><strong>${esc(currency.format(g.total))}</strong><small>${g.count} giros externos incluidos</small></article><article><small>Tiendas aliadas</small><strong>${g.stores.length}</strong></article><article><small>Por validar / excluidos</small><strong>${g.pending.length} / ${g.excluded.length}</strong><small>No están sumados al total</small></article></div><p>El tercero mostrado es el titular conservado en el pago. Su identidad fiscal debe validarse con el RUT. Históricos sin fecha comprobada y traslados internos quedan separados. Los giros son brutos, sin netear reintegros. Un pago puede aparecer en varias tiendas; el total cuenta pagos distintos.</p>`+showTable('Total girado por tienda aliada',g.stores,true)+showTable('Total girado por tercero registrado',g.thirdParties,true)+showTable('Detalle de giros',g.detail)+showTable('Giros por validar',g.pending)+showTable('Traslados internos y otras exclusiones',g.excluded);
}
let selectionVersion=0;
async function cargarEjecutivos(){
  const version=++selectionVersion;
  const enabled=$('kind').value==='executive';
  $('executive-filter').hidden=!enabled;
  $('executive').disabled=true;
  $('executive').replaceChildren(new Option('Selecciona un ejecutivo',''));
  $('load').disabled=enabled;
  if(!enabled)return;
  try{
    const list=await all('ejecutivos','id,nombre');
    if(version!==selectionVersion)return;
    if(!list.length)throw Error('No hay ejecutivos disponibles.');
    list.sort((a,b)=>a.nombre.localeCompare(b.nombre,'es'));
    for(const row of list)$('executive').add(new Option(row.nombre,row.id));
    $('executive').disabled=false;
    $('load').disabled=false;
  }catch(error){
    if(version===selectionVersion)$('status').textContent='Vuelve a seleccionar el informe para reintentar. '+error.message;
  }
}

function prepareExecutive(data,from,to){
  for(const h of data.creditos_historicos_plataforma){
    h.datos_origen={origen_codigo:h.origen,fecha_real_pago:h.fecha_real};
    h.politica_historica_snapshot={origen_codigo:h.origen_snapshot,origen_asociado:h.asociado,fecha_pago_bancario:h.fecha_banco};
  }
  const option=$('executive').selectedOptions[0];
  const transfers=KoraGirosAliados.build(data,from,to);
  const portfolio=KoraGirosEjecutivo.build(data,transfers,{id:option.value,nombre:option.textContent});
  return {
    portfolio, executiveId:option.value,
    sources:Object.entries(data).map(([Fuente,rows])=>({Fuente,Registros:rows.length}))
  };
}

function showExecutive(p){
  const cop=new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:0,maximumFractionDigits:0});
  const rows=p.tiendas.map(t=>({'Cliente comercial':t.cliente,Tienda:t.tienda,'Total acumulado':cop.format(t.total)}));
  return '<div class="cards"><article><small>Total acumulado · '+esc(p.nombre)+'</small><strong>'+
    esc(cop.format(p.total))+'</strong><small>'+p.ordenes+' órdenes y '+p.registros+
    ' créditos históricos declarados pagados sin orden. Excel conserva los centavos y señala las fechas estimadas.</small></article></div>'+
    showTable('Acumulado por tienda',rows,true)+
    (p.pendientes.length?showTable('Históricos por revisar · excluidos del total',p.pendientes):'');
}
async function load(event){
  event.preventDefault();
  if(busy) return;
  limpiar();
  const epoch=sessionEpoch,platform=$('incomePlatform')?.value,kind=$('kind').value, f=$('from').value, t=$('to').value;
  const executiveId=$('executive')?.value;
  if(Boolean(bank)!==(kind==='ingresos'))return;
  if(kind==='executive'&&!executiveId)return;
  if(!Object.hasOwn(fuentes,kind)) return;
  bloquear(true);
  $('status').className='';
  try{
    KoraFinancialReports.build({},f,t);
    if(kind==='ingresos'){
      $('status').textContent='Consultando extractos informativos…';
      const documents=await all('ingresos_plataformas_extractos','id,cuenta_referencia,mes,archivo,archivo_sha256,contenido_sha256,cantidad,abonos');
      if(!documents.length)throw Error('No hay extractos informativos disponibles para tu sesión.');
      if(epoch!==sessionEpoch||kind!==$('kind').value||f!==$('from').value||t!==$('to').value||platform!==$('incomePlatform').value)throw Error('Los filtros cambiaron. Vuelve a consultar.');
      const income=KoraIngresosPlataformas.build(KoraIngresosPlataformas.archive(documents),f,t,platform);
      if(income.months.every(m=>!m.covered)){
        $('status').textContent='Sin extractos para el período seleccionado.';
        return;
      }
      raw={documents};stamp=new Date().toISOString();
      report={period:{from:f,to:t},platform,income,consultedAt:stamp};
      $('preview').innerHTML='<h2>Abonos según extractos</h2>'+KoraIngresosInforme.render(income,showTable,documents[0].cuenta_referencia);
      $('coverage').innerHTML=showTable('Extractos documentales',documents.map(d=>({Cuenta:d.cuenta_referencia,Mes:d.mes,Archivo:d.archivo,'SHA-256 del archivo':d.archivo_sha256,'Abonos documentales':d.cantidad})))+'<p>Consulta exclusivamente informativa. Solo se incluyen extractos documentales. Un mes sin extracto no equivale a cero ingresos.</p>';
      $('status').textContent='Período consultado: '+f+' a '+t+'. Sin movimientos operativos.';
      $('results').hidden=false;disable(false);return;
    }

    const data={};
    const columns=kind==='liquidado'?KoraLiquidado.columns:kind==='annual'?{
      ...tables,
      aliados:'id,nombre_comercial,razon_social,identificacion,email,telefono',
      aliados_sedes:'id,aliado_id,origen_codigo,nombre,direccion,ciudad'
    }:kind==='executive'?executiveColumns:tables;
    const names=kind==='liquidado'?Object.keys(columns):kind==='annual'?[...fuentes.annual,'aliados','aliados_sedes']:fuentes[kind];
    for(let i=0;i<names.length;i+=3){
      $('status').textContent='Consultando el informe…';
      await Promise.all(names.slice(i,i+3).map(async name=>{data[name]=await all(name,columns[name]);}));
    }
    if(epoch!==sessionEpoch||kind!==$('kind').value||f!==$('from').value||t!==$('to').value||executiveId!==$('executive').value) throw Error('Los filtros cambiaron. Vuelve a consultar.');
    raw=data;
    if(kind==='liquidado'){
      const file=$('support-file').files[0];
      let book;
      if(file){
        if(file.size>5*1024*1024)throw Error('El Excel de apoyo supera 5 MB.');
        const parsed=XLSX.read(await file.arrayBuffer(),{type:'array',sheets:['Detalle','Banco'],sheetRows:25000,cellFormula:false});
        book=Object.fromEntries(['Detalle','Banco'].map(name=>[name,parsed.Sheets[name]&&XLSX.utils.sheet_to_json(parsed.Sheets[name],{header:1,range:'A1:L25000',blankrows:true})]));
        if(epoch!==sessionEpoch||file!==$('support-file').files[0])throw Error('Vuelve a consultar.');
      }
      const sheets=KoraLiquidado.build(data,f,t,book);
      report={period:{from:f,to:t},sheets};
      const fmt=new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:0,maximumFractionDigits:0});
      const pretty=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,typeof v==='number'?fmt.format(v):v])));
      $('preview').innerHTML='<h2>Liquidaciones a aliados</h2><p>Pantalla en pesos enteros. El Excel conserva los centavos. Por corte del lote o fecha histórica estimada. Los históricos declarados se incluyen aunque falte el cruce bancario. Cada vista agrupa las mismas partidas.</p>'+
        sheets.slice(0,3).map(([name,rs])=>showTable(name,pretty(rs),true)).join('')+
        showTable('Por revisar',sheets[6][1]);
      $('coverage').textContent='Pagado al aliado. Si falta el receptor histórico, se usa el beneficiario único del comercio según Gerencia. La hoja Detalle indica la fuente. Banco compara movimientos internos de KORA y no certifica el extracto.';
      $('status').textContent='Período '+f+' a '+t+' · '+sheets[3][1].length+' partidas.';
      $('results').hidden=false;disable(false);return;
    }
    report=kind==='executive'?prepareExecutive(data,f,t):KoraFinancialReports.build(data,f,t,{calendarioHistorico:kind==='annual'});
    stamp=new Date().toISOString();
    report.period={from:f,to:t}; report.consultedAt=stamp;
    if(['annual','commission','giros'].includes(kind))report.allyTransfers=KoraGirosAliados.build(data,f,t);
    if(kind==='annual')report.allyDirectory=KoraExogenaWorkbook.allyDirectory(report,raw);
    const title=$('kind').selectedOptions[0].textContent;
    const previews = {
      executive:()=>showExecutive(report.portfolio),
      bank:()=>showTable('Libro de Banco',report.ledger),
      reconciliation:()=>showTable('Esperado frente a confirmado',report.reconc)+showTable('Abonos',report.deposits),
      giros:()=>showGiros(report.allyTransfers),
      annual:()=>showGiros(report.allyTransfers)+showTable('Datos de aliados',report.allyDirectory)+showTable('Pagos registrados por tercero',report.summary)+showTable('Históricos reconstruidos por tercero',report.historical)+showTable('Pendientes de validación',report.pending),
      commission:()=>showGiros(report.allyTransfers)+showTable('Comisión por liquidación',KoraComisionAliados.build(raw,f,t).results),
      review:()=>'',
    };
    $('preview').innerHTML='<h2>'+esc(title)+'</h2>'+previews[kind]();
    $('coverage').innerHTML=showTable('Cobertura de fuentes',report.sources);
    if(kind==='annual') $('coverage').insertAdjacentHTML('afterbegin','<p>Las hojas Giros resumen solo pagos externos de aliados por fecha de pago. Totales por persona incluye otras fuentes e históricos y no equivale a ese subtotal; no sumar ambas vistas. Base de revisión anual. En los créditos históricos se usa primero la fecha real de pago y después la estimada por plataforma. PayJoy se estima al día siguiente. En Aló Credit y KrediYA la semana cierra el domingo y se paga el jueves posterior. Las fechas ilegibles o contradictorias quedan por validar sin sumar. Para plataformas sin regla se usa el período de la venta como referencia. Verifica pendientes y exclusiones antes de presentar.</p>');
    if(kind==='review') window.KoraBankReview.mount({report,raw,stamp,appendSheet:sheet});
    $('status').textContent='Período consultado: '+f+' a '+t+'.';
    $('results').hidden=false;
    disable(false);
  }catch(error){
    limpiar(); $('status').textContent='No se generó el informe: '+error.message; $('status').className='error';
  }finally{bloquear(false);}
}
function sheet(wb,name,rs){const clean=rs.map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,v!==null&&typeof v==='object'?JSON.stringify(v):v??'Sin dato'])));const ws=XLSX.utils.json_to_sheet(clean.length?clean:[{Resultado:'Sin registros'}]);for(const [address,cell] of Object.entries(ws)){if(!address.startsWith('!')&&typeof cell.v==='string'){cell.t='s';delete cell.f;}}ws['!cols']=Object.keys(clean[0]||{Resultado:0}).map(()=>({wch:25}));if(ws['!ref'])ws['!autofilter']={ref:ws['!ref']};XLSX.utils.book_append_sheet(wb,ws,name.slice(0,31));}
async function exportReport(kind){
  if(!report||!raw||busy||kind!==$('kind').value||report.period.from!==$('from').value||report.period.to!==$('to').value)return;
  if(kind==='ingresos'){if(!window.XLSX){$('status').textContent='Excel no está disponible. Recarga la página y vuelve a intentar.';return;}if(report.platform!==$('incomePlatform').value)return;const wb=XLSX.utils.book_new(),r=report.income,data=KoraIngresosInforme.rows(r);
    sheet(wb,'Leer primero',[{Informe:r.book?'Libro de abonos':'Abonos por remitente',
      Remitente:r.selected==='meico'?'Meico':KoraIngresosPlataformas.names[r.selected]||'Todos',
      Desde:r.from,Hasta:r.to,Cuenta:raw.documents[0].cuenta_referencia,'Consultado UTC':stamp,
      ...(r.book?{'Total bruto COP':r.book.total/100,Abonos:r.book.rows.length,
        'Por identificar COP':r.book.unknown/100,'Reversos y devoluciones COP':r.book.returned/100}:{}),
      Alcance:'Cada abono se suma una vez. Las hojas de detalle y los subtotales están incluidos en el total.',
      'Meses sin extracto':r.missingMonths.join(', ')||'Ninguno','Confirmaciones manuales':'No consultadas.'}]);
    if(r.book)for(const [name,key] of [['Por origen','origenes'],['Libro por mes','mensual'],['Libro completo','libro'],['Por identificar','sinOrigen']])sheet(wb,name,data[key]);
    if(r.selected!=='meico')for(const [name,key] of [['Por plataforma','resumen'],['Por mes','meses'],['Abonos del extracto','detalle']])sheet(wb,name,data[key]);
    if(r.book)sheet(wb,'Otros remitentes',data.pendientes);
    if(!r.selected||r.selected==='meico'){
      sheet(wb,'Meico por mes',[...data.mesesMeico,{Mes:'Total disponible',Cobertura:r.missingMonths.length?'Parcial':'Completa',Abonos:r.meico.length,'Meico COP':r.meicoTotal/100}]);
      sheet(wb,'Abonos Meico',data.meico);
    }
    for(const ws of Object.values(wb.Sheets)){
      if(!ws['!ref'])continue;
      const range=XLSX.utils.decode_range(ws['!ref']);
      for(let c=0;c<=range.e.c;c++){
        const title=String(ws[XLSX.utils.encode_cell({r:0,c})]?.v||'');
        if(/Concepto|Texto del banco|Respaldo|Alcance|Extracto|Origen/.test(title))ws['!cols'][c]={wch:52};
        if(title.endsWith(' COP'))for(let i=1;i<=range.e.r;i++){
          const cell=ws[XLSX.utils.encode_cell({r:i,c})];
          if(cell?.t==='n')cell.z='"$" #,##0.00';
        }
      }
    }
    XLSX.writeFile(wb,`KORA-Abonos-Banco-${r.from}-${r.to}.xlsx`);return;}
  if(kind==='executive'&&report.executiveId!==$('executive').value)return;
  if(['executive','annual','commission','giros','liquidado'].includes(kind)){
    bloquear(true);
    disable(true);
    try{
      if(kind==='liquidado')await KoraExogenaWorkbook.downloadLiquidado(report);
      else if(kind==='executive')await KoraExogenaWorkbook.downloadExecutive(report.portfolio);
      else if(kind==='giros')await KoraExogenaWorkbook.downloadGiros(report,raw);
      else if(kind==='commission')await KoraExogenaWorkbook.downloadCommission(report,raw);
      else await KoraExogenaWorkbook.download(report,raw);
      const messages={
        liquidado:'Excel de liquidaciones generado.',
        executive:'Excel por ejecutivo descargado.',giros:'Resumen de giros descargado.',
        commission:'Informe de comisión descargado.',annual:'Excel preparado. Si no se abrió la descarga, usa Guardar Excel de exógena.'
      };
      $('status').textContent=messages[kind];
    }catch(e){$('status').textContent='No se generó el Excel: '+e.message;}
    finally{bloquear(false);disable(false);}
    return;
  }
  const wb=XLSX.utils.book_new();sheet(wb,'Leer primero',[{Informe:kind,Desde:report.period.from,Hasta:report.period.to,'Consultado UTC':stamp,Fuente:'KORA','Alcance':'Solo lectura. Base de revisión, no archivo DIAN. No certifica cobertura anual completa.','Históricos':'Declarados por Gerencia; sin fecha real se agrupan por fecha crédito. Separados de pagos registrados.','Banco':'Aperturas, ajustes y reversos son registros separados. Confirmación no equivale a conciliación de extracto.','Identidad':'Snapshot del pago cuando existe; ficha actual o asociación histórica deben validarse.','Soportes':'Rutas de referencia privadas; acceder con sesión autorizada de KORA.'}]);
if(kind==='bank'){sheet(wb,'Resumen',report.bankSummary);sheet(wb,'Libro Banco',report.ledger);sheet(wb,'Cuentas y cortes',raw.banco_creditek_cuentas);sheet(wb,'Aplicacion facturas',raw.banco_creditek_aplicaciones_proveedor);sheet(wb,'Facturas proveedor',raw.facturas_proveedor);}
if(kind==='reconciliation'){sheet(wb,'Resumen conciliacion',report.reconciliationSummary);sheet(wb,'Esperado y confirmado',report.reconc);sheet(wb,'Abonos y evidencia',report.deposits);const ids=new Set(report.reconc.map(x=>x.ID)),deps=new Set(report.deposits.map(x=>x.ID));sheet(wb,'Aplicaciones',raw.cobros_allocations.filter(x=>ids.has(x.expected_id)||deps.has(x.deposit_id)));}
sheet(wb,'Cobertura',report.sources);XLSX.writeFile(wb,`KORA-${kind==='annual'?'Exogena':kind==='bank'?'Libro-Banco':'Conciliacion'}-${report.period.from}-${report.period.to}.xlsx`);}
async function init(){try{const {data:{session},error}=await sb.auth.getSession();if(error)throw error;if(!session)throw Error('Inicia sesión en KORA para consultar.');const {data:p,error:e}=await sb.from('perfiles').select('id,rol,activo').eq('id',session.user.id).single();if(e)throw e;if(!p?.activo||!['gerencia','auditoria'].includes(p.rol)||!['d1782db6-bacc-4caf-af6f-ce1b8d1c0391','6de0ad26-64af-4966-8cd9-d468880af627'].includes(p.id))throw Error('Informe reservado a los responsables financieros.');const today=KoraFinancialReports.date(new Date().toISOString());$('from').value=today.slice(0,4)+'-01-01';$('to').value=today;$('app').hidden=false;$('app').classList.add('show');if(bank)bank.hidden=false;$('status').textContent=bank?'Selecciona el período y el remitente.':'Selecciona el informe y el período.';$('report-form').onsubmit=load;
sb.auth.onAuthStateChange?.((event,session)=>{if(event==='SIGNED_OUT'||!session||session.user.id!==p.id){sessionEpoch++;if(!bank)$('support-file').value='';limpiar();$('app').hidden=true;$('app').classList.remove('show');$('status').textContent='Inicia sesión en KORA para consultar.';}});
function alCambiarFiltro(){
  if(!bank){
    $('support-filter').hidden=$('kind').value!=='liquidado';
    if($('support-filter').hidden)$('support-file').value='';
  }
  limpiar(); $('status').textContent='Pulsa Consultar para ver el informe.';}
for(const id of ['from','to','kind','executive','incomePlatform']){ if(!$(id))continue; $(id).oninput=alCambiarFiltro; $(id).onchange=alCambiarFiltro; }
if(!bank)$('support-file').onchange=alCambiarFiltro;
if(!bank)$('kind').addEventListener('change',cargarEjecutivos);
root.querySelectorAll('[data-export]').forEach(b=>b.onclick=()=>exportReport(b.dataset.export));}catch(e){$('status').textContent=e.message;$('status').className='error';}}
init();}
})();
