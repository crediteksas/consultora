import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const base=new URL('./',import.meta.url),file=new URL('workers/creditek-clientes/index.mjs',base);
const original=fs.readFileSync(file,'utf8');
// The Cloudflare runtime import is replaced only for these fictional local tests.
const testCode=original.replace('import { WorkerEntrypoint } from "cloudflare:workers";','class WorkerEntrypoint {}')+'\nexport {novaRegistrationFetch,recoverRegistration,collectionCandidate,recoveryPage,platformRenewalPage,koraRpc,consolidatedSqlFailure};\n';
const w=await import('data:text/javascript;base64,'+Buffer.from(testCode).toString('base64'));
const collection={version:'nova-cobranza-v1',hash:'6580feb2c006ce1d6700981113131e16e29434987c48c583a1e06556f782c9cc',channels:['whatsapp','call']};
const source='11111111-1111-4111-8111-111111111111',enlace='22222222-2222-4222-8222-222222222222',family='33333333-3333-4333-8333-333333333333';
const input={nova_consent:{granted:true,policy_version:'2.0',text_version:'pilot',policy_hash:'a'.repeat(64),channels:[]},referencias:[{},{}]};
const env={NOVA_REGISTRATION_CAPTURE_ENABLED:'true',NOVA_REGISTRATION_RECOVERY_ENABLED:'true',NOVA_COLLECTION_CONSENT_ENABLED:'true',NOVA_REGISTRATION_PILOT_ORIGINS:'CK-02',KORA_NOVA_POLICY_VERSION:'2.0',KORA_NOVA_CONSENT_TEXT_VERSION:'pilot',KORA_NOVA_POLICY_HASH:'a'.repeat(64),SUPABASE_SERVICE_KEY:'fictional-local-key'};
const init={body:JSON.stringify({p_origen_codigo:'CK-02',p_otp_id:source})};
test('configuracion real del Worker mantiene la funcion apagada por defecto',async()=>{
 for(const [flag,want] of [[undefined,false],['false',false],['true',true]]){
  const e={...env};if(flag===undefined)delete e.NOVA_COLLECTION_CONSENT_ENABLED;else e.NOVA_COLLECTION_CONSENT_ENABLED=flag;
  const r=await w.default.fetch(new Request('https://registro.crediteksas.com/api/registro/config'),e,{waitUntil:()=>{}});assert.equal(r.status,200);assert.equal((await r.json()).nova_registration.collection_consent_enabled,want);
 }
});
function fetcher(){const calls=[];return{calls,fetch:async(url,init)=>{calls.push({url,body:JSON.parse(init.body)});return Response.json([{cliente_id:source,solicitud_id:enlace}]);}};}
test('registro previo conserva la misma llamada y no inventa permiso',async()=>{
 const f=fetcher();const r=await w.novaRegistrationFetch(input,env,f.fetch,'https://example.invalid',init,null);assert.equal(r.status,200);assert.match(f.calls[0].url,/\/kora_nova_register$/);assert.equal('p_collection' in f.calls[0].body,false);
});
test('seleccion explicita usa RPC transaccional normal y retail sin alterar consentimiento previo',async()=>{
 for(const photo of [null,{subject:'fictional',hashes:{a:'b'}}]){const f=fetcher();const r=await w.novaRegistrationFetch({...input,nova_collection_consent:collection},env,f.fetch,'https://example.invalid',init,photo);assert.equal(r.status,200);
 assert.match(f.calls[0].url,photo?/\/kora_nova_retail_register_with_collection$/:/\/kora_nova_register_with_collection$/);assert.deepEqual(f.calls[0].body.p_collection.channels,['call','whatsapp']);assert.deepEqual(f.calls[0].body.p_consent.channels,[]);}
});
test('bandera apagada, seleccion alterada o sin consentimiento base fallan sin llamadas',async()=>{
 for(const [i,e] of [[{...input,nova_collection_consent:collection},{...env,NOVA_COLLECTION_CONSENT_ENABLED:'false'}],[{...input,nova_collection_consent:{...collection,channels:['call','call']}},env],[{nova_collection_consent:collection},env]]){const f=fetcher();const r=await w.novaRegistrationFetch(i,e,f.fetch,'https://example.invalid',init,null);assert.equal(r.status,400);assert.equal(f.calls.length,0);}
});
function request(action,authorization){return new Request('https://registro.crediteksas.com/api/registro/nova-recuperar',{method:'POST',headers:{origin:'https://registro.crediteksas.com','content-type':'application/json'},body:JSON.stringify({action,registro_session:'fictional',authorization})});}
const auth={granted:true,references_confirmed:true,family_id:family,fingerprint:'a'.repeat(64),whatsapp:false,platform_queries:false,text_version:'nova-pilot-20260915-v1'};
const fakeSession={purpose:'registro',otpId:source,enlaceId:enlace,cedula:'12345678',celular:'3000000000'};
test('recuperacion conserva lectura y enruta solo autorizacion explicita tras validar sesion',async()=>{
 const calls=[];const deps={verifySession:async()=>fakeSession,rpc:async(name,args)=>{calls.push({name,args});return{ok:true,recovered:true};}};
 let r=await w.recoverRegistration(request('read'),env,deps);assert.equal(r.status,200);assert.equal(calls[0].name,'kora_nova_recover');assert.equal(calls[0].args.p_commit,null);
 r=await w.recoverRegistration(request('commit',{...auth,collection}),env,deps);assert.equal(r.status,200);assert.equal(calls[1].name,'kora_nova_recover_with_collection');assert.deepEqual(calls[1].args.p_commit.collection.channels,['call','whatsapp']);
 r=await w.recoverRegistration(request('commit',{...auth,collection}),{...env,NOVA_COLLECTION_CONSENT_ENABLED:'false'},deps);assert.equal(r.status,400);assert.equal(calls.length,2);
 r=await w.recoverRegistration(request('commit',{...auth,collection}),env,{...deps,verifySession:async()=>({purpose:'wrong'})});assert.equal(r.status,401);assert.equal(calls.length,2);
});
test('formulario embebido coincide y recuperacion no altera renovacion de plataformas',()=>{
 const form=fs.readFileSync(new URL('workers/creditek-clientes/form.html',base),'utf8');const literal=original.match(/^var pilot_form_default = (".*");$/m);assert.equal(vm.runInNewContext(literal[1]),form);
 assert.match(w.recoveryPage,/recoverCollectionControls/);assert.doesNotMatch(w.platformRenewalPage,/recoverCollectionControls/);
 assert.match(form,/id="collectionControls" hidden/);assert.match(w.recoveryPage,/id="recoverCollectionControls" hidden/);
});
test('la logica de actualizacion del formulario se conserva bytes por bytes',()=>{
 const before=fs.readFileSync(new URL('live-capture/creditek-clientes/form.html',base),'utf8');
 const after=fs.readFileSync(new URL('workers/creditek-clientes/form.html',base),'utf8');
 const extract=s=>s.slice(s.indexOf('function receiptRetryAfter('),s.indexOf('\nlet novaReceiptBusy=false;'));
 assert.notEqual(extract(before).length,0);assert.equal(extract(before),extract(after));
});
