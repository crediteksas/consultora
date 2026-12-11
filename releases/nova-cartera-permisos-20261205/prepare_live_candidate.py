"""Build an isolated, disabled-by-default candidate from the captured live Worker."""
import hashlib, json, pathlib

root=pathlib.Path(__file__).resolve().parent
src=root/'live-capture'/'creditek-clientes'
dst=root/'integrated-candidate'/'creditek-clientes'
dst.mkdir(parents=True,exist_ok=True)
form=(src/'form.html').read_text(); worker=(src/'index.mjs').read_text()
def replace_once(value, old, new):
 count=value.count(old)
 if count!=1:raise RuntimeError('Unexpected anchor count '+str(count)+': '+old[:100])
 return value.replace(old,new,1)

version='nova-cobranza-v1'
hash_='6580feb2c006ce1d6700981113131e16e29434987c48c583a1e06556f782c9cc'
policy='Autorizo a Creditek SAS a usar los canales que elija para recordarme las cuotas y gestionar pagos pendientes del crédito vinculado a esta solicitud. Puedo solicitar la actualización de mis canales y ejercer mis derechos de protección de datos.'
assert hashlib.sha256(policy.encode()).hexdigest()==hash_
markup='''<div id="collectionControls" hidden style="border:1px solid #c9d5e2;border-radius:10px;padding:14px;margin:14px 0"><strong>Contacto para tu crédito</strong><p>'''+policy+'''</p><button type="button" id="collectionBoth" class="btn-secondary" style="padding:10px">Autorizar WhatsApp y llamadas</button><details><summary>Elegir mis canales</summary><label><input type="checkbox" id="collectionWhatsapp"> WhatsApp</label><label><input type="checkbox" id="collectionCall"> Llamadas</label></details><p id="collectionStatus" role="status">No has autorizado canales para cobranza.</p></div>\n'''
anchor='    <div class="checkbox-row"><input type="checkbox" id="autPlataformas"'
form=replace_once(form,anchor,'    '+markup+anchor)
helper='''const COLLECTION_POLICY = {version:'''+json.dumps(version)+''',hash:'''+json.dumps(hash_)+'''};
function collectionSelection(){
 if(!novaConfig?.collection_consent_enabled)return null;
 const channels=[];if(document.getElementById('collectionWhatsapp').checked)channels.push('whatsapp');if(document.getElementById('collectionCall').checked)channels.push('call');
 return {...COLLECTION_POLICY,channels};
}
function showCollectionChoice(){const value=collectionSelection();document.getElementById('collectionStatus').textContent=value?.channels.length?'Canales elegidos: '+value.channels.map(x=>x==='call'?'llamadas':'WhatsApp').join(' y ')+'.':'No has autorizado canales para cobranza.';}
document.getElementById('collectionBoth').addEventListener('click',()=>{document.getElementById('collectionWhatsapp').checked=true;document.getElementById('collectionCall').checked=true;showCollectionChoice();});
for(const id of ['collectionWhatsapp','collectionCall'])document.getElementById(id).addEventListener('change',showCollectionChoice);
'''
form=replace_once(form,'const AUT_VERSION = NOVA_POLICY.policy_version;',helper+'const AUT_VERSION = NOVA_POLICY.policy_version;')
form=replace_once(form,'  novaConfig = config.nova_registration;','  novaConfig = config.nova_registration;\n  document.getElementById("collectionControls").hidden=novaConfig?.collection_consent_enabled!==true;')
form=replace_once(form,'    nova_consent: {granted:true,policy_version:AUT_VERSION,','    ...(collectionSelection()?{nova_collection_consent:collectionSelection()}:{}),\n    nova_consent: {granted:true,policy_version:AUT_VERSION,')

# Keep external form and the literal embedded in the live Worker identical.
start=worker.index('var pilot_form_default = ')+len('var pilot_form_default = ');end=worker.index(';\n',start)
if json.loads(worker[start:end])!=(src/'form.html').read_text():raise RuntimeError('Live embedded form differs from external form')
worker=worker[:start]+json.dumps(form,ensure_ascii=True)+worker[end:]

