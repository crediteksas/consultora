"""Valida con identidades ficticias de GoTrue y solicitudes reales a PostgREST local."""
import sys
from pathlib import Path

directory = Path(__file__).resolve().parent
root = directory.parents[1]
releases = root / 'releases'
prior = releases / 'cartera-ranking-multifinanciera-local-20261127/krediya-dedicated-native-proof.py'
migrations = root / 'supabase/migrations'
output, scenario = sys.argv[1:]
assert scenario in ('upgrade','rebuild')
sys.argv = [str(prior), output, str(releases/'cobra-cobertura-historica-20261127/fixture/auth-baseline.sql'),
            str(migrations/'20261127020616_cobra_krediya_evolution_provision_review.sql'),
            str(migrations/'20261127025816_cartera_dedicated_session_access.sql'),scenario,
            str(migrations/'20261127195036_cartera_independiente_confirmacion_tienda.sql'),
            str(migrations/'20261127222343_cobra_costos_historicos.sql'),
            str(migrations/'20261127203343_cobra_corte_tienda_fuente.sql'),
            str(migrations/'20261130013455_cartera_krediya_operaciones_dedicadas.sql')]
anchor = "    result = {'scenario':scenario,"
source = prior.read_text()
assert source.count(anchor)==1
def exercise(sql,request,value,check,people,rt,counts,capture,OUT):
    import json,time,hashlib
    sql("update kora_private.cartera_contract set enabled=false where singleton;")
    if sql("select to_regprocedure('auth.jwt()') is null")=='t':
        sql("create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;")
    import subprocess
    catalog_env=capture.__globals__
    catalog_env['catalog']=subprocess.check_output(['node','-e',"process.stdout.write(require('./releases/cartera-ranking-multifinanciera-local-20261127/krediya-catalog-query.cjs').sql)"],cwd=root,text=True)
    before=sql(counts)
    capture('before_ordinary')
    migration=(migrations/'20261203163000_cartera_cortes_ordinarios.sql').read_text()
    original_hash=hashlib.sha256(migration.encode()).hexdigest()
    def replace_pin(text,pin,query):
        assert text.count(pin)==1
        result=sql(query,'postgres')
        assert len(result)==len(pin)
        return text.replace(pin,result)
    for pin,query in [
        ('376660330a59ae15b7bfe43e175ecf73e1d7492859a59dd6414955b9e445e4f8','select fingerprint from kora_private.cartera_contract where singleton'),
        ('0d55c7f962241256cc38005fcd515112d3cfa4d26200d2851e0b7b997f2264db','select kora_private.cartera_catalog_fingerprint()'),
        ('83af5b44598970830fab283ed13c5b39',"select md5(pg_get_functiondef('kora_private.cartera_assert_ready()'::regprocedure))")]:
        migration=replace_pin(migration,pin,query)
    sql(migration,'postgres')
    sql("notify pgrst,'reload schema';")
    capture('after_ordinary')
    actor=rt.signin(people[1]['email'],people[1]['password'])
    for _ in range(40):
        status,data=request('/rpc/cartera_payjoy_leer',{'p_cutoff':'2025-12-01'},actor)
        if status!=404:break
        time.sleep(.25)
    check('ordinary actor may read new PayJoy cut without store confirmation',status==200)
    legacy=value('/rpc/cobra_krediya_independent_read',{'p_dataset':'legacy_cuts'},actor)
    check('ordinary operator may list historical cuts',isinstance(legacy,list))
    p={'p_request':'045682b8-cce1-4614-975c-37540a1ea4ea','p_hash':'b'*64,'p_cutoff':'2025-12-01','p_source_name':'ficticio.xlsx',
       'p_rows':[{'device':'sintetico','financeOrder':'orden_a','store':'Aliado ficticio','saleDate':'2025-10-01','dueDates':['2025-10-15','2025-10-29','2025-11-12','2025-11-26'],'installmentPesos':80000,'reportedScheduled':4,'reportedMissing':None,'sourceRow':2}]}
    k={'p_request':'ee8a2067-a1e7-4bdc-b690-f6d3684db372','p_hash':'c'*64,'p_cohort':'2025-09-01','p_cutoff':'2025-11-27','p_source_name':'ficticio.xlsx',
       'p_rows':[{'credit':'sintetico','store':'Aliado ficticio','created':'2025-09-01','customer':'Persona ficticia','document':'123456','financed_cents':30000000,'fee_cents':5000000,'total':12,'cycled':2,'paid':1,'overdue':1,'status':'cancelled_approved'}]}
    for path,args in [('cobra_krediya_independent_save',k),('cartera_payjoy_guardar',p)]:
        a=value('/rpc/'+path,args,actor)
        b=value('/rpc/'+path,args,actor)
        check(path+' idempotent through PostgREST',a['id']==b['id'] and b['duplicate'])
        if path.startswith('cobra'):
            page=value('/rpc/cobra_krediya_independent_read',{'p_dataset':'krediya_cut','p_id':a['id']},actor)
            check('cancelled excluded from active overdue',page['observations'][0]['active_overdue']==0)
    page=value('/rpc/cartera_payjoy_leer',{'p_cutoff':p['p_cutoff']},actor)
    check('PayJoy unknown preserved',page['observations'][0]['reported_missing'] is None)
    status,error=request('/rpc/rol_actual',{},actor)
    check('store confirmation remains effective',status==403 and error.get('hint')=='KORA_CONFIRMACION_DEUDA_PENDIENTE')
    check('financial table counts preserved',sql(counts)==before)
    # Bring the historical fixture up to the schema required by the two published supplier migrations.
    # These are isolated dependency columns, not copied invoices or credentials.
    sql('''alter table public.facturas_proveedor alter column id type uuid using md5(id::text)::uuid, add primary key(id);
      alter table public.proveedores alter column id type uuid using md5(id::text)::uuid, add primary key(id);
      alter table public.facturas_proveedor add column if not exists total numeric, add column if not exists origen_registro text,
      add column if not exists proveedor_id uuid, add column if not exists numero text;
      alter table public.proveedores add column if not exists nit text;
      alter table storage.objects add column if not exists owner_id text, add column if not exists bucket_id text, add column if not exists name text;
      ''')
    if sql("select to_regprocedure('public.es_central()') is null")=='t':
        src=(migrations/'20260910150614_auditoria_controles_roles_ventas_pagos.sql').read_text(); start=src.index('create or replace function public.es_central()');sql(src[start:src.index('$$;',src.index(' as $$',start)+6)+3],'postgres')
    # Match the existing production function ACL in this synthetic database.
    sql('revoke all on function public.es_central() from public,anon; grant execute on function public.es_central() to authenticated,service_role;', 'postgres')
    for filename in ['20261203213857_factura_proveedor_evidencia.sql','20261204012359_facturas_recibidas_documentales.sql']:
        sql((migrations/filename).read_text(),'postgres')
    capture('before_management')
    sql((migrations/'20261204212000_cartera_gestion_ordinaria.sql').read_text(),'postgres')
    sql("notify pgrst,'reload schema';")
    capture('after_management')
    args={'p_after':None,'p_limit':100}
    for _ in range(40):
        status,data=request('/rpc/cartera_krediya_agenda_promesas',args,actor)
        if status!=404:break
        time.sleep(.25)
    check('existing ordinary management identity may open agenda',status==200 and isinstance(data.get('items'),list))
    import uuid
    from datetime import datetime
    from zoneinfo import ZoneInfo
    signed={**k,'p_request':str(uuid.uuid4()),'p_hash':'d'*64,'p_cutoff':'2025-12-02','p_rows':[{**k['p_rows'][0],'credit':'agenda123','status':'signed_approved'}]}
    cut=value('/rpc/cobra_krediya_independent_save',signed,actor)
    args={'p_cut_id':cut['id'],'p_credit':'agenda123','p_request':str(uuid.uuid4()),'p_type':'promise','p_channel':'call','p_note':'Prueba ficticia','p_promise_date':datetime.now(ZoneInfo('America/Bogota')).date().isoformat(),'p_promise_amount':12000}
    save='/rpc/cobra_krediya_independent_event_save'
    first=value(save,args,actor)
    retry=value(save,args,actor)
    check('promise persisted exactly once without payment',first['id']==retry['id'] and retry['duplicate'] and not first['payment_created'])
    agenda=value('/rpc/cartera_krediya_agenda_promesas',{'p_after':None,'p_limit':10},actor)
    check('today contains the expected promise',any(x['credit']=='agenda123' and x['active'] for x in agenda['items']))
    note={**args,'p_request':str(uuid.uuid4()),'p_type':'note','p_promise_date':None,'p_promise_amount':None}
    for kind in ['note','holder_unreachable','ref1_unreachable','ref2_unreachable','contacted','promise_kept']:
        value(save,{**note,'p_request':str(uuid.uuid4()),'p_type':kind,'p_channel':'internal' if kind.startswith('ref') else 'call'},actor)
    history=value('/rpc/cobra_krediya_independent_event_history',{'p_credit':'agenda123','p_cut_id':cut['id'],'p_after':None,'p_limit':100},actor)
    check('all contact dispositions and notes persisted',len(history['items'])==7)
    status,_=request(save,{**note,'p_request':str(uuid.uuid4()),'p_type':'ref1_unreachable','p_channel':'call'},actor)
    check('references cannot be logged as collection calls',status>=400)
    check('resolved promise removed from agenda',not value('/rpc/cartera_krediya_agenda_promesas',{'p_after':None,'p_limit':10},actor)['items'])
    payment={'p_cut_id':cut['id'],'p_credit':'agenda123','p_reference':'Ref-caja-1','p_amount':12000,'p_date':'2025-12-01'}
    route='/rpc/cartera_krediya_verificar_pago'
    receipt=value(route,payment,actor)
    again=value(route,{**payment,'p_reference':'REF-CAJA-1'},actor)
    check('payment verification idempotent without posting money',not receipt['payment_created'] and again['duplicate'] and again['id']==receipt['id'])
    status,_=request(route,{**payment,'p_amount':12001},actor)
    check('conflicting payment reference rejected',status>=400)
    check('financial counts unchanged after managing',sql(counts)==before)
    sql("update public.credit_portfolio_operators set active=false where perfil_id='"+people[1]['id']+"';")
    for path,args in [('cobra_krediya_independent_save',k),('cartera_payjoy_guardar',p)]:
        status,_=request('/rpc/'+path,args,actor)
        check(path+' revoked operator denied',status in (401,403))
    status,_=request('/rpc/cartera_krediya_agenda_promesas',{'p_after':None,'p_limit':100},actor)
    check('revoked operator cannot read agenda',status in (401,403))
    (OUT/'ordinary-http-result.json').write_text(json.dumps({'scenario':scenario,'checks':rt.checks,'production_writes':0,'migration_sha256':hashlib.sha256((migrations/'20261204212000_cartera_gestion_ordinaria.sql').read_bytes()).hexdigest(),'prior_migration_sha256':original_hash},indent=2))
source=source.replace(anchor,"    exercise(sql,request,value,check,people,rt,counts,capture,OUT)\n"+anchor)
exec(compile(source,str(prior),'exec'),{'__file__':str(prior),'exercise':exercise})
