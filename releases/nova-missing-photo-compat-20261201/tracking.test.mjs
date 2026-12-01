import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const root=new URL('.',import.meta.url).pathname;
const code=fs.readFileSync(root+'candidate/clientes/index.mjs','utf8');
const start=Date.parse('2026-11-30T15:00:00Z'),id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function fn(name){const a=code.search(new RegExp('(?:async )?function '+name+'\\('));assert.ok(a>=0,name);const b=name==='registrationStatus'?code.indexOf('\nasync function finalizeDocumentUpload(',a):code.indexOf('\n__name('+name+',',a);assert.ok(b>a,name);return code.slice(a,b);}
function fixture(options={}){
 let at=start,finalizations=0,failFinalize=options.failFinalize;
 class Clock extends Date{static now(){return at;}}
 const calls=[],source={otp_id:id(9),revoked_at:null,consent:{granted:true,revoked:false},registration:{p_origen_codigo:'CK-01'}},
 row={state:'correct',decision:{state:'correct',canProcess:false,reasons:['replace_reference'],platformsReady:true},updated_at:new Date(start).toISOString(),summary:{name:'PRIVATE CUSTOMER',photos:['frente','reverso','selfie'].map(type=>({type,status:'auto_approved'})),references:[{type:'family',status:'approved',responded:true},{type:'personal',status:'replace',reportedRelationship:'family',name:'PRIVATE REFERENCE',phone:'3000000099',responded:true}],platforms:['ALO','KREDIYA','PAYJOY'].map(platform=>({platform,status:'observed',validated:true,checkedAt:new Date(start).toISOString(),observation:{private:'RAW DATA'}}))}};
 if(options.noOtp)delete source.otp_id;
 const env={NOVA_REGISTRATION_CAPTURE_ENABLED:'true',NOVA_REGISTRATION_PILOT_ORIGINS:'CK-01,distritoys',REGISTRATION_SIGNING_SECRET:'fictional-testing-key-not-a-real-secret',SUPABASE_SERVICE_KEY:'fictional'};
 const fetcher=async(url,opts={})=>{calls.push({url,method:opts.method||'GET'});const u=new URL(url);if(u.pathname.endsWith('/nova_retail_photo_reviews')){assert.match(u.search,new RegExp(id(9)));if(options.photoFail)return new Response('',{status:500});if(options.photoAmbiguous)return Response.json([{},{}]);return Response.json([{results:options.quality||{frente:{status:'needs_correction',issues:['name_mismatch','unknown private data']},reverso:{status:'auto_approved',issues:[]},selfie:{status:'auto_approved',issues:[]}}}]);}assert.match(u.search, new RegExp(id(1)));assert.match(u.search,new RegExp(id(2)));
  if(u.pathname.endsWith('/kora_nova_sources')&&options.failScope)throw Error('temporary scope read failure');
  if(u.pathname.endsWith('/kora_nova_sources'))return Response.json(options.missingSource?[]:[source]);
  if(u.pathname.endsWith('/nova_retail_cases'))return Response.json(options.missingCase?[]:[row]);throw Error('Unexpected boundary '+url);};
 const ctx=vm.createContext({__name:x=>x,__name2:x=>x,__name22:x=>x,__name222:x=>x,__name2222:x=>x,Date:Clock,crypto:globalThis.crypto,TextEncoder,TextDecoder,Uint8Array,Request,Response,Headers,URL,AbortSignal,btoa,atob,fetch:fetcher,
  json22:(b,s=200)=>Response.json(b,{status:s}),headers4:()=>({}),KORA2:'https://example.invalid',novaDistritoysOrigins:x=>x,
  boundedJson2:async(r,limit)=>{const s=await r.text();if(s.length>limit)throw Error('TOO_LARGE');return JSON.parse(s);},
  pilotSource:async()=>source,
  koraRpc:()=>async(name)=>{assert.equal(name,'kora_nova_finalize');finalizations++;if(failFinalize){failFinalize=false;throw Error('temporary');}return options.receipt||{queued:true,state:'delivered'};},
  readRegistrationProgress:async()=>({schema:'nova-registration-progress-v1',state:'waiting',pending:[]})
 });
 vm.runInContext(code.slice(code.indexOf('var encoder ='),code.indexOf('function detectImage(')),ctx);
 vm.runInContext(code.slice(code.indexOf('var encoder3 ='),code.indexOf('function detectImage2(')),ctx);
 vm.runInContext(code.slice(code.indexOf('function referenceWaitingNotice('),code.indexOf('async function readRegistrationProgress(')),ctx);
 vm.runInContext(code.slice(code.indexOf('// Read-only follow-up.'),code.indexOf('async function registrationStatus(')),ctx);
 vm.runInContext(fn('registrationStatus')+'\n'+fn('finalizeDocumentUpload'),ctx);
 const session={purpose:'documentos',clienteId:id(2),solicitudId:id(1),enlaceId:id(3),cedula:'10000001',celular:'3000000001',exp:start+1800000};
 const request=body=>new Request('https://example.invalid/api/registro/nova-estado',{method:'POST',body:JSON.stringify(body)});
 return {ctx,env,source,row,session,calls,setTime:v=>at=v,finalizations:()=>finalizations,async original(){return ctx.signSession2(session,env.REGISTRATION_SIGNING_SECRET);},async issue(){return ctx.issueNovaTracking(session,'CK-01',env.REGISTRATION_SIGNING_SECRET);},async status(body){return ctx.registrationStatus(request(body),env,fetcher);}};
}
test('real handler issues a fixed read token before synchronization completes and retains finalization recovery',async()=>{
 const f=fixture({failFinalize:true}),write=await f.original();const first=await f.status({documentos_session:write}),a=await first.json();
 assert.equal(a.nova_status,'received_by_nova');assert.equal(typeof a.tracking_session,'string');assert.equal(first.headers.get('cache-control'),'no-store');
 const claims=await f.ctx.verifyNovaTracking(a.tracking_session,f.env.REGISTRATION_SIGNING_SECRET,start);
 assert.deepEqual(Object.keys(claims).sort(),['clienteId','exp','issuedAt','purpose','solicitudId','storeCode','version']);assert.equal(claims.exp-claims.issuedAt,28800000);
 const second=await f.status({documentos_session:write});assert.equal((await second.json()).nova_status,'received_by_nova');assert.equal(f.finalizations(),2);
});
test('tracking stays read only after document token expires and has exact commercial field allowlists',async()=>{
 const f=fixture(),token=await f.issue(),write=await f.original();f.setTime(start+31*60000);
 assert.equal((await f.status({documentos_session:write})).status,401);f.calls.length=0;
 const r=await f.status({tracking_session:token}),data=await r.json();assert.equal(r.status,200);assert.equal(f.finalizations(),0);
 assert.equal(f.calls.length,2);assert.ok(f.calls.every(c=>c.method==='GET'));assert.equal(r.headers.get('cache-control'),'no-store');
 assert.deepEqual(Object.keys(data).sort(),['nova_status','ok','progress','tracking_url']);
 assert.deepEqual(Object.keys(data.progress).sort(),['detail','pending','schema','state','terminal','title','updatedAt']);
 assert.match(data.progress.title,/Cambia la referencia personal/);assert.doesNotMatch(JSON.stringify(data),/PRIVATE|3000000099|RAW DATA|Aló|Krediya|PayJoy|ALO|KREDIYA|PAYJOY|observation|checks|hash/);
 for(const p of data.progress.pending)assert.ok(Object.keys(p).every(k=>['kind','type','owner','label','action','detail'].includes(k)));
});
test('tracking tokens do not slide and reject at the exact eight-hour boundary',async()=>{const f=fixture(),token=await f.issue();f.setTime(start+28800000-1);assert.equal((await f.status({tracking_session:token})).status,200);f.setTime(start+28800000);const r=await f.status({tracking_session:token});assert.equal(r.status,401);assert.equal((await r.json()).error,'SESSION_EXPIRED');});
test('signature tampering and cross-purpose tokens fail without IO or finalization',async()=>{const f=fixture(),token=await f.issue(),write=await f.original();for(const body of [{tracking_session:token.slice(0,-4)+'AAAA'},{tracking_session:write},{tracking_session:token,documentos_session:write},{documentos_session:token}]){const r=await f.status(body);assert.ok(r.status>=400);}assert.equal(f.calls.length,0);assert.equal(f.finalizations(),0);});
test('both existing write verifiers and upload handlers reject read tokens before any IO',async()=>{const f=fixture(),token=await f.issue();for(const name of ['verifySession','verifySession2'])await assert.rejects(f.ctx[name](token,f.env.REGISTRATION_SIGNING_SECRET,start));
 // Valid input fixture isolates the real upload authorization boundary.
 for(const [name,validator,resultName] of [['uploadSecureDocument','isInput2','result3'],['uploadSecureDocument2','isInput22','result32']]){
  f.ctx[validator]=()=>true;f.ctx[resultName]=(status,error)=>({status,body:{error}});vm.runInContext(fn(name),f.ctx);
  const r=await f.ctx[name]({documentos_session:token},f.env,{now:()=>start,fetcher:()=>{throw Error('WRITE ATTEMPT');}});assert.equal(r.status,400);
 }assert.equal(f.calls.length,0);
});
test('source consent revocation, absence and store mismatch fail closed',async()=>{for(const mode of ['revoked','nonconsenting','store','missing']){const f=fixture({missingSource:mode==='missing'}),token=await f.issue();if(mode==='revoked')f.source.revoked_at=new Date(start).toISOString();if(mode==='nonconsenting')f.source.consent.granted=false;if(mode==='store')f.source.registration.p_origen_codigo='distritoys';const r=await f.status({tracking_session:token});assert.equal(r.status,['revoked','nonconsenting'].includes(mode)?403:404);assert.equal(f.finalizations(),0);assert.equal(f.calls.length,1);}});
test('missing case is pending synchronization, not a fabricated confirmed reception',async()=>{const f=fixture({missingCase:true});const r=await f.status({tracking_session:await f.issue()}),d=await r.json();assert.equal(d.nova_status,'pending_sync');assert.equal(d.progress.state,'waiting');assert.equal(d.progress.terminal,false);assert.match(d.progress.title,/corregir/);assert.match(d.progress.pending[0].detail,/nombre leído no coincide/);assert.doesNotMatch(JSON.stringify(d),/unknown private data|retoma la solicitud guardada con el mismo celular/);assert.equal(f.finalizations(),0);});
test('signed malformed claims cannot extend TTL or add PII, and future issuance is rejected',async()=>{const f=fixture();const original=await f.ctx.verifyNovaTracking(await f.issue(),f.env.REGISTRATION_SIGNING_SECRET,start);for(const patch of [{exp:start+28800001},{issuedAt:start+1000,exp:start+28801000},{phone:'3000000099'}]){const c={...original,...patch},body=f.ctx.base64url2(new TextEncoder().encode(JSON.stringify(c))),sig=await crypto.subtle.sign('HMAC',await f.ctx.novaTrackingKey(f.env.REGISTRATION_SIGNING_SECRET),new TextEncoder().encode(body));await assert.rejects(f.ctx.verifyNovaTracking(body+'.'+f.ctx.base64url2(new Uint8Array(sig)),f.env.REGISTRATION_SIGNING_SECRET,start));}});

