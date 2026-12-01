from pathlib import Path
import json,hashlib,subprocess
r=Path(__file__).resolve().parent
for n in ['clientes','nova']:
 (r/'candidate'/n).mkdir(parents=True,exist_ok=True)
 for p in (r/'baseline'/n).iterdir():(r/'candidate'/n/p.name).write_bytes(p.read_bytes())
p=r/'candidate/nova/index.mjs';s=p.read_text();assert s.count('var REFERENCE_WAIT_MS = 10 * 6e4;')==1;assert s.count('10 minutos')==2;s=s.replace('var REFERENCE_WAIT_MS = 10 * 6e4;','var REFERENCE_WAIT_MS = 15 * 6e4;').replace('10 minutos','15 minutos');a='  if (reference?.knowsCustomer === false || reference?.contradictory === true)';assert s.count(a)==1;s=s.replace(a,"  if(reference?.type==='family'&&reference.responded===true&&['friend','coworker','other'].includes(reference.reportedRelationship)&&reference.responseOutcome==='response_collected'&&reference.knowsCustomer===true&&reference.contactConfirmed===true&&reference.contactMismatch===false)return {state:'replace',reason:'family_reference_not_family',mayContactAgain:false};\n"+a);p.write_text(s)
j=json.loads((r/'manifest.json').read_text());j['candidate']={f'creditek-{n}':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (r/'candidate'/n).iterdir()}for n in ['clientes','nova']};(r/'manifest.json').write_text(json.dumps(j,indent=2))
subprocess.run(['node','--check',str(p)],check=True)
