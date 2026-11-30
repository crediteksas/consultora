import test from 'node:test';import assert from 'node:assert/strict';import{readFileSync}from'node:fs';import{runInNewContext}from'node:vm';import{webcrypto}from'node:crypto';import{TextEncoder}from'node:util';
const window={CobraQualityPersistence:{}};runInNewContext(readFileSync('creditek/erp/cobra-krediya-connection.js','utf8'),{window,AbortController,setTimeout,clearTimeout,TextEncoder});
const user='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
function fixture(){let changed=()=>{},headers=[],queries=[];function builder(name){const b={setHeader:(k,v)=>(headers.push([k,v]),b),abortSignal:()=>b,select:()=>b,order:()=>b,limit:()=>b,gt:()=>b,then:(resolve,reject)=>{queries.push(name);return Promise.resolve({data:name==='cobra_quality_operator'?true:[]}).then(resolve,reject);}};return b;}
 const client={auth:{getSession:async()=>({data:{session:{user:{id:user},access_token:'fictitious',expires_at:Math.floor(Date.now()/1000)+300}}}),getUser:async()=>({data:{user:{id:user}}}),onAuthStateChange:fn=>(changed=fn,{data:{subscription:{unsubscribe(){}}}})},rpc:name=>builder(name),from:name=>builder(name)};
 return {connection:window.CobraQualityConnection.create({client,project:'https://fiction.invalid',storage:null,locks:null}),headers,queries,change:()=>changed('SIGNED_IN',{user:{id:other}})};
}
test('la consulta independiente usa el JWT verificado y solo permite rutas acotadas',async()=>{const f=fixture();const output=await f.connection.withIndependent(async(gateway,current)=>{assert.equal(current(),true);const result=await gateway.rpc('cobra_krediya_independent_read',{});assert.deepEqual(result.data,[]);await assert.rejects(gateway.rpc('unrelated_rpc',{}),/Acción inválida/);return 'ok';});assert.equal(output,'ok');assert.ok(f.headers.every(([k,v])=>k==='Authorization'&&v==='Bearer fictitious'));assert.deepEqual(f.queries,['cobra_quality_operator','cobra_krediya_independent_read']);});
test('un cambio de usuario invalida el resultado de la consulta independiente',async()=>{const f=fixture();await assert.rejects(f.connection.withIndependent(async(gateway,current)=>{assert.equal(current(),true);f.change();assert.equal(current(),false);await gateway.rpc('cobra_krediya_independent_read',{});}),/sesión cambió o venció/);assert.deepEqual(f.queries,['cobra_quality_operator']);});
test('las lecturas paginadas esperan si alcanzan el límite sin repetir escrituras',async()=>{
 let reads=0,writes=0,waits=0;function builder(name){const b={setHeader:()=>b,abortSignal:()=>b,then:(resolve,reject)=>{let data;if(name==='cobra_quality_operator')data=true;else if(name==='cobra_krediya_independent_read')data=++reads===1?{__cartera_error:{code:'PT429'}}:{items:[]};else if(name==='cobra_krediya_independent_save'){writes++;data={__cartera_error:{code:'PT429'}};}return Promise.resolve({data}).then(resolve,reject);}};return b;}
 const client={auth:{getSession:async()=>({data:{session:{user:{id:user},access_token:'fictitious',expires_at:Math.floor(Date.now()/1000)+300}}}),getUser:async()=>({data:{user:{id:user}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},rpc:name=>builder(name),from:name=>builder(name)};
 const c=window.CobraQualityConnection.create({client,project:'https://fiction.invalid',storage:null,locks:null,rateDelay:async()=>{waits++;}});
 await c.withIndependent(async g=>{const result=await g.rpc('cobra_krediya_independent_read',{});assert.equal(result.data.items.length,0);const write=await g.rpc('cobra_krediya_independent_save',{});assert.equal(write.data.__cartera_error.code,'PT429');});
 assert.equal(reads,2);assert.equal(waits,1);assert.equal(writes,1);
});
test('renueva el token sin cambiar de identidad antes de una consulta larga',async()=>{
 let sessions=0;const headers=[];function builder(name){const b={setHeader:(k,v)=>(headers.push([k,v]),b),abortSignal:()=>b,then:(resolve,reject)=>Promise.resolve({data:name==='cobra_quality_operator'?true:[]}).then(resolve,reject)};return b;}
 const client={auth:{getSession:async()=>{sessions++;return {data:{session:{user:{id:user},access_token:sessions===1?'old-token':'renewed-token',expires_at:Math.floor(Date.now()/1000)+(sessions===1?20:300)}}};},getUser:async()=>({data:{user:{id:user}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},rpc:name=>builder(name),from:name=>builder(name)};
 const c=window.CobraQualityConnection.create({client,project:'https://fiction.invalid',storage:null,locks:null});await c.withIndependent(g=>g.rpc('cobra_krediya_independent_read',{}));
 assert.ok(sessions>=2);assert.ok(headers.every(([,value])=>value==='Bearer renewed-token'));
});
test('admite exactamente 500 cortes legados y rechaza 501 sin devolver datos parciales',async()=>{
 for(const count of [500,501]){const rows=Array.from({length:count},(_,i)=>({id:'10000000-0000-4000-8000-'+i.toString(16).padStart(12,'0')}));
  function builder(name){let limit=100,last=null;const b={setHeader:()=>b,abortSignal:()=>b,select:()=>b,order:()=>b,limit:n=>(limit=n,b),gt:(_k,v)=>(last=v,b),then:(resolve,reject)=>Promise.resolve({data:name==='cobra_quality_operator'?true:rows.filter(x=>!last||x.id>last).slice(0,limit)}).then(resolve,reject)};return b;}
  const client={auth:{getSession:async()=>({data:{session:{user:{id:user},access_token:'fiction',expires_at:Math.floor(Date.now()/1000)+300}}}),getUser:async()=>({data:{user:{id:user}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},rpc:name=>builder(name),from:name=>builder(name)};
  const c=window.CobraQualityConnection.create({client,project:'https://fiction.invalid',storage:null,locks:null});const op=c.withIndependent(g=>g.listLegacy());if(count===500)assert.equal((await op).length,500);else await assert.rejects(op,/Demasiados cortes/);
 }
});
test('un envío incierto conserva solo huella y reintenta la misma gestión sin duplicarla',async()=>{
 const values=new Map(),storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},locks={request:async(_key,_opts,fn)=>fn()};let stored=null,attempts=0;
 function builder(name,args){const b={setHeader:()=>b,abortSignal:()=>b,then:(resolve,reject)=>{let out;if(name==='cobra_quality_operator')out={data:true};else if(name==='cobra_krediya_independent_event_save'){attempts++;if(!stored)stored={id:1,request_id:args.p_request,cut_id:args.p_cut_id,event_type:args.p_type,channel:args.p_channel,note:args.p_note,promise_date:args.p_promise_date,promise_amount:args.p_promise_amount};out=attempts===1?{error:{message:'lost'},status:503}:attempts===2?{data:{__cartera_error:{code:'PT429'}}}:{data:{id:1,request_id:stored.request_id,cut_id:stored.cut_id,credit:args.p_credit,event_type:stored.event_type,duplicate:true,payment_created:false,message_sent:false}};}else if(name==='cobra_krediya_independent_event_history')out={data:{items:[stored],has_more:false,next_after:null}};else throw Error('unexpected');return Promise.resolve(out).then(resolve,reject);}};return b;}
 const client={auth:{getSession:async()=>({data:{session:{user:{id:user},access_token:'fiction',expires_at:Math.floor(Date.now()/1000)+300}}}),getUser:async()=>({data:{user:{id:user}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},rpc:(name,args)=>builder(name,args),from:()=>builder('unused')};
 const c=window.CobraQualityConnection.create({client,project:'https://fiction.invalid',storage,locks,crypto:webcrypto});const event={p_request:'30000000-0000-4000-8000-000000000001',p_cut_id:'10000000-0000-4000-8000-000000000001',p_credit:'credit_1',p_type:'note',p_channel:'internal',p_note:'Nota privada ficticia',p_promise_date:null,p_promise_amount:null};
 await assert.rejects(c.saveIndependentEvent(event),/No se confirmó/);assert.equal(values.size,1);assert.ok(![...values.values()][0].includes('Nota privada ficticia'));
 await assert.rejects(c.saveIndependentEvent({...event,p_note:'Otro texto'}),/sin confirmar/);assert.equal(attempts,1);
 await assert.rejects(c.saveIndependentEvent({...event,p_request:'30000000-0000-4000-8000-000000000002'}),/anterior sigue sin confirmar/);assert.equal(values.size,1);const result=await c.saveIndependentEvent({...event,p_request:'30000000-0000-4000-8000-000000000003'});assert.equal(result.saved,true);assert.equal(result.duplicate,true);assert.equal(result.paymentCreated,false);assert.equal(result.messageSent,false);assert.equal(values.size,0);assert.equal(attempts,3);
});
test('un aviso incierto solo se libera tras revisar el historial, esperar y confirmar',async()=>{
 const values=new Map(),storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},locks={request:async(_key,_opts,fn)=>fn()};let clock=100000,writes=0;
 function builder(name){const b={setHeader:()=>b,abortSignal:()=>b,then:(resolve,reject)=>{let out;if(name==='cobra_quality_operator')out={data:true};else if(name==='cobra_krediya_independent_event_save'){writes++;out={error:{message:'lost'},status:503};}else if(name==='cobra_krediya_independent_event_history')out={data:{items:[],has_more:false,next_after:null}};return Promise.resolve(out).then(resolve,reject);}};return b;}
 const client={auth:{getSession:async()=>({data:{session:{user:{id:user},access_token:'fiction',expires_at:Math.floor(Date.now()/1000)+300}}}),getUser:async()=>({data:{user:{id:user}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},rpc:name=>builder(name),from:()=>builder('unused')};
 const c=window.CobraQualityConnection.create({client,project:'https://fiction.invalid',storage,locks,crypto:webcrypto,now:()=>clock}),cut='10000000-0000-4000-8000-000000000001',credit='credit_1';
 await assert.rejects(c.saveIndependentEvent({p_request:'30000000-0000-4000-8000-000000000001',p_cut_id:cut,p_credit:credit,p_type:'note',p_channel:'internal',p_note:'Prueba',p_promise_date:null,p_promise_amount:null}),/No se confirmó/);
 let review=await c.recoverIndependentEvent({p_cut_id:cut,p_credit:credit});assert.equal(review.state,'unconfirmed');assert.equal(review.canDiscard,false);
 await assert.rejects(c.discardIndependentEvent({p_cut_id:cut,p_credit:credit,reviewToken:review.reviewToken,acknowledged:true}),/Espera/);assert.equal(values.size,1);
 clock+=60001;review=await c.recoverIndependentEvent({p_cut_id:cut,p_credit:credit});assert.equal(review.canDiscard,true);
 const oldToken=review.reviewToken;await assert.rejects(c.saveIndependentEvent({p_request:'30000000-0000-4000-8000-000000000002',p_cut_id:cut,p_credit:credit,p_type:'note',p_channel:'internal',p_note:'Prueba',p_promise_date:null,p_promise_amount:null}),/No se confirmó/);
 await assert.rejects(c.discardIndependentEvent({p_cut_id:cut,p_credit:credit,reviewToken:oldToken,acknowledged:true}),/Espera/);clock+=60001;review=await c.recoverIndependentEvent({p_cut_id:cut,p_credit:credit});
 await assert.rejects(c.discardIndependentEvent({p_cut_id:cut,p_credit:credit,reviewToken:review.reviewToken,acknowledged:false}),/Revisa/);
 assert.equal((await c.discardIndependentEvent({p_cut_id:cut,p_credit:credit,reviewToken:review.reviewToken,acknowledged:true})).state,'discarded');assert.equal(values.size,0);assert.equal(writes,2);
});

test('la lectura dedicada reintenta cuando el cliente presenta el límite como error HTTP',async()=>{
 let reads=0,waits=0;
 const client={auth:{
  getSession:async()=>({data:{session:{user:{id:user},access_token:'fiction',expires_at:Math.floor(Date.now()/1000)+300}}}),
  getUser:async()=>({data:{user:{id:user}}}),
  onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})
 },from(){throw Error('Acceso directo inesperado');},rpc(name){
  const request={setHeader:()=>request,abortSignal:()=>request,then(resolve,reject){
   const result=name==='cobra_quality_operator'?{data:true}:++reads===1
    ?{error:{code:'PT429',message:'cartera_request_limit'},status:429}
    :{data:{items:[]}};
   return Promise.resolve(result).then(resolve,reject);
  }};
  return request;
 }};
 const connection=window.CobraQualityConnection.create({client,project:'https://fiction.invalid',storage:null,locks:null,rateDelay:async()=>{waits++;}});
 const result=await connection.withIndependent(gateway=>gateway.rpc('cobra_krediya_independent_read',{}));
 assert.equal(result.data.items.length,0);
 assert.equal(reads,2);
 assert.equal(waits,1);
});