test('legacy finalization succeeds unchanged when optional follow-up scope cannot be issued',async()=>{for(const mode of ['revoked','nonconsenting','missing_origin','failing_scope','unsupported_uuid']){const f=fixture({failScope:mode==='failing_scope'});if(mode==='revoked')f.source.revoked_at=new Date(start).toISOString();if(mode==='nonconsenting')f.source.consent.granted=false;if(mode==='missing_origin')delete f.source.registration.p_origen_codigo;if(mode==='unsupported_uuid')f.session.solicitudId='00000000-0000-7000-8000-000000000001';const r=await f.status({documentos_session:await f.original()}),body=await r.json();assert.equal(r.status,200,mode);assert.equal(f.finalizations(),1,mode);assert.equal(body.nova_status,'received_by_nova',mode);assert.equal(body.ok,true,mode);assert.equal(body.tracking_session,undefined,mode);assert.equal(body.progress.schema,'nova-registration-progress-v1',mode);}});

test('incomplete, held and legacy authorization responses never mint read follow-up tokens',async()=>{for(const [receipt,status] of [[{queued:false,reason:'source_incomplete_or_unavailable'},'pending_documents'],[{queued:true,state:'held'},'review_required'],[{reason:'legacy_registration'},'legacy_authorization_required']]){const f=fixture({receipt});const r=await f.status({documentos_session:await f.original()});assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true,nova_status:status});assert.equal(f.finalizations(),1);assert.equal(f.calls.length,0);}});


