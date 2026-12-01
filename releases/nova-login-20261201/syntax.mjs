
const API='https://creditek-nova.comercial-853.workers.dev/api/retail';
let detailEditDirty=false;
const $=id=>document.getElementById(id);let token='',aura=null,actor=null,rows=[],selected=null,detail=null,busy=false,photoUrl=null,historyId=null,historyRows=[],historyCursors={},historyMore=false;let listOffset=0,listDay=null,listGeneration=0,lastListPeriod=null,lastListOffset=null,lastListHasMore=false;
const messages={zero_payments:'Crédito activo con cero pagos.',rejection_cooldown:'Rechazo vigente durante 15 días.',more_than_two_overdue:'Más de dos cuotas vencidas.',overdue_with_less_than_four_paid:'Tiene cuotas vencidas y menos de cuatro pagadas.',three_platform_results_required:'Faltan resultados válidos de Aló, Krediya o PayJoy.',fewer_than_two_platforms:'Faltan resultados concluyentes de al menos dos plataformas.',incomplete_obligations:'La plataforma no certifica todas las obligaciones.',incomplete_payment_history:'No se puede confirmar cuántas cuotas ha pagado.',photo_manual_review:'Hay fotografías pendientes de revisión.',platform_result_verification_required:'Hay respuestas guardadas pendientes de comprobar contra el expediente.',reference_observation:'Hay una observación en las referencias.',invalid_references:'Faltan referencias válidas.',photo_correction:'Faltan fotografías por corregir o recibir.',replace_reference:'Debe cambiar una referencia.',waiting_references:'Esperando las respuestas de las referencias.',platform_queries_in_progress:'Consultas de plataformas en curso.',consent_revoked:'La autorización del cliente fue revocada.',renewal_required:'Debe renovar las consultas de la solicitud.',delivery_requery_required:'Debe repetir las consultas antes de entregar el celular.'};
const labels={authorized:'Autorizado para tramitar',rejected:'Rechazado',review:'En revisión de Andrea',waiting:'Esperando validaciones',correct:'Completar registro'};
function say(t){$('message').textContent=t||'';}
function node(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;}
function button(text,run,secondary=false){const e=node('button',text);e.type='button';if(secondary)e.className='secondary';e.onclick=()=>operate(run);return e;}
function referenceObservation(r,references=[]){
 const reasons={personal_reference_is_family:'La referencia personal indicó que es familiar. Registra una referencia personal que no sea familiar.',response_timeout:'No respondió el formulario en los 15 minutos posteriores a la entrega del WhatsApp.',delivery_failed:'No se pudo entregar el WhatsApp después de los reintentos.',contact_declined:'La referencia pidió no ser contactada.',refused_to_answer:'La referencia se negó a responder.',does_not_know_customer:'La referencia indicó que no conoce al cliente.',contact_mismatch:'El contacto registrado no coincide con el contacto de la verificación; debe comprobarse antes de continuar.',contradictory_information:'La respuesta contradice los datos o la relación registrada.',contact_unconfirmed:'La referencia respondió, pero no confirmó los datos de contacto.',relationship_unconfirmed:'La referencia respondió, pero no confirmó la relación registrada.',incomplete_response:'La respuesta está incompleta y requiere revisión.',awaiting_delivery:'Aún no se ha confirmado la entrega del WhatsApp; el plazo de respuesta no ha comenzado.',awaiting_response:'WhatsApp entregado; esperando respuesta del formulario dentro del plazo de 15 minutos.'};
 const fallback=r.knowsCustomer===false?'La referencia indicó que no conoce al cliente.':r.status==='replace'?'Debe reemplazarse, pero el motivo aún no está disponible. Actualiza la solicitud para consultar el diagnóstico.':r.responded?'La respuesta requiere revisión.':'Esperando información de entrega o respuesta.';
 let text=(r.type==='family'?'Referencia familiar':'Referencia personal')+(r.name?' · '+r.name:'')+': '+(reasons[r.reason]||fallback);
 const at=Date.parse(r.deliveredAt);if(Number.isFinite(at))text+=' Entregado: '+new Date(at).toLocaleString('es-CO',{timeZone:'America/Bogota'}).replace(/\.$/,'')+'.';
 if(r.deliveryStatus==='read'&&Number.isFinite(at)&&!r.responded)text+=' WhatsApp leído; leer el mensaje no equivale a responder el formulario.';
 if(r.status==='replace')text+=['contact_declined','refused_to_answer'].includes(r.reason)?' Gestión: solicitar otra referencia a la tienda; no volver a contactar este número.':references.filter(x=>x.status==='replace').length>=2?' Gestión: solicitar a la tienda reemplazar ambas referencias.':references.some(x=>x.id!==r.id&&x.status==='approved')?' Gestión: solicitar a la tienda reemplazar solo esta referencia, conservando la referencia aprobada.':' Gestión: solicitar a la tienda reemplazar esta referencia y consultar el estado de la otra.';
 if(r.status==='review')text+=r.reason==='contact_mismatch'?' Gestión: Andrea debe comprobar los datos del contacto registrado con la tienda.':' Gestión: Andrea debe revisar la información disponible y aclarar la observación antes de continuar.';
 if(r.reportedRelationship)text+=' Relación indicada: '+({family:'Familiar',friend:'Amistad',neighbor:'Vecino',coworker:'Compañero de trabajo',other:'Otra'}[r.reportedRelationship]||r.reportedRelationship)+'.';
 return text;
}
async function authToken(){return aura?await aura.token():token;}
async function api(payload,image=false){const r=await fetch(API,{method:'POST',headers:{authorization:'Bearer '+await authToken(),'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(30000)});if(!r.ok){if(r.status===401)throw Object.assign(Error('Tu sesión venció. Vuelve a ingresar.'),{status:401});if(r.status===403)throw Object.assign(Error('Tu usuario no tiene acceso a esta solicitud.'),{status:403});if(r.status===409){const e=await r.json().catch(()=>({}));const messages={CONSENT_REVOKED:'La autorización general de datos está revocada. Conservamos el expediente, pero no se permiten nuevas gestiones ni abrir fotos.',PLATFORM_CONSENT_REQUIRED:'La autorización de consulta del cliente venció o falta. Debe renovarla el cliente; conservamos sus fotos y referencias.',SOURCE_AUTHORIZATION_NOT_CURRENT:'No se pudo verificar la autorización de origen. Requiere revisión técnica; no vuelvas a registrar al cliente.',RESTRICTED_CONDITIONS:'No se puede aprobar: la solicitud tiene condiciones restrictivas vigentes. Revisa las observaciones.',THREE_PLATFORM_RESULTS_REQUIRED:'Faltan resultados válidos de Aló, Krediya o PayJoy. Revisa el estado de cada consulta.',QUERY_IN_PROGRESS:'Ya hay una consulta en curso. Espera su resultado; no se inició otra.',QUERY_INPUT_CONFLICT:'Los datos de consulta no coinciden con el expediente. Requiere revisión técnica.'};if(messages[e.error])throw Error(messages[e.error]);}throw Object.assign(Error('No se pudo completar la acción. Actualiza la solicitud y revisa los pendientes.'),{status:r.status});}return image?r.blob():r.json();}
async function operate(run){if(busy)return;busy=true;$('period').disabled=true;document.querySelectorAll('button').forEach(b=>b.disabled=true);try{await run();}catch(e){say(e.message);}finally{busy=false;$('period').disabled=false;document.querySelectorAll('button').forEach(b=>b.disabled=b.dataset.locked==='true');}}
let commercialClosureTimer=null,commercialClosureGeneration=0;
function clearCommercialClosure(){
 commercialClosureGeneration++;
 if(commercialClosureTimer!==null)clearTimeout(commercialClosureTimer);commercialClosureTimer=null;
 if($('message').querySelector('[data-commercial-closure]'))$('message').replaceChildren();
}
async function showAlliedClosingReceipt(id){
 const scope=actor,generation=commercialClosureGeneration;
 try{
  const receipt=await api({action:'outcome',id});
  if(generation!==commercialClosureGeneration||actor!==scope||actor?.allied!==true||selected!==null)return;
  if(receipt?.schema!=='nova-commercial-closure-v1'||!['authorized','rejected','delivered'].includes(receipt.state)||!Number.isFinite(receipt.validForMs)||receipt.validForMs<=0||receipt.validForMs>300000)return;
  clearCommercialClosure();
  const box=node('section');box.dataset.commercialClosure=receipt.state;box.append(node('h2',receipt.title),node('p',receipt.detail));$('message').replaceChildren(box);
  commercialClosureTimer=setTimeout(()=>{commercialClosureTimer=null;if($('message').querySelector('[data-commercial-closure]'))say('La solicitud ya fue cerrada. Puedes gestionar las solicitudes en trámite de tu tienda.');},receipt.validForMs);
 }catch{if(generation!==commercialClosureGeneration||actor!==scope||actor?.allied!==true||selected!==null)return;say('La solicitud ya no está disponible para este acceso. Se conserva en Creditek.');}
}

async function load(){let closedId=null;const previous=rows,requestedPeriod=$('period').value,requestedOffset=listOffset,generation=++listGeneration;const data=await api({action:'list',period:requestedPeriod,offset:requestedOffset});if(generation!==listGeneration||requestedPeriod!==$('period').value||requestedOffset!==listOffset)return;
 const samePage=lastListPeriod===requestedPeriod&&lastListOffset===requestedOffset&&listDay===data.listWindow.day;
 if(listDay&&listDay!==data.listWindow.day){clearCommercialClosure();clearAlliedDetail();if(listOffset!==0){listOffset=0;listDay=data.listWindow.day;return load();}}
 lastListHasMore=data.listWindow.hasMore;actor=data.actor;rows=data.cases;listDay=data.listWindow.day;lastListPeriod=requestedPeriod;lastListOffset=requestedOffset;
 $('listScope').textContent=(requestedPeriod==='today'?'Solicitudes ingresadas hoy, '+listDay+' (hora de Colombia).':'Archivo: solicitudes ingresadas antes de '+listDay+'.')+' Mostrando '+rows.length+' en esta página.';
 $('previousPage').dataset.locked=String(listOffset===0);$('nextPage').dataset.locked=String(!data.listWindow.hasMore);$('previousPage').disabled=listOffset===0;$('nextPage').disabled=!data.listWindow.hasMore;

 const registration=$('newRegistration');
 registration.hidden=!actor.allied||!data.registrationUrl;
 registration.removeAttribute('href');
 if(!registration.hidden){
  const url=new URL(data.registrationUrl);
  if(url.origin==='https://registro.crediteksas.com'&&url.pathname==='/nova/registro')registration.href=url.href;
  else registration.hidden=true;
 }
 if(actor.allied && selected && samePage&&previous.some(c=>c.id===selected)&&!rows.some(c=>c.id===selected)){closedId=selected;clearAlliedDetail();}
 alliedLogin?.hide();$('loginChoice').hidden=true;$('legacy').hidden=!actor.global;$('login').hidden=true;$('workspace').hidden=false;$('identity').textContent=actor.name+' · '+(actor.global?'Todas las tiendas':actor.storeName);$('contact').hidden=Boolean(data.contact)||actor.global;if(!data.contact&&!actor.global)$('phone').value=data.proposedPhone||'';renderList();renderCaseNotice(previous,rows);if(closedId)await showAlliedClosingReceipt(closedId);}

function renderList(){const query=$('search').value.trim().toLocaleLowerCase('es'),state=$('state').value;const filtered=rows.filter(c=>(!query||(c.name+' '+c.storeName).toLocaleLowerCase('es').includes(query))&&(!state||c.state===state));$('cases').replaceChildren();for(const c of filtered){const tr=node('tr');tr.append(node('td',c.name),node('td',c.storeName));const td=node('td'),badge=node('span',labels[c.state]||c.status);badge.className='pill '+c.state;td.append(badge);if(c.workflow?.nextAction){const next=node('p',c.workflow.nextAction.title);next.className='next-step';td.append(next);}tr.append(td);const action=node('td');action.append(button('Abrir',()=>open(c.id),true));tr.append(action);$('cases').append(tr);}$('empty').hidden=filtered.length>0;}
async function openRequestedCase(){
 const wanted=new URLSearchParams(location.search).get('solicitud');
 if(!wanted)return;
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(wanted)){say('Esta solicitud no está disponible para tu acceso de tienda. Si ya fue cerrada, los comercios aliados dejan de verla. Puedes gestionar las solicitudes en trámite de tu tienda.');return;}
 try{await open(wanted);}catch{clearAlliedDetail();say('Esta solicitud no está disponible para tu acceso. Los aliados solo pueden ver sus solicitudes en trámite.');}
}
async function open(id,{discardConfirmed=false}={}){if(detailEditDirty&&!discardConfirmed&&!confirm('Hay datos sin guardar en el formulario. ¿Quieres descartarlos y abrir las acciones actualizadas?'))return false;clearCommercialClosure();const d=await api({action:'detail',id});selected=id;detail=d.case||d;renderDetail(d);return true;}
function renderWorkflow(box,c){
 const w=c.workflow;if(w?.schema!=='nova-store-progress-v1')return;
 const section=node('section');section.className='workflow';section.setAttribute('aria-label','Avance y siguiente paso');section.id='liveWorkflow';if(w.notice?.attention){section.setAttribute('role','alert');section.setAttribute('aria-live','polite');section.classList.add('needs-attention');}
 section.append(node('h3','Siguiente paso'),node('strong',w.nextAction.title),node('p',w.nextAction.detail));
 if(actor?.global||c.state!=='authorized'){const owner=node('p','Responsable: '+w.nextAction.owner);owner.className='muted';section.append(owner);}
 if(w.pending.length){section.append(node('h4','Qué falta y cómo resolverlo'));for(const p of w.pending){const item=node('article');item.className='pending-item';item.append(node('strong',p.label),node('p',p.detail),node('p','Responsable: '+p.owner));if(p.action==='replace_reference'&&['family','personal'].includes(p.type))item.append(button('Cambiar referencia '+(p.type==='family'?'familiar':'personal'),async()=>{if(document.getElementById('liveEditUpdate')||!document.getElementById('reference-correction-'+p.type)){if(!await refreshSelectedActions(selected))return;}const form=document.getElementById('reference-correction-'+p.type);if(form){form.scrollIntoView({behavior:'smooth',block:'center'});form.querySelector('input')?.focus();}else say('Esta corrección ya cambió. Consulta el siguiente paso actualizado.');},true));section.append(item);}}
 if(actor?.global){section.append(node('h3','Consultas de plataformas'),node('p',w.received+' de '+w.total+' respuestas vigentes guardadas.'));
 for(const p of w.checks){const row=node('article');row.className='platform-progress';row.append(node('strong',p.name+' · '+p.label),node('p',p.detail));if(p.owner)row.append(node('p','Responsable: '+p.owner));if(p.checkedAt){const date=node('p','Última respuesta: '+new Date(p.checkedAt).toLocaleString('es-CO',{timeZone:'America/Bogota'}));date.className='muted';row.append(date);}section.append(row);}
 const boundary=node('p','Una consulta recibida no aprueba ni rechaza el crédito. La decisión registrada se muestra arriba.');boundary.className='muted';section.append(boundary);}const previous=box.querySelector('#liveWorkflow');if(previous)previous.replaceWith(section);else box.append(section);
}
// Describes provider evidence. Does not determine lending eligibility.
function classifyKrediyaAccount(p){
 const unknown=detail=>({code:'insufficient_information',label:'Información insuficiente para determinar el estado',detail,basis:'provider_evidence',ruleVersion:'krediya-account-state-v1'});
 if(p?.platform!=='KREDIYA')return null;
 const o=p.observation;
 if(!o||!['observed','unavailable'].includes(p.status))return unknown('La consulta todavía no tiene una respuesta completa guardada.');
 const result=(code,label,detail,basis='provider_statement')=>({code,label,detail,basis,ruleVersion:'krediya-account-state-v1'});
 if(p.status==='unavailable'&&o.availability==='unavailable'&&p.reason==='YABOT_COMMERCIAL_MENU_NO_ACCOUNT_STATEMENT'&&o.reason===p.reason)return result('no_registered_credit','Sin crédito registrado en Krediya','YaBot respondió con información comercial para la identificación consultada.','user_confirmed_yabot_route');
 if(p.status==='observed'&&o.availability==='no_match')return result('no_registered_credit','Sin crédito registrado en Krediya','YaBot no encontró un crédito para la identificación consultada.','provider_no_match');
 if(p.status!=='observed'||o.availability!=='observed'||o.currency!=='COP')return unknown('La respuesta no permite determinar el estado del crédito.');
 for(const key of ['remainingBalance','nextPaymentAmount','overdueAmount','overdueInstallments'])if(typeof o[key]!=='number'||!Number.isFinite(o[key])||o[key]<0)return unknown('Faltan importes o cuotas válidos en la respuesta.');
 if(!Number.isInteger(o.overdueInstallments)||(o.overdueAmount===0)!==(o.overdueInstallments===0))return unknown('La información de mora y cuotas requiere revisión.');
 const status=typeof o.providerStatus==='string'?o.providerStatus.toUpperCase():'';
 if(['PAGADO','CERRADO'].includes(status)&&o.remainingBalance===0&&o.overdueAmount===0&&o.nextPaymentAmount===0)return result('paid_or_closed',status==='PAGADO'?'Crédito pagado':'Crédito cerrado sin saldo pendiente','El estado y los importes informados por Krediya confirman que no queda saldo pendiente.');
 if(['CERRADO','CASTIGADO'].includes(status)&&o.remainingBalance>0)return result('historical_pending','Crédito anterior con saldo pendiente','Krediya reportó el crédito como '+status.toLowerCase()+' y conserva saldo pendiente.');
 if(status==='FIRMADO'&&o.remainingBalance>0&&o.overdueAmount===0)return result('active_current','Crédito activo al día','Krediya reportó saldo pendiente y ninguna cuota en mora.');
 if(['FIRMADO','VENCIDO'].includes(status)&&o.remainingBalance>0&&o.overdueAmount>0&&o.overdueInstallments>0)return result('active_arrears','Crédito activo con mora','Krediya reportó un importe y cuotas en mora.');
 return unknown(o.remainingBalance===0?'El saldo informado es cero, pero falta una confirmación de crédito pagado o cerrado.':'El estado informado requiere revisión; se conservan sus importes.');
}

function renderProviderAmounts(box,platforms){
 for(const p of platforms||[]){const o=p.observation;if(p.status!=='observed'||o?.availability!=='observed')continue;
  const facts=[];for(const [key,label]of [['remainingBalance','Saldo informado'],['paidAmount','Total pagado informado'],['nextPaymentAmount','Próximo pago'],['overdueAmount','Mora informada']])if(o.currency==='COP'&&typeof o[key]==='number'&&Number.isFinite(o[key])&&o[key]>=0)facts.push(label+': '+new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(o[key]));
  if(typeof o.dueDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(o.dueDate))facts.push('Fecha de pago: '+o.dueDate.split('-').reverse().join('/'));
  if(Number.isInteger(o.overdueInstallments)&&o.overdueInstallments>=0)facts.push('Cuotas en mora: '+o.overdueInstallments);
  if(facts.length){const row=node('section');row.className='platform-progress';row.append(node('h4',({PAYJOY:'PayJoy',ALO:'Aló',KREDIYA:'Krediya'}[p.platform]||'Plataforma')+' · '+(classifyKrediyaAccount(p)?.label||'Información recibida')));for(const text of facts)row.append(node('p',text));row.append(node('p','Confirmar que la respuesta corresponde al solicitante.'));box.append(row);}
 }
}

function renderReferenceResponses(box,c){
 if(!actor?.global)return;
 const section=node('section');section.id='referenceResponses';section.setAttribute('aria-label','Respuestas de las referencias');section.append(node('h3','Respuestas de las referencias'));
 const values={yes:'Sí',no:'No',uncertain:'No está seguro',unanswered:'Aún no respondió',family:'Familiar',friend:'Amistad',neighbor:'Vecino',coworker:'Compañero de trabajo',other:'Otra relación',under_one_year:'Menos de un año',one_to_three_years:'1 a 3 años',over_three_years:'Más de 3 años',unknown:'No recuerda'};
 const reasons={does_not_know_customer:'Indicó que no conoce al cliente.',personal_reference_is_family:'Se registró como personal, pero respondió que es familiar. Debe cambiarse por una referencia personal.',contact_mismatch:'El contacto verificado no coincide con el registrado. Debe comprobarse.',contradictory_information:'La relación que respondió no coincide con el tipo de referencia registrado.',contact_unconfirmed:'Respondió, pero no confirmó sus datos de contacto.',relationship_unconfirmed:'No quedó confirmada la relación registrada.',incomplete_response:'Terminó sin completar la información necesaria.',response_timeout:'No completó la confirmación dentro del plazo. Debe cambiarse la referencia.',delivery_failed:'No se pudo entregar el enlace. Debe cambiarse la referencia.',contact_declined:'No autorizó continuar el contacto.',refused_to_answer:'Se negó a responder.',awaiting_delivery:'Aún no se ha confirmado la entrega del enlace.',awaiting_response:'Falta completar la respuesta.'};
 for(const r of c.referenceResponses||[]){
  const item=node('article');item.className='pending-item';item.append(node('h4',(r.type==='family'?'Referencia familiar':'Referencia personal')+(r.name?' · '+r.name:'')),node('p','Registrada como: '+(r.type==='family'?'Familiar':'Personal')+(r.registeredRelationship?' · Relación indicada al registrar: '+r.registeredRelationship:'')));
  const answers=r.answers||{},list=node('dl');for(const [key,question]of [['knows','¿Conoce al cliente?'],['relationship','¿Qué relación tienen?'],['contact','¿Confirmó sus datos de contacto?'],['duration','¿Hace cuánto conoce al cliente?']]){if(key==='duration'&&!Object.hasOwn(answers,key))continue;list.append(node('dt',question),node('dd',values[answers[key]]||'Aún no respondió'));}item.append(list);
  item.append(node('p','Estado: '+({approved:'Referencia validada',review:'Requiere revisión',replace:'Debe cambiarse la referencia',waiting:'Respuesta pendiente',awaiting_delivery:'Entrega pendiente'}[r.state]||'Por comprobar')));
  if(r.state==='approved')item.append(node('p','Las respuestas coinciden con la relación registrada.'));
  else item.append(node('p','Motivo: '+(reasons[r.reason]||'La validación aún no está completa.')));
  if(r.updatedAt&&Number.isFinite(Date.parse(r.updatedAt)))item.append(node('p','Última actualización: '+new Date(r.updatedAt).toLocaleString('es-CO',{timeZone:'America/Bogota'})));
  section.append(item);
 }
 if(!c.referenceResponses?.length)section.append(node('p','Las respuestas aún no están disponibles. NOVA volverá a comprobarlas automáticamente.'));
 const previous=box.querySelector('#referenceResponses');if(previous)previous.replaceWith(section);else box.append(section);
}

function renderDetail(d){detailEditDirty=false;const c=d.case||d,box=$('detail');box.replaceChildren();box.hidden=false;box.append(node('h2',c.summary?.name||c.name||'Solicitud'));box.append(node('p',labels[c.state]||c.status));box.append(node('p','Referencia: NOVA-'+selected.slice(0,8).toUpperCase()));
 renderWorkflow(box,c);
 if(actor.global){
  renderReferenceResponses(box,c);
  renderProviderAmounts(box,c.summary?.platforms);
  const observations=c.decision?.reasons||[];if(observations.length){box.append(node('h3','Observaciones'));const list=node('ul');for(const reason of observations)list.append(node('li',messages[reason]||'Información pendiente de revisión.'));box.append(list);}
  const detailList=node('ul');
  for(const r of c.summary?.references||[])if(r.status!=='approved')detailList.append(node('li',referenceObservation(r,c.summary?.references||[])));
  for(const p of c.summary?.photos||[])if(p.status!=='auto_approved'&&p.status!=='andrea_approved')detailList.append(node('li','Foto '+p.type+': '+(p.status==='missing'?'Falta recibir el archivo':p.issues?.includes('service_error')?'No se completó la revisión automática':'Requiere revisión de Andrea')+(p.attempts?' · Intentos con observaciones: '+p.attempts:'')));
  if(detailList.children.length)box.append(detailList);
  const photos=node('div');for(const type of ['frente','reverso','selfie'])photos.append(button('Ver '+({frente:'frente de cédula',reverso:'reverso de cédula',selfie:'selfie'}[type]),()=>showPhoto(type),true));box.append(photos);
  const platformReasons={SOURCE_AUTHORIZATION_NOT_CURRENT:'No se pudo verificar la autorización de origen. Requiere revisión técnica.',CONSENT_EXPIRED:'La autorización de consulta del cliente venció.',PLATFORM_CONSENT_REQUIRED:'El cliente debe renovar su autorización de consulta.',YABOT_TRANSPORT_NOT_VERIFIED:'La conexión de KrediYA todavía no está habilitada.',PROVIDER_HTTP_403:'Aló denegó la consulta (403). Revisar la conexión con el proveedor.',PROVIDER_IDENTITY_MISSING:'PayJoy respondió sin identificación válida del cliente.',PROVIDER_REQUEST_FAILED:'Falló la conexión con la plataforma.'};
  if(c.summary?.platforms){const list=node('ul');for(const p of c.summary.platforms){const o=p.observation||{},payjoyNoCredit=p.platform==='PAYJOY'&&p.reason===o.reason&&(p.status==='unavailable'&&o.availability==='unavailable'&&p.reason==='PROVIDER_CUSTOMER_NOT_RETURNED'||p.status==='observed'&&o.availability==='observed'&&p.reason==='PAYJOY_NO_CREDIT_FOUND_FOR_PHONE'&&o.contractReported===false),noActive=o.reason==='ALO_NO_ACTIVE_OBLIGATIONS_REPORTED'&&o.reportedProducts===0||classifyKrediyaAccount(p)?.code==='no_registered_credit';list.append(node('li',p.platform+': '+(payjoyNoCredit?'Sin crédito encontrado para este celular':noActive?'Sin obligaciones activas registradas':p.status==='observed'?'Respuesta recibida':p.status==='queued'?'Consulta en cola':p.status==='running'?'Consulta en curso':'Sin consulta concluyente')+(platformReasons[p.reason]?' · '+platformReasons[p.reason]:'')+(o.reportedProducts!==undefined?' · Obligaciones informadas: '+o.reportedProducts:'')+(o.obligationsComplete!==true&&!noActive&&!payjoyNoCredit?' · Historial de cuotas pendiente de verificar':'')));}box.append(list);}
  if(actor.canReview&&c.state==='review'&&!(c.decision?.reasons||[]).some(r=>['consent_revoked','renewal_required','delivery_requery_required','zero_payments','rejection_cooldown'].includes(r))){
   const platformsReady=c.decision?.platformsReady!==false;
   const restrictive=(c.decision?.reasons||[]).some(r=>['zero_payments','more_than_two_overdue','overdue_with_less_than_four_paid'].includes(r));
   const ready=!restrictive&&platformsReady&&c.summary?.references?.length===2&&c.summary.references.every(r=>r.responded===true&&['approved','review'].includes(r.status))&&c.summary?.photos?.length===3&&c.summary.photos.every(p=>p.hash&&['auto_approved','manual_pending','andrea_approved'].includes(p.status));
   const form=node('form'),label=node('label','Observación obligatoria'),note=node('textarea');note.required=true;note.maxLength=2000;label.append(note);form.append(label);const approve=button('Aprobar',async()=>{if(!form.reportValidity()||note.value.trim().length<3){say('Escribe una observación de al menos tres caracteres.');return;}await api({action:'review',id:selected,revision:c.revision,decision:'approve',note:note.value});say('Aprobación registrada. Se notificará a la tienda.');await load();await open(selected);});approve.disabled=!ready;approve.dataset.locked=String(!ready);form.append(approve,button('Rechazar',async()=>{if(!form.reportValidity()||note.value.trim().length<3){say('Escribe una observación.');return;}await api({action:'review',id:selected,revision:c.revision,decision:'reject',note:note.value});say('Rechazo registrado. Se notificará a la tienda.');await load();await open(selected);}));if(!ready)form.append(node('p',restrictive?'No se puede aprobar mientras existan condiciones restrictivas. Revisa las observaciones.':platformsReady?'Para aprobar deben estar disponibles las tres fotos y las dos respuestas de referencias.':'Para aprobar deben estar guardados los resultados válidos de las tres plataformas.'));box.append(form);
  }
  showHistory(box,d);
 }
 const rejectedUntil=c.reevaluateAfter|| (c.rejected_at?new Date(Date.parse(c.rejected_at)+15*86400000).toISOString():null);
 if(rejectedUntil&&new Date(rejectedUntil)>new Date())box.append(node('p','Podrás solicitar una nueva evaluación desde '+new Date(rejectedUntil).toLocaleDateString('es-CO')));
 if(!(c.delivered_at||c.deliveredAt)&&(c.state!=='rejected'||(rejectedUntil&&Date.parse(rejectedUntil)<=Date.now()))){
  for(const r of d.corrections||[])if(r.action==='replace_reference'){
   const form=node('form');form.id='reference-correction-'+r.type;form.setAttribute('aria-label','Cambiar referencia '+(r.type==='family'?'familiar':'personal'));form.append(node('h3','Cambiar referencia '+(r.type==='family'?'familiar':'personal')));const name=node('input'),phone=node('input'),relation=node('input');name.required=true;name.placeholder='Nombre de la nueva referencia';phone.required=true;phone.inputMode='tel';phone.pattern='3[0-9]{9}';phone.placeholder='Celular de 10 dígitos';relation.placeholder='Relación con el cliente';const nameLabel=node('label','Nombre de la nueva referencia'),phoneLabel=node('label','Celular de la nueva referencia'),relationLabel=node('label','Relación con el cliente (opcional)');name.id='reference-name-'+r.type;phone.id='reference-phone-'+r.type;phone.type='tel';relation.id='reference-relation-'+r.type;nameLabel.htmlFor=name.id;phoneLabel.htmlFor=phone.id;relationLabel.htmlFor=relation.id;form.append(node('p','Registra otra persona y guarda el cambio. NOVA conserva las demás validaciones y actualizará la respuesta de la nueva referencia.'),nameLabel,name,phoneLabel,phone,relationLabel,relation,button('Guardar nueva referencia',async()=>{if(!form.reportValidity())return;await api({action:'replaceReference',id:selected,reference:r.id,type:r.type,name:name.value,phone:phone.value,relationship:relation.value});say('Referencia reemplazada. Conservamos la que ya respondió.');await open(selected);}));if(r.canWait)form.append(button('Dar 10 minutos más',async()=>{await api({action:'waitReference',id:selected,reference:r.id,type:r.type});say('Diez minutos más.');await open(selected);},true));box.append(form);
  }
  const controls=node('div');controls.append(button('Actualizar estado',async()=>{await load();await open(selected);say('Estado actualizado con las respuestas ya guardadas.');},true));if(c.workflow?.renewalRequired)controls.append(button('Renovar consultas',async()=>{await api({action:'requery',id:selected,delivery:false});say('Consultas solicitadas. Conservamos las fotos y referencias aprobadas.');await open(selected);},true));
  if(c.state==='authorized'){controls.append(button('Preparar entrega del celular',async()=>{await api({action:'requery',id:selected,delivery:true});say('Revisaremos las plataformas nuevamente antes de entregar.');await open(selected);}));if((c.summary?.deliveryRequested||c.deliveryRequested)&&(c.summary?.queriesMadeForDelivery||c.queriesMadeForDelivery)&&Date.parse(c.query_requested_at||c.queryRequestedAt)>Date.now()-15*60000)controls.append(button('Confirmar entrega',async()=>{await api({action:'deliver',id:selected,revision:c.revision});say('Entrega registrada.');await load();await open(selected);}));}
  box.append(controls);
 }
 box.scrollIntoView({behavior:'smooth',block:'nearest'});
}
function showHistory(box,d){
 if(historyId!==selected){historyId=selected;historyRows=[];historyCursors=d.historyCursors||{};historyMore=d.historyHasMore===true;}
 const merge=rows=>{const map=new Map(historyRows.map(r=>[r.kind+':'+r.id,r]));for(const r of rows||[])map.set(r.kind+':'+r.id,r);historyRows=[...map.values()].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));};merge(d.history);
 const section=node('section'),list=node('ol');section.append(node('h3','Historial'),list);box.append(section);
 const render=()=>{list.replaceChildren();for(const e of historyRows){const li=node('li',new Date(e.at).toLocaleString('es-CO')+' · '+e.actor_name+' · '+({automatic_validation:'Validación actualizada',photo_review:'Revisión de fotografías',review_approve:'Aprobación',review_reject:'Rechazo',renewal_requested:'Renovación solicitada',delivery_queries_requested:'Reconsulta para entrega',delivery_confirmed:'Entrega registrada',reference_replaced:'Referencia reemplazada'}[e.action]||'Actualización'));if(e.payload?.note)li.append(node('p',e.payload.note));list.append(li);}};render();
 if(historyMore){const more=button('Cargar más historial',async()=>{const page=await api({action:'history',id:selected,cursors:historyCursors});merge(page.history);historyCursors=page.historyCursors;historyMore=page.historyHasMore;render();more.hidden=!historyMore;},true);section.append(more);}
}
async function showPhoto(type){const blob=await api({action:'document',id:selected,type},true);if(photoUrl)URL.revokeObjectURL(photoUrl);photoUrl=URL.createObjectURL(blob);$('photoImage').src=photoUrl;$('photo').showModal();}
$('closePhoto').onclick=()=>{$('photo').close();if(photoUrl)URL.revokeObjectURL(photoUrl);photoUrl=null;$('photoImage').removeAttribute('src');};
$('login').onsubmit=e=>{e.preventDefault();operate(async()=>{const r=await fetch('https://jfkmiyvcdfbsbwchyvol.supabase.co/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:'sb_publishable_8iTCxvU5uzbSZ-OQmdI1GQ_6ulKKZyr','content-type':'application/json'},body:JSON.stringify({email:$('email').value.trim(),password:$('password').value}),signal:AbortSignal.timeout(15000)});$('password').value='';if(!r.ok)throw Error('Revisa tu correo y contraseña de KORA.');const d=await r.json();token=d.access_token;aura=null;await load();await openRequestedCase();});};
$('contact').onsubmit=e=>{e.preventDefault();operate(async()=>{let phone=$('phone').value.replace(/\D/g,'');if(phone.length===10)phone='57'+phone;await api({action:'contact',phone});say('WhatsApp de la tienda confirmado.');await load();});};
async function changeListWindow(period,offset){if(busy)return;listGeneration++;clearCommercialClosure();clearAlliedDetail();$('period').value=period;listOffset=offset;rows=[];$('cases').replaceChildren();await operate(load);$('previousPage').disabled=listOffset===0;$('nextPage').disabled=!lastListHasMore;}
$('period').onchange=()=>changeListWindow($('period').value,0);
$('previousPage').onclick=()=>changeListWindow($('period').value,Math.max(0,listOffset-100));
$('nextPage').onclick=()=>changeListWindow($('period').value,listOffset+100);
$('refresh').onclick=()=>operate(async()=>{await load();if(selected)await open(selected);});$('search').oninput=renderList;$('state').onchange=renderList;
$('logout').onclick=()=>{listGeneration++;
 const prior=token;
 if(prior.startsWith('nova_ally.'))void fetch(API.replace('/api/retail','/api/allied-login'),{
 method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+prior},
 body:JSON.stringify({action:'logout'}),signal:AbortSignal.timeout(10000)}).catch(()=>{});
 if(actor?.allied){clearAlliedSession();return;}
 showLoginChoice();detailEditDirty=false;token='';aura=null;actor=null;rows=[];selected=null;$('workspace').hidden=true;$('login').hidden=true;$('detail').replaceChildren();say('Vista cerrada.');};
function clearAlliedDetail(){
 detailEditDirty=false;selected=null;detail=null;
 $('detail').replaceChildren();$('detail').hidden=true;
 if($('photo').open)$('photo').close();
 $('photoImage').removeAttribute('src');
 if(photoUrl){URL.revokeObjectURL(photoUrl);photoUrl=null;}
}
function clearAlliedSession(){
 listGeneration++;
 clearCommercialClosure();clearAlliedDetail();actor=null;rows=[];token='';aura=null;
 $('cases').replaceChildren();$('workspace').hidden=true;
 alliedLogin.show();
}
let alliedLogin=null;
// Attach to the NOVA portal. This form never creates a client or submits a credit.
function installAlliedPhoneLogin({load,onToken,onError}) {
  const emailLogin=document.getElementById('login')
  const form=document.createElement('form')
  form.className='card';form.hidden=true
  form.id='alliedPhoneLogin'
  form.innerHTML='<h2>Ingreso de comercios aliados</h2><p>Usa el celular del encargado habilitado para tu comercio. Este acceso permite gestionar sus solicitudes en trámite.</p>'+
    '<label for="alliedPhone">Celular del encargado</label>'+
    '<input id="alliedPhone" type="tel" inputmode="numeric" maxlength="10" autocomplete="tel-national" required>'+
    '<button id="alliedSendCode" type="button">Recibir código por SMS</button>'+
    '<div id="alliedCodeRow" hidden><label for="alliedCode">Código de seis dígitos</label>'+
    '<input id="alliedCode" inputmode="numeric" maxlength="6" autocomplete="one-time-code">'+
    '<button id="alliedVerifyCode" type="submit">Ingresar</button></div>'+
    '<p id="alliedLoginStatus" role="status" aria-live="polite"></p>'
  emailLogin.before(form)
  const phone=form.querySelector('#alliedPhone')
  const send=form.querySelector('#alliedSendCode')
  const verify=form.querySelector('#alliedVerifyCode')
  const code=form.querySelector('#alliedCode')
  const row=form.querySelector('#alliedCodeRow')
  const status=form.querySelector('#alliedLoginStatus')
  let challenge=null
  let busy=false
  let nextRequestAt=0
  async function access(body) {
    const response=await fetch(API.replace('/api/retail','/api/allied-login'),{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
      signal:AbortSignal.timeout(45000)
    })
    const data=await response.json()
    if(!response.ok||data.ok!==true)throw Error(
      data.error==='CODE_INVALID_OR_EXPIRED'?'El código es incorrecto o venció. Revísalo o solicita uno nuevo.':
      'No pudimos completar el acceso. Intenta de nuevo.'
    )
    return data
  }
  send.onclick=async()=>{
    if(busy)return
    if(!/^3\d{9}$/.test(phone.value)){status.textContent='Escribe un celular colombiano de diez dígitos que empiece por 3.';return}
    if(Date.now()<nextRequestAt){status.textContent='Espera un minuto antes de solicitar otro código.';return}
    busy=true;send.disabled=true;verify.disabled=true
    try {
      const value=phone.value
      const data=await access({action:'request',phone:value})
      challenge={id:data.challenge_id,phone:value}
      nextRequestAt=Date.now()+60000
      row.hidden=false;code.value='';code.focus()
      status.textContent=data.message
    } catch(error){status.textContent=error.message}
    finally{busy=false;send.disabled=false;verify.disabled=false}
  }
  phone.oninput=()=>{
    if(challenge&&challenge.phone!==phone.value){challenge=null;row.hidden=true;code.value='';status.textContent='Solicita un código para este celular.'}
  }
  form.onsubmit=async event=>{
    event.preventDefault()
    if(busy)return
    if(!challenge||challenge.phone!==phone.value){status.textContent='Solicita primero el código para este celular.';return}
    if(!/^\d{6}$/.test(code.value)){status.textContent='Ingresa los seis dígitos del código.';return}
    busy=true;send.disabled=true;verify.disabled=true
    try {
      const data=await access({action:'verify',challenge_id:challenge.id,code:code.value})
      onToken(data.token)
      code.value=''
      await load()
      await openRequestedCase()
      form.hidden=true
    } catch(error){status.textContent=error.message;onError?.(error)}
    finally{busy=false;send.disabled=false;verify.disabled=false}
  }
  return {show(){form.hidden=false},hide(){form.hidden=true}}
}

alliedLogin=installAlliedPhoneLogin({load,onToken:value=>{token=value;aura=null;}});
function showLoginChoice(){alliedLogin?.hide();$('login').hidden=true;$('loginChoice').hidden=false;$('loginRestoreStatus').textContent='Ingresa para gestionar solo las solicitudes autorizadas de tu tienda.';$('loginChoices').hidden=false;}
function chooseLogin(mode){$('loginChoice').hidden=true;$('login').hidden=mode!=='retail';if(mode==='ally'){alliedLogin.show();$('alliedPhone').focus();}else{alliedLogin.hide();$('email').focus();}}
$('chooseRetail').onclick=()=>chooseLogin('retail');$('chooseAlly').onclick=()=>chooseLogin('ally');
for(const form of [$('login'),$('alliedPhoneLogin')]){const change=document.createElement('button');change.type='button';change.textContent='Elegir otro tipo de comercio';change.onclick=()=>{$('password').value='';showLoginChoice();};form.append(change);}
async function restoreLogin(){
 let restored=null,timer;
 try{restored=await Promise.race([(async()=>{if(location.origin!=='https://aura.crediteksas.com')return null;const module=await import('/creditek/agentes/aura-auth-otp-20260802.mjs');return await module.auraAuth.restore()?module.auraAuth:null;})(),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),10000);})]);}catch{}finally{clearTimeout(timer);}
 if(restored){try{aura=restored;await load();await openRequestedCase();return;}catch{aura=null;token='';}}
 showLoginChoice();
}
await restoreLogin();
let refreshingProgress=false;
function clearExpiredAdvisorView(){
 if(actor?.allied){clearAlliedSession();return;}
 listGeneration++;clearCommercialClosure();clearAlliedDetail();actor=null;rows=[];token='';aura=null;
 $('cases').replaceChildren();$('workspace').hidden=true;$('login').hidden=false;alliedLogin?.hide();
}
function markDetailEditing(event){if(['INPUT','TEXTAREA','SELECT'].includes(event.target?.tagName))detailEditDirty=true;}
$('detail').addEventListener('input',markDetailEditing);
$('detail').addEventListener('change',markDetailEditing);
function renderCaseNotice(previous,current){
 const notice=$('caseNotice'),changed=current.filter(c=>previous.some(p=>p.id===c.id&&p.revision!==c.revision)),tasks=current.filter(c=>c.workflow?.notice?.attention);
 notice.hidden=!tasks.length&&!changed.length;notice.replaceChildren();
 if(notice.hidden)return;
 notice.append(node('strong',tasks.length?'Hay acciones pendientes de tus solicitudes':'NOVA actualizó el resultado'));
 for(const c of tasks.length?tasks:changed){
  const item=node('article');item.className='pending-item';item.append(node('strong',c.name+' · '+c.storeName));
  if(c.workflow?.nextAction)item.append(node('p',c.workflow.nextAction.title),node('p',c.workflow.nextAction.detail));
  item.append(button(c.state==='correct'?'Abrir y corregir':'Ver resultado y siguiente paso',()=>open(c.id),true));notice.append(item);
 }
}
function editingDetail(){return detailEditDirty||$('photo').open;}
async function refreshSelectedActions(id=selected){
 if(!actor||selected!==id)return false;
 if(editingDetail()&&!confirm('NOVA tiene acciones actualizadas. Al abrirlas se descartará únicamente lo que aún no hayas guardado en este formulario. ¿Quieres continuar?'))return false;
 return await open(id,{discardConfirmed:true});
}
function showLiveEditUpdate(data,id){
 if(!actor||selected!==id)return;
 let box=$('liveEditUpdate');if(!box){box=node('section');box.id='liveEditUpdate';box.className='case-notice';box.setAttribute('role','status');box.setAttribute('aria-live','polite');$('detail').prepend(box);}
 box.replaceChildren();box.append(node('strong','NOVA actualizó esta solicitud'));
 if(data.workflow?.nextAction)box.append(node('p',data.workflow.nextAction.title),node('p',data.workflow.nextAction.detail));
 box.append(node('p','Conservamos lo que estás escribiendo. Abre las acciones actualizadas cuando termines de guardar.'),button('Ver acciones actualizadas',()=>refreshSelectedActions(id),true));
}
async function refreshLiveProgress(){
 if(refreshingProgress||busy||!actor||document.hidden||navigator.onLine===false)return;
 const id=selected;refreshingProgress=true;
 try{
  const day=new Date(Date.now()-5*3600000).toISOString().slice(0,10);if(listDay&&day!==listDay&&!editingDetail()){listOffset=0;clearCommercialClosure();clearAlliedDetail();rows=[];$('cases').replaceChildren();await load();return;}
  if(actor.allied){await load();if(!selected)return;}
  if(!id){if(!editingDetail())await load();return;}
  const d=await api({action:'progress',id});
  if(!actor||selected!==id||busy)return;
  const workflowChanged=JSON.stringify(d.workflow)!==JSON.stringify(detail?.workflow);
  const responsesChanged=actor.global&&JSON.stringify(d.referenceResponses)!==JSON.stringify(detail?.referenceResponses);
  const revisionChanged=d.revision!==detail?.revision||d.state!==detail?.state;
  if((workflowChanged||revisionChanged||responsesChanged)&&editingDetail()){
   showLiveEditUpdate(d,id);
   // Workflow is separate from the edit form; never replace a focused action.
   if(workflowChanged&&!$('liveWorkflow')?.contains(document.activeElement))renderWorkflow($('detail'),d);
   return;
  }
  if(responsesChanged&&actor?.global&&selected===id){renderReferenceResponses($('detail'),d);detail={...detail,referenceResponses:d.referenceResponses};}
  if(revisionChanged){await load();if(actor&&selected===id&&!busy&&!editingDetail())await open(id);}
  else if(workflowChanged&&!$('liveWorkflow')?.contains(document.activeElement)){renderWorkflow($('detail'),d);detail={...detail,workflow:d.workflow};}
 }catch(error){
  if(error.status===401){clearExpiredAdvisorView();say('Tu sesión venció. Ingresa de nuevo para ver el resultado actual. La solicitud está guardada.');}
  else if(error.status===403){clearAlliedDetail();try{await load();if(actor?.allied&&id&&!selected)await showAlliedClosingReceipt(id);}catch{clearExpiredAdvisorView();}}
  else say('No pudimos actualizar el estado en este momento. Conservamos lo que estás escribiendo. Volveremos a comprobarlo automáticamente.');
 }finally{refreshingProgress=false;}
}
setInterval(refreshLiveProgress,15000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshLiveProgress();});
window.addEventListener('online',()=>void refreshLiveProgress());
window.addEventListener('focus',()=>void refreshLiveProgress());

