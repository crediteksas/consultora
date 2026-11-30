helper=(root/'photo-task.js').read_text()
clientes=once(clientes,'function registrationProgress(row,now=Date.now()) {',helper+'\nfunction registrationProgress(row,now=Date.now()) {')
old="pending.push({kind:'photo',owner:(!photo||photo.status==='missing')?'Tienda':'Creditek',label:{frente:'Foto del frente',reverso:'Foto del reverso',selfie:'Selfie con cédula'}[type],action:'review',detail:(!photo||photo.status==='missing')?'Falta confirmar esta fotografía. Retoma la solicitud sin volver a registrarte.':'La fotografía requiere revisión. Se conserva el archivo recibido.'});"
clientes=once(clientes,old,"const task=novaPhotoTask(photo?{...photo,type}:{type,status:'missing'});if(task)pending.push(task);")
nova=(root/'candidate/nova/index.mjs').read_text()
nova=once(nova,'function storeWorkflow(c,now=Date.now()){',helper+'\nfunction storeWorkflow(c,now=Date.now()){')
start=nova.index(" for(const p of Array.isArray(summary.photos)?summary.photos:[]){")
end=nova.index('\n for(const r of Array.isArray(summary.references)',start)
nova=nova[:start]+" for(const p of Array.isArray(summary.photos)?summary.photos:[]){const task=novaPhotoTask(p);if(task)pending.push(task);}"+nova[end:]
(root/'candidate/nova/index.mjs').write_text(nova)
