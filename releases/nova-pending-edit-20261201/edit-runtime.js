function novaEditRpc(env,fetcher=fetch){return async(name,args)=>{
 if(!['nova_pending_edit_context','nova_pending_edit_receipt','nova_pending_edit_commit'].includes(name)||!env.SUPABASE_SERVICE_KEY)throw Error('EDIT_UNAVAILABLE');
 const r=await fetcher(KORA2+'/rest/v1/rpc/'+name,{method:'POST',headers:{...headers4(env),'content-type':'application/json'},body:JSON.stringify(args),redirect:'manual',signal:AbortSignal.timeout(8000)});
 if(!r.ok){let key='EDIT_DB_UNAVAILABLE';try{const b=await boundedJson2(r,4096);if(typeof b.message==='string'&&/^EDIT_[A-Z_]+$/.test(b.message))key=b.message;}catch{}throw Error(key);}
 return boundedJson2(r,65536);
};}
const NOVA_EDIT_TYPES=['frente','reverso','selfie'];
const NOVA_EDIT_UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
async function novaEditKey(secret){
 if(typeof secret!=='string'||!secret)throw Error('EDIT_SESSION_INVALID');
 const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const derived=await crypto.subtle.sign('HMAC',k,new TextEncoder().encode('nova-edit-v1'));
 return crypto.subtle.importKey('raw',derived,{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
function novaEditClaims(c,at){
 return c&&Object.keys(c).sort().join(',')==='base,clientId,enlaceId,exp,issuedAt,nonce,otpId,purpose,sourceId'&&c.purpose==='nova_pending_edit_v1'&&
 ['sourceId','clientId','enlaceId','otpId','nonce'].every(k=>NOVA_EDIT_UUID.test(c[k]||''))&&/^[a-f0-9]{64}$/.test(c.base||'')&&
 Number.isSafeInteger(c.exp)&&Number.isSafeInteger(c.issuedAt)&&c.issuedAt<=at&&at<c.exp&&c.exp>c.issuedAt&&c.exp-c.issuedAt<=600000;
}
async function novaEditSign(c,secret){
 if(!novaEditClaims(c,c.issuedAt))throw Error('EDIT_SESSION_INVALID');
 const body=base64url2(new TextEncoder().encode(JSON.stringify(c)));
 return body+'.'+base64url2(new Uint8Array(await crypto.subtle.sign('HMAC',await novaEditKey(secret),new TextEncoder().encode(body))));
}
async function novaEditVerify(token,secret,at){
 try{
  if(typeof token!=='string'||token.length>2500)throw Error();const parts=token.split('.');if(parts.length!==2)throw Error();
  const sig=fromBase64url2(parts[1]);if(sig.length!==32||!await crypto.subtle.verify('HMAC',await novaEditKey(secret),sig,new TextEncoder().encode(parts[0])))throw Error();
  const c=JSON.parse(new TextDecoder().decode(fromBase64url2(parts[0])));if(!novaEditClaims(c,c.issuedAt))throw Error();
  if(at>=c.exp)throw Error('EDIT_SESSION_EXPIRED');if(!novaEditClaims(c,at))throw Error();return c;
 }catch(e){throw Error(e.message==='EDIT_SESSION_EXPIRED'?'EDIT_SESSION_EXPIRED':'EDIT_SESSION_INVALID');}
}
function novaEditData(input){
 const limits={name:200,email:254,city:100,address:300,product:200},out={};
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!==Object.keys(limits).sort().join(','))throw Error('EDIT_INVALID_DATA');
 for(const [k,max]of Object.entries(limits)){const v=input[k];if(v!==null&&typeof v!=='string')throw Error('EDIT_INVALID_DATA');out[k]=typeof v==='string'?(v.trim()||null):null;if((out[k]?.length||0)>max||/[\p{Cc}\p{Cf}]/u.test(out[k]||''))throw Error('EDIT_INVALID_'+k.toUpperCase());}
 if(!out.name||out.name.length<3)throw Error('EDIT_INVALID_NAME');if(out.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email))throw Error('EDIT_INVALID_EMAIL');return out;
}
async function novaEditBytes(response,max=4194304){
 if(!response.ok||!response.body||Number(response.headers.get('content-length'))>max){await response.body?.cancel();throw Error('EDIT_PHOTO_UNAVAILABLE');}
 const reader=response.body.getReader(),parts=[];let n=0;
 try{for(;;){const v=await reader.read();if(v.done)break;n+=v.value.byteLength;if(n>max)throw Error('EDIT_PHOTO_SIZE');parts.push(v.value);}}catch(e){await reader.cancel();throw e;}finally{reader.releaseLock();}
 const bytes=new Uint8Array(n);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.length;}return bytes;
}
function novaEditBase64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
async function novaEditReconcile(env,sourceId,editId){
 if(!env.NOVA_REGISTRATION?.fetch||!env.NOVA_REGISTRATION_INTAKE_TOKEN)return false;
 try{const r=await env.NOVA_REGISTRATION.fetch(new Request('https://nova.internal/internal/retail-edit-reconcile',{method:'POST',headers:{authorization:'Bearer '+env.NOVA_REGISTRATION_INTAKE_TOKEN,'content-type':'application/json'},body:JSON.stringify({sourceId,editId}),signal:AbortSignal.timeout(10000)}));await r.body?.cancel();return r.ok;}catch{return false;}
}
async function novaPendingEditRoute(request,env,{fetcher=fetch,now=Date.now,resolveContext=resolveRegistrationContext2,verifyDocuments=verifySession2,rpc=novaEditRpc(env,fetcher),run=(...args)=>env.NOVA_DOCUMENT_AI.run(...args),recordConsent=persistPhotoConsent,reconcile=novaEditReconcile}={}){
 const reply=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
 if(request.method!=='POST')return reply({ok:false,error:'EDIT_METHOD'},405);
 if(request.headers.get('origin')!==env.ALLOWED_ORIGIN)return reply({ok:false,error:'EDIT_ORIGIN'},403);
 if(env.NOVA_REGISTRATION_CAPTURE_ENABLED!=='true')return reply({ok:false,error:'EDIT_UNAVAILABLE'},503);
 let b,c,ctx;
 try{
  b=await boundedJson2(request,4500000);
  if(new URL(request.url).pathname.endsWith('/nova-editar-contexto')){
   if(typeof b.documentos_session!=='string'||b.documentos_session.length>4096)throw Error('EDIT_SESSION_INVALID');
   const parent=await verifyDocuments(b.documentos_session,env.REGISTRATION_SIGNING_SECRET,now());
   if(parent.purpose!=='documentos'||now()>=parent.exp||!NOVA_EDIT_UUID.test(parent.solicitudId||'')||!NOVA_EDIT_UUID.test(parent.clienteId||''))throw Error('EDIT_SESSION_INVALID');
   const link=await resolveContext(b.enlace_token,env,fetcher);
   if(link.enlaceId!==parent.enlaceId||!String(novaDistritoysOrigins(env.NOVA_REGISTRATION_PILOT_ORIGINS)||'').split(',').includes(link.origen?.codigo))throw Error('EDIT_SCOPE_UNAVAILABLE');
   const source=await pilotSource(parent,env,fetcher);if(!source)throw Error('EDIT_SCOPE_UNAVAILABLE');
   const otpId=parent.otpId||source.otp_id;if(!NOVA_EDIT_UUID.test(otpId||''))throw Error('EDIT_VERIFICATION_REQUIRED');
   ctx=await rpc('nova_pending_edit_context',{p_source:parent.solicitudId,p_client:parent.clienteId,p_otp:otpId,p_enlace:parent.enlaceId});
   if(ctx.editable!==true)return reply({ok:false,error:ctx.reason||'EDIT_CLOSED',state:ctx.state},409);
   const at=now();c={purpose:'nova_pending_edit_v1',sourceId:parent.solicitudId,clientId:parent.clienteId,enlaceId:parent.enlaceId,otpId,nonce:crypto.randomUUID(),base:ctx.base,issuedAt:at,exp:Math.min(parent.exp,at+600000)};
   return reply({ok:true,sourceId:c.sourceId,base:ctx.base,edit_session:await novaEditSign(c,env.REGISTRATION_SIGNING_SECRET),expiresAt:c.exp,data:ctx.data,photos:NOVA_EDIT_TYPES.map(type=>{const q=ctx.review?.results?.[type],status=ctx.documents?.some(d=>d.type===type)?q?.status||'manual_pending':'missing',task=novaPhotoTask({type,status,issues:q?.issues});return{type,status,detail:task?.detail||'Foto guardada y revisada.'};})});
  }
  c=await novaEditVerify(b.edit_session,env.REGISTRATION_SIGNING_SECRET,now());
  const data=novaEditData(b.data),provided=b.photos||{};
  if(typeof provided!=='object'||Array.isArray(provided)||Object.keys(provided).some(t=>!NOVA_EDIT_TYPES.includes(t)))throw Error('EDIT_INVALID_PHOTOS');
  const bytesByType={},inputHashes={};
  for(const type of NOVA_EDIT_TYPES)if(provided[type]!==undefined){
   const encoded=provided[type];if(typeof encoded!=='string'||encoded.length<100||encoded.length>1400000||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw Error('EDIT_INVALID_PHOTOS');
   let bytes;try{bytes=Uint8Array.from(atob(encoded),x=>x.charCodeAt(0));}catch{throw Error('EDIT_INVALID_PHOTOS');}if(bytes.length>1000000||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)throw Error('EDIT_INVALID_PHOTOS');
   bytesByType[type]=bytes;inputHashes[type]=await digest(bytes);
  }
  const inputHash=await digest(JSON.stringify({data,photos:inputHashes,consent:b.consent===true}));
  const receipt=await rpc('nova_pending_edit_receipt',{p_id:c.nonce,p_source:c.sourceId,p_client:c.clientId,p_otp:c.otpId,p_input_hash:inputHash});
  if(receipt.saved===true){await reconcile(env,c.sourceId,c.nonce);return reply({ok:true,saved:true,duplicate:true});}
  ctx=await rpc('nova_pending_edit_context',{p_source:c.sourceId,p_client:c.clientId,p_otp:c.otpId,p_enlace:c.enlaceId});
  if(ctx.editable!==true)throw Error('EDIT_CLOSED');if(ctx.base!==c.base)throw Error('EDIT_CHANGED');
  const currentData=novaEditData(ctx.data);
  const changedName=data.name!==currentData.name,changedPhotos=Object.keys(inputHashes).some(t=>ctx.documents.find(d=>d.type===t)?.hash!==inputHashes[t]);
  const reviewNeeded=changedName||changedPhotos;
  if(Object.keys(data).every(k=>data[k]===currentData[k])&&!changedPhotos)throw Error('EDIT_NO_CHANGES');
   if(!env.NOVA_QUALITY_LIMIT||!(await env.NOVA_QUALITY_LIMIT.limit({key:'edit:'+c.sourceId})).success)return reply({ok:false,error:'EDIT_REVIEW_LIMIT',message:'Espera un minuto para repetir la revisión. Conservamos tus cambios.'},429);
  let results=ctx.review.results,subjectHash=ctx.review.subject,consentId=null;
  const documents=[],photos={},hashes={};
  for(const type of NOVA_EDIT_TYPES){
   const old=ctx.documents.find(d=>d.type===type);let bytes=bytesByType[type];
   if(bytes){const hash=inputHashes[type];documents.push({type,hash,path:c.clientId+'/'+c.sourceId+'/'+type+'-'+hash+'.jpg',mime:'image/jpeg',bytes:bytes.length});}
   else if(old)documents.push(old);else throw Error('EDIT_PHOTO_MISSING_'+type.toUpperCase());
   const doc=documents[documents.length-1];hashes[type]=doc.hash;
   if(reviewNeeded){
    if(!bytes){
     if(!old?.path?.startsWith(c.clientId+'/'+c.sourceId+'/'+type+'-')||!/^[a-f0-9-]{36}\/[a-f0-9-]{36}\/(frente|reverso|selfie)-[a-zA-Z0-9-]{1,128}\.(jpg|jpeg|png)$/.test(old.path))throw Error('EDIT_PHOTO_UNAVAILABLE');
     bytes=await novaEditBytes(await fetcher(KORA2+'/storage/v1/object/cedulas/'+old.path.split('/').map(encodeURIComponent).join('/'),{headers:headers4(env),redirect:'manual',signal:AbortSignal.timeout(10000)}));
     if(bytes.length!==old.bytes||await digest(bytes)!==old.hash)throw Error('EDIT_PHOTO_UNAVAILABLE');
    }
    if(!((bytes[0]===255&&bytes[1]===216&&bytes[2]===255)||(bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10)))throw Error('EDIT_INVALID_PHOTOS');photos[type]=novaEditBase64(bytes);
   }
  }
  if(new Set(Object.values(hashes)).size!==3)throw Error('EDIT_DUPLICATE_PHOTO');
  if(reviewNeeded){
   if(b.consent!==true)return reply({ok:false,error:'EDIT_PHOTO_CONSENT',message:'Acepta la revisión de las fotos para guardar el nombre o las imágenes corregidas.'},422);
   subjectHash=await subject({cedula:ctx.source.p_cedula,celular:ctx.source.p_celular,enlaceId:c.enlaceId},data.name);consentId=crypto.randomUUID();
   await recordConsent({id:consentId,otp_id:ctx.sourceOtp,enlace_id:c.enlaceId,subject_hash:subjectHash,text_version:QUALITY_VERSION,consent_text:QUALITY_CONSENT_TEXT,provider:'Cloudflare Workers AI',model:QUALITY_MODEL,photo_hashes:hashes},env);
   const controller=new AbortController();let timer,output;
   const modelInput=modelRequest(photos);const modelImages=modelInput.messages[1].content.filter(x=>x.type==='image_url');Object.keys(photos).forEach((t,i)=>{modelImages[i].image_url.url='data:'+documents.find(d=>d.type===t).mime+';base64,'+photos[t];});
   try{output=await Promise.race([run(QUALITY_MODEL,modelInput,{signal:controller.signal}),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('EDIT_REVIEW_UNAVAILABLE'));},28000);})]);}finally{clearTimeout(timer);}
   const raw=output?.choices?.[0]?.message?.content??output?.response;if(typeof raw!=='string'||raw.length>16000)throw Error('EDIT_REVIEW_UNAVAILABLE');
   let parsed;try{parsed=JSON.parse(raw.replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));}catch{throw Error('EDIT_REVIEW_UNAVAILABLE');}
   results={};const errors={};for(const type of NOVA_EDIT_TYPES){const issues=interpretQuality(parsed[type],type,{cedula:ctx.source.p_cedula,name:data.name});results[type]={status:issues.length?'needs_correction':'auto_approved',issues};if(issues.length)errors[type]=issues.map(i=>messages[i]||messages.uncertain);}
   if(Object.keys(errors).length)return reply({ok:false,error:'EDIT_PHOTO_CORRECTION',errors,message:'Revisa las fotos indicadas. Tus cambios y fotos seleccionadas se conservan aquí.'},422);
  }
  // Content-addressed writes never overwrite an old object. Commit is guarded and atomic.
  for(const doc of documents)if(bytesByType[doc.type]&&ctx.documents.find(d=>d.type===doc.type)?.hash!==doc.hash){
   const r=await fetcher(KORA2+'/storage/v1/object/cedulas/'+doc.path,{method:'POST',headers:{...headers4(env),'content-type':doc.mime},body:bytesByType[doc.type],redirect:'manual',signal:AbortSignal.timeout(15000)});
   await r.body?.cancel();
   if(!r.ok){const existing=await novaEditBytes(await fetcher(KORA2+'/storage/v1/object/cedulas/'+doc.path,{headers:headers4(env),redirect:'manual',signal:AbortSignal.timeout(10000)}));if(existing.length!==doc.bytes||await digest(existing)!==doc.hash)throw Error('EDIT_UPLOAD_UNCONFIRMED');}
  }
  // Session may expire while camera analysis runs. Never commit beyond the signed lifetime.
  await novaEditVerify(b.edit_session,env.REGISTRATION_SIGNING_SECRET,now());
  const saved=await rpc('nova_pending_edit_commit',{p_id:c.nonce,p_source:c.sourceId,p_client:c.clientId,p_otp:c.otpId,p_enlace:c.enlaceId,p_base:c.base,p_data:data,p_documents:documents,p_results:results,p_subject:subjectHash,p_quality_consent:consentId,p_input_hash:inputHash});
  if(saved.saved!==true)throw Error('EDIT_SAVE_UNCONFIRMED');
  const refreshed=await reconcile(env,c.sourceId,c.nonce);return reply({ok:true,saved:true,refreshPending:!refreshed});
 }catch(e){
  const known=String(e?.message||'');const key=known.match(/EDIT_[A-Z_]+/)?.[0]||'EDIT_TEMPORARILY_UNAVAILABLE';
  const auth=['EDIT_SESSION_INVALID','EDIT_SESSION_EXPIRED','EDIT_VERIFICATION_REQUIRED'].includes(key),scope=key==='EDIT_SCOPE_UNAVAILABLE',conflict=['EDIT_CHANGED','EDIT_CLOSED','EDIT_CLOSED_OR_PENDING','EDIT_IDEMPOTENCY_CONFLICT','EDIT_PHOTO_BUSY'].includes(key);
  const userMessages={EDIT_SESSION_EXPIRED:'Verifica nuevamente el mismo celular. Tus cambios y fotos se conservan.',EDIT_SESSION_INVALID:'Verifica nuevamente el mismo celular para editar esta solicitud.',EDIT_VERIFICATION_REQUIRED:'Verifica nuevamente el mismo celular. La solicitud y tus cambios se conservan.',EDIT_CLOSED:'La solicitud ya está autorizada o rechazada. No admite más cambios.',EDIT_CLOSED_OR_PENDING:'La solicitud ya no permite guardar cambios. Actualiza su estado.',EDIT_CHANGED:'La solicitud cambió mientras la editabas. Actualiza los pendientes y revisa tus cambios; tus fotos se conservan.',EDIT_IDEMPOTENCY_CONFLICT:'El intento anterior ya fue guardado. Actualiza el estado antes de editar otra vez.',EDIT_NO_CHANGES:'No hay cambios nuevos por guardar.',EDIT_DUPLICATE_PHOTO:'La misma imagen está seleccionada para más de una foto. Revisa frente, reverso y selfie.',EDIT_INVALID_DATA:'Revisa los datos que modificaste.',EDIT_INVALID_NAME:'Escribe el nombre completo como aparece en la cédula, entre 3 y 200 caracteres.',EDIT_INVALID_EMAIL:'Corrige el correo electrónico.',EDIT_INVALID_CITY:'Corrige la ciudad (máximo 100 caracteres).',EDIT_INVALID_ADDRESS:'Corrige la dirección (máximo 300 caracteres).',EDIT_INVALID_PRODUCT:'Corrige el producto de interés (máximo 200 caracteres).',EDIT_INVALID_PHOTOS:'Selecciona imágenes válidas. Tus otros datos se conservan.',EDIT_PHOTO_MISSING_FRENTE:'Falta la foto del frente.',EDIT_PHOTO_MISSING_REVERSO:'Falta la foto del reverso.',EDIT_PHOTO_MISSING_SELFIE:'Falta la selfie con la cédula.',EDIT_PHOTO_BUSY:'Ya hay una revisión de fotos en proceso. Espera unos segundos.'};
  return reply({ok:false,error:key,message:userMessages[key]||'No se confirmó el cambio. Tus datos y fotos se conservan en esta página; puedes reintentar.'},auth?401:scope?403:conflict?409:key==='EDIT_NO_CHANGES'||key.startsWith('EDIT_INVALID_')||key==='EDIT_INVALID_PHOTOS'||key==='EDIT_DUPLICATE_PHOTO'||key.startsWith('EDIT_PHOTO_MISSING_')?422:503);
 }
}
