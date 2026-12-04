from pathlib import Path
import subprocess,json,time,uuid,hashlib
ROOT=Path('/Users/oscarm/.codex/worktrees/ventas-anulacion-cierre/consultora');OUT=ROOT/'releases/ventas-anulacion-cierre-20261204'
attempt=str(uuid.uuid4());dest=OUT/'combined-native-attempts'/attempt;dest.mkdir(parents=True)
D=['docker','--context','colima-supabase-compat-20261030'];containers=[];checks=[]
def cmd(a,**kw):return subprocess.run(D+a,text=True,capture_output=True,timeout=50,**kw)
def sql(q,role='bootstrap',ok=True,atomic=False):
 p=cmd(['exec','-i',name,'psql','-X','-q','-t','-A','-U',role,'-d','postgres','-v','ON_ERROR_STOP=1']+(['-1'] if atomic else []),input=q)
 if ok and p.returncode:(dest/'error.log').write_text(p.stderr);raise RuntimeError('SQL failed; '+p.stderr[-1000:])
 return p
def obj(q,role='bootstrap'):return json.loads(sql(q,role).stdout.strip().splitlines()[-1])
def save(p,v):(dest/p).write_text(json.dumps(v,indent=2)+'\n')
def check(n,v):
 if not v:raise RuntimeError(n)
 checks.append(n)
