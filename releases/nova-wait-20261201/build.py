from pathlib import Path
import re,json,hashlib,subprocess
r=Path(__file__).resolve().parent
for n in ['clientes','nova']:
 (r/'candidate'/n).mkdir(parents=True,exist_ok=True)
 for p in (r/'baseline'/n).iterdir():(r/'candidate'/n/p.name).write_bytes(p.read_bytes())
def rep(s,a,b):assert s.count(a)==1,(s.count(a),a[:50]);return s.replace(a,b)
n=(r/'candidate/nova/index.mjs').read_text()
a='  const delivered = timestamp(reference?.deliveredAt);';n=rep(n,a,"  const extension=timestamp(reference?.waitUntil);if(Number.isFinite(extension)&&extension>now)return {state:'waiting',reason:'awaiting_response',remainingMs:extension-now};\n"+a)
a='    const referenceEvidence = [];';n=rep(n,a,"    const waits=await db(env,'kora','nova_retail_case_events?source_id=eq.'+id+'&action=eq.reference_wait_extended&select=payload,at&order=at.asc&limit=100');\n"+a)
a='    const existing = caseRows[0];';n=rep(n,a,"    for(const r of referenceEvidence){const w=waits.find(w=>w.payload?.reference===r.id);if(w){r.waitUsed=true;const t=Date.parse(w.payload.until),at=Date.parse(w.at);if(Number.isFinite(t)&&Number.isFinite(at)&&t<=at+610000&&t>at)r.waitUntil=w.payload.until;}}\n"+a)
n=n.replace('"replaceReference", "document"','"replaceReference", "waitReference", "document"')
a='      if (b.action === "replaceReference") {'
patch="""      if(b.action==='waitReference'){
        if(!UUID6.test(b.reference)||!['family','personal'].includes(b.type)||['authorized','rejected'].includes(c.state)||c.delivered_at)throw Error('REFERENCE_NOT_WAITABLE');
        const s=await source(env,b.id),e=await evidence(env,s,{recoverQueries:false}),r=e.referenceEvidence.find(r=>r.id===b.reference&&r.type===b.type);
        if(!r||r.waitUsed||referenceProgress2(r,now()).reason!=='response_timeout')throw Error('REFERENCE_NOT_WAITABLE');
        await db(env,'kora','nova_retail_case_events',{method:'POST',prefer:'return=minimal',body:{source_id:b.id,revision:c.revision,actor_id:actor.id,actor_name:actor.name,action:'reference_wait_extended',payload:{reference:r.id,type:r.type,until:new Date(now()+600000).toISOString()}}});
        await reconcileOne(env,b.id,{recoverQueries:false});return reply({ok:true});
      }
"""
n=rep(n,a,patch+a)
a="({ type: r.type, id: r.id, action: \"replace_reference\" })";assert n.count(a)==2;n=n.replace(a,"({type:r.type,id:r.id,action:'replace_reference',canWait:e.referenceEvidence.some(x=>x.id===r.id&&!x.waitUsed&&referenceProgress2(x,now()).reason==='response_timeout')})")
m=re.search(r'var retail_portal_default = ("(?:[^"\\]|\\.)*");',n);h=json.loads(m[1]);a="await open(selected);}));box.append(form);";assert h.count(a)==1;h=h.replace(a,"await open(selected);}));if(r.canWait)form.append(button('Dar 10 minutos más',async()=>{await api({action:'waitReference',id:selected,reference:r.id,type:r.type});say('Diez minutos más.');await open(selected);},true));"+"box.append(form);");n=n[:m.start(1)]+json.dumps(h,ensure_ascii=False)+n[m.end(1):]
s=(r/'candidate/clientes/index.mjs').read_text();h=(r/'candidate/clientes/form.html').read_text();a="if(item.kind==='reference'&&item.action==='replace_reference'&&['family','personal'].includes(item.type))container.append(novaManagementLink('Cambiar referencia '+(item.type==='family'?'familiar':'personal'),data.tracking_url));";h=rep(h,a,"if(item.kind==='reference'&&item.action==='replace_reference'){}")
a=" const checked=document.createElement('p');";h=rep(h,a,a.replace(' const',' if(known&&p.terminal!==true&&p.pending?.some(x=>x.kind===\'reference\'&&x.action===\'replace_reference\'))section.append(novaManagementLink(\'Reemplazar referencias\',data.tracking_url));\n const'))
m=re.search(r'var pilot_form_default = ("(?:[^"\\]|\\.)*");',s);s=s[:m.start(1)]+json.dumps(h,ensure_ascii=False)+s[m.end(1):]
(r/'candidate/clientes/index.mjs').write_text(s);(r/'candidate/clientes/form.html').write_text(h);(r/'candidate/nova/index.mjs').write_text(n)
j=json.loads((r/'manifest.json').read_text());j['candidate']={f'creditek-{n}':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (r/'candidate'/n).iterdir()}for n in ['clientes','nova']};(r/'manifest.json').write_text(json.dumps(j))
for n in ['clientes','nova']:subprocess.run(['node','--check',str(r/'candidate'/n/'index.mjs')],check=True)