test('original pending outbox shows exact saved photo issue without provider calls',async()=>{const f=fixture({missingCase:true,receipt:{queued:true,state:'queued'}}),d=await(await f.status({documentos_session:await f.original()})).json();assert.equal(d.nova_status,'pending_sync');assert.equal(d.progress.pending.length,1);assert.equal(d.progress.pending[0].type,'frente');assert.equal(d.progress.pending[0].action,null);assert.match(d.progress.pending[0].detail,/nombre leído no coincide/);assert.equal(f.finalizations(),1);assert.ok(f.calls.every(c=>c.method==='GET'));assert.doesNotMatch(JSON.stringify(d.progress),/PRIVATE|RAW DATA|3000000099|hash|otp_id/);});
test('existing case overrides queued outbox and suppresses old photo review',async()=>{const f=fixture({receipt:{queued:true,state:'queued'}}),d=await(await f.status({documentos_session:await f.original()})).json();assert.equal(d.nova_status,'received_by_nova');assert.match(d.progress.title,/Cambia la referencia personal/);assert.ok(!f.calls.some(c=>c.url.includes('photo_reviews')));assert.equal(f.finalizations(),1);});
test('approval and rejection come only from real scoped case, never intake photo result',async()=>{for(const state of ['authorized','rejected']){const f=fixture({receipt:{queued:true,state:'queued'}});f.row.state=state;f.row.decision={state,canProcess:state==='authorized',reasons:[]};f.row.valid_until=new Date(start+60000).toISOString();const d=await(await f.status({documentos_session:await f.original()})).json();assert.equal(d.progress.state,state);assert.equal(d.progress.terminal,true);assert.equal(d.nova_status,'received_by_nova');}});
test('no known photo issue is an explicit nonterminal intake wait, not a denial',async()=>{const f=fixture({missingCase:true,quality:{}}),d=await(await f.status({tracking_session:await f.issue()})).json();assert.equal(d.progress.terminal,false);assert.equal(d.progress.pending.length,0);assert.match(d.progress.title,/Recepción en NOVA en proceso/);assert.match(d.progress.detail,/no ha confirmado/);assert.equal(f.finalizations(),0);});


