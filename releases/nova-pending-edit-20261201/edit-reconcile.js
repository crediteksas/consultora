// Authenticated service-to-service reconciliation of saved edits. No query or invitation dispatch.
const novaEditPriorFetch=nova_entry_default.fetch;
nova_entry_default.fetch=async function(request,env,ctx){
 if(new URL(request.url).pathname!=='/internal/retail-edit-reconcile')return novaEditPriorFetch.call(this,request,env,ctx);
 const reply=(body,status=200)=>Response.json(body,{status,headers:{'cache-control':'no-store'}});
 if(request.method!=='POST')return reply({ok:false},405);
 const secret=env.NOVA_REGISTRATION_INTAKE_TOKEN,credential=request.headers.get('authorization');
 if(!secret||typeof credential!=='string'||credential.length>2048)return reply({ok:false},401);
 const enc=new TextEncoder(),a=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode('Bearer '+secret))),b=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(credential)));let mismatch=0;for(let i=0;i<a.length;i++)mismatch|=a[i]^b[i];if(mismatch)return reply({ok:false},401);
 try{
  if(Number(request.headers.get('content-length'))>512||!request.body) return reply({ok:false},400);
  const reader=request.body.getReader(),chunks=[];let size=0;try{for(;;){const v=await reader.read();if(v.done)break;size+=v.value.byteLength;if(size>512){await reader.cancel();return reply({ok:false},413);}chunks.push(v.value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}const data=JSON.parse(new TextDecoder().decode(bytes));
  if(!/^[a-f0-9-]{36}$/i.test(data.sourceId||'')||!/^[a-f0-9-]{36}$/i.test(data.editId||''))return reply({ok:false},400);
  const current=await retail.rpc(env,'nova_pending_edit_effective',{p_source:data.sourceId});
  if(current?.version!==data.editId)return reply({ok:false,error:'EDIT_CHANGED'},409);
  const c=await retail.reconcileOne(env,data.sourceId,{recoverQueries:false});
  return reply({ok:true,state:c.state,revision:c.revision});
 }catch{return reply({ok:false,error:'EDIT_RECONCILE_PENDING'},503);}
};
