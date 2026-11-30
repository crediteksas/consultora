// Page-memory only. A read token never replaces the document upload credential.
let novaFollowup={document:null,token:null,readOnly:false,management:null,stale:[]};
const NOVA_MANAGEMENT_BASE='https://aura.crediteksas.com/creditek/agentes/nova-supervision.html';
function syncNovaFollowup(){
 if(novaFollowup.document!==documentosSession)novaFollowup={document:documentosSession,token:null,readOnly:false,management:null,stale:[]};
 return novaFollowup;
}
function safeNovaManagement(value){
 try{const u=new URL(value);if(u.origin==='https://aura.crediteksas.com'&&u.pathname==='/creditek/agentes/nova-supervision.html'&&!u.hash&&[...u.searchParams.keys()].every(k=>k==='solicitud')&&u.searchParams.getAll('solicitud').length<=1&&(!u.searchParams.has('solicitud')||/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(u.searchParams.get('solicitud'))))return u.href;}catch{}
 return null;
}
function rememberNovaFollowup(data,session){
 if(session!==documentosSession)return;
 const state=syncNovaFollowup();
 if(data.nova_status&&!['received_by_nova','pending_sync'].includes(data.nova_status)){state.token=null;state.readOnly=false;}
 if(typeof data.tracking_session==='string'&&data.tracking_session.length<=2048)state.token=data.tracking_session;
 const url=safeNovaManagement(data.tracking_url);if(url)state.management=url;
 if(data.progress_unavailable||data.progress?.schema!=='nova-registration-progress-v1')return;
 const p=data.progress;
 state.stale=p.terminal===true?[]:(Array.isArray(p.pending)?p.pending:[]).flatMap(item=>{
  if(item.kind==='reference'&&item.action==='replace_reference'&&['family','personal'].includes(item.type))return ['Cambiar la referencia '+(item.type==='family'?'familiar':'personal')+'.'];
  if(item.kind==='photo'&&['frente','reverso','selfie'].includes(item.type))return ['Revisar '+({frente:'la foto del frente',reverso:'la foto del reverso',selfie:'la selfie con cédula'}[item.type])+'.'];
  return [];
 });
}
async function fetchNovaFollowup(session){
 const state=syncNovaFollowup();
 const post=body=>fetch(API+'/api/registro/nova-estado',{signal:AbortSignal.timeout(15000),method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 // Keep idempotent finalization retries until the original write session expires.
 let response=await post(state.readOnly&&state.token?{tracking_session:state.token}:{documentos_session:session});
 if(response.status===401&&!state.readOnly&&state.token&&session===documentosSession){
  await response.body?.cancel();
  state.readOnly=true;
  response=await post({tracking_session:state.token});
 }
 return response;
}
function novaManagementLink(text,url){
 const link=document.createElement('a');link.className='nova-manage';link.textContent=text;link.href=safeNovaManagement(url)||NOVA_MANAGEMENT_BASE;link.target='_blank';link.rel='noopener noreferrer';return link;
}
function appendNovaPendingAction(item,container,data){
 if(item.kind==='reference'&&item.action==='replace_reference'&&['family','personal'].includes(item.type))container.append(novaManagementLink('Cambiar referencia '+(item.type==='family'?'familiar':'personal'),data.tracking_url));
 else if(item.kind==='photo'&&item.action==='correct_photo'&&enlaceToken){
  const link=document.createElement('a');link.className='nova-manage';link.textContent='Retomar para revisar esta foto';link.href='https://registro.crediteksas.com/nova/registro-recuperar?t='+encodeURIComponent(enlaceToken||'');container.append(link);
 }
}
function renderProgressRecovery(status){
 const state=syncNovaFollowup(),denied=status==='access_denied';
 if(denied){state.token=null;state.management=null;state.stale=[];}
 setCommercialSuccess(false);
 const tracking=document.getElementById('novaTracking');if(tracking){tracking.replaceChildren();tracking.hidden=true;}
 const title=document.querySelector('#successScreen h2');if(title)title.textContent=denied?'Acceso pendiente de revisión':status==='rechecking'?'Comprobando estado':'Consulta el avance con tu tienda';
 const icon=document.querySelector('#successScreen .check');if(icon)icon.textContent=status==='rechecking'?'⏳':'⚠️';
 let box=document.getElementById('novaProgressRecovery');
 if(!box){box=document.createElement('section');box.id='novaProgressRecovery';document.getElementById('novaReceipt').after(box);}
 box.replaceChildren();box.hidden=status==='rechecking';box.setAttribute('role','status');box.setAttribute('aria-live','polite');
 if(!denied&&state.stale.length){const heading=document.createElement('strong'),list=document.createElement('ul');heading.textContent='Últimos pendientes conocidos · sin actualizar';for(const task of state.stale){const li=document.createElement('li');li.textContent=task;list.append(li);}box.append(heading,list);}
 const help=document.createElement('p');help.textContent=denied?'El equipo Creditek debe revisar el acceso. La solicitud se conserva.':'El asesor puede consultar el resultado actual y gestionar las correcciones con su acceso de tienda. La solicitud se conserva.';
 box.append(help,novaManagementLink('Asesor: abrir gestión y corregir',denied?NOVA_MANAGEMENT_BASE:state.management));
 if(status==='auth_required'&&enlaceToken){
  const note=document.createElement('p'),link=document.createElement('a');note.textContent='Cliente: para recuperar el seguimiento o corregir fotos, verifica el mismo celular. Se conservan los datos y las fotos.';link.textContent='Retomar solicitud guardada';link.href='https://registro.crediteksas.com/nova/registro-recuperar?t='+encodeURIComponent(enlaceToken||'');box.append(note,link);
 }
}
