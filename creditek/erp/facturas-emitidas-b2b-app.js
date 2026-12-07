(function(){
 'use strict';
 const $=id=>document.getElementById(id),D=window.KoraFacturasEmitidas;
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=value=>new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:0,maximumFractionDigits:0}).format(value);
 const env=window.__KORA_ENV__,sb=supabase.createClient(env.KORA_ERP_SUPABASE_URL,env.KORA_ERP_SUPABASE_ANON_KEY);
 let data=null,names=new Map(),view=null,page=0,profile=null,revision=0;
 const date=s=>s?s.split('-').reverse().join('/'):'—',name=code=>names.get(code)||code;
 const cell=(label,content)=>'<td data-label="'+esc(label)+'">'+content+'</td>';
 const source=id=>{const href=D.emailLink(id);return href?'<a class="source-link" target="_blank" rel="noopener noreferrer" href="'+href+'">Ver correo original</a>':'';};
 function render(){
  if(!view)return;
  $('base').textContent=money(view.totals.subtotal);$('vat').textContent=money(view.totals.iva);$('gross').textContent=money(view.totals.total);$('reviewAmount').textContent=money(view.totals.por_revisar);
  $('invoiceCount').textContent=view.totals.count+' facturas en la consulta. '+view.totals.confirmadas+' confirmadas, '+view.totals.pendientes+' con anulación por verificar y '+view.totals.anuladas+' anuladas. La retención impresa y la certificada se presentan por separado.';
  const pages=Math.max(1,Math.ceil(view.invoices.length/25));page=Math.min(page,pages-1);
  $('invoices').innerHTML=view.invoices.slice(page*25,(page+1)*25).map(f=>{
   const rs=view.byInvoice.get(f.id)||[];const certified=type=>{const rows=rs.filter(r=>view.certificates.find(c=>c.id===r.certificado_id)?.tipo===type);if(!rows.length)return '—';return money(D.sum(rows,'valor'))+(rows.some(r=>!D.matched(r))?'<small>Por revisar</small>':'');};
   return '<tr>'+cell('Factura','<b>'+esc(f.numero)+'</b><small>'+date(f.fecha)+' · '+esc(name(f.cliente_codigo))+'</small>'+(f.estado_documento!=='emitida'?'<small class="warning">'+(f.estado_documento==='anulada'?'Anulada':'Anulación por verificar')+'</small>':''))+cell('Base',money(Number(f.subtotal)))+cell('IVA',money(Number(f.iva)))+cell('Total',money(Number(f.total)))+cell('Retención impresa',money(Number(f.retencion_impresa)))+cell('ReteICA certificada',certified('ICA'))+cell('ReteIVA certificada',certified('IVA'))+cell('ReteRenta certificada',certified('Renta'))+cell('Detalle','<button class="fiscal-button" data-invoice="'+esc(f.id)+'">Ver factura</button>')+'</tr>';
  }).join('')||'<tr><td colspan="9" class="empty">No hay facturas para estos filtros.</td></tr>';
  $('previous').disabled=page===0;$('next').disabled=page+1>=pages;$('pageNumber').textContent=(page+1)+' / '+pages;
  $('months').innerHTML=view.months.filter(m=>m.count||m.pendingCount).map(m=>'<tr>'+cell('Mes',esc(m.month))+cell('Confirmadas',m.count)+cell('Base confirmada',money(m.subtotal))+cell('IVA confirmado',money(m.iva))+cell('Total confirmado',money(m.total))+cell('Por verificar',money(m.por_revisar))+'</tr>').join('')||'<tr><td colspan="6" class="empty">Sin facturas del año seleccionado.</td></tr>';
  $('certificates').innerHTML=view.certificates.map(c=>'<article class="certificate"><h3>'+esc(name(c.cliente_codigo))+' · Rete'+esc(c.tipo)+'</h3><p>'+date(c.desde)+' a '+date(c.hasta)+'</p><strong>'+money(Number(c.valor_certificado))+'</strong><p>'+c.lineas+' líneas del certificado. Detalle: '+money(c.detalle_total)+'. Diferencia con el total: '+(typeof D.difference(c.diferencia_total)==='string'?D.difference(c.diferencia_total):money(c.diferencia_total))+'.</p><p class="'+(c.pendientes||c.diferencia_total?'warning':'ok')+'">'+(c.diferencia_total?'El detalle no cuadra con el total del certificado. ':'' )+(c.pendientes?c.pendientes+' líneas por revisar.':c.diferencia_total?'Revisar la integridad del certificado.':'Cruce sin diferencias.')+'</p>'+source(c.fuente_correo_id)+'</article>').join('')||'<p>No hay certificados cargados para el año y cliente seleccionados. Esto no confirma que la retención sea cero.</p>';
  $('reviewSummary').textContent=view.pendingRetentions.length+' líneas del certificado por revisar';
  $('retentionReview').innerHTML=view.pendingRetentions.map(r=>{const c=view.certificates.find(c=>c.id===r.certificado_id),number=view.invoiceNumbers.get(r.factura_id);return '<tr>'+cell('Impuesto y fecha','Rete'+esc(c.tipo)+'<small>'+date(r.fecha)+'</small>')+cell('Referencia',esc(r.referencia))+cell('Retenido',money(Number(r.valor)))+cell('Factura relacionada',esc(number||r.candidatas?.join(', ')||'No localizada'))+cell('Qué revisar','<b>'+esc(D.labels[r.estado])+'</b><small>'+esc(r.nota)+'</small>')+'</tr>';}).join('')||'<tr><td colspan="5" class="empty">No hay diferencias de cruce en los certificados consultados.</td></tr>';
  $('export').disabled=!view.invoices.length&&!view.certificates.length;$('error').hidden=true;
 }
 function detail(id){
  const f=view?.invoices.find(f=>f.id===id);if(!f)return;
  $('detailTitle').textContent=f.numero+' · '+name(f.cliente_codigo);
  const values=[['Fecha',date(f.fecha)],['Base antes de IVA',money(Number(f.subtotal))],['IVA',money(Number(f.iva))],['Total factura',money(Number(f.total))],['Retención impresa',money(Number(f.retencion_impresa))],['Neto impreso',money(Number(f.neto_impreso))]];
  const rs=data.retentions.filter(r=>r.factura_id===f.id);
  $('detailBody').innerHTML='<div class="invoice-values">'+values.map(([label,v])=>'<div><span>'+esc(label)+'</span><b>'+esc(v)+'</b></div>').join('')+'</div><p class="fiscal-note">El neto impreso es el valor del documento. No confirma pago recibido ni saldo pendiente.</p>'+(f.motivo_revision?'<p class="warning">'+esc(f.motivo_revision)+'</p>':'')+'<h3>Producto y solicitud</h3><div class="fiscal-detail-text">'+esc(f.detalle)+'\n'+esc(f.observacion)+'</div><p>'+source(f.fuente_correo_id)+'</p><h3>Retenciones certificadas relacionadas</h3>'+(rs.map(r=>{const c=data.certificates.get(r.certificado_id);return '<div class="detail-retention"><b>Rete'+esc(c.tipo)+': '+money(Number(r.valor))+'</b><p>'+esc(D.labels[r.estado])+' · '+date(r.fecha)+'</p><p>'+esc(r.referencia)+'</p><p>'+esc(r.nota)+'</p>'+source(c.fuente_correo_id)+'</div>';}).join('')||'<p>No hay una línea del certificado vinculada a esta factura. Las referencias por revisar aparecen en la conciliación.</p>')+'<p class="fiscal-note">Documento: '+esc(f.fuente_archivo)+'</p>';
  $('detail').showModal();
 }
 function reset(){
  revision++; data=null; view=null; page=0;
  $('results').hidden=true; $('error').hidden=true; $('status').textContent='';
  $('export').disabled=true; $('refresh').disabled=!profile;
  $('detail').close(); $('detailBody').replaceChildren(); $('reviewDetails').open=false;
  for(const id of ['invoices','months','retentionReview','certificates','invoiceCount','reviewSummary','pageNumber']) $(id).replaceChildren();
  for(const id of ['base','vat','gross','reviewAmount']) $(id).textContent='—';
 }
 function fail(e){
  reset(); $('error').hidden=false;
  $('error').textContent='No fue posible cargar la información completa. '+(e.message||e);
 }
 async function related(table,columns,key,ids,request){
  const rows=[];
  for(let i=0;i<ids.length && request===revision;i+=100){
   const batch=ids.slice(i,i+100);
   rows.push(...await D.readAll(()=>sb.from(table).select(columns).in(key,batch).order('id')));
  }
  return rows;
 }
 async function load(event){
  event.preventDefault(); if(!profile)return;
  reset();
  const request=revision, year=$('year').value,client=$('client').value;
  if(!/^[1-9]\d{3}$/.test(year)){$('status').textContent='Selecciona un año válido.';return;}
  const criteria={year,client,search:$('search').value,review:$('onlyReview').checked};
  const from=year+'-01-01',to=year+'-12-31';
  const byClient=query=>client?query.eq('cliente_codigo',client):query;
  $('refresh').disabled=true; $('status').textContent='Consultando…';
  try{
   const [invoices,certificates,clients]=await Promise.all([
    D.readAll(()=>byClient(sb.from('b2b_facturas_emitidas').select('*').gte('fecha',from).lte('fecha',to)).order('id')),
    D.readAll(()=>byClient(sb.from('b2b_certificados_cliente').select('*').lte('desde',to).gte('hasta',from)).order('id')),
    D.readAll(()=>sb.from('origenes').select('codigo,nombre').eq('tipo','cliente_b2b').order('codigo'))
   ]);
   if(request!==revision)return;
   const [certificateLines,invoiceLines]=await Promise.all([
    related('b2b_retenciones_cliente','*','certificado_id',certificates.map(c=>c.id),request),
    related('b2b_retenciones_cliente','*','factura_id',invoices.map(f=>f.id),request)
   ]);
   if(request!==revision)return;
   // Un certificado puede cruzar el cambio de año. Conserva sus líneas completas y sus referencias.
   const invoiceIds=new Set(invoices.map(f=>f.id)),certIds=new Set(certificates.map(c=>c.id));
   const extraInvoices=[...new Set(certificateLines.map(r=>r.factura_id).filter(id=>id&&!invoiceIds.has(id)))];
   const extraCerts=[...new Set(invoiceLines.map(r=>r.certificado_id).filter(id=>id&&!certIds.has(id)))];
   const [linkedInvoices,linkedCerts]=await Promise.all([
    related('b2b_facturas_emitidas','id,numero','id',extraInvoices,request),
    related('b2b_certificados_cliente','id,tipo,fuente_correo_id','id',extraCerts,request)
   ]);
   if(request!==revision)return;
   const next=D.select({invoices,certificates,retentions:certificateLines},criteria);
   for(const f of linkedInvoices)next.invoiceNumbers.set(f.id,f.numero);
   const certMap=new Map([...certificates,...linkedCerts].map(c=>[c.id,c]));
   if(invoiceLines.some(r=>!certMap.has(r.certificado_id)))throw Error('Falta un certificado relacionado con las facturas.');
   data={certificates:certMap,retentions:invoiceLines};view=next;
   names=new Map(clients.map(c=>[c.codigo,c.nombre]));
   $('client').innerHTML='<option value="">Todos los clientes</option>'+clients.map(c=>'<option value="'+esc(c.codigo)+'">'+esc(c.nombre)+'</option>').join('');
   if(client&&!names.has(client))$('client').add(new Option(client,client));
   $('client').value=client;
   render(); $('results').hidden=false; $('status').textContent='Facturas y certificados consultados · '+year;
  }catch(e){if(request===revision)fail(e);}
  finally{if(request===revision)$('refresh').disabled=false;}
 }
 async function start(){
  try{
   const {data:{session},error}=await sb.auth.getSession();if(error)throw error;if(!session){location.href='app.html';return;}
   const p=await sb.from('perfiles').select('id,rol,activo,nombre').eq('id',session.user.id).single();if(p.error)throw p.error;profile=p.data?{...p.data,email:session.user.email}:null;
   if(!profile?.activo||!['gerencia','auditoria'].includes(profile.rol)){location.href='app.html';return;}
   $('year').value=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric'}).format(new Date());
   $('app').hidden=false;$('app').classList.add('show');reset();
  }catch(e){$('app').hidden=false;fail(e);}
 }
 $('filters').addEventListener('input',reset);$('filters').addEventListener('change',reset);$('filters').onsubmit=load;
 $('previous').onclick=()=>{page--;render();};$('next').onclick=()=>{page++;render();};$('invoices').onclick=e=>{const button=e.target.closest('[data-invoice]');if(button)detail(button.dataset.invoice);};$('closeDetail').onclick=()=>$('detail').close();
 $('export').onclick=async()=>{
  if(!view)return;
  const current=view;$('export').disabled=true;
  try{
   await window.KoraReportExport.exportData(D.report(current,names,current.criteria.year,current.criteria.client),{format:'xlsx',sb,profile});
   if(view===current)$('status').textContent='Excel generado con facturas y conciliación del certificado.';
  }catch(e){if(view===current)$('status').textContent='No fue posible descargar el Excel: '+e.message;}
  finally{if(view===current)$('export').disabled=!current.invoices.length&&!current.certificates.length;}
 };
 start();
})();
