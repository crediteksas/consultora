from pathlib import Path
import json,re,hashlib,subprocess
r=Path(__file__).resolve().parent
for n in ['clientes','nova']:
 (r/'candidate'/n).mkdir(parents=True,exist_ok=True)
 for p in (r/'baseline'/n).iterdir():
  if p.is_file():(r/'candidate'/n/p.name).write_bytes(p.read_bytes())
h=(r/'candidate/clientes/form.html').read_text();s=(r/'candidate/clientes/index.mjs').read_text()
a='title.textContent=known?p.title:';assert h.count(a)==1;h=h.replace(a,"title.textContent=known?(p.state==='rejected'?'Tu solicitud fue rechazada':p.title):")
a='.nova-progress[data-state=rejected]{border:2px solid #b91c1c}';assert h.count(a)==1;h=h.replace(a,a+'.nova-progress[data-state=rejected] h3{color:#b91c1c}')
a='setCommercialSuccess(approved);';h=h.replace(a,"setCommercialSuccess(approved||known&&p.state==='rejected');")
a="detail.textContent=known?p.detail:";h=h.replace(a,"detail.textContent=known?(p.state==='rejected'?'No puedes continuar.':p.detail):")
m=re.search(r'var pilot_form_default = ("(?:[^"\\]|\\.)*");',s);assert m;s=s[:m.start(1)]+json.dumps(h,ensure_ascii=False)+s[m.end(1):]
(r/'candidate/clientes/index.mjs').write_text(s);(r/'candidate/clientes/form.html').write_text(h)
j=json.loads((r/'manifest.json').read_text());j['candidate']={f'creditek-{n}':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (r/'candidate'/n).iterdir()}for n in ['clientes','nova']};(r/'manifest.json').write_text(json.dumps(j,indent=2))
subprocess.run(['node','--check',str(r/'candidate/clientes/index.mjs')],check=True)