worker=replace_once(worker,'async function novaRegistrationFetch(input, env22222, fetcher, url, init, photoProof) {', '''const COLLECTION_POLICY_VERSION = '''+json.dumps(version)+''';
const COLLECTION_POLICY_HASH = '''+json.dumps(hash_)+''';
function collectionCandidate(value, enabled) {
 if(value===undefined)return null;
 if(enabled!==true || !value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).sort().join(',')!=='channels,hash,version' || value.version!==COLLECTION_POLICY_VERSION || value.hash!==COLLECTION_POLICY_HASH || !Array.isArray(value.channels) || value.channels.length>2 || new Set(value.channels).size!==value.channels.length || !value.channels.every(x=>x==='whatsapp'||x==='call'))throw Error('INVALID_COLLECTION_CONSENT');
 return {version:COLLECTION_POLICY_VERSION,hash:COLLECTION_POLICY_HASH,channels:[...value.channels].sort()};
}
async function novaRegistrationFetch(input, env22222, fetcher, url, init, photoProof) {''')
worker=replace_once(worker,'  if (!Object.hasOwn(input, "nova_consent")) return fetcher(url, init);','''  let collection;
  try { collection=collectionCandidate(input.nova_collection_consent, env22222.NOVA_COLLECTION_CONSENT_ENABLED === "true"); }
  catch { return consolidatedResponse(consolidatedFailure(400,'INVALID_COLLECTION_CONSENT','correct_data','collectionControls')); }
  if (!Object.hasOwn(input, "nova_consent")) {
    if(collection) return consolidatedResponse(consolidatedFailure(400,'INVALID_COLLECTION_CONSENT','correct_data','collectionControls'));
    return fetcher(url, init);
  }''')
worker=replace_once(worker,'await koraRpc(env22222, fetcher)(photoProof ? "kora_nova_retail_register" : "kora_nova_register", {','await koraRpc(env22222, fetcher)(photoProof ? (collection ? "kora_nova_retail_register_with_collection" : "kora_nova_retail_register") : (collection ? "kora_nova_register_with_collection" : "kora_nova_register"), {\n      ...collection ? {p_collection:collection} : {},')
worker=replace_once(worker,'|retail_register|retail_resume|','|retail_register|register_with_collection|retail_register_with_collection|retail_resume|')
worker=replace_once(worker,'|document_commit|recover|renew_platforms|','|document_commit|recover|recover_with_collection|renew_platforms|')
worker=replace_once(worker,"if (['kora_nova_register','kora_nova_retail_register'].includes(name))", "if (['kora_nova_register','kora_nova_retail_register','kora_nova_register_with_collection','kora_nova_retail_register_with_collection'].includes(name))")
worker=replace_once(worker,'    INVALID_PLATFORM_CONSENT: \'Revisa la autorización opcional de consultas.\',','    INVALID_PLATFORM_CONSENT: \'Revisa la autorización opcional de consultas.\',\n    INVALID_COLLECTION_CONSENT: \'Revisa los canales que seleccionaste para tu crédito.\',')
worker=replace_once(worker,"    INVALID_PLATFORM_CONSENT: [400, 'INVALID_PLATFORM_CONSENT', 'correct_data', 'autPlataformas'],","    INVALID_PLATFORM_CONSENT: [400, 'INVALID_PLATFORM_CONSENT', 'correct_data', 'autPlataformas'],\n    INVALID_COLLECTION_CONSENT: [400, 'INVALID_COLLECTION_CONSENT', 'correct_data', 'collectionControls'],\n    INVALID_COLLECTION_CHANNELS: [400, 'INVALID_COLLECTION_CONSENT', 'correct_data', 'collectionControls'],\n    COLLECTION_SOURCE_UNAVAILABLE: [409, 'OTP_UNAVAILABLE', 'resume'],\n    COLLECTION_CONFLICT: [409, 'REGISTRATION_CONFLICT', 'review'],")
worker=replace_once(worker,"rpc === 'kora_nova_retail_register'", "['kora_nova_retail_register','kora_nova_retail_register_with_collection'].includes(rpc)")

