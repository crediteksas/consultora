"""Bounded real PostgreSQL 17 transaction/retry proof. Fictional data only.
Not a complete Supabase/Cartera/HTTP deployment certificate.
"""
from pathlib import Path
import subprocess,json,time,uuid,hashlib
ROOT=Path.cwd(); OUT=ROOT/'releases/ventas-anulacion-cierre-20261204'
attempt=str(uuid.uuid4());dest=OUT/'native-attempts'/attempt;dest.mkdir(parents=True)
D=['docker','--context','colima-supabase-compat-20261030'];checks=[];containers=[]
fixture=(OUT/'native-fixture.sql').read_text();migration=(ROOT/'supabase/migrations/20261204220053_ventas_anulacion_auditada_tras_arqueo.sql').read_text()
actor='00000000-0000-4000-8000-000000000001';sale='00000000-0000-4000-8000-000000000010'
authorization="set role authenticated; set request.jwt.claim.sub='"+actor+"';"
original_operation="select public.anular_venta_administrativa('"+sale+"','Devolución ficticia confirmada por pruebas aisladas');"
snapshot="""select jsonb_build_object(
 'ventas',(select jsonb_agg(to_jsonb(t)) from public.ventas t),
 'stock',(select jsonb_agg(to_jsonb(t)) from public.stock_cantidad t),
 'movimientos',(select jsonb_agg(to_jsonb(t) order by id) from public.movimientos t),
 'cierres',(select jsonb_agg(to_jsonb(t) order by fecha) from public.caja_diaria t),
 'cortes',(select jsonb_agg(to_jsonb(t) order by fecha) from public.caja_cortes t),
 'cartera',(select jsonb_agg(to_jsonb(t) order by id) from public.cuenta_corriente t),
 'auditoria',(select jsonb_agg(to_jsonb(t) order by id) from public.audit_log t),
 'ajustes',(select jsonb_agg(to_jsonb(t) order by id) from public.venta_ajustes_administrativos t),
 'caja',(select jsonb_agg(public.caja_calcular_interno('FICTICIA',(now() at time zone 'America/Bogota')::date+i) order by i) from generate_series(-2,1) i));"""
operation=original_operation.replace(');',',true);')
catalog="""select coalesce(jsonb_agg(jsonb_build_object('name',p.oid::regprocedure::text,'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'security_definer',p.prosecdef,'config',p.proconfig) order by p.oid::regprocedure::text),'[]') from pg_proc p where p.oid in ('public.anular_venta_administrativa(uuid,text)'::regprocedure,'public.caja_guardar_movimiento()'::regprocedure,'public.caja_componentes_rango(text,date,date)'::regprocedure);"""
def command(args,**kwargs):return subprocess.run(D+args,text=True,capture_output=True,timeout=50,**kwargs)
def sql(source,ok=True):
 p=command(['exec','-i',name,'psql','-X','-q','-t','-A','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1'],input=source)
 if ok and p.returncode:
  (dest/'error.log').write_text(p.stderr);raise RuntimeError('Native SQL failed; diagnostic saved')
 return p
def obj(q):
 lines=[x for x in sql(q).stdout.splitlines() if x.startswith(('{','['))];return json.loads(lines[-1])
def check(label,value):
 if not value:raise RuntimeError('Failed: '+label)
 checks.append(label)
