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
    # Exercise the actual time rule, including the active guard in a simulated afternoon.
    guard=json.loads(sql("select to_json(pg_get_functiondef('kora_private.exigir_confirmacion_deuda_api()'::regprocedure))"))
    sql(guard.replace("clock_timestamp() at time zone 'America/Bogota'","timestamp '2026-12-11 12:00:00'")+';')
    status,error=request('/rpc/rol_actual',{},actor)
    sql(guard+';')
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
    sql((migrations/'20261207130000_proveedor_folios_documentales.sql').read_text(),'postgres')
    sql((directory.parent/'nova-cartera-permisos-20261205/native-dependencies.sql').read_text(),'postgres')
    # Extend only the disposable historical fixture for columns read by the panel.
    sql('''alter table public.liquidations add column if not exists estado text;
      alter table public.liquidation_operations add column if not exists tipo_establecimiento text,add column if not exists credito_id uuid,add column if not exists venta_id uuid;
      alter table public.creditos alter column id type uuid using md5(id::text)::uuid,add column if not exists venta_id uuid,add column if not exists contrato_ref text;
      alter table public.ventas alter column id type uuid using md5(id::text)::uuid,add column if not exists anulada boolean,add column if not exists cliente_id uuid;
    ''')
    sql('''alter table public.liquidation_operations add column if not exists imei text;
      alter table public.creditos add column if not exists financiera text;
      alter table public.ventas add column if not exists fecha date,add column if not exists created_at timestamptz,add column if not exists tienda_codigo text;
      alter table public.venta_items add column if not exists venta_id uuid,add column if not exists unidad_id int;
      alter table public.unidades add column if not exists imei text;''')
    sql('alter table public.ventas add column if not exists nota text; alter table public.nova_retail_case_events add column if not exists at timestamptz;')
    capture('before_nova_collection')
    sql((migrations/'20261211141500_nova_canales_cobranza.sql').read_text(),'postgres')
    capture('after_nova_collection')
    sql((migrations/'20261211170500_cartera_tareas_cobranza.sql').read_text(),'postgres')
    capture('after_tasks')
    sql("notify pgrst,'reload schema';")
    for _ in range(40):
        status,data=request('/rpc/cartera_consultar_canales_credito',{'p_financiera':'krediya','p_contrato':'sintetico'},actor)
        if status!=404:break
        time.sleep(.25)
    (Path(output)/'nova-reader-result.json').write_text(json.dumps({'status':status,'result':data},indent=2))
    check('ordinary Cartera operator reads collection channel status',status==200 and data=={'status':'needs_review','channels':[]})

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
    tasks='/rpc/cartera_mis_tareas'
    check('empty inbox',value(tasks,{},actor)['tareas']==[])
    sql(f"insert into kora_private.cartera_tareas_cobranza(responsable,cut_id,credit,dia) values ('{people[1]['id']}','{cut['id']}','agenda123',current_date),('{people[0]['id']}','{cut['id']}','ajena',current_date)")
    task=value(tasks,{},actor)['tareas']
    check('only assigned task',len(task)==1 and task[0]['credito']=='agenda123')
    foreign=sql("select id from kora_private.cartera_tareas_cobranza where credit='ajena'")
    change={'p_id':task[0]['id'],'p_revision':0,'p_nota':'Verificación ficticia','p_accion':'seguimiento'}
    check('other assignment denied',request(tasks,{**change,'p_id':foreign},actor)[0]==409)
    check('no direct task access',sql("select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','kora_cartera_session','kora_cartera_operator') and has_table_privilege(rolname,'kora_private.cartera_tareas_cobranza','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')")=='0')
    check('followup recorded',len(value(tasks,change,actor)['tareas'][0]['historial'])==1)
    check('retry rejected',request(tasks,change,actor)[0]==409)
    check('invalid date denied',request(tasks,{**change,'p_revision':1,'p_accion':'reprogramar','p_dia':'2000-01-01'},actor)[0]==400)
    planned=value(tasks,{**change,'p_revision':1,'p_accion':'reprogramar','p_dia':'2099-01-01'},actor)
    check('rescheduled',planned['tareas'][0]['dia']=='2099-01-01')
    done=value(tasks,{**change,'p_revision':2,'p_accion':'cerrar'},actor)
    check('closed and preserved',done['tareas'][0]['cerrada'] and len(done['tareas'][0]['historial'])==3)
    check('no false promises',sql("select count(*) from kora_private.cartera_krediya_events where credit='agenda123'")=='0')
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
    check('all historical sources frozen',sql('select count(*) from public.kora_nova_sources')==sql('select count(*) from kora_private.nova_collection_prelaunch_sources'))
    check('no historical channel consent inserted',sql('select count(*) from kora_private.nova_collection_evidence')=='0')
    check('supplier documents still denied',sql("select count(*) from pg_roles where rolname in ('kora_cartera_operator','kora_cartera_session') and has_table_privilege(rolname,'public.proveedor_folios_documentales','SELECT,UPDATE,INSERT,TRUNCATE,DELETE,REFERENCES,TRIGGER')")=='0')
    check('no direct ledger access',sql("select count(*) from pg_roles r cross join pg_class c where r.rolname in ('anon','authenticated','service_role','kora_cartera_operator','kora_cartera_session') and c.relnamespace='kora_private'::regnamespace and c.relname in ('nova_collection_evidence','nova_collection_prelaunch_sources','nova_delivery_contract') and has_table_privilege(r.oid,c.oid,'SELECT,UPDATE,INSERT,TRUNCATE,DELETE,REFERENCES,TRIGGER')")=='0')
    # Fresh synthetic receipts across lenders. No customer data or external dispatch.
    for idx,(lender,channels) in enumerate([('alo',['call']),('payjoy',['whatsapp']),('otra',['call','whatsapp']),('otra',[]),('krediya',['call','whatsapp']),('krediya',['call'])]):
        source,customer,otp,origin=[str(uuid.uuid4()) for _ in range(4)]
        contract=('agenda123' if idx==4 else 'nuevo123') if lender=='krediya' else '000'+str(idx)
        policy=json.dumps({'channels':channels,'version':'nova-cobranza-v1','hash':'6580feb2c006ce1d6700981113131e16e29434987c48c583a1e06556f782c9cc'})
        sql(f"""
        insert into public.clientes(id,cedula,celular) values('{customer}','123456','3000000000');
        insert into public.otp_codigos(id,cedula,celular,enlace_registro_id,verificado,envio_aceptado_at,created_at)
         values('{otp}','123456','3000000000','{origin}',true,now(),now());
        insert into public.kora_nova_sources(solicitud_id,cliente_id,otp_id,registration,consent)
         values('{source}','{customer}','{otp}',jsonb_build_object('p_cedula','123456','p_celular','3000000000','p_enlace_registro_id','{origin}'),jsonb_build_object('revoked',false,'granted',true));
        insert into public.nova_retail_cases(source_id,cliente_id,state,store_code) select '{source}','{customer}','authorized',tienda_codigo from public.perfiles where id='{people[1]['id']}';
        insert into public.credit_portfolio_obligations(id,cliente_id,plataforma,external_credit_id,cliente_documento_snapshot,status,outstanding_amount,ally_paid_at)
         values(gen_random_uuid(),'{customer}','{lender}','{contract}','123456','active',1000,now()+interval '1 minute');
        set role service_role;
        select kora_private.nova_collection_capture('{source}','{customer}','{otp}','{policy}'::jsonb);
        select public.nova_retail_confirm_delivery_contract('{source}','{people[1]["id"]}',1,'{lender}','{contract}');
        reset role;
        """)
        def lookup():
            return value('/rpc/cartera_consultar_canales_credito',{'p_financiera':lender,'p_contrato':contract},actor)
        if idx==4:
            check('different sale date pending',lookup()=={'status':'needs_review','channels':[]})
            today=datetime.now(ZoneInfo('America/Bogota')).date()
            current={**signed,'p_cohort':today.replace(day=1).isoformat(),'p_cutoff':today.isoformat(),'p_hash':'f'*64,
                     'p_request':str(uuid.uuid4()),'p_rows':[{**signed['p_rows'][0],'credit':'nuevo123','created':today.isoformat()}]}
            value('/rpc/cobra_krediya_independent_save',current,actor)
        result=lookup()
        expected='needs_review' if idx==4 else 'verified' if channels else 'no_current_authorization'
        check('loan permission '+lender+str(idx),result=={'status':expected,'channels':channels if expected=='verified' else []})
        sql(f"update public.credit_portfolio_obligations set cliente_documento_snapshot='987654' where cliente_id='{customer}'")
        check('inconsistent identity reveals no channels '+str(idx),lookup()['channels']==[])
        sql(f"update public.kora_nova_sources set revoked_at=now() where solicitud_id='{source}'")
        check('revoked evidence reveals no channels '+str(idx),lookup()['channels']==[])
    sql('''
      insert into public.liquidations(id,estado) values ('aaaaaaaa-1111-4111-8111-111111111111','aprobada');
      insert into public.liquidation_operations(id,liquidation_id,plataforma,reconocida,external_id,origen_codigo,monto_credito,tipo_establecimiento)
       values ('bbbbbbbb-1111-4111-8111-111111111111','aaaaaaaa-1111-4111-8111-111111111111','payjoy',true,'prueba','AAA',100,'propia');''')
    protected="select md5(concat_ws('|',"+','.join("(select jsonb_agg(to_jsonb(x) order by x.id)::text from public."+table+" x)" for table in ['liquidations','liquidation_operations','ventas','creditos','credit_portfolio_obligations','credit_repayments','credit_collection_events','clientes'])+"))"
    baseline=sql(protected)
    capture('before_liquidadas')
    sql((migrations/'20261214161500_cartera_liquidaciones.sql').read_text(),'postgres')
    capture('after_liquidadas')
    sql((migrations/'20261214181000_cartera_cruce_nova.sql').read_text(),'postgres')
    capture('after_cruce')
    sql((migrations/'20261214181500_cartera_payjoy_dispositivo.sql').read_text(),'postgres')
    capture('after_device')
    sql((migrations/'20261214194500_cartera_excepciones.sql').read_text(),'postgres')
    capture('after_exception')
    pathventas='/rpc/cartera_ventas_liquidadas'
    for _ in range(40):
        status,result=request(pathventas,{},actor)
        if status!=404:break
        time.sleep(.25)
    check('portfolio operator sees settled loan',status==200 and len(result['ventas'])==1)
    check('anonymous denied',request(pathventas,{})[0] in (401,403))
    item=result['ventas'][0]
    data={'p_id':item['id'],'p_financiera':'payjoy','p_contrato':'prueba','p_nota':'Seguimiento ficticio','p_solicitud':'bbbbbbbb-2222-4222-8222-222222222222','p_proxima':result['hoy']}
    for i in range(2):
        check('note idempotent '+str(i),len(value(pathventas,data,actor)['ventas'][0]['historial'])==1)
    check('financial and sales data unchanged',baseline==sql(protected))
    check('no direct notes access' ,sql("select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','kora_cartera_session','kora_cartera_operator') and has_table_privilege(rolname,'kora_private.cartera_notas_liquidacion','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')")=='0')
    source,customer,otp,origin,sale=[str(uuid.uuid4()) for _ in range(5)]
    policy=json.dumps({**json.loads(policy),'channels':['call']})
    sql(f"""
        insert into public.clientes(id,cedula,celular) values('{customer}','654321','3000000000');
        insert into public.otp_codigos(id,cedula,celular,enlace_registro_id,verificado,envio_aceptado_at,created_at)
         values('{otp}','654321','3000000000','{origin}',true,now(),now());
        insert into public.kora_nova_sources(solicitud_id,cliente_id,otp_id,registration,consent)
         values('{source}','{customer}','{otp}',jsonb_build_object('p_cedula','654321','p_celular','3000000000','p_enlace_registro_id','{origin}'),jsonb_build_object('revoked',false,'granted',true));
        insert into public.nova_retail_cases(source_id,cliente_id,state,store_code) select '{source}','{customer}','review',tienda_codigo from public.perfiles where id='{people[1]['id']}';

        set role service_role;
        select kora_private.nova_collection_capture('{source}','{customer}','{otp}','{policy}'::jsonb);
        reset role;
        insert into public.ventas(id,cliente_id,anulada,fecha,created_at,tienda_codigo)
          select '{sale}','{customer}',false,(now() at time zone 'America/Bogota')::date,clock_timestamp(),store_code from public.nova_retail_cases where source_id='{source}';
        insert into public.creditos(id,venta_id,financiera) values(gen_random_uuid(),'{sale}','payjoy');
        insert into public.unidades(id,imei) values(888,'111111111111111');
        insert into public.venta_items(venta_id,unidad_id) values('{sale}',888);
        update public.liquidation_operations set origen_codigo=(select store_code from public.nova_retail_cases where source_id='{source}'),
          operation_at=now(),imei='111111111111111',cliente_documento='654321' where external_id='prueba';
    """)
    def detail():
        return value(pathventas,{'p_id':item['id']},actor)['ventas'][0]['cruce']
    def exception():
        return value(pathventas,{},actor)['ventas'][0]['excepcion']
    check('no bypass no exception',exception() is None)
    sql(f"update public.ventas set nota='Cliente vendido sin validación previa (autorizado por el vendedor).' where id='{sale}'")
    check('no evidence remains uncertain',exception()=='verificar')
    sql(f"""insert into public.nova_retail_case_events(source_id,revision,action,payload,at)
      select '{source}',1,'automatic_validation',jsonb_build_object('decision',jsonb_build_object('state','review','canProcess',false)),created_at from public.ventas where id='{sale}'""")
    check('review exception detected',exception()=='revision')
    sql(f"""insert into public.nova_retail_case_events(source_id,revision,action,payload,at)
      select '{source}',2,'review_approve','{{}}'::jsonb,created_at+interval '1 hour' from public.ventas where id='{sale}'""")
    check('later approval not backdated',exception()=='revision')
    sql(f"update public.nova_retail_case_events set at=at-interval '1 hour' where source_id='{source}' and revision=2")
    check('prior approval excluded',exception() is None)
    sql(f"delete from public.nova_retail_case_events where source_id='{source}' and revision=2")
    before=sql(protected)
    check('call recorded without approving review',detail()=={'status':'recorded','channels':['call'],'revision_nova':True,'corte':None})
    check('reading twice has no side effects',detail()['channels']==['call'] and before==sql(protected))
    check('bulk has no channels',value(pathventas,{},actor)['ventas'][0]['cruce'] is None)
    check('no direct helper',sql("select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','kora_cartera_session','kora_cartera_operator') and has_function_privilege(rolname,'kora_private.cartera_cruce_nova(uuid)','execute')")=='0')
    sql("update public.unidades set imei='000000000000000' where id=888")
    check('wrong device pending',detail()['channels']==[] and exception() is None)
    sql("update public.unidades set imei='111111111111111' where id=888")
    sql(f"insert into public.creditos(id,venta_id,financiera) values(gen_random_uuid(),'{sale}','otra')")
    check('two loans pending',detail()['channels']==[])
    sql(f"delete from public.creditos where venta_id='{sale}' and financiera='otra'")
    sql(f"""
      insert into kora_private.payjoy_independent_cut(request_id,cutoff,file_sha256,payload_sha256,observations,row_count,recorded_by,source_name)
      select gen_random_uuid(),(now() at time zone 'America/Bogota')::date+j,repeat('1',64),repeat('2',64),
       jsonb_build_array(jsonb_build_object('device','prueba','finance_order','88888888','sale_date',(now() at time zone 'America/Bogota')::date,'reported_missing',12-j)),1,'{people[1]['id']}','prueba'
      from generate_series(0,1) j;
    """)
    check('latest cut never sums prior observations',detail()['corte']['faltantes']==11 and detail()['channels']==['call'])
    sql(f"""
        insert into kora_private.payjoy_independent_cut(request_id,cutoff,file_sha256,payload_sha256,observations,row_count,recorded_by,source_name)
        select gen_random_uuid(),(now() at time zone 'America/Bogota')::date+2,repeat('3',64),repeat('4',64),
        jsonb_build_array(jsonb_build_object('device','otro','finance_order','88888888','sale_date',(now() at time zone 'America/Bogota')::date,'reported_missing',1)),1,'{people[1]['id']}','otro';
    """)
    check('same order different device conflict',detail()['corte']=={'conflicto':True} and detail()['channels']==[])
    check('cuts never change repayments' ,before==sql(protected))
    for name in ['alo','krediya','otra']:
        sql(f"update public.creditos set financiera='{name}' where venta_id='{sale}';update public.liquidation_operations set plataforma='{name}' where external_id='prueba'")
        check('generic lender '+name,detail()['channels']==['call'])
    sql(f"""
        update public.nova_retail_cases set state='authorized' where source_id='{source}';
        insert into public.credit_portfolio_obligations(id,operation_id,cliente_id,plataforma,external_credit_id,cliente_documento_snapshot,status,outstanding_amount,ally_paid_at)
         values(gen_random_uuid(),'{item['id']}','{customer}','otra','prueba','654321','active',1000,now()+interval '1 minute');
        set role service_role;
        select public.nova_retail_confirm_delivery_contract('{source}','{people[1]["id"]}',1,'otra','prueba');
        reset role;
    """)
    check('verified delivery remains verified',detail()['status']=='verified' and detail()['channels']==['call'])
    sql("update public.liquidation_operations set origen_codigo='OTHER' where external_id='prueba'")
    check('delivery wrong store pending',detail()['channels']==[])
    sql(f"update public.liquidation_operations set origen_codigo=(select store_code from public.nova_retail_cases where source_id='{source}') where external_id='prueba'")
    sql(f"update public.kora_nova_sources set revoked_at=now() where solicitud_id='{source}'")
    check('revoked liquidation consent pending',detail()['channels']==[])
    sql("update public.credit_portfolio_operators set active=false where perfil_id='"+people[1]['id']+"';")
    for path,args in [('cobra_krediya_independent_save',k),('cartera_payjoy_guardar',p)]:
        status,_=request('/rpc/'+path,args,actor)
        check(path+' revoked operator denied',status in (401,403))
    status,_=request('/rpc/cartera_krediya_agenda_promesas',{'p_after':None,'p_limit':100},actor)
    denied,_=request('/rpc/cartera_consultar_canales_credito',{'p_financiera':'alo','p_contrato':'0123'},actor)
    check('revoked operator cannot read contact permissions',denied in (401,403))
    check('revoked operator cannot read agenda',status in (401,403))
    check('revoked operator detail denied',request(pathventas,{'p_id':item['id']},actor)[0] in (401,403))
    check('revoked portfolio operator denied',request(pathventas,{},actor)[0] in (401,403))
    check('revoked task operator denied',request(tasks,{},actor)[0] in (401,403))
    (OUT/'ordinary-http-result.json').write_text(json.dumps({'scenario':scenario,'checks':rt.checks,'production_writes':0,'exception_sha256':hashlib.sha256((migrations/'20261214194500_cartera_excepciones.sql').read_bytes()).hexdigest(),'device_sha256':hashlib.sha256((migrations/'20261214181500_cartera_payjoy_dispositivo.sql').read_bytes()).hexdigest(),'cruce_sha256':hashlib.sha256((migrations/'20261214181000_cartera_cruce_nova.sql').read_bytes()).hexdigest(),'liquidaciones_sha256':hashlib.sha256((migrations/'20261214161500_cartera_liquidaciones.sql').read_bytes()).hexdigest(),'tasks_sha256':hashlib.sha256((migrations/'20261211170500_cartera_tareas_cobranza.sql').read_bytes()).hexdigest(),'nova_sha256':hashlib.sha256((migrations/'20261211141500_nova_canales_cobranza.sql').read_bytes()).hexdigest(),'migration_sha256':hashlib.sha256((migrations/'20261204212000_cartera_gestion_ordinaria.sql').read_bytes()).hexdigest(),'prior_migration_sha256':original_hash},indent=2))
source=source.replace(anchor,"    exercise(sql,request,value,check,people,rt,counts,capture,OUT)\n"+anchor)
exec(compile(source,str(prior),'exec'),{'__file__':str(prior),'exercise':exercise})
