from pathlib import Path
import subprocess,json,time,uuid,hashlib,hmac,base64,secrets,shutil
ROOT=Path('/Users/oscarm/.codex/worktrees/ventas-anulacion-cierre/consultora');OUT=ROOT/'releases/ventas-anulacion-cierre-20261204'
attempt=str(uuid.uuid4());dest=OUT/'http-attempts'/attempt;dest.mkdir(parents=True)
D=['docker','--context','colima-supabase-compat-20261030'];db='annul-http-'+attempt[:8];source='annul-http-bin-'+attempt[:8];created=[];checks=[]
secret=secrets.token_hex(32)
def command(a,**kw):
 p=subprocess.run(D+a,text=True,capture_output=True,timeout=50,**kw)
 if p.returncode:raise RuntimeError(p.stderr[-600:])
 return p.stdout
def sql(q):return command(['exec','-i',db,'psql','-X','-q','-A','-t','-U','postgres','-v','ON_ERROR_STOP=1'],input=q).strip()
def b64(x):return base64.urlsafe_b64encode(x).rstrip(b'=').decode()
def token(actor,role='authenticated',expiry=600):
 data=b64(b'{"alg":"HS256","typ":"JWT"}')+'.'+b64(json.dumps({'role':role,'sub':actor,'exp':int(time.time())+expiry}).encode())
 return data+'.'+b64(hmac.new(secret.encode(),data.encode(),hashlib.sha256).digest())
def post(args,t=None):
 body=json.dumps(args,separators=(',',':'));headers='POST /rpc/anular_venta_administrativa HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: '+str(len(body.encode()))+'\r\n'
 if t:headers+='Authorization: Bearer '+t+'\r\n'
 raw=command(['exec','-i',db,'bash','-c','exec 3<>/dev/tcp/127.0.0.1/3000; cat >&3; cat <&3'],input=headers+'\r\n'+body)
 head,body=raw.split('\n\n',1);status=int(head.splitlines()[0].split()[1]);return status,json.loads(body)
def check(n,v):
 if not v:raise RuntimeError(n)
 checks.append(n)
try:
 command(['run','-d','--pull=never','--name',db,'--label','kora.annul-http='+attempt,'--network','none','--memory','768m','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17.6']);created.append(db)
 command(['create','--name',source,'--label','kora.annul-http='+attempt,'--network','none','postgrest/postgrest:v16.5']);created.append(source)
 binary=dest/'postgrest';command(['cp',source+':/bin/postgrest',str(binary)]);binary_hash=hashlib.sha256(binary.read_bytes()).hexdigest();command(['cp',str(binary),db+':/tmp/postgrest']);binary.unlink()
 for _ in range(80):
  p=subprocess.run(D+['exec',db,'pg_isready','-U','postgres'],capture_output=True)
  if p.returncode==0:break
  time.sleep(.25)
 sql((OUT/'native-fixture.sql').read_text())
 sql('begin;'+(ROOT/'supabase/migrations/20261204220053_ventas_anulacion_auditada_tras_arqueo.sql').read_text()+'commit;')
 sql("create role authenticator login noinherit;grant authenticated,anon to authenticator;create role kora_cartera_session noinherit;grant kora_cartera_session to authenticator;grant usage on schema public to kora_cartera_session;create or replace function auth.uid() returns uuid language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;")
 # Secrets are invented for this isolated run; not written into the evidence.
 command(['exec','-d','-e','PGRST_DB_URI=postgresql://authenticator@127.0.0.1:5432/postgres','-e','PGRST_DB_SCHEMAS=public','-e','PGRST_DB_ANON_ROLE=anon','-e','PGRST_JWT_SECRET='+secret,'-e','PGRST_SERVER_HOST=127.0.0.1',db,'/tmp/postgrest'])
 args={'p_venta_id':'00000000-0000-4000-8000-000000000010','p_motivo':'Devolución total ficticia autorizada','p_confirmar_devolucion_total':True}
 for _ in range(80):
  try:status,result=post(args);break
  except (RuntimeError,ValueError):time.sleep(.25)
 else:raise RuntimeError('PostgREST unavailable')
 check('anonymous denied',status in [401,403])
 for actor,role in [('00000000-0000-4000-8000-000000000003','authenticated'),('00000000-0000-4000-8000-000000000004','authenticated'),('11111111-1111-4111-8111-111111111111','kora_cartera_session')]:
  status,result=post(args,token(actor,role));check('denied actor '+actor[-1]+'/'+role,status>=400 and status!=404)
 actor='00000000-0000-4000-8000-000000000001';t=token(actor)
 status,result=post(args,token(actor,expiry=-60));check('expired invented JWT denied',status==401)
 old={k:v for k,v in args.items() if k!='p_confirmar_devolucion_total'}
 status,result=post(old,t);check('two-argument endpoint requires confirmation for closed day',status==400 and 'autoriza el reembolso' in result.get('message',''))
 status,result=post({**args,'p_confirmar_devolucion_total':False},t);check('explicit false rejected',status==400 and 'autoriza el reembolso' in result.get('message',''))
 status,result=post(args,t);check('three-argument named overload resolves and cancels',status==200 and result.get('ok') and result.get('ajuste_caja')==-20000)
 receipt=result['ajuste_id'];status,result=post(args,t);check('HTTP retry returns same receipt',status==200 and result.get('ya_aplicado') and result.get('ajuste_id')==receipt)
 persisted=json.loads(sql("select jsonb_build_object('count',count(*),'authorized',bool_and(devolucion_total_autorizada),'amount',sum(reembolso_autorizado)) from kora_private.venta_anulaciones_auditadas;"))
 check('one persisted authorization and exact invented amount',persisted=={'count':1,'authorized':True,'amount':20000})
 (dest/'result.json').write_text(json.dumps({'passed':True,'attempt':attempt,'checks':checks,'production_operations':0,'external_sends':0,'scope':'PostgREST16.5 PG17 named overload and invented JWT; not real GoTrue or user session','binary_sha256':binary_hash,'migration_sha256':hashlib.sha256((ROOT/'supabase/migrations/20261204220053_ventas_anulacion_auditada_tras_arqueo.sql').read_bytes()).hexdigest()},indent=2)+'\n');print(json.dumps({'passed':True,'attempt':attempt,'checks':len(checks)}))
except Exception as e:
 (dest/'failure.json').write_text(json.dumps({'error':str(e),'checks':checks}));print(json.dumps({'passed':False,'error':str(e),'attempt':attempt}));raise SystemExit(1)
finally:
 for name in reversed(created):subprocess.run(D+['rm','-f','-v',name],capture_output=True)
 if (dest/'postgrest').exists():(dest/'postgrest').unlink()