test('optional intake photo failure never blocks read-token reception polling',async()=>{for(const option of [{noOtp:true},{photoFail:true},{photoAmbiguous:true}]){const f=fixture({missingCase:true,...option}),r=await f.status({tracking_session:await f.issue()}),d=await r.json();assert.equal(r.status,200);assert.equal(d.nova_status,'pending_sync');assert.equal(d.progress,undefined);assert.equal(f.finalizations(),0);}});
test('confirmed delivered receipt is never downgraded when case read has not caught up',async()=>{const f=fixture({missingCase:true,receipt:{queued:true,state:'delivered'}}),d=await(await f.status({documentos_session:await f.original()})).json();assert.equal(d.nova_status,'received_by_nova');assert.equal(d.progress.schema,'nova-registration-progress-v1');assert.ok(!f.calls.some(c=>c.url.includes('photo_reviews')));});


test('pre-intake manual photo review has no correction action or replacement promise',async()=>{const f=fixture({missingCase:true,quality:{frente:{status:'manual_pending',issues:['service_error']}}}),d=await(await f.status({tracking_session:await f.issue()})).json();assert.equal(d.progress.pending.length,1);assert.equal(d.progress.pending[0].action,null);assert.equal(d.progress.pending[0].owner,'Creditek');assert.doesNotMatch(d.progress.pending[0].detail,/retoma la solicitud guardada|Para corregirla/);});


test('real photo projection distinguishes missing upload from committed-photo correction',()=>{const f=fixture();assert.equal(f.ctx.novaPhotoTask({type:'frente',status:'missing'}).action,'complete_photo');assert.equal(f.ctx.novaPhotoTask({type:'frente',status:'needs_correction',issues:['name_mismatch']}).action,'correct_photo');});
