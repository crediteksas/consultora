from pathlib import Path
import json,shutil,hashlib
r=Path(__file__).resolve().parent
for n in ['clientes','nova']:
 (r/'candidate'/n).mkdir(exist_ok=True,parents=True)
 for p in (r/'baseline'/n).iterdir():
  if p.is_file():shutil.copyfile(p,r/'candidate'/n/p.name)
p=r/'candidate/clientes/index.mjs';s=p.read_text()
def change(a,b):
 global s
 assert s.count(a)==1,a[:150];s=s.replace(a,b,1)
change('select=revoked_at,consent,registration&limit=2','select=revoked_at,consent,registration,otp_id&limit=2')
change('return {storeCode:store};','return {storeCode:store,otpId:source.otp_id};')
change('''  await novaTrackingSource(session,env,fetcher);
  const url=KORA2+'/rest/v1/nova_retail_cases''','''  const scope=await novaTrackingSource(session,env,fetcher);
  const url=KORA2+'/rest/v1/nova_retail_cases''')
change("if(!rows.length)return {ok:true,nova_status:'pending_sync',tracking_url};","if(!rows.length)return {ok:true,nova_status:'pending_sync',tracking_url,...await optionalPendingNovaProgress(scope,env,fetcher)};")
a="function novaTrackingProjection(progress) {"
helper='''async function optionalPendingNovaProgress(scope,env,fetcher){
 try{return {progress:await pendingNovaIntakeProgress(scope,env,fetcher)};}catch{return {};}
}
// A saved photo review is visible even before intake delivery. Read only, source scoped.
async function pendingNovaIntakeProgress(scope,env,fetcher=fetch){
 const pending=[];
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(scope.otpId||''))throw Error('PROGRESS_UNAVAILABLE');
 const r=await fetcher(KORA2+'/rest/v1/nova_retail_photo_reviews?otp_id=eq.'+encodeURIComponent(scope.otpId)+'&select=results&limit=2',{headers:headers4(env),redirect:'manual',signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Error('PROGRESS_UNAVAILABLE');
 const rows=await boundedJson2(r,20000);
 if(!Array.isArray(rows)||rows.length>1)throw Error('PROGRESS_UNAVAILABLE');
 for(const type of ['frente','reverso','selfie']){
  const photo=rows[0]?.results?.[type];
  if(!photo||!['needs_correction','manual_pending'].includes(photo.status))continue;
  const task=novaPhotoTask({...photo,type});
  if(task){
   task.detail=task.detail.replace(' Para corregirla, retoma la solicitud guardada con el mismo celular del cliente. Se conservan las demás fotos y validaciones.','');
   if(task.action){task.action=null;task.detail+=' Se conserva este pendiente mientras NOVA confirma la recepción. No vuelvas a registrar al cliente.';}
   pending.push(task);
  }
 }
 return {schema:'nova-registration-progress-v1',state:'waiting',terminal:false,title:pending.some(p=>p.owner==='Tienda')?'Hay información por corregir':'Recepción en NOVA en proceso',detail:'Tu solicitud está guardada. NOVA aún no ha confirmado la recepción. Estamos comprobándola automáticamente; esto no es una aprobación ni una negación. No vuelvas a registrar al cliente.',pending,updatedAt:null};
}
'''
change(a,helper+'\n'+a)
a="""  if(result.body.nova_status==='received_by_nova'){
   try{result.body.progress=await readRegistrationProgress(session,env,fetcher);}
   catch{result.body.progress_unavailable=true;}
  }"""
b="""  if(['received_by_nova','pending_sync'].includes(result.body.nova_status)){
   // Finalization remains first. A real scoped case wins over the outbox status.
   try{if(result.body.nova_status==='received_by_nova')result.body.progress=await readRegistrationProgress(session,env,fetcher);else Object.assign(result.body,await readNovaTracking(session,env,fetcher));}
   catch{result.body.progress_unavailable=true;}
  }"""
change(a,b)
f=r/'candidate/clientes/form.html';h=f.read_text()
a="if(receiptStatus==='pending_sync')renderProgressRecovery('sync_pending');"
b="if(receiptStatus==='pending_sync'){if(data.progress?.schema==='nova-registration-progress-v1')renderRegistrationProgress(data);else renderProgressRecovery('sync_pending');}"
assert h.count(a)==1;h=h.replace(a,b)
a=""" else if(item.kind==='photo'&&item.action==='correct_photo'&&enlaceToken){
  const link=document.createElement('a');link.className='nova-manage';link.textContent='Retomar para revisar esta foto';link.href='https://registro.crediteksas.com/nova/registro-recuperar?t='+encodeURIComponent(enlaceToken||'');container.append(link);
 }"""
b=""" else if(item.kind==='photo'&&['correct_photo','open_management'].includes(item.action)){
  container.append(novaManagementLink('Ver el pendiente de esta foto en la gestión de la tienda',data.tracking_url));
 }"""
assert h.count(a)==1;h=h.replace(a,b)
a="note.textContent='Para cambiar referencias o gestionar correcciones, el asesor debe entrar con su acceso de tienda. No se necesita otro usuario del cliente.';"
b="note.textContent=data.nova_status==='pending_sync'?'Cuando NOVA confirme la recepción, el asesor podrá abrir esta misma solicitud desde su acceso de tienda. No necesitas registrar al cliente de nuevo.':'Para cambiar referencias o gestionar correcciones, el asesor debe entrar con su acceso de tienda. No se necesita otro usuario del cliente.';"
assert h.count(a)==1;h=h.replace(a,b)
# Do not imply an existing immutable photo can already be replaced from recovery.
a="Para corregirla, retoma la solicitud guardada con el mismo celular del cliente. Se conservan las demás fotos y validaciones."
b="Consulta este pendiente desde la gestión de la tienda. La solicitud y las demás validaciones se conservan."
assert s.count(a)==2;s=s.replace(a,b)
# Full static form is also embedded in index; replace only the exact named module string.
import re
m=re.search(r'var pilot_form_default = ("(?:[^"\\]|\\.)*");',s)
assert m and json.loads(m.group(1))==f.read_text()
s=s[:m.start(1)]+json.dumps(h,ensure_ascii=False)+s[m.end(1):]
f.write_text(h);p.write_text(s)
j=json.loads((r/'manifest.json').read_text());j['candidate']={f'creditek-{n}':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (r/'candidate'/n).iterdir() if p.is_file()} for n in ['nova','clientes']};(r/'manifest.json').write_text(json.dumps(j,indent=2)+'\n')
(r/'pending-progress.js').write_text(s[s.index('async function optionalPendingNovaProgress('):s.index('function novaTrackingProjection(')])
for n in ['clientes','nova']:shutil.copyfile(r.parent/'nova-store-notice-copy-20261201'/f'wrangler.{n}.jsonc',r/f'wrangler.{n}.jsonc')
print('Built scoped pending-status patch; no database or NOVA-worker change')
