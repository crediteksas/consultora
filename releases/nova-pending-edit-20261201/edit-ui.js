// Inline pending-only editor. Credentials and selected files stay in page memory.
let novaEditor=null,novaEditorAuthPending=false;
function novaEditorMessage(text){if(novaEditor?.message){novaEditor.message.textContent=text;novaEditor.message.setAttribute('role','status');}}
function closeNovaEditor({discard=false}={}){
 if(novaEditor?.busy)return;
 if(novaEditor?.panel)novaEditor.panel.hidden=true;
 if(discard&&novaEditor){novaEditor.panel.remove();novaEditor=null;}
}
function novaEditorClosed(){if(novaEditor){novaEditor.busy=false;closeNovaEditor({discard:true});}}
async function novaEditorContext(){
 const session=documentosSession;
 if(!session)throw Object.assign(Error('Verifica el mismo celular para editar esta solicitud.'),{auth:true});
 const r=await fetch(API+'/api/registro/nova-editar-contexto',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({documentos_session:session,enlace_token:enlaceToken}),signal:AbortSignal.timeout(15000)}),d=await r.json();
 if(session!==documentosSession)throw Error('La sesión cambió. Abre de nuevo la corrección.');
 if(!r.ok||d.ok!==true)throw Object.assign(Error(d.message||'No pudimos abrir la edición. Actualiza el estado de la solicitud.'),{auth:r.status===401,closed:d.error==='EDIT_CLOSED'});
 return {...d,parentDocumentSession:session};
}
function novaEditorRequireAuth(message){
 if(!novaEditor)return;novaEditor.needsAuth=true;novaEditorMessage(message+' Tus cambios y fotos seleccionadas se conservan.');
 novaEditor.auth.hidden=false;
}
async function openNovaEditor(type=null,{rebase=false}={}){
 if(novaEditor?.busy)return;
 try{
  const d=await novaEditorContext();
  if(novaEditor&&novaEditor.sourceId!==d.sourceId){closeNovaEditor({discard:true});}
  if(!novaEditor){
   const panel=document.createElement('section');panel.id='novaEditPanel';panel.className='nova-progress';panel.setAttribute('aria-label','Corregir esta solicitud');
   const title=document.createElement('h3');title.textContent='Corregir esta solicitud';panel.append(title);
   const help=document.createElement('p');help.textContent='Puedes corregir tus datos y fotos mientras la solicitud esté pendiente. Conservamos lo ya recibido. Al quedar autorizada o rechazada se cierra la edición.';panel.append(help);
   const identity=document.createElement('p');identity.textContent='La cédula y el celular verificado identifican esta solicitud y se conservan.';panel.append(identity);
   const fields={},labels={name:'Nombre completo, como aparece en la cédula',email:'Correo electrónico',city:'Ciudad',address:'Dirección',product:'Producto de interés'};
   for(const [key,labelText]of Object.entries(labels)){const label=document.createElement('label'),input=document.createElement('input');label.textContent=labelText;input.id='novaEdit-'+key;input.type=key==='email'?'email':'text';input.maxLength={name:200,email:254,city:100,address:300,product:200}[key];input.value=d.data[key]||'';label.append(input);panel.append(label);fields[key]=input;}
   const photos={},photoNotes={},photoLabels={frente:'Frente de la cédula',reverso:'Reverso de la cédula',selfie:'Selfie sosteniendo la cédula'};
   for(const t of ['frente','reverso','selfie']){const label=document.createElement('label'),input=document.createElement('input'),note=document.createElement('p');label.textContent=photoLabels[t]+' · tomar o cambiar foto';input.id='novaEdit-'+t;input.type='file';input.accept='image/*';input.setAttribute('capture',t==='selfie'?'user':'environment');note.id='novaEdit-note-'+t;label.append(input);panel.append(label,note);photos[t]=input;photoNotes[t]=note;}
   const consent=document.createElement('input'),consentLabel=document.createElement('label');consent.type='checkbox';consent.id='novaEdit-qualityConsent';consentLabel.append(consent,document.createTextNode(' Autorizo la revisión automática de las fotos para comprobar calidad, legibilidad y coincidencia del nombre y la cédula. No verifica autenticidad ni compara rostros.'));panel.append(consentLabel);
   const message=document.createElement('p');message.setAttribute('aria-live','polite');panel.append(message);
   const save=document.createElement('button'),cancel=document.createElement('button'),refresh=document.createElement('button'),auth=document.createElement('button');
   save.type=cancel.type=refresh.type=auth.type='button';save.textContent='Guardar correcciones y validar';cancel.textContent='Volver al estado';refresh.textContent='Actualizar pendientes conservando mis cambios';auth.textContent='Verificar nuevamente el mismo celular';auth.hidden=true;refresh.hidden=true;save.className='btn-submit';
   save.addEventListener('click',()=>void saveNovaEditor());cancel.addEventListener('click',()=>closeNovaEditor());refresh.addEventListener('click',()=>void openNovaEditor(null,{rebase:true}));
   auth.addEventListener('click',()=>{if(novaEditor)novaEditor.panel.hidden=true;repairRequireAuth('Verifica el mismo celular para guardar las correcciones.');repairOpenAuth();});panel.append(save,cancel,refresh,auth);document.getElementById('successScreen').append(panel);
   novaEditor={panel,sourceId:d.sourceId,fields,photos,photoNotes,consent,message,save,cancel,refresh,auth,busy:false,needsAuth:false};
  }
  novaEditorAuthPending=false;const e=novaEditor;
  if(e.context&&e.context.base!==d.base){rebase=true;for(const [key,input]of Object.entries(e.fields))if(input.value===(e.context.data[key]||''))input.value=d.data[key]||'';}
  e.context=d;e.parentDocumentSession=d.parentDocumentSession;e.refresh.hidden=true;e.needsAuth=false;e.auth.hidden=true;e.panel.hidden=false;
  for(const p of d.photos)e.photoNotes[p.type].textContent=p.detail;
  if(rebase)novaEditorMessage('Pendientes actualizados. Conservamos lo que escribiste y las fotos que seleccionaste. Revisa tus cambios antes de guardarlos sobre el estado actual.');
  if(type&&e.photos[type])e.photos[type].focus();else e.fields.name.focus();e.panel.scrollIntoView({block:'start',behavior:'smooth'});
 }catch(error){if(error.closed){novaEditorClosed();void consultarRecepcion();return;}if(error.auth&&novaEditor){novaEditorRequireAuth(error.message);return;}const box=document.getElementById('novaEditorOpenError')||document.createElement('p');box.id='novaEditorOpenError';box.setAttribute('role','alert');box.textContent=error.message;if(error.auth){const auth=document.createElement('button');auth.type='button';auth.textContent='Verificar nuevamente el mismo celular';auth.addEventListener('click',()=>{novaEditorAuthPending=true;repairRequireAuth('Verifica el mismo celular para editar esta solicitud.');repairOpenAuth();});box.append(auth);}if(!box.parentElement)document.getElementById('successScreen').append(box);}
}
async function saveNovaEditor(){
 const e=novaEditor;if(!e||e.busy)return;if(documentosSession!==e.parentDocumentSession){novaEditorRequireAuth('Verifica la misma solicitud antes de guardar.');return;}e.busy=true;e.save.disabled=e.cancel.disabled=e.refresh.disabled=true;e.save.textContent='Validando correcciones…';
 const controls=[...Object.values(e.fields),...Object.values(e.photos),e.consent];controls.forEach(c=>c.disabled=true);
 try{
  const data=Object.fromEntries(Object.entries(e.fields).map(([k,v])=>[k,v.value.trim()||null])),photos={};
  for(const [type,input]of Object.entries(e.photos))if(input.files[0]){let blob;try{blob=await comprimirImagen(input.files[0]);}catch{throw Object.assign(Error('photo'),{safeMessage:'No pudimos leer la foto. Selecciona otra imagen; tus demás cambios se conservan.'});}if(!blob||blob.size>1000000)throw Object.assign(Error('photo'),{safeMessage:'La foto es demasiado grande o no se pudo leer. Selecciona otra imagen.'});photos[type]=await blobABase64(blob);}
  const r=await fetch(API+'/api/registro/nova-editar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({edit_session:e.context.edit_session,data,photos,consent:e.consent.checked}),signal:AbortSignal.timeout(65000)}),d=await r.json();
  if(novaEditor!==e)return;
  if(!r.ok||d.ok!==true){
   if(r.status===401){e.refresh.hidden=false;novaEditorRequireAuth(d.message||'Verifica nuevamente el mismo celular.');return;}
   if(['EDIT_CLOSED','EDIT_CLOSED_OR_PENDING'].includes(d.error)){e.busy=false;novaEditorClosed();await consultarRecepcion();return;}
   if(r.status===409)e.refresh.hidden=false;
   for(const [type,errors]of Object.entries(d.errors||{}))if(e.photoNotes[type])e.photoNotes[type].textContent=errors.join(' ');
   novaEditorMessage(d.message||'No se confirmó el cambio. Tus datos y fotos se conservan; reintenta.');return;
  }
  e.busy=false;closeNovaEditor({discard:true});const receipt=document.getElementById('novaReceipt');receipt.textContent='Correcciones guardadas. NOVA está actualizando el resultado de esta misma solicitud.';await consultarRecepcion();
 }catch(error){if(novaEditor===e)novaEditorMessage(error.safeMessage||'No se confirmó el guardado. Conservamos tus cambios y fotos; reintenta el mismo envío.');}
 finally{if(novaEditor===e){e.busy=false;e.save.disabled=e.cancel.disabled=e.refresh.disabled=false;controls.forEach(c=>c.disabled=false);e.save.textContent='Guardar correcciones y validar';}}
}
async function novaEditorVerifiedResume(){if(novaEditor?.needsAuth||novaEditorAuthPending)await openNovaEditor(null,{rebase:true});}
function appendNovaEditorButton(container,type=null){const b=document.createElement('button');b.type='button';b.className='nova-manage';b.textContent=type?'Corregir '+({frente:'foto del frente',reverso:'foto del reverso',selfie:'selfie con la cédula'}[type]||'foto'):'Corregir datos o fotos de esta solicitud';b.addEventListener('click',()=>void openNovaEditor(type));container.append(b);}
function renderNovaEditorEntry(data){
 let box=document.getElementById('novaEditEntry');
 const visible=['pending_sync','review_required'].includes(data?.nova_status)&&data?.progress?.schema!=='nova-registration-progress-v1';
 if(!box&&visible){box=document.createElement('section');box.id='novaEditEntry';appendNovaEditorButton(box);document.getElementById('successScreen').append(box);}
 if(box)box.hidden=!visible;
}
