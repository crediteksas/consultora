async function optionalPendingNovaProgress(scope,env,fetcher){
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
   task.detail=task.detail.replace(' Consulta este pendiente desde la gestión de la tienda. La solicitud y las demás validaciones se conservan.','');
   if(task.action){task.action=null;task.detail+=' Se conserva este pendiente mientras NOVA confirma la recepción. No vuelvas a registrar al cliente.';}
   pending.push(task);
  }
 }
 return {schema:'nova-registration-progress-v1',state:'waiting',terminal:false,title:pending.some(p=>p.owner==='Tienda')?'Hay información por corregir':'Recepción en NOVA en proceso',detail:'Tu solicitud está guardada. NOVA aún no ha confirmado la recepción. Estamos comprobándola automáticamente; esto no es una aprobación ni una negación. No vuelvas a registrar al cliente.',pending,updatedAt:null};
}

