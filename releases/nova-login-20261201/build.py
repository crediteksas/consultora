from pathlib import Path
import re,json,hashlib,subprocess
r=Path(__file__).resolve().parent
for n in ['clientes','nova']:
 (r/'candidate'/n).mkdir(parents=True,exist_ok=True)
 for p in (r/'baseline'/n).iterdir():(r/'candidate'/n/p.name).write_bytes(p.read_bytes())
s=(r/'candidate/nova/index.mjs').read_text();m=re.search(r'var retail_portal_default = ("(?:[^"\\]|\\.)*");',s);h=json.loads(m[1])
def rep(a,b):
 global h
 assert h.count(a)==1,(h.count(a),a[:60]);h=h.replace(a,b)
rep('<form id="login" class="card">','<section id="loginChoice" class="card"><h2>Entrar a mi solicitud</h2><p id="loginRestoreStatus" role="status">Comprobando tu sesión…</p><div id="loginChoices" hidden><p>Selecciona dónde trabajas. Al ingresar abriremos la solicitud que estabas corrigiendo.</p><button type="button" id="chooseRetail">Tienda propia de Creditek</button><button type="button" id="chooseAlly">Comercio aliado</button></div></section><form id="login" class="card" hidden>')
rep('<h2>Ingresar</h2>','<h2>Acceso de tienda Creditek</h2>')
rep('  form.className=\'card\'','  form.className=\'card\';form.hidden=true')
rep("alliedLogin?.hide();$('legacy')", "alliedLogin?.hide();$('loginChoice').hidden=true;$('legacy')")
rep("alliedLogin.show();detailEditDirty=false;", "showLoginChoice();detailEditDirty=false;")
rep("$('workspace').hidden=true;$('login').hidden=false;$('detail').replaceChildren();say('Vista cerrada.');", "$('workspace').hidden=true;$('login').hidden=true;$('detail').replaceChildren();say('Vista cerrada.');")
a="if(location.origin==='https://aura.crediteksas.com')try{const module=await import('/creditek/agentes/aura-auth-otp-20260802.mjs');if(await module.auraAuth.restore()){aura=module.auraAuth;await load();await openRequestedCase();}}catch{aura=null;say('Puedes ingresar con tu acceso de KORA.');}"
b="""function showLoginChoice(){alliedLogin?.hide();$('login').hidden=true;$('loginChoice').hidden=false;$('loginRestoreStatus').textContent='Ingresa para gestionar solo las solicitudes autorizadas de tu tienda.';$('loginChoices').hidden=false;}
function chooseLogin(mode){$('loginChoice').hidden=true;$('login').hidden=mode!=='retail';if(mode==='ally'){alliedLogin.show();$('alliedPhone').focus();}else{alliedLogin.hide();$('email').focus();}}
$('chooseRetail').onclick=()=>chooseLogin('retail');$('chooseAlly').onclick=()=>chooseLogin('ally');
for(const form of [$('login'),$('alliedPhoneLogin')]){const change=document.createElement('button');change.type='button';change.textContent='Elegir otro tipo de comercio';change.onclick=()=>{$('password').value='';showLoginChoice();};form.append(change);}
async function restoreLogin(){
 let restored=null,timer;
 try{restored=await Promise.race([(async()=>{if(location.origin!=='https://aura.crediteksas.com')return null;const module=await import('/creditek/agentes/aura-auth-otp-20260802.mjs');return await module.auraAuth.restore()?module.auraAuth:null;})(),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),10000);})]);}catch{}finally{clearTimeout(timer);}
 if(restored){try{aura=restored;await load();await openRequestedCase();return;}catch{aura=null;token='';}}
 showLoginChoice();
}
await restoreLogin();"""
rep(a,b)
s=s[:m.start(1)]+json.dumps(h,ensure_ascii=False)+s[m.end(1):];(r/'candidate/nova/index.mjs').write_text(s);(r/'portal.html').write_text(h)
for i,script in enumerate(re.findall(r'<script[^>]*>([\s\S]*?)</script>',h)):
 p=r/'syntax.mjs';p.write_text(script);subprocess.run(['node','--check',p],check=True)
j=json.loads((r/'manifest.json').read_text());j['candidate']={f'creditek-{n}':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (r/'candidate'/n).iterdir()}for n in ['clientes','nova']};(r/'manifest.json').write_text(json.dumps(j));subprocess.run(['node','--check',r/'candidate/nova/index.mjs'],check=True)