fixture=(OUT/'cartera-cash-fixture.sql').read_text();r6=(ROOT/'releases/cartera-access-20261126/compatibility-session-role/candidate/scope-full.sql').read_text();migration=(ROOT/'supabase/migrations/20261204220053_ventas_anulacion_auditada_tras_arqueo.sql').read_text();catalog=(ROOT/'scripts/supabase-compat/catalog-query.sql').read_text()
try:
 for scenario in ['upgrade','rebuild']:
  name='annul-combined-'+attempt[:8]+'-'+scenario
  p=cmd(['run','-d','--pull=never','--name',name,'--label','kora.annul-proof='+attempt,'--network','none','--memory','768m','-e','POSTGRES_USER=bootstrap','-e','POSTGRES_DB=postgres','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17.6'])
  if p.returncode:raise RuntimeError(p.stderr)
  containers.append(name)
  for _ in range(100):
   if cmd(['exec',name,'pg_isready','-h','127.0.0.1','-U','bootstrap']).returncode==0:break
   time.sleep(.3)
  else:raise RuntimeError('Startup timeout')
  sql('create role postgres login createrole bypassrls;grant create on database postgres to postgres;')
  sql(fixture)
  sql((OUT/'combined-preparation.sql').read_text())
  # The setup superuser is OID 10; production-like non-superuser postgres installs R6.
  sql("grant usage on schema auth to postgres;alter schema public owner to postgres;"+''.join('alter schema '+s+' owner to postgres;' for s in ['kora_private','storage','realtime','cobros_private','ecredit_private','fixture_aux']))
  objects=obj("select json_agg(json_build_object('schema',n.nspname,'name',c.relname,'kind',c.relkind) order by case when c.relkind='S' then 1 else 0 end) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('public','kora_private','storage','realtime','cobros_private','ecredit_private','fixture_aux') and c.relkind in('r','p','v','S');")
  for o in objects:sql('alter '+({'v':'view','S':'sequence'}.get(o['kind'],'table'))+' "'+o['schema']+'"."'+o['name']+'" owner to postgres;')
  funcs=obj("select json_agg(p.oid::regprocedure::text) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in('public','kora_private','cobros_private','ecredit_private','fixture_aux') and p.prokind='f';")
  for f in funcs:sql('alter function '+f+' owner to postgres;')
  # Explicit API isolation for fictional surrounding helpers; keep the real delta ACL unchanged.
  sql("revoke execute on all functions in schema kora_private from public;revoke execute on function public.es_central(),public.caja_exigir_apertura(text,date,boolean),public.caja_pendiente_interno(text) from public;",'postgres')
  sql(r6,'postgres')
  check(scenario+': full R6 installed with four RPC and restricted session',sql("select count(*)=4 from pg_proc where proname in('cartera_operador_inicio','cartera_operador_datos','cartera_operador_guardar_gestion','cartera_operador_solicitar_provision');").stdout.strip()=='t')
  if scenario=='rebuild':sql('alter default privileges for role postgres revoke execute on functions from public;alter default privileges for role postgres in schema public revoke all on tables from anon,authenticated,service_role;')
  before=obj(catalog);save(scenario+'-before.json',before)
  sql((ROOT/'supabase/migrations/20261121165939_retail_anulacion_inicial_retenida_auditada.sql').read_text(),'postgres',atomic=True)
  save(scenario+'-after-retained.json',obj(catalog))
  # Replace only the artificial placeholder. The real table already exists in production.
  # Reproduce the existing R6 overlay immediately in the same fictional transaction.
  supplier=(ROOT/'supabase/migrations/20261124164506_proveedores_retencion_automatica.sql').read_text()
  overlay='create policy cartera_dedicated_deny on public.proveedores_retencion_automatica as restrictive for all to authenticated using (not (select kora_cartera_policy.cartera_principal_restringido())) with check (not (select kora_cartera_policy.cartera_principal_restringido()));'
  sql('drop table public.proveedores_retencion_automatica;'+supplier+overlay,'postgres',atomic=True)
  pre_delta=obj(catalog);save(scenario+'-before-annulment.json',pre_delta)
  sql('begin;'+migration+'commit;','postgres')
  after=obj(catalog);save(scenario+'-after.json',after)
  check(scenario+': Cartera catalogs unchanged by delta',pre_delta['cartera_coverage']==after['cartera_coverage'])
  # Empty rollback must restore all selected catalogs exactly before installation again.
  sql((OUT/'rollback-empty-only.sql').read_text(),'postgres',atomic=True)
  rolled=obj(catalog)
  def semantic(x):return {k:v for k,v in x.items() if k!='captured_at'}
  check(scenario+': exact empty rollback',semantic(rolled)==semantic(pre_delta))
  sql(migration,'postgres',atomic=True)
  auth="set role authenticated;set request.jwt.claim.sub='00000000-0000-4000-8000-000000000001';"
  operation="select public.anular_venta_administrativa('00000000-0000-4000-8000-000000000010','Producto ficticio devuelto en buen estado',true);"
  denied=sql("set role kora_cartera_session;set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';"+operation,ok=False)
  check(scenario+': dedicated session cannot annul',denied.returncode!=0 and 'permission denied' in denied.stderr)
  result=obj(auth+operation);check(scenario+': Gerencia annulment works with R6',result['ok'] and result['ajuste_caja']==-20000)
  retry=obj(auth+operation);check(scenario+': retry still same receipt',retry['ya_aplicado'] and retry['ajuste_id']==result['ajuste_id'])
  p=sql((OUT/'rollback-empty-only.sql').read_text(),role='postgres',ok=False,atomic=True)
  check(scenario+': guarded rollback preserves history',p.returncode!=0 and 'Hay historia' in p.stderr)
  cmd(['rm','-f','-v',name]);containers.remove(name)
 save('result.json',{'passed':True,'attempt':attempt,'checks':checks,'production_operations':0,'external_sends':0,'scope':'combined historical SQL and new delta in full R6 fictional model; not whole hosted API','source_sha256':{str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in [OUT/'cartera-cash-fixture.sql',OUT/'combined-preparation.sql',ROOT/'supabase/migrations/20261121165939_retail_anulacion_inicial_retenida_auditada.sql',ROOT/'supabase/migrations/20261124164506_proveedores_retencion_automatica.sql',ROOT/'supabase/migrations/20261204220053_ventas_anulacion_auditada_tras_arqueo.sql',ROOT/'releases/cartera-access-20261126/compatibility-session-role/candidate/scope-full.sql']}})
 print(json.dumps({'passed':True,'attempt':attempt,'checks':len(checks)}))
except Exception as e:save('failure.json',{'message':str(e),'checks':checks});print(json.dumps({'passed':False,'attempt':attempt,'error':str(e)}));raise SystemExit(1)
finally:
 for c in containers:cmd(['rm','-f','-v',c])
