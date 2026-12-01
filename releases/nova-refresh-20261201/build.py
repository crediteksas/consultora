from pathlib import Path
import json,hashlib,subprocess
r=Path(__file__).resolve().parent
for n in ['clientes','nova']:
 (r/'candidate'/n).mkdir(parents=True,exist_ok=True)
 for p in (r/'baseline'/n).iterdir():(r/'candidate'/n/p.name).write_bytes(p.read_bytes())
p=r/'candidate/nova/index.mjs';s=p.read_text();a="if(!closed&&!pending.length&&!waiting)pending.push({kind:'validation',label:'Validación pendiente de Creditek',owner:'Creditek',action:null,detail:'Creditek debe completar la revisión de esta solicitud. Espera el resultado en esta misma pantalla.'});";assert s.count(a)==1
s=s.replace(a,"if(!closed&&!pending.length&&!waiting){const automatic=state==='waiting'&&!workflow.renewalRequired&&!workflow.nextAction?.title?.startsWith('Autorización revocada');if(automatic)Object.assign(action,{owner:'NOVA',title:'Actualizando el resultado',detail:'NOVA está validando los cambios.'});pending.push({kind:'validation',label:automatic?'Actualizando el resultado':'Validación pendiente de Creditek',owner:automatic?'NOVA':'Creditek',action:null,detail:automatic?'NOVA está validando los cambios.':'Creditek debe completar la revisión de esta solicitud. Espera el resultado en esta misma pantalla.'});}")
p.write_text(s);j=json.loads((r/'manifest.json').read_text());j['candidate']={f'creditek-{n}':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (r/'candidate'/n).iterdir()}for n in ['clientes','nova']};(r/'manifest.json').write_text(json.dumps(j));subprocess.run(['node','--check',p],check=True)
