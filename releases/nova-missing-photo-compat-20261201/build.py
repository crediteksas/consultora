from pathlib import Path
import shutil,json,re,hashlib,subprocess
r=Path(__file__).resolve().parent
for n in ['clientes','nova']:
 (r/'candidate'/n).mkdir(parents=True,exist_ok=True)
 for p in (r/'baseline'/n).iterdir():
  if p.is_file():shutil.copyfile(p,r/'candidate'/n/p.name)
p=r/'candidate/clientes/index.mjs';s=p.read_text();a="action:missing||correct?'correct_photo':null";b="action:missing?'complete_photo':correct?'correct_photo':null";assert s.count(a)==1;s=s.replace(a,b)
f=r/'candidate/clientes/form.html';h=f.read_text();a=" else if(item.kind==='photo'&&['correct_photo','open_management'].includes(item.action)){";b=""" else if(item.kind==='photo'&&item.action==='complete_photo'&&enlaceToken){
  const link=document.createElement('a');link.className='nova-manage';link.textContent='Completar esta foto pendiente';link.href='https://registro.crediteksas.com/nova/registro-recuperar?t='+encodeURIComponent(enlaceToken);container.append(link);
 }
 else if(item.kind==='photo'&&['correct_photo','open_management'].includes(item.action)){""";assert h.count(a)==1;h=h.replace(a,b)
m=re.search(r'var pilot_form_default = ("(?:[^"\\]|\\.)*");',s);assert m and json.loads(m.group(1))==f.read_text();s=s[:m.start(1)]+json.dumps(h,ensure_ascii=False)+s[m.end(1):];f.write_text(h);p.write_text(s)
j=json.loads((r/'manifest.json').read_text());j['candidate']={f'creditek-{n}':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (r/'candidate'/n).iterdir() if p.is_file()} for n in ['nova','clientes']};(r/'manifest.json').write_text(json.dumps(j,indent=2)+'\n')
subprocess.run(['node','--check',str(p)],check=True)
for i,script in enumerate(re.findall(r'<script(?:\s[^>]*)?>([\s\S]*?)</script>',h)):
 q=r/f'syntax-public-{i}.mjs';q.write_text(script);subprocess.run(['node','--check',str(q)],check=True)
print('Build and syntax PASS')
