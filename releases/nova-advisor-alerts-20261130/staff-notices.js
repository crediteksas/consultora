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
