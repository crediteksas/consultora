import pathlib,json,re,shutil,hashlib
root=pathlib.Path(__file__).resolve().parent
for name in ['clientes','nova']:
 (root/'candidate'/name).mkdir(parents=True,exist_ok=True)
 for p in (root/'baseline'/name).iterdir():
  if p.is_file():shutil.copyfile(p,root/'candidate'/name/p.name)

def once(s,a,b):
 if s.count(a)!=1:raise RuntimeError('Expected exactly one occurrence: '+a[:100])
 return s.replace(a,b,1)

clientes=(root/'baseline/clientes/index.mjs').read_text()
helpers=(root/'tracking-runtime.js').read_text()
clientes=once(clientes,'async function registrationStatus(request,env,fetcher=fetch){',helpers+'\nasync function registrationStatus(request,env,fetcher=fetch){')
clientes=once(clientes,"if(typeof body?.documentos_session!=='string'||body.documentos_session.length>4096)return reply({ok:false,error:'INVALID_REQUEST'},400);","if(body&&Object.hasOwn(body,'tracking_session'))return handleNovaTrackingRequest(body,env,fetcher);\n  if(typeof body?.documentos_session!=='string'||body.documentos_session.length>4096)return reply({ok:false,error:'INVALID_REQUEST'},400);")
clientes=once(clientes,'const result=await finalizeDocumentUpload(session,env,fetcher);',"const result=await finalizeDocumentUpload(session,env,fetcher);\n  if(result.status>=200&&result.status<300&&result.body?.ok===true&&['received_by_nova','pending_sync'].includes(result.body.nova_status)){try{const scope=await novaTrackingSource(session,env,fetcher);const tracking=await issueNovaTracking(session,scope.storeCode,env.REGISTRATION_SIGNING_SECRET);result.body.tracking_session=tracking;result.body.tracking_url='https://aura.crediteksas.com/creditek/agentes/nova-supervision.html?solicitud='+session.solicitudId;}catch{/* Follow-up is additive: never block the existing finalization or status. */}}")

# UI/DTO additions are applied in later focused changes.
if (root/'public-ui.py').exists():exec((root/'public-ui.py').read_text())
if (root/'photo-copy.py').exists():exec((root/'photo-copy.py').read_text())
if (root/'staff-ui.py').exists():exec((root/'staff-ui.py').read_text())
(root/'candidate/clientes/index.mjs').write_text(clientes)
manifest=json.loads((root/'manifest.json').read_text())
manifest['candidate']={}
for name in ['clientes','nova']:
 manifest['candidate']['creditek-'+name]={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (root/'candidate'/name).iterdir() if p.is_file()}
(root/'manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
