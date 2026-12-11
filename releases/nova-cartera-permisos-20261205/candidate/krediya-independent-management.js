(function(root){
'use strict';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const labels={contact_attempt:'Intento de contacto',contacted:'Cliente contactado',note:'Nota',promise:'Compromiso de pago',promise_kept:'Promesa cumplida · pago verificado',promise_broken:'Promesa incumplida verificada'};
const contactLabels={
 holder_unreachable:'Titular sin contacto',ref1_unreachable:'Primera referencia sin contacto según verificación previa',ref2_unreachable:'Segunda referencia sin contacto según verificación previa',
 ref1_reached:'Primera referencia localizable',ref2_reached:'Segunda referencia localizable',contact_review:'Datos de contacto actualizados · volver a verificar'
};
Object.assign(labels,contactLabels);
function contactStatus(events){
 const status=new Map();
 const target={holder_unreachable:'holder',contacted:'holder',ref1_unreachable:'ref1',ref1_reached:'ref1',ref2_unreachable:'ref2',ref2_reached:'ref2'};
 for(const {event_type:type} of events){
  if(type==='contact_review')status.clear();
  if(Object.hasOwn(target,type))status.set(target[type],type.endsWith('_unreachable')?'unreachable':'reached');
 }
 if(status.get('holder')==='reached')return 'Titular contactado';
 if([...status.values()].includes('reached'))return 'Referencia localizable';
 if(status.size===3)return 'No contactable · titular y dos referencias sin contacto';
 return status.size?'Verificación de contacto incompleta':'Contacto por verificar';
}
labels.payment_verified='Pago comprobado en KrediYA';
const referenceRecord=type=>['ref1_unreachable','ref2_unreachable','ref1_reached','ref2_reached'].includes(type);
const channels={call:'Llamada',whatsapp:'WhatsApp',email:'Correo',platform:'Plataforma',internal:'Interno'};
function paymentLabel(event){
 if(event.event_type!=='payment_verified')return event.note;
 const {referencia,fecha,pesos}=JSON.parse(event.note);
 return referencia+' · '+fecha+' · $ '+Number(pesos).toLocaleString('es-CO');
}
function open({host,connection,customer}){
 if(!host||!connection||!UUID.test(customer?.cutId||'')||customer.sourceKind!=='independent'||typeof customer.credit!=='string'||!/^[a-z0-9_-]{3,80}$/.test(customer.credit))throw Error('Crédito no disponible para gestión.');
 const make=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};let busy=false,historyReady=false;const previousFocus=document.activeElement;
 const dialog=make('dialog','exec-dialog exec-management'),header=make('div','exec-dialog-head'),title=make('div');title.append(make('p','exec-eyebrow','GESTIÓN DE CARTERA'));const h=make('h3','',customer.customer||'Cliente por identificar');h.id='independent-management-title';title.append(h,make('p','exec-subtitle',`${customer.reportedStore} · crédito ${customer.credit}`));dialog.setAttribute('aria-labelledby',h.id);
 const close=make('button','exec-close','Cerrar');close.type='button';close.onclick=()=>{if(!busy)dialog.close();};header.append(title,close);dialog.append(header);
 if (typeof window.consultarPermisoCredito === 'function') {
   const estado=make('p','exec-subtitle','Consultando permiso de cobranza…');
   estado.setAttribute('role','status');
   dialog.append(estado);
   window.consultarPermisoCredito('krediya',customer.credit).then(texto=>{estado.textContent=texto;});
 }
 const info=make('p','exec-subtitle','La agenda de cobranza es para el titular. Para las referencias registra únicamente información previa de verificación y su fuente.');dialog.append(info,make('h4','','Historial de gestión'));const history=make('div','exec-management-history','Consultando historial…');dialog.append(history);
 const form=make('form','exec-management-form'),field=(text,control)=>{const label=make('label','',text);label.append(control);return label;};
 const type=make('select');for(const [value,text] of Object.entries(labels)){if(value==='payment_verified')continue;if((['promise_kept','promise_broken'].includes(value)||Object.hasOwn(contactLabels,value))&&!connection.payjoyAvailable)continue;const o=make('option','',text);o.value=value;type.append(o);}const channel=make('select');for(const [value,text] of Object.entries(channels)){const o=make('option','',text);o.value=value;channel.append(o);}const note=make('textarea');note.maxLength=600;note.rows=3;note.required=true;
 const date=make('input');date.type='date';const amount=make('input');amount.type='number';amount.min='1';amount.step='1';const dateField=field('Fecha prometida',date),amountField=field('Valor prometido (COP)',amount);dateField.hidden=amountField.hidden=true;
 type.onchange=()=>{const internal=referenceRecord(type.value);channel.disabled=internal;if(internal)channel.value='internal';const on=type.value==='promise';dateField.hidden=amountField.hidden=!on;date.required=amount.required=on;};form.append(field('Resultado',type),field('Canal',channel),dateField,amountField,field('Observación',note));
 const status=make('p','exec-management-status');status.setAttribute('role','status');const submit=make('button','exec-manage','Guardar gestión');submit.type='submit';submit.disabled=true;const review=make('button','exec-close','Revisar envío pendiente'),discard=make('button','exec-close','Liberar aviso local');review.type=discard.type='button';review.hidden=discard.hidden=true;let reviewToken=null;form.append(status,submit,review,discard);dialog.append(form);host.append(dialog);
 async function loadHistory(){
  historyReady=false;submit.disabled=true;history.textContent='Consultando historial…';const items=await connection.withIndependent(async gateway=>{let cursor=null,all=[];for(let page=0;page<10;page++){
   const response=await gateway.rpc('cobra_krediya_independent_event_history',{p_cut_id:customer.cutId,p_credit:customer.credit,p_after:cursor,p_limit:100}),r=response.data;
   if(!r||r.__cartera_error||!Array.isArray(r.items)||r.items.length>100||typeof r.has_more!=='boolean'||(r.has_more?!Number.isSafeInteger(r.next_after):r.next_after!==null))throw Error('No fue posible consultar el historial.');
   for(const e of r.items){if(!Number.isSafeInteger(e.id)||e.id<1||(cursor!==null&&e.id<=cursor)||typeof e.note!=='string'||!Object.hasOwn(labels,e.event_type)||!Object.hasOwn(channels,e.channel))throw Error('Historial incompleto.');all.push(e);cursor=e.id;}
   if(r.has_more&&(!r.items.length||r.next_after!==cursor))throw Error('Historial incompleto.');if(!r.has_more)return all;
  }throw Error('Historial demasiado extenso.');});
  history.replaceChildren(make('strong','exec-contact-state',contactStatus(items)));if(!items.length)history.append(make('p','exec-subtitle','Sin gestiones registradas.'));
  for(const e of items.reverse()){const item=make('article','exec-history-item');item.append(make('strong','',`${labels[e.event_type]} · ${channels[e.channel]}`),make('p','',paymentLabel(e)));if(e.promise_date)item.append(make('small','',`Compromiso: ${e.promise_date} · $ ${new Intl.NumberFormat('es-CO').format(e.promise_amount)}`));history.append(item);}historyReady=true;submit.disabled=false;
 }
 if(connection.payjoyAvailable){
  const proof=make('details','exec-management-form');proof.append(make('summary','','Verificar pago registrado en KrediYA'));
  const payments=make('form'),reference=make('input'),paidDate=make('input'),pesos=make('input');
  reference.required=paidDate.required=pesos.required=true;reference.maxLength=96;
  paidDate.type='date';pesos.type='number';pesos.min='1';pesos.step='1';
  const save=make('button','exec-manage','Guardar verificación'),message=make('p','exec-management-status');save.type='submit';message.setAttribute('role','status');
  payments.append(field('Referencia de la financiera',reference),field('Fecha de pago',paidDate),field('Valor comprobado (COP)',pesos),save,message);proof.append(payments);dialog.append(proof);
  payments.onsubmit=async event=>{
   event.preventDefault();if(busy)return;busy=true;save.disabled=close.disabled=true;
   try{
    const args={p_cut_id:customer.cutId,p_credit:customer.credit,p_reference:reference.value.trim(),p_date:paidDate.value,p_amount:Number(pesos.value)};
    const {data}=await connection.withIndependent(g=>g.rpc('cartera_krediya_verificar_pago',args));
    if(!Number.isSafeInteger(data?.id)||data.payment_created!==false)throw Error('No se pudo verificar el comprobante.');
    message.textContent=data.duplicate?'Ese comprobante ya estaba verificado.':'Verificación guardada en el historial.';
    try{await loadHistory();}catch{history.textContent='Vuelve a abrir el historial para consultar el comprobante guardado.';}
   }catch{message.textContent='No se confirmó la verificación. Revisa el crédito, la fecha, el valor y la referencia.';}
   finally{busy=false;save.disabled=close.disabled=false;}
  };
 }
 form.onsubmit=async event=>{event.preventDefault();if(busy)return;const isPromise=type.value==='promise',value=isPromise?Number(amount.value):null;
  if(!note.value.trim()||(isPromise&&(!/^\d{4}-\d{2}-\d{2}$/.test(date.value)||!Number.isSafeInteger(value)||value<=0))){status.textContent='Completa la observación y los datos del compromiso.';return;}
  busy=true;submit.disabled=true;close.disabled=true;status.textContent='Guardando…';try{const result=await connection.saveIndependentEvent({p_request:crypto.randomUUID(),p_cut_id:customer.cutId,p_credit:customer.credit,p_type:type.value,p_channel:channel.value,p_note:note.value.trim(),p_promise_date:isPromise?date.value:null,p_promise_amount:value});if(!result.saved||result.paymentCreated!==false||result.messageSent!==false)throw Error('No se confirmó la gestión.');form.reset();channel.disabled=false;dateField.hidden=amountField.hidden=true;date.required=amount.required=false;review.hidden=discard.hidden=true;reviewToken=null;status.textContent='Gestión guardada. No se envió ningún mensaje ni se registró un pago.';try{await loadHistory();}catch{history.textContent='La gestión quedó guardada, pero no se pudo actualizar el historial. Cierra y vuelve a abrir para consultarlo.';submit.disabled=true;}}catch(e){status.textContent=e.message||'No se confirmó la gestión. Reintenta con el mismo contenido.';review.hidden=false;discard.hidden=true;reviewToken=null;submit.disabled=false;}finally{busy=false;close.disabled=false;}};
 review.onclick=async()=>{if(busy)return;busy=true;review.disabled=discard.disabled=submit.disabled=close.disabled=true;try{const r=await connection.recoverIndependentEvent({p_cut_id:customer.cutId,p_credit:customer.credit});reviewToken=r.reviewToken||null;discard.hidden=!r.canDiscard;if(r.state==='confirmed'){status.textContent='La gestión anterior sí quedó guardada; no la repitas.';review.hidden=true;await loadHistory();}else if(r.state==='none')status.textContent='No hay un aviso pendiente en este navegador.';else status.textContent=r.canDiscard?'No aparece en el historial. Aún podría guardarse; revisa antes de liberar el aviso.':'No aparece en el historial. Espera un minuto y vuelve a revisar.';}catch(e){status.textContent=e.message||'No se pudo revisar el envío.';}finally{busy=false;review.disabled=discard.disabled=close.disabled=false;submit.disabled=!historyReady;}};
 discard.onclick=async()=>{if(busy||!reviewToken||!confirm('¿Revisaste el historial? Liberar el aviso no cancela el envío anterior: aún podría guardarse y repetirlo puede duplicar la gestión.'))return;busy=true;review.disabled=discard.disabled=submit.disabled=close.disabled=true;try{const r=await connection.discardIndependentEvent({p_cut_id:customer.cutId,p_credit:customer.credit,reviewToken,acknowledged:true});reviewToken=null;discard.hidden=true;if(r.state==='confirmed'){review.hidden=true;status.textContent='La gestión anterior sí quedó guardada; no la repitas.';await loadHistory();}else status.textContent=r.state==='discarded'?'Aviso local liberado. El envío anterior no está cancelado ni confirmado.':'No hay un aviso pendiente en este navegador.';}catch(e){status.textContent=e.message||'No se pudo liberar el aviso.';}finally{busy=false;review.disabled=discard.disabled=close.disabled=false;submit.disabled=!historyReady;}};
 dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});dialog.addEventListener('close',()=>{dialog.remove();if(previousFocus?.isConnected)previousFocus.focus();});dialog.showModal();loadHistory().catch(e=>{history.textContent=e.message||'No fue posible consultar el historial.';});return dialog;
}
const api={open,contactStatus};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.KoraIndependentManagement=api;
})(typeof window!=='undefined'?window:globalThis);