worker=replace_once(worker,'      commit = {\n        fingerprint: b.fingerprint,','''      let collection;
      try { collection=collectionCandidate(b.collection, env22222.NOVA_COLLECTION_CONSENT_ENABLED === "true"); }
      catch { return reply222({ok:false,error:'Revisa los canales de contacto para tu crédito.'},400); }
      commit = {
        ...collection ? {collection} : {},
        fingerprint: b.fingerprint,''')
worker=replace_once(worker,'return reply222(await rpc2("kora_nova_recover", { p_otp_id: s.otpId,','return reply222(await rpc2(commit?.collection ? "kora_nova_recover_with_collection" : "kora_nova_recover", { p_otp_id: s.otpId,')

config='nova_registration: { retail_enabled: env22222.NOVA_RETAIL_ENABLED === "true", enabled: env22222.NOVA_REGISTRATION_CAPTURE_ENABLED === "true",'
worker=replace_once(worker,config,'nova_registration: { collection_consent_enabled: env22222.NOVA_COLLECTION_CONSENT_ENABLED === "true", retail_enabled: env22222.NOVA_RETAIL_ENABLED === "true", enabled: env22222.NOVA_REGISTRATION_CAPTURE_ENABLED === "true",')

# Alter only recoveryPage after platformRenewalPage has been derived. No existing
# authorization is preselected and the additional choice remains optional.
rmarkup=markup.replace('collectionControls','recoverCollectionControls').replace('collectionBoth','recoverCollectionBoth').replace('collectionWhatsapp','recoverCollectionWhatsapp').replace('collectionCall','recoverCollectionCall').replace('collectionStatus','recoverCollectionStatus')
script='''const recoverPolicy = '''+json.dumps({'version':version,'hash':hash_},ensure_ascii=True)+''';
function recoverCollection(){if($('recoverCollectionControls').hidden)return null;const channels=[];if($('recoverCollectionWhatsapp').checked)channels.push('whatsapp');if($('recoverCollectionCall').checked)channels.push('call');return {...recoverPolicy,channels};}
function showRecoverCollection(){const value=recoverCollection();$('recoverCollectionStatus').textContent=value?.channels.length?'Canales elegidos: '+value.channels.map(x=>x==='call'?'llamadas':'WhatsApp').join(' y ')+'.':'No has autorizado canales para cobranza.';}
$('recoverCollectionBoth').onclick=()=>{$('recoverCollectionWhatsapp').checked=true;$('recoverCollectionCall').checked=true;showRecoverCollection();};
for(const id of ['recoverCollectionWhatsapp','recoverCollectionCall'])$(id).addEventListener('change',showRecoverCollection);
'''
inject='''function recoveryCollectionOnce(text,old,replacement){const i=text.indexOf(old);if(i<0||text.indexOf(old,i+1)>=0)throw Error('Collection recovery anchor changed');return text.slice(0,i)+replacement+text.slice(i+old.length);}
recoveryPage=recoveryCollectionOnce(recoveryPage, '''+json.dumps('<p><a href="https://registro.crediteksas.com/creditek/legal/"')+''', '''+json.dumps(rmarkup+'<p><a href="https://registro.crediteksas.com/creditek/legal/"',ensure_ascii=True)+''');
recoveryPage=recoveryCollectionOnce(recoveryPage, "const status=t=>$('status').textContent=t;", "const status=t=>$('status').textContent=t;\\n"+'''+json.dumps(script,ensure_ascii=True)+''');
recoveryPage=recoveryCollectionOnce(recoveryPage, "platform_queries:$('platforms').checked,", "platform_queries:$('platforms').checked,...(recoverCollection()?{collection:recoverCollection()}:{}),");
recoveryPage=recoveryCollectionOnce(recoveryPage, "if(!config.turnstile_site_key)", "if(config.nova_registration?.collection_consent_enabled===true)$('recoverCollectionControls').hidden=false;if(!config.turnstile_site_key)");
'''
worker=replace_once(worker,'var htmlHeaders = {',inject+'var htmlHeaders = {')
(dst/'form.html').write_text(form);(dst/'index.mjs').write_text(worker)
print('candidate prepared; live code unchanged; collection flag defaults off')
