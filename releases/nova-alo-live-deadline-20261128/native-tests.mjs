import test from 'node:test';import assert from 'node:assert/strict';
import {createDriver} from './candidate/extension/driver.mjs';
import {createDriver as oldDriver} from './baseline/extension/driver.mjs';
import {bounded} from './candidate/extension/deadline.mjs';
import {runWithRecovery} from './candidate/extension/recovery.mjs';
const ORIGIN='https://pagos.alocredit.co',base=Date.parse('2026-11-28T15:00:00Z'),never=()=>new Promise(()=>{});
function fixture(block=''){
 let t=base,seq=0;const timers=new Map(),tabs=new Map(),events=[],detaches=[],commands=[],removed=[],created=[],stores={},waits=[];let field='',focused='input',blocked=false,nextId=10;
 const clock={now:()=>t,setTimer:(fn,ms)=>{const id=++seq;timers.set(id,{at:t+ms,fn});return id;},clearTimer:id=>timers.delete(id),sleep:ms=>new Promise(r=>clock.setTimer(r,ms))};
 const maybe=(stage,value)=>{if(stage===block&&!blocked){blocked=true;return never();}return Promise.resolve(value);};
 const emit=(method,p)=>events.forEach(fn=>fn({tabId:nextId-1},method,p));
 const chrome={storage:{local:{get:()=>maybe('diagnostic',{}),set:async()=>{}},session:{set:()=>maybe('remember',{})}},tabs:{
  query:()=>maybe('query',[{id:1,url:'https://example.invalid',active:true}]),
  create:async()=>{const tab={id:nextId++,url:ORIGIN+'/',status:'complete',active:true};tabs.set(tab.id,tab);created.push(tab.id);field='';focused='input';if(block==='late_create'&&!blocked){blocked=true;tab.url='about:blank';tab.pendingUrl=ORIGIN+'/';return new Promise(r=>clock.setTimer(()=>r(tab),5000));}return maybe('create',tab);},
  get:id=>maybe('get',tabs.get(id)||{id:1,url:'https://example.invalid',status:'complete'}),
  remove:id=>maybe('remove',null).then(()=>{tabs.delete(id);removed.push(id);}),update:async()=>{},
 },debugger:{onEvent:{addListener:fn=>events.push(fn)},onDetach:{addListener:fn=>detaches.push(fn)},attach:()=>maybe('attach',{}),detach:()=>maybe('detach',{}),sendCommand:async(target,method,args={})=>{
  commands.push({tab:target.tabId,method,type:args.type});
  if(method==='Network.enable')return maybe('send',{});
  if(method==='DOM.getDocument')return{root:{nodeId:1}};
  if(method==='DOM.querySelector')return{nodeId:args.selector.includes('submit')?3:2};
  if(method==='DOM.focus'){focused=args.nodeId===3?'button':'input';return{};}
  if(method==='Input.insertText'){field=args.text;return{};}
  if(method==='Runtime.evaluate')return{result:{value:args.expression.includes('const i=document')?{value:field,type:'CC',focused:focused==='input',input:{x:1,y:1},button:{x:2,y:2}}:focused==='button'}};
  if(method==='Input.dispatchKeyEvent'&&args.type==='keyDown'){
   if(block==='detach_after_submit'){detaches.forEach(fn=>fn({tabId:target.tabId},'target_closed'));return{};}
   if(block==='wrong_document')emit('Network.requestWillBeSent',{requestId:'root',request:{url:ORIGIN+'/api/debt',method:'POST',postData:JSON.stringify({dni:'99999999',doc_type:'CC'})}});
   else if(block!=='response'){
    emit('Network.requestWillBeSent',{requestId:'root',request:{url:ORIGIN+'/api/debt',method:'POST',postData:JSON.stringify({dni:field,doc_type:'CC'})}});
    emit('Network.responseReceived',{requestId:'root',response:{url:ORIGIN+'/api/debt',status:block==='challenge'?403:404,mimeType:'application/json'}});
    emit('Network.loadingFinished',{requestId:'root',encodedDataLength:80});
   }
  }
  if(method==='Network.getResponseBody')return maybe('body',{body:JSON.stringify({error:'El cliente no tiene obligaciones activas registradas.'}),base64Encoded:false});
  return{};
 }}};
 async function drain(){for(let i=0;i<70;i++)await Promise.resolve();}
 async function advance(ms){const end=t+ms;await drain();while(t<end){t=Math.min(end,t+100);for(const [id,x]of [...timers])if(x.at<=t){timers.delete(id);x.fn();}await drain();}}
 const job=()=>({document:'10000001',ticket:'a'.repeat(32),expiresAt:new Date(t+90000).toISOString()});
 return{...clock,chrome,job,advance,commands,removed,created,tabs,timers};
}
function observe(p){const s={done:false};p.then(value=>Object.assign(s,{done:true,value}),error=>Object.assign(s,{done:true,error}));return s;}
test('baseline reproduces a35sec timer that cannot release a never-resolving Chrome command',async()=>{const f=fixture('send'),s=observe(oldDriver(f).run(f.job()));await f.advance(120000);assert.equal(s.done,false);});
for(const stage of ['query','create','get','attach','send','body','detach','remove','remember','diagnostic','response'])test('finite job and next independent job when Chrome stalls at '+stage,async()=>{
 const f=fixture(stage),driver=createDriver(f),first=observe(driver.run(f.job()));await f.advance(45000);assert.equal(first.done,true,stage);assert.equal(first.error,undefined);assert.ok(first.value?.failure||first.value?.status===404);
 const before=f.commands.length;const second=observe(driver.run(f.job()));await f.advance(45000);assert.equal(second.done,true);assert.equal(second.error,undefined);if(!['response'].includes(stage))assert.equal(second.value.status,404,JSON.stringify(second.value));
 assert.ok(f.commands.slice(before).every(c=>c.tab===f.created.at(-1)));
});
test('late tab creation cannot submit a provider query and is cleaned by exact owned id',async()=>{const f=fixture('late_create'),d=createDriver(f),s=observe(d.run(f.job()));await f.advance(8000);assert.equal(s.done,true);assert.equal(s.value.failure,'browser_timeout');assert.equal(f.commands.length,0);assert.deepEqual(f.removed,[10]);assert.ok(!f.removed.includes(1));});
test('wrong document and verification responses never become empty success or get resubmitted',async()=>{for(const mode of ['wrong_document','challenge']){const f=fixture(mode),s=observe(createDriver(f).run(f.job()));await f.advance(45000);assert.equal(s.done,true);assert.equal(s.error,undefined);if(mode==='wrong_document')assert.equal(s.value.failure,'wrong_document');else assert.equal(s.value.status,403);assert.equal(f.commands.filter(x=>x.method==='Input.dispatchKeyEvent'&&x.type==='keyDown').length,1);}});
test('timeout is never blindly re-submitted in recovery',async()=>{let n=0;const r=await runWithRecovery({expiresAt:new Date(base+90000).toISOString()},{run:async()=>{n++;return{failure:'browser_timeout'};},check:async()=>({allowed:true}),now:()=>base});assert.equal(n,1);assert.equal(r.failure,'browser_timeout');});
test('promise resolving after its deadline is rejected even before timer callback is delivered',async()=>{let now=1;const r=bounded(async()=>{now=3;return'late';},{deadline:2,now:()=>now,setTimer:()=>1,clearTimer:()=>{}});await assert.rejects(r,{code:'CHROME_DEADLINE'});});

test('a detach after submit cannot enter immediate retry recovery',async()=>{const f=fixture('detach_after_submit'),driver=createDriver(f);let runs=0;const s=observe(runWithRecovery(f.job(),{now:f.now,run:j=>{runs++;return driver.run(j);},check:async()=>({allowed:true})}));await f.advance(45000);assert.equal(s.done,true);assert.equal(s.value.failure,'browser_timeout');assert.equal(runs,1);assert.equal(f.commands.filter(x=>x.method==='Input.dispatchKeyEvent'&&x.type==='keyDown').length,1);});
test('short valid lease reserves cleanup, native finish timeout and safety margin',async()=>{const f=fixture('response'),job={...f.job(),expiresAt:new Date(base+53000).toISOString()};let doneAt;const s=observe(createDriver(f).run(job).then(value=>{doneAt=f.now();return value;}));await f.advance(28000);assert.equal(s.done,true);assert.ok(doneAt<=base+23000,String(doneAt-base));assert.ok(Date.parse(job.expiresAt)-doneAt>=30000);});
