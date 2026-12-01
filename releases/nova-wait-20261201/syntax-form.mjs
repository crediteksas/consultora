
(()=>{
 const dialog=document.getElementById('novaCameraDialog'),video=document.getElementById('novaCameraVideo'),capture=document.getElementById('novaCameraCapture'),message=document.getElementById('novaCameraMessage');
 let stream=null,target=null,generation=0;
 function stop(){generation++;if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;capture.disabled=true;target=null;}
 function close(){stop();if(dialog.open)dialog.close();}
 dialog.addEventListener('close',stop);dialog.addEventListener('cancel',()=>stop());window.addEventListener('pagehide',close);
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&stream)close();});
 document.getElementById('novaCameraCancel').addEventListener('click',close);
 document.querySelectorAll('[data-photo]').forEach(button=>button.addEventListener('click',async()=>{
  const status=document.getElementById(button.dataset.photo+'CameraStatus');status.textContent='';
  if(!navigator.mediaDevices?.getUserMedia){status.textContent='La cámara no está disponible en este navegador. Puedes usar Seleccionar archivo.';return;}
  close();target=document.getElementById(button.dataset.photo);const current=++generation;
  document.getElementById('novaCameraTitle').textContent=button.getAttribute('aria-label');message.textContent='Permite el acceso a la cámara para tomar la foto.';dialog.showModal();
  try{
   const opened=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:button.dataset.facing},width:{ideal:1600},height:{ideal:1200}}});
   if(current!==generation||!dialog.open){opened.getTracks().forEach(t=>t.stop());return;}
   stream=opened;video.srcObject=opened;await video.play();if(current!==generation)return;
   capture.disabled=false;message.textContent='Encuadra la imagen y pulsa Capturar foto. La foto se conserva para revisar su legibilidad después de verificar el celular y autorizar la revisión.';
  }catch(e){if(current!==generation)return;close();status.textContent=e.name==='NotAllowedError'?'No se permitió usar la cámara. Puedes habilitarla en el navegador o seleccionar un archivo.':'No se pudo abrir la cámara. Comprueba que esté conectada y libre, o selecciona un archivo.';}
 }));
 capture.addEventListener('click',async()=>{
  if(!target||!stream||!video.videoWidth||!video.videoHeight)return;
  const selected=target,current=generation;capture.disabled=true;
  try{
   const canvas=document.createElement('canvas'),scale=Math.min(1,1600/Math.max(video.videoWidth,video.videoHeight));canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.9));if(current!==generation)return;if(!blob)throw Error('capture_failed');
   const transfer=new DataTransfer();transfer.items.add(new File([blob],selected.id+'-camara.jpg',{type:'image/jpeg'}));selected.files=transfer.files;
   selected.dispatchEvent(new Event('input',{bubbles:true}));selected.dispatchEvent(new Event('change',{bubbles:true}));document.getElementById(selected.id+'CameraStatus').textContent='Foto capturada. Puedes reemplazarla antes de enviar el registro.';close();
  }catch{if(current===generation){message.textContent='No se pudo guardar la foto. Intenta de nuevo o selecciona un archivo.';capture.disabled=false;}}
 });
 document.querySelectorAll('.nova-photo-actions input').forEach(input=>input.addEventListener('change',()=>{document.getElementById(input.id+'CameraStatus').textContent='';}));
})();
