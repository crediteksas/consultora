from pathlib import Path
import shutil,json,hashlib
r=Path(__file__).resolve().parent
for name in ['nova','clientes']:
 (r/'candidate'/name).mkdir(parents=True,exist_ok=True)
 for p in (r/'baseline'/name).iterdir():
  if p.is_file():shutil.copyfile(p,r/'candidate'/name/p.name)
p=r/'candidate/nova/index.mjs';s=p.read_text()
a='function andreaNoticeContent(notice,c,storeName){'
assert s.count(a)==1;s=s.replace(a,(r/'store-notice.js').read_text()+'\n'+a,1)
a='let text = n.case_state === "review" ? "Solicitud pendiente de revisión de Andrea" : n.case_state === "authorized" ? "Autorizado para tramitar" : "Rechazado";'
assert s.count(a)==1;s=s.replace(a,'let text = "Actualización de tu solicitud. Revisa los pendientes en NOVA.";',1)
a='''      try {
        const r = await fetcher("https://graph.facebook.com/v26.0/" + env.NOVA_PHONE_NUMBER_ID + "/messages"'''
b='''      if(n.audience!=="andrea"){
        try{
          const cases=await db(env,"kora","nova_retail_cases?source_id=eq."+n.source_id+"&revision=eq."+n.revision+"&select=source_id,revision,store_code,state,summary,decision,valid_until,delivered_at,updated_at&limit=1");
          const origins=await db(env,"kora","origenes?codigo=eq."+encodeURIComponent(n.store_code)+"&select=codigo,nombre&limit=1");
          const content=storeNoticeContent(n,cases[0],origins[0]?.nombre,now());
          noticeReference=content.reference;text=content.text;
          try{await env.NOVA_EVENTS?.put("nova:retail:notice-content:v1:"+n.id+":"+n.attempt_id,JSON.stringify({notice_id:n.id,attempt_id:n.attempt_id,source_id:n.source_id,revision:n.revision,template:"nova_aviso_ejecutivo_v1",body_parameters:[content.reference,content.text],direct_url:content.url}),{expirationTtl:2592000});}catch{console.warn(JSON.stringify({event:"retail_notice_snapshot_unavailable"}));}
        }catch{await finish("failed",null,"NOTICE_DETAILS_UNAVAILABLE");continue;}
      }
'''+a
assert s.count(a)==1;s=s.replace(a,b,1);p.write_text(s)
j=json.loads((r/'manifest.json').read_text());j['candidate']={f'creditek-{n}':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (r/'candidate'/n).iterdir() if p.is_file()} for n in ['nova','clientes']};(r/'manifest.json').write_text(json.dumps(j,indent=2)+'\n')
