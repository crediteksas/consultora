import {HOST,isPortal} from './protocol.mjs';
import {createDriver} from './driver.mjs';
import {canRecoverIdleReader,runWithRecovery} from './recovery.mjs';
let port=null,busy=false,rerun=false,currentWork=false,initialized=Promise.resolve();const pending=new Map();const driver=createDriver({chrome});
async function status(value){await chrome.storage.local.set({status:{at:new Date().toISOString(),...value}});}
function connect(){
 if(port)return port;port=chrome.runtime.connectNative(HOST);
 port.onMessage.addListener(m=>{const p=pending.get(m?.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.ok?p.resolve(m.result):p.reject(Error('NATIVE_ACTION_FAILED'));});
 port.onDisconnect.addListener(()=>{port=null;for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('NATIVE_DISCONNECTED'));}pending.clear();void status({state:'disconnected'});});return port;
}
function call(command){
 return new Promise((resolve,reject)=>{const id=crypto.randomUUID(),timer=setTimeout(()=>{pending.delete(id);reject(Error('NATIVE_TIMEOUT'));},25000);pending.set(id,{resolve,reject,timer});try{connect().postMessage({id,command});}catch{clearTimeout(timer);pending.delete(id);reject(Error('NATIVE_UNAVAILABLE'));}});
}
async function tick(){
 await initialized;
 if(busy){rerun=true;return;}busy=true;
 try{
  const {enabled,requiresReview}=await chrome.storage.local.get(['enabled','requiresReview']);
  if(enabled!==true){await status({state:'disabled'});return;}
  if(requiresReview===true){
   const health=await call({action:'status'});
   if(!canRecoverIdleReader(health)){await status({state:'paused'});return;}
   // Do not invoke native resume: only clear the stale browser latch when the
   // native ledger is already ready. Completed jobs are never selected again.
   await chrome.storage.local.set({requiresReview:false});
  }
  const result=await call({action:'next'});
  if(result.paused){await chrome.storage.local.set({requiresReview:true});await status({state:'paused'});return;}
  if(!Array.isArray(result.jobs)||result.jobs.length>2)throw Error('INVALID_BATCH');
  if(!result.jobs.length){await call({action:'status'});await status({state:'ready'});return;}
  currentWork=true;
  await status({state:'running'});
  // Each job uses its own background tab. Recheck source authorization before
  // querying, including the single bounded recovery of an interrupted context.
  const receipts=[];
  for(const job of result.jobs){
   if((await call({action:'check',ticket:job.ticket})).allowed!==true){receipts.push({saved:false,authorizationBlocked:true});continue;}
   const observed=await runWithRecovery(job,{run:j=>driver.run(j),check:j=>call({action:'check',ticket:j.ticket})});if(observed.authorizationBlocked){receipts.push({saved:false,authorizationBlocked:true});continue;}receipts.push(await call({action:'finish',ticket:job.ticket,result:observed}));
   if((await call({action:'status'})).paused)break;
  }
  const s=await call({action:'status'});if(s.paused||receipts.some(r=>r.uncertain))await chrome.storage.local.set({requiresReview:true});await status({state:s.browserState,saved:receipts.filter(r=>r.saved).length,uncertain:receipts.some(r=>r.uncertain)});
 }catch{if(currentWork)await chrome.storage.local.set({requiresReview:true});await status({state:'not_confirmed'});}finally{busy=false;currentWork=false;if(rerun){rerun=false;void tick();}}
}
chrome.alarms.onAlarm.addListener(a=>{if(a.name==='nova-alo')void tick();});
chrome.runtime.onInstalled.addListener(details=>{if(details.reason==='install')void chrome.storage.local.set({enabled:false});void chrome.alarms.create('nova-alo',{periodInMinutes:0.5});});
chrome.runtime.onStartup.addListener(()=>{void chrome.alarms.create('nova-alo',{periodInMinutes:0.5});void tick();});
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
 if(sender.id!==chrome.runtime.id||sender.url!==chrome.runtime.getURL('popup.html'))return;
 if(!['status','enable','disable','resume','probe'].includes(m?.action))return;
 void (async()=>{
  if(m.action==='enable'){await chrome.storage.local.set({enabled:true});void tick();}
  if(m.action==='disable'){await chrome.storage.local.set({enabled:false});await status({state:'disabled'});}
  if(m.action==='resume'){await call({action:'resume'});await chrome.storage.local.set({requiresReview:false});void tick();}
  let health=null;if(m.action==='probe')health=await call({action:'status'});
  const r=await chrome.storage.local.get(['enabled','status']);reply({...r,probeOK:m.action==='probe',health});
 })().catch(()=>reply({error:'ACTION_NOT_CONFIRMED'}));return true;
});
// An interrupted extension worker never reuses an old case's network response.
initialized=(async()=>{
 const old=await chrome.storage.session.get('ownedTabs');
 for(const id of old.ownedTabs??[]){const t=await chrome.tabs.get(id).catch(()=>null);if(t&&isPortal(t.url))await chrome.tabs.remove(id).catch(()=>{});}
 await chrome.storage.session.set({ownedTabs:[]});
 await chrome.alarms.create('nova-alo',{periodInMinutes:0.5});
})().catch(()=>status({state:'not_confirmed'}));
// Reloading an enabled connector starts the queue immediately; alarms keep retrying transient failures.
void initialized.then(()=>tick());
