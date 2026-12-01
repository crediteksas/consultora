from pathlib import Path
import shutil,re,json,hashlib,subprocess
r=Path(__file__).resolve().parent
for n in ['clientes','nova']:
 (r/'candidate'/n).mkdir(parents=True,exist_ok=True)
 for p in (r/'baseline'/n).iterdir():
  if p.is_file():shutil.copyfile(p,r/'candidate'/n/p.name)
s=(r/'candidate/clientes/index.mjs').read_text();h=(r/'candidate/clientes/form.html').read_text();n=(r/'candidate/nova/index.mjs').read_text()
def replace(text,a,b,count=1):
 assert text.count(a)==count,(text.count(a),a[:120]);return text.replace(a,b)
s=replace(s,'select=revoked_at,registration`','select=revoked_at,registration,otp_id`') if 'select=revoked_at,registration`' in s else replace(s,'select=revoked_at,registration",','select=revoked_at,registration,otp_id",')
# Both registration implementations keep their verified OTP in the document session.
s=replace(s,'purpose: "documentos",\n      cedula: session.cedula,','purpose: "documentos",\n      otpId: session.otpId,\n      cedula: session.cedula,')
s=replace(s,'purpose: "documentos",\n      ...novaQualityHashes','purpose: "documentos",\n      otpId: session.otpId,\n      ...novaQualityHashes')
s=replace(s,'purpose: "documentos", cedula: session.cedula','purpose: "documentos", otpId: session.otpId, cedula: session.cedula')
s=replace(s,'purpose: "registro", otpId: found.sourceOtp,','purpose: "registro", otpId: found.sourceOtp, verifiedOtpId: session.otpId,')
s=replace(s,'purpose: "documentos", cedula: s.cedula','purpose: "documentos", otpId: s.verifiedOtpId||s.otpId, cedula: s.cedula')
s=replace(s,'async function resumeRetailRegistration(', (r/'edit-runtime.js').read_text()+'\nasync function resumeRetailRegistration(')
a='    if (url.pathname === "/api/registro/nova-retomar")'
s=replace(s,a,'    if (["/api/registro/nova-editar-contexto","/api/registro/nova-editar"].includes(url.pathname)) return respond(await novaPendingEditRoute(request,env22222));\n'+a)
s=replace(s,'new Set(["nova_allied_login_logout"','new Set(["nova_pending_edit_effective","nova_allied_login_logout"')
# Add editor as separate sibling so progress refresh never rebuilds selected file inputs.
h=replace(h,'function renderRegistrationProgress(', (r/'edit-ui.js').read_text()+'\nfunction renderRegistrationProgress(')
h=replace(h,"const approved=known&&p.state==='authorized';setCommercialSuccess(approved);","if(known&&p.terminal===true)novaEditorClosed();const approved=known&&p.state==='authorized';setCommercialSuccess(approved);")
h=replace(h,"if(denied){state.token=null;state.management=null;state.stale=[];}","if(denied){novaEditorClosed();state.token=null;state.management=null;state.stale=[];}")
h=replace(h,'rememberNovaFollowup(data,activeSession);','rememberNovaFollowup(data,activeSession);renderNovaEditorEntry(data);')
h=replace(h," const checked=document.createElement('p');checked.className='nova-checked';"," if(known&&p.terminal!==true&&!p.pending?.some(item=>item.kind==='photo'&&['correct_photo','open_management','complete_photo'].includes(item.action)))appendNovaEditorButton(section);\n const checked=document.createElement('p');checked.className='nova-checked';")
a="else if(item.kind==='photo'&&['correct_photo','open_management'].includes(item.action)){\n  container.append(novaManagementLink('Ver el pendiente de esta foto en la gestión de la tienda',data.tracking_url));\n }"
h=replace(h,a,"else if(item.kind==='photo'&&['correct_photo','open_management'].includes(item.action)&&['frente','reverso','selfie'].includes(item.type)){appendNovaEditorButton(container,item.type);}else if(item.kind==='photo'&&['correct_photo','open_management'].includes(item.action)){container.append(novaManagementLink('Ver el pendiente de esta foto en la gestión de la tienda',data.tracking_url));}")
a="await consultarRecepcion();return;\n }\n if(submittedPayload"
h=replace(h,a,"await consultarRecepcion();await novaEditorVerifiedResume();return;\n }\n if(submittedPayload")
# Photo copy now points to functional inline edit for existing photos; missing-photo recovery remains intact.
s=replace(s,'Consulta este pendiente desde la gestión de la tienda. La solicitud y las demás validaciones se conservan.','Pulsa el botón de corrección de esta foto para cambiarla o corregir el nombre. Se conservan las demás validaciones.',2)
# The pre-intake helper strips only its advisory sentence; actionless progress still offers the general editor.
m=re.search(r'var pilot_form_default = ("(?:[^"\\]|\\.)*");',s);assert m and json.loads(m.group(1))==(r/'baseline/clientes/form.html').read_text();s=s[:m.start(1)]+json.dumps(h,ensure_ascii=False)+s[m.end(1):]
# All consumers read the same audited overlay, preserving original source evidence.
a='    return { ...rows[0], effectiveReferences: effective, generalConsentActive };'
b='''    const edit=await rpc(env,"nova_pending_edit_effective",{p_source:id},{signal});
    const data=edit?.data,registration=data?{...rows[0].registration,p_nombre_completo:data.name,p_email:data.email,p_ciudad:data.city,p_direccion:data.address,p_producto_interes:data.product}:rows[0].registration;
    return { ...rows[0],registration,editVersion:edit?.version||null,effectiveReferences:effective,generalConsentActive };'''
n=replace(n,a,b)
n=replace(n,'const summary = { name: reg.p_nombre_completo,','const summary = { editVersion:s.editVersion||null,name: reg.p_nombre_completo,')
n=replace(n,'async function reconcileOne(env, id) {\n    const s = await source(env, id), e = await evidence(env, s);','async function reconcileOne(env, id, {recoverQueries=true}={}) {\n    const s = await source(env, id), e = await evidence(env, s, {recoverQueries});')
n+='\n'+(r/'edit-reconcile.js').read_text()
(r/'candidate/clientes/index.mjs').write_text(s);(r/'candidate/clientes/form.html').write_text(h);(r/'candidate/nova/index.mjs').write_text(n)
j=json.loads((r/'manifest.json').read_text());j['candidate']={f'creditek-{name}':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (r/'candidate'/name).iterdir() if p.is_file()} for name in ['nova','clientes']};(r/'manifest.json').write_text(json.dumps(j,indent=2)+'\n')
for name in ['nova','clientes']:subprocess.run(['node','--check',str(r/'candidate'/name/'index.mjs')],check=True)
for i,script in enumerate(re.findall(r'<script(?:\s[^>]*)?>([\s\S]*?)</script>',h)):
 p=r/f'syntax-public-{i}.mjs';p.write_text(script);subprocess.run(['node','--check',str(p)],check=True)
print('Built pending editor; module/public JavaScript syntax PASS')
