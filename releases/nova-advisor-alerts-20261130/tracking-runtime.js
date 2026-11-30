// Read-only follow-up. Never accepted by registration/document session validators.
const NOVA_TRACKING_PURPOSE = 'nova_tracking_read_v1';
const NOVA_TRACKING_TTL = 8 * 60 * 60 * 1000;
function validNovaTrackingClaims(c, at) {
  const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  return c && typeof c==='object' && !Array.isArray(c) &&
    Object.keys(c).sort().join(',')==='clienteId,exp,issuedAt,purpose,solicitudId,storeCode,version' &&
    c.version===1 && c.purpose===NOVA_TRACKING_PURPOSE &&
    uuid.test(c.solicitudId) && uuid.test(c.clienteId) &&
    typeof c.storeCode==='string' && /^[A-Za-z0-9_-]{1,64}$/.test(c.storeCode) &&
    Number.isSafeInteger(c.issuedAt) && Number.isSafeInteger(c.exp) &&
    c.exp-c.issuedAt===NOVA_TRACKING_TTL && c.issuedAt<=at && at<c.exp;
}
async function novaTrackingKey(secret) {
  if(typeof secret!=='string'||!secret)throw Error('SESSION_INVALID');
  const original=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const derived=await crypto.subtle.sign('HMAC',original,new TextEncoder().encode(NOVA_TRACKING_PURPOSE));
  return crypto.subtle.importKey('raw',derived,{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
async function issueNovaTracking(session,storeCode,secret,at=Date.now()) {
  const claims={version:1,purpose:NOVA_TRACKING_PURPOSE,solicitudId:session.solicitudId,clienteId:session.clienteId,storeCode,issuedAt:at,exp:at+NOVA_TRACKING_TTL};
  if(!validNovaTrackingClaims(claims,at))throw Error('SESSION_INVALID');
  const body=base64url2(new TextEncoder().encode(JSON.stringify(claims)));
  const signature=await crypto.subtle.sign('HMAC',await novaTrackingKey(secret),new TextEncoder().encode(body));
  return body+'.'+base64url2(new Uint8Array(signature));
}
async function verifyNovaTracking(token,secret,at=Date.now()) {
  if(typeof token!=='string'||token.length>2048)throw Error('SESSION_INVALID');
  try {
    const parts=token.split('.');if(parts.length!==2)throw Error();
    const signature=fromBase64url2(parts[1]);if(signature.length!==32)throw Error();
    if(!await crypto.subtle.verify('HMAC',await novaTrackingKey(secret),signature,new TextEncoder().encode(parts[0])))throw Error();
    const claims=JSON.parse(new TextDecoder().decode(fromBase64url2(parts[0])));
    // All structural checks apply even to expired tokens.
    if(!validNovaTrackingClaims(claims,claims.issuedAt)||claims.issuedAt>at)throw Error();
    if(at>=claims.exp)throw Error('SESSION_EXPIRED');
    return claims;
  }catch(e){throw Error(e.message==='SESSION_EXPIRED'?'SESSION_EXPIRED':'SESSION_INVALID');}
}
async function novaTrackingSource(session,env,fetcher=fetch) {
  const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  if(!uuid.test(session?.solicitudId||'')||!uuid.test(session?.clienteId||''))throw Error('SESSION_INVALID');
  const url=KORA2+'/rest/v1/kora_nova_sources?solicitud_id=eq.'+encodeURIComponent(session.solicitudId)+'&cliente_id=eq.'+encodeURIComponent(session.clienteId)+'&select=revoked_at,consent,registration&limit=2';
  const r=await fetcher(url,{headers:headers4(env),redirect:'manual',signal:AbortSignal.timeout(8000)});
  if(!r.ok)throw Error('PROGRESS_UNAVAILABLE');
  const rows=await boundedJson2(r,20000);
  if(!Array.isArray(rows)||rows.length>1)throw Error('PROGRESS_UNAVAILABLE');
  if(!rows.length)throw Error('SOURCE_UNAVAILABLE');
  const source=rows[0],store=source.registration?.p_origen_codigo;
  if(source.revoked_at||source.consent?.granted!==true||source.consent?.revoked!==false)throw Error('SOURCE_REVOKED');
  if(typeof store!=='string'||!String(novaDistritoysOrigins(env.NOVA_REGISTRATION_PILOT_ORIGINS)||'').split(',').includes(store)||session.storeCode&&session.storeCode!==store)throw Error('SOURCE_UNAVAILABLE');
  return {storeCode:store};
}
function novaTrackingProjection(progress) {
  const out={};
  for(const key of ['schema','state','terminal','title','detail','updatedAt'])if(Object.hasOwn(progress,key))out[key]=progress[key];
  out.pending=(Array.isArray(progress.pending)?progress.pending:[]).map(p=>{
    const item={};for(const key of ['kind','type','owner','label','action','detail'])if(Object.hasOwn(p,key))item[key]=p[key];return item;
  });
  return out;
}
async function readNovaTracking(session,env,fetcher=fetch) {
  await novaTrackingSource(session,env,fetcher);
  const url=KORA2+'/rest/v1/nova_retail_cases?source_id=eq.'+encodeURIComponent(session.solicitudId)+'&cliente_id=eq.'+encodeURIComponent(session.clienteId)+'&select=state,decision,summary,valid_until,delivered_at,updated_at&limit=2';
  const r=await fetcher(url,{headers:headers4(env),redirect:'manual',signal:AbortSignal.timeout(8000)});
  if(!r.ok)throw Error('PROGRESS_UNAVAILABLE');
  const rows=await boundedJson2(r,65536);
  if(!Array.isArray(rows)||rows.length>1)throw Error('PROGRESS_UNAVAILABLE');
  const tracking_url='https://aura.crediteksas.com/creditek/agentes/nova-supervision.html?solicitud='+session.solicitudId;
  if(!rows.length)return {ok:true,nova_status:'pending_sync',tracking_url};
  return {ok:true,nova_status:'received_by_nova',tracking_url,progress:novaTrackingProjection(commercialRegistrationProgress(registrationProgress(rows[0]),rows[0].summary?.references))};
}
async function handleNovaTrackingRequest(body,env,fetcher=fetch) {
  const reply=(data,status)=>{const r=json22(data,status);r.headers.set('cache-control','no-store');return r;};
  if(typeof body.tracking_session!=='string'||Object.hasOwn(body,'documentos_session'))return reply({ok:false,error:'INVALID_REQUEST'},400);
  try {
    const session=await verifyNovaTracking(body.tracking_session,env.REGISTRATION_SIGNING_SECRET);
    return reply(await readNovaTracking(session,env,fetcher),200);
  }catch(e){
    const status=e.message==='SOURCE_REVOKED'?403:e.message==='SOURCE_UNAVAILABLE'?404:['SESSION_INVALID','SESSION_EXPIRED'].includes(e.message)?401:503;
    return reply({ok:false,error:status===503?'TEMPORARILY_UNAVAILABLE':e.message},status);
  }
}
