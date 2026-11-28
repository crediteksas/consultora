import {bounded} from './deadline.mjs';
import {ORIGIN,isPortal,debtRequest,safeDebt,detailRequest,safeDetailBody} from './protocol.mjs';
import {selectProduct} from './product-selection.mjs';
const failure=reason=>({failure:reason});
export function createDriver({chrome:rawChrome,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),setTimer=setTimeout,clearTimer=clearTimeout}){
 const cleanupPortal=tab=>isPortal(tab?.url)||(['','about:blank'].includes(tab?.url||'')&&isPortal(tab?.pendingUrl));
 const owned=new Map(),orphans=new Set();let retryTab=null,scope=null;
 const limit=(fn,ms=2500,onLate)=>bounded(fn,{deadline:Math.min(scope?.cleanupDeadline??scope?.deadline??Infinity,now()+ms),now,setTimer,clearTimer,onLate});
 const independent=(fn,ms)=>bounded(fn,{deadline:Math.min(scope?.cleanupDeadline??scope?.deadline??Infinity,now()+ms),now,setTimer,clearTimer});
 async function removeLate(tab,detach=false){
  if(!Number.isInteger(tab?.id))return;
  orphans.add(tab.id);
  try{
   const current=await independent(()=>rawChrome.tabs.get(tab.id),1000);
   if(!cleanupPortal(current)){orphans.delete(tab.id);return;}
   if(detach)await independent(()=>rawChrome.debugger.detach({tabId:tab.id}),1000).catch(()=>{});
   await independent(()=>rawChrome.tabs.remove(tab.id),1000);orphans.delete(tab.id);
  }catch{}finally{await remember().catch(()=>{});}
 }
 const chrome={
  storage:{local:{get:(...a)=>independent(()=>rawChrome.storage.local.get(...a),500),set:(...a)=>independent(()=>rawChrome.storage.local.set(...a),500)},session:{set:(...a)=>independent(()=>rawChrome.storage.session.set(...a),1000)}},
  tabs:{
   ...(typeof rawChrome.tabs.query==='function'?{query:(...a)=>limit(()=>rawChrome.tabs.query(...a))}:{}),
   get:(...a)=>limit(()=>rawChrome.tabs.get(...a)),
   create:(...a)=>limit(()=>rawChrome.tabs.create(...a),3000,tab=>removeLate(tab)),
   remove:async id=>{orphans.add(id);const current=await limit(()=>rawChrome.tabs.get(id));if(!cleanupPortal(current)){orphans.delete(id);return;}const r=await limit(()=>rawChrome.tabs.remove(id));orphans.delete(id);return r;},
   ...(typeof rawChrome.tabs.update==='function'?{update:(...a)=>limit(()=>rawChrome.tabs.update(...a))}:{})
  },
  debugger:{onEvent:rawChrome.debugger.onEvent,onDetach:rawChrome.debugger.onDetach,
   attach:(target,version)=>limit(()=>rawChrome.debugger.attach(target,version),2500,()=>removeLate({id:target.tabId},true)),
   detach:(...a)=>limit(()=>rawChrome.debugger.detach(...a)),
   sendCommand:(...a)=>limit(()=>rawChrome.debugger.sendCommand(...a))}
 };
 async function diagnostic(stage,code){try{const {diagnostics=[]}=await chrome.storage.local.get('diagnostics');const d={stage,code,at:new Date().toISOString()};await chrome.storage.local.set({diagnostic:d,diagnostics:[...diagnostics,d].slice(-12)});}catch{}}
 async function remember(){await chrome.storage.session.set({ownedTabs:[...new Set([...owned.keys(),...orphans,...(retryTab?[retryTab.id]:[])])]});}
 async function command(id,method,params={}){
  const s=owned.get(id);if(!s||s.done||now()>=s.deadline||!isPortal((await chrome.tabs.get(id)).url))throw Error('OUTSIDE_PORTAL');
  if(s.done||owned.get(id)!==s||now()>=s.deadline)throw Error('OUTSIDE_PORTAL');
  try{return await chrome.debugger.sendCommand({tabId:id},method,params);}catch(e){await diagnostic(method,/not attached/i.test(e?.message)?'not_attached':/closed|target/i.test(e?.message)?'target_closed':/detach/i.test(e?.message)?'detached':'command_failed');throw e;}
 }
 async function responseBody(id,requestId,max){
  const r=await command(id,'Network.getResponseBody',{requestId});
  if(typeof r.body!=='string'||r.body.length>Math.ceil(max*4/3)+4)throw Error('TOO_LARGE');
  const bytes=r.base64Encoded?Uint8Array.from(atob(r.body),c=>c.charCodeAt(0)):new TextEncoder().encode(r.body);
  if(bytes.byteLength>max)throw Error('TOO_LARGE');return JSON.parse(new TextDecoder().decode(bytes));
 }
 async function captureDetail(id,s,r){
  if(!s.products||!r.finished||r.reading||r.status===undefined||s.done)return;
  const position=s.products.findIndex(p=>String(p.product_id)===r.product)+1;
  if(position===0){s.finish(failure('wrong_document'));return;}
  if(position>3||s.products[position-1].payment_in_progress||s.details.has(position))return;
  r.reading=true;
  try{
   if(r.status!==200||r.mime!=='application/json'||r.size>32768)throw Error('DETAIL_UNAVAILABLE');
   const body=safeDetailBody(r.status,await responseBody(id,r.id,32768));
   if(!s.done)s.details.set(position,{position,status:r.status,body});
  }catch{if(!s.done){s.details.set(position,{position,availability:'unavailable'});s.review=true;}}
 }
 async function event(source,method,p){
  const s=owned.get(source.tabId);if(!s||s.done)return;
  if(method==='Network.requestWillBeSent'){
   const match=debtRequest(p.request,s.document),detail=detailRequest(p.request,s.document);
   if(match===false||detail===false){s.finish(failure('wrong_document'));return;}
   if(match===true){if(s.requestId&&s.requestId!==p.requestId){s.finish(failure('browser_error'));return;}s.requestId=p.requestId;}
   if(typeof detail==='string'){
    if(s.requests.size>=20||s.products&&!s.products.some(x=>String(x.product_id)===detail)){s.finish(failure('wrong_document'));return;}
    s.requests.set(p.requestId,{id:p.requestId,product:detail});
   }
  }
  const d=s.requests.get(p.requestId);
  if(d){
   if(method==='Network.responseReceived'){
    if(p.response?.url!==ORIGIN+'/api/debt/details'){s.finish(failure('browser_error'));return;}
    d.status=p.response.status;d.mime=p.response.mimeType;
   }
   if(method==='Network.loadingFinished'){d.finished=true;d.size=p.encodedDataLength;}
   if(method==='Network.loadingFailed'){d.status=503;d.finished=true;s.review=true;}
   await captureDetail(source.tabId,s,d);return;
  }
  if(p.requestId!==s.requestId||!s.requestId)return;
  if(method==='Network.responseReceived'){
   if(p.response?.url!==ORIGIN+'/api/debt'||p.response?.mimeType!=='application/json'){await diagnostic('root_response','unexpected_response');s.finish(failure('browser_error'));return;}
   s.status=p.response.status;
  }
  if(method==='Network.loadingFailed'){await diagnostic('root_response','network_failed');s.finish(failure('browser_error'));}
  if(method==='Network.loadingFinished'&&Number.isInteger(s.status)&&!s.rootReading){
   s.rootReading=true;
   try{
    if(p.encodedDataLength>65536)throw Error('TOO_LARGE');
    const body=safeDebt(s.status,await responseBody(source.tabId,s.requestId,65536));
    if(s.done)return;s.root={status:s.status,body};
    if(s.status!==200||!body.products?.length){s.finish(s.root);return;}
    s.products=body.products;s.rootReady(s.root);
    await Promise.all([...s.requests.values()].map(r=>captureDetail(source.tabId,s,r)));
   }catch(error){await diagnostic('root_response',error?.code==='CHROME_DEADLINE'?'deadline_exceeded':'read_failed');s.finish(failure(error?.code==='CHROME_DEADLINE'?'browser_timeout':'browser_error'));}
  }
 }
 chrome.debugger.onEvent.addListener((...args)=>{void event(...args).catch(()=>{});});
 chrome.debugger.onDetach.addListener((source,reason)=>{const s=owned.get(source.tabId);if(s&&!s.done){void diagnostic('detach',['target_closed','canceled_by_user'].includes(reason)?reason:'unknown');s.finish(failure(s.submitted?'browser_timeout':'browser_closed'));}});
 const fields=`(()=>{const i=document.getElementById('login-dni'),s=document.getElementById('login-doc-type'),b=[...document.querySelectorAll('button')].filter(x=>x.textContent.trim()==='Consultar Deuda');if(!i||!s||b.length!==1)return null;const r=i.getBoundingClientRect(),t=b[0].getBoundingClientRect();return {value:i.value,type:s.value,focused:document.activeElement===i,input:{x:r.x+r.width/2,y:r.y+r.height/2},button:{x:t.x+t.width/2,y:t.y+t.height/2}};})()`;
 async function mouse(id,point){for(const type of ['mousePressed','mouseReleased'])await command(id,'Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point});}
 async function run(job){
  if(!/^\d{6,10}$/.test(job?.document)||Date.parse(job.expiresAt)<now()+52000)return failure('browser_error');
  if(scope)return failure('browser_error');
  scope={deadline:Math.min(now()+35000,Date.parse(job.expiresAt)-35000)};
  // CDP input targets only the owned tab and the explicitly focused DOM field.
  let tab=null,state=null,outcome=null,timer=null,detailsResult=null,stage='create_tab',reused=false,previousTab=null;
  try{
  await diagnostic('start','running');
  for(const id of [...orphans]){const old=await chrome.tabs.get(id).catch(()=>null);if(old&&cleanupPortal(old))await chrome.tabs.remove(id).catch(()=>{});else if(!old||!cleanupPortal(old))orphans.delete(id);}
  if(typeof chrome.tabs.query==='function')previousTab=(await chrome.tabs.query({active:true,currentWindow:true}))[0]??null;
  const prior=retryTab;retryTab=null;
  if(prior&&prior.ticket!==job.ticket){const old=await chrome.tabs.get(prior.id).catch(()=>null);if(old&&cleanupPortal(old)&&!old.active&&!old.pinned)await chrome.tabs.remove(prior.id).catch(()=>{});}
  if(prior&&prior.ticket===job.ticket&&prior.document===job.document&&prior.expiresAt===job.expiresAt){
   const existing=await chrome.tabs.get(prior.id).catch(()=>null);
   if(existing&&isPortal(existing.url)){tab=existing;reused=true;}
  }
  if(!tab)tab=await chrome.tabs.create({url:ORIGIN+'/',active:false});
  let resolve,rootResolve;outcome=new Promise(r=>{resolve=r;});const rootReady=new Promise(r=>{rootResolve=r;});
  state={document:job.document,done:false,details:new Map(),requests:new Map(),rootReady:rootResolve,review:false,finish:value=>{if(state.done)return;state.failure=value?.failure??null;state.done=true;resolve(value);}};owned.set(tab.id,state);await remember();
  const deadline=scope.deadline;state.deadline=deadline;
  detailsResult=()=>({...state.root,details:state.products.slice(0,3).map((p,i)=>p.payment_in_progress?{position:i+1,availability:'payment_in_progress'}:state.details.get(i+1)||{position:i+1,availability:'unavailable'}),requiresReview:state.review||state.products.slice(0,3).some((p,i)=>!p.payment_in_progress&&!state.details.has(i+1))});
  timer=setTimer(()=>{void diagnostic('timeout',stage+'_'+(state.requestId?'request_seen':'no_request'));state.finish(state.products?{...detailsResult(),requiresReview:true}:failure('browser_timeout'));},Math.max(1,deadline-now()));
   let ready=false,stableSince=null;
   while(now()<deadline-10000){const loaded=await chrome.tabs.get(tab.id);if(isPortal(loaded.url)&&loaded.status==='complete'&&!loaded.pendingUrl){if(stableSince===null)stableSince=now();if(now()-stableSince>=1000){ready=true;break;}}else stableSince=null;await sleep(200);}
   if(!ready||state.done)throw Error('PORTAL_NOT_READY');
   stage='attach';
   try{await chrome.debugger.attach({tabId:tab.id},'1.3');state.attached=true;}
   catch(error){if(/chrome-extension:/i.test(String(error?.message??''))){await diagnostic('attach','protected_extension_frame');state.finish(failure('protected_context'));return await outcome;}throw error;}
   await command(tab.id,'Network.enable',{maxTotalBufferSize:131072,maxResourceBufferSize:65536});
   // Input delivery to background pages can be acknowledged without activating
   // the portal. Use the ordinary visible page and restore the previous tab
   // only if the user has not switched away while the query was running.
   await command(tab.id,'Page.bringToFront');
   stage='fields';let f=null;
   while(now()<deadline-5000){f=(await command(tab.id,'Runtime.evaluate',{expression:fields,returnByValue:true})).result?.value;if(f)break;await sleep(200);}
   if(!f||f.type!=='CC'||(f.value!==''&&!(reused&&f.value===job.document))){state.finish(failure('portal_changed'));return await outcome;}
   stage='focus';let confirmed=null;
   // Focus the actual input node, not a coordinate captured before layout or
   // hydration settles. Retry only an EMPTY field, before any provider query.
   for(let attempt=0;attempt<2&&!state.done&&now()<deadline-5000;attempt++){
    const dom=await command(tab.id,'DOM.getDocument',{depth:0});
    const node=await command(tab.id,'DOM.querySelector',{nodeId:dom.root.nodeId,selector:'#login-dni'});
    if(!node.nodeId){await sleep(100);continue;}
    await command(tab.id,'DOM.focus',{nodeId:node.nodeId});
    let focused=(await command(tab.id,'Runtime.evaluate',{expression:fields,returnByValue:true})).result?.value;
    if(focused?.type!=='CC'){state.finish(failure('input_not_confirmed'));return await outcome;}
    if(focused.value===job.document){confirmed=focused;break;}
    if(focused.value){state.finish(failure('input_not_confirmed'));return await outcome;}
    if(!focused.focused){await sleep(100);continue;}
    await command(tab.id,'Input.insertText',{text:job.document});
    for(let i=0;i<10&&!state.done&&now()<deadline-5000;i++){
     confirmed=(await command(tab.id,'Runtime.evaluate',{expression:fields,returnByValue:true})).result?.value;
     if(confirmed?.value===job.document&&confirmed.type==='CC')break;
     if(confirmed?.value)break;await sleep(50);
    }
    if(confirmed?.value===job.document&&confirmed.type==='CC')break;
    if(confirmed?.value){state.finish(failure('input_not_confirmed'));return await outcome;}
   }
   if(confirmed?.value!==job.document||confirmed.type!=='CC'){state.finish(failure('input_not_confirmed'));return await outcome;}
   // Only the ordinary debt-query button is clicked. No challenge iframe,
   // CAPTCHA checkbox, token, anti-bot configuration or browser identity is touched.
   stage='submit';
   const buttonDom=await command(tab.id,'DOM.getDocument',{depth:0});
   const submit=await command(tab.id,'DOM.querySelector',{nodeId:buttonDom.root.nodeId,selector:'button[type="submit"]'});
   if(!submit.nodeId){state.finish(failure('portal_changed'));return await outcome;}
   await command(tab.id,'DOM.focus',{nodeId:submit.nodeId});
   const buttonFocused=(await command(tab.id,'Runtime.evaluate',{expression:`(()=>{const b=document.activeElement;return b?.tagName==='BUTTON'&&b.type==='submit'&&b.textContent.trim()==='Consultar Deuda';})()`,returnByValue:true})).result?.value;
   if(buttonFocused!==true){state.finish(failure('input_not_confirmed'));return await outcome;}
   // Keyboard activation uses the verified focused submit control. Coordinate
   // clicks can be acknowledged by Chrome without activating a background tab.
   // Only one activation is sent; an uncertain response is never clicked again.
   state.submitted=true;
   await command(tab.id,'Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
   await command(tab.id,'Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
   stage='response';
   await Promise.race([rootReady,outcome]);if(state.done)return await outcome;
   for(let i=0;i<Math.min(3,state.products.length)&&!state.done;i++){
    const p=state.products[i];if(p.payment_in_progress||state.details.has(i+1))continue;
    const limit=Math.min(deadline-500,now()+8000);
    if(state.products.length>1){
     let selected=false;
     while(!state.done&&now()<limit-1000&&!selected){selected=await selectProduct((method,params)=>command(tab.id,method,params),String(p.product_id));if(!selected)await sleep(150);}
     if(!selected){state.review=true;continue;}
    }
    while(!state.done&&!state.details.has(i+1)&&now()<limit)await sleep(100);
    if(!state.details.has(i+1))state.review=true;
   }
   if(!state.done)state.finish(detailsResult());return await outcome;
  }catch(error){const timedOut=error?.code==='CHROME_DEADLINE'||now()>=scope.deadline;await diagnostic(stage,timedOut?'deadline_exceeded':'run_failed');if(!state)return failure(timedOut?'browser_timeout':'browser_error');state.finish(state.products?{...detailsResult(),requiresReview:true}:failure(timedOut?'browser_timeout':'browser_error'));return await outcome;}
  finally{
   if(state)state.done=true;
   scope.cleanupDeadline=now()+4000;
   try{
   const restorePrevious=tab&&previousTab&&previousTab.id!==tab.id&&typeof chrome.tabs.update==='function'&&(await chrome.tabs.get(tab.id).catch(()=>null))?.active===true;
   if(timer!==null)clearTimer(timer);if(state?.attached&&tab)await chrome.debugger.detach({tabId:tab.id}).catch(()=>{});
   if(tab){
    if(state?.failure){
     const remaining=await chrome.tabs.get(tab.id).catch(()=>null);
     await diagnostic('cleanup',!remaining?'tab_missing':remaining.discarded?'tab_discarded':remaining.status==='complete'?'tab_present_complete':'tab_present_loading');
     if(!reused&&remaining&&isPortal(remaining.url)&&!state.requestId&&['browser_closed','input_not_confirmed'].includes(state.failure)&&/^[A-Za-z0-9_-]{32}$/.test(job.ticket)){
      retryTab={id:tab.id,ticket:job.ticket,document:job.document,expiresAt:job.expiresAt};
     }else await chrome.tabs.remove(tab.id).catch(()=>{});
    }else await chrome.tabs.remove(tab.id).catch(()=>{});
    owned.delete(tab.id);await remember().catch(()=>{});
   }
   if(restorePrevious&&await chrome.tabs.get(previousTab.id).catch(()=>null))await chrome.tabs.update(previousTab.id,{active:true}).catch(()=>{});
   }finally{scope=null;}
  }
 }
 return {run};
}