def save(path,data):(dest/path).write_text(json.dumps(data,indent=2)+'\n')
try:
 for scenario in ['upgrade','rebuild']:
  name='annul-closed-'+attempt[:8]+'-'+scenario
  p=command(['run','-d','--pull=never','--name',name,'--label','kora.annul-proof='+attempt,'--network','none','--memory','768m','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17.6'])
  if p.returncode:raise RuntimeError(p.stderr)
  containers.append(name)
  deadline=time.monotonic()+35
  while time.monotonic()<deadline:
   if command(['exec',name,'pg_isready','-h','127.0.0.1','-U','postgres']).returncode==0:break
   time.sleep(.3)
  else:raise RuntimeError('PG startup timeout')
  check(scenario+': PostgreSQL 17',sql('show server_version_num;').stdout.strip().startswith('17'))
  sql(fixture)
  old=obj(snapshot);old_acl=obj(catalog)
  fail=sql(authorization+original_operation,False)
  check(scenario+': original guard rejects closed sale',fail.returncode!=0 and 'arqueo validado' in fail.stderr)
  check(scenario+': failed attempt leaves all selected records unchanged',obj(snapshot)==old)
  if scenario=='rebuild':sql('alter default privileges revoke execute on functions from public; alter default privileges in schema public revoke all on tables from anon,authenticated,service_role;')
  sql('begin;'+migration+'commit;')
  check(scenario+': existing RPC ownership ACL security and config retained',obj(catalog)==old_acl)
  save(scenario+'-before.json',old);save(scenario+'-function-contract.json',old_acl)
  access=sql("select not has_table_privilege('anon','kora_private.venta_anulaciones_auditadas','SELECT,INSERT,UPDATE,DELETE') and not has_table_privilege('authenticated','kora_private.venta_anulaciones_auditadas','SELECT,INSERT,UPDATE,DELETE') and not has_table_privilege('service_role','kora_private.venta_anulaciones_auditadas','SELECT,INSERT,UPDATE,DELETE');").stdout.strip()
  check(scenario+': private authorization table has no API grants',access=='t')
  # Concurrent calls are real independent PostgreSQL connections.
  app='annul_first_'+attempt[:8]
  first="set application_name='"+app+"';begin;select pg_advisory_xact_lock(hashtextextended('caja-arrastre:FICTICIA',0));select pg_sleep(1);"+authorization+operation+"select pg_sleep(1);commit;"
  cmd=D+['exec','-i',name,'psql','-X','-q','-t','-A','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1']
  a=subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True);a.stdin.write(first);a.stdin.close()
  deadline=time.monotonic()+10
  while time.monotonic()<deadline:
   if sql("select exists(select 1 from pg_stat_activity where application_name='"+app+"' and wait_event='PgSleep');").stdout.strip()=='t':break
   time.sleep(.05)
  else:raise RuntimeError('First native transaction did not acquire lock')
  b=subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True);b.stdin.write("set application_name='annul_second';"+authorization+operation);b.stdin.close()
  time.sleep(.15)
  check(scenario+': second concurrent request waits for same cash lock',sql("select exists(select 1 from pg_stat_activity where application_name='annul_second' and wait_event_type='Lock');").stdout.strip()=='t')
  a.wait(timeout=15);b.wait(timeout=15)
  if a.returncode or b.returncode:raise RuntimeError('Concurrent call failed: '+a.stderr.read()+b.stderr.read())
  one=json.loads([x for x in a.stdout.read().splitlines() if x.startswith('{')][-1]);two=json.loads([x for x in b.stdout.read().splitlines() if x.startswith('{')][-1]);
  check(scenario+': both requests get same receipt',one['ajuste_id']==two['ajuste_id'] and not one['ya_aplicado'] and two['ya_aplicado'])
  after=obj(snapshot)
  check(scenario+': exactly one unit returned and one reversal',after['stock'][0]['cantidad']==6 and len(after['movimientos'])==2 and len(after['ajustes'])==1 and len(after['auditoria'])==1)
  check(scenario+': original sale movement and validated closes immutable',after['cierres']==old['cierres'] and after['cortes']==old['cortes'] and after['movimientos'][0]==old['movimientos'][0])
  check(scenario+': historic cash unchanged and current/future subtract once',[x['esperado'] for x in after['caja']]==[20000,20000,0,0])
  check(scenario+': no other debt or new sale',after['cartera']==old['cartera'] and len(after['ventas'])==1)
  retry=obj(authorization+operation);check(scenario+': later retry does not mutate',retry['ya_aplicado'] and obj(snapshot)==after)
  save(scenario+'-after.json',after);save(scenario+'-responses.json',[one,two,retry])
  # Post-commit rollback must fail before removing any correction with history.
  guard="do $$begin if exists(select 1 from kora_private.venta_anulaciones_auditadas) then raise exception 'Hay historia: requiere correccion hacia adelante'; end if; end$$;"
  p=command(['exec','-i',name,'psql','-X','-q','-t','-A','-U','postgres','-d','postgres','-1','-v','ON_ERROR_STOP=1'],input=guard+' drop table kora_private.venta_anulaciones_auditadas;')
  check(scenario+': rollback guard aborts entire transaction when history exists',p.returncode!=0 and 'Hay historia' in p.stderr and obj(snapshot)==after)
  command(['rm','-f','-v',name]);containers.remove(name)
 save('result.json',{'passed':True,'attempt':attempt,'checks':checks,'production_operations':0,'scope':'bounded PG17 cash/inventory and concurrency model; not whole-app/API/Cartera coverage','source_sha256':{str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in [Path(__file__),OUT/'native-fixture.sql',ROOT/'supabase/migrations/20261204220053_ventas_anulacion_auditada_tras_arqueo.sql']}})
 print(json.dumps({'passed':True,'attempt':attempt,'checks':len(checks)}))
except Exception as e:
 save('failure.json',{'error':str(e),'checks':checks});raise
finally:
 for c in containers:command(['rm','-f','-v',c])
