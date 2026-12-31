"""Run two isolated PG17 catalogs from the retained-initial and supplier fixtures plus Brilla and initial refunds."""
import json
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path

root = Path(__file__).resolve().parents[3]
previous = root / "releases/ventas-anulacion-cierre-20261204"
out = Path(sys.argv[1])
out.mkdir(exist_ok=True,parents=True)
docker = ["docker","--context","colima-supabase-compat-20261030"]
def run(*args, source=None):
    result = subprocess.run(docker + list(args),input=source,text=True,capture_output=True,timeout=100)
    if result.returncode:
        raise RuntimeError(result.stderr[-2000:])
    return result.stdout

for scenario in ["upgrade","rebuild"]:
    name = "kora-datafono-fiction-"+uuid.uuid4().hex[:12]
    run("run","-d","--pull=never","--network","none","--name",name,"--memory","768m",
        "-e","POSTGRES_USER=bootstrap","-e","POSTGRES_HOST_AUTH_METHOD=trust","postgres:17.6")
    try:
        def sql(source,role="bootstrap"):
            return run("exec","-i",name,"psql","-X","-qAt","-U",role,"-d","postgres","-v","ON_ERROR_STOP=1",source=source)
        for attempt in range(80):
            try:
                run("exec",name,"pg_isready","-h","127.0.0.1","-U","bootstrap")
                break
            except RuntimeError:
                time.sleep(.35)
        sql("create role postgres login createrole bypassrls;grant create on database postgres to postgres;")
        sql((previous/"cartera-cash-fixture.sql").read_text())
        sql((previous/"combined-preparation.sql").read_text())
        sql("""grant usage on schema auth to postgres;
            do $$declare s text; o record;begin
            foreach s in array array['public','kora_private','storage','realtime','cobros_private','ecredit_private','fixture_aux'] loop
              execute format('alter schema %I owner to postgres',s);
              for o in select relkind,oid::regclass as id from pg_class where relnamespace=s::regnamespace and relkind in ('r','p','v','S') order by relkind='S' loop
                execute format('alter %s %s owner to postgres',case o.relkind when 'S' then 'sequence' when 'v' then 'view' else 'table' end,o.id);
              end loop;
              for o in select oid::regprocedure as id from pg_proc where pronamespace=s::regnamespace and prokind='f' loop
                execute format('alter function %s owner to postgres',o.id);
              end loop;
            end loop; end$$;""")
        sql("revoke execute on all functions in schema kora_private from public;revoke execute on function public.es_central(),public.caja_exigir_apertura(text,date,boolean),public.caja_pendiente_interno(text) from public;", "postgres")
        sql((root/"releases/cartera-access-20261126/compatibility-session-role/candidate/scope-full.sql").read_text(),"postgres")
        if scenario=="rebuild":
            sql("alter default privileges for role postgres revoke execute on functions from public;alter default privileges for role postgres in schema public revoke all on tables from anon,authenticated,service_role;")
        def catalog():
            c=json.loads(sql((root/"scripts/supabase-compat/catalog-query.sql").read_text()))
            c.pop("captured_at",None)
            return c
        fixtures = root/"tests/fixtures/supabase-compat/brilla-ventas"
        for file in ["preparacion.sql","registro.sql","caja.sql"]:
            sql((fixtures/file).read_text(),"postgres")
        sql("alter table public.clientes add column if not exists autorizacion_datos boolean;", "postgres")
        sql("""alter table public.nova_retail_cases add source_id uuid, add cliente_id uuid, add store_code text, add updated_at timestamptz;
        alter table public.referencias add cliente_id uuid, add nombre text, add telefono text;
        create function public.nova_retail_consent_current(uuid) returns boolean language sql as 'select false';
        revoke all on function public.nova_retail_consent_current(uuid) from public,anon,authenticated;""","postgres")
        sql("""create schema compensaciones_private;
        alter table public.retail_b2b_compensations add column addi_liquidacion_id uuid,add column commercial_value numeric,add constraint retail_compensacion_origen_exclusivo check (addi_liquidacion_id is null or liquidation_id is null);
        alter table ecredit_private.ecredit_liquidaciones add unique(venta_id);""","postgres")
        original=(root/'supabase/migrations/20260923193010_addi_compensaciones_tras_conciliacion.sql').read_text()
        sql(original[original.index('create or replace function compensaciones_private.aplicar'):original.rindex('commit;')],"postgres")
        sql("revoke all on function compensaciones_private.aplicar(uuid[]) from public,anon,authenticated;","postgres")
        sql((root/'supabase/migrations/20261001150721_compensaciones_liquidaciones_conciliadas.sql').read_text(),"postgres")
        sql("""set check_function_bodies=off;
        create table public.ingresos_plataformas_extractos(id uuid primary key,mes date,abonos jsonb);
        alter table public.ingresos_plataformas_extractos enable row level security;
        create policy cartera_dedicated_deny on public.ingresos_plataformas_extractos as restrictive for all to authenticated
        using (not (select kora_cartera_policy.cartera_principal_restringido())) with check (not (select kora_cartera_policy.cartera_principal_restringido()));
        """+(root/'scripts/supabase-compat/datafono/previas.sql').read_text()+"""
        revoke all on function cobros_private.sincronizar_venta_addi() from public,anon,authenticated,service_role;
        ""","postgres")
        sql("drop schema ecredit_private cascade","postgres")
        before=catalog()
        sql("set check_function_bodies=off;"+(root/'supabase/migrations/20261113011603_ecredit_liquidacion_venta.sql').read_text(),"postgres")
        def migration(suffix):
            files=list((root/"supabase/migrations").glob("*_"+suffix+".sql"))
            assert len(files)==1
            return files[0].read_text()
        sql(migration("retail_anulacion_inicial_retenida_auditada"),"postgres")
        sql("begin;drop table public.proveedores_retencion_automatica;"+migration("proveedores_retencion_automatica")+
            "create policy cartera_dedicated_deny on public.proveedores_retencion_automatica as restrictive for all to authenticated using (not (select kora_cartera_policy.cartera_principal_restringido())) with check (not (select kora_cartera_policy.cartera_principal_restringido()));commit;","postgres")
        sql(migration("ventas_anulacion_auditada_tras_arqueo"),"postgres")
        old=catalog()
        for suffix in ["retefuente_compras_minimo_uvt","iva_factura_compra","documento_proveedor_recepcion_b2b"]:
            sql(migration(suffix),"postgres")
        sql(migration("brilla_ventas"),"postgres")
        sql(migration("ecredit_compensacion_pendiente"),"postgres")
        sql(migration("brilla_pendiente"),"postgres")
        pre_refund=catalog()
        sql(migration("anulacion_credito_devolucion_inicial"),"postgres")
        sql(migration("brilla_extemporanea"),"postgres")
        sql("""alter table public.creditos drop constraint if exists creditos_medio_pago_complementario_check;
          alter table public.creditos add constraint creditos_medio_pago_complementario_check check(medio_pago_complementario in ('efectivo','transferencia','tarjeta','otro'));""","postgres")
        sql("set check_function_bodies=off;"+migration("datafono_creditek"),"postgres")
        after=catalog()
        for role in ['anon','authenticated','kora_cartera_session']:
            assert sql(f"select has_table_privilege('{role}','kora_private.datafono_aplicaciones','select,insert,update,delete')").strip()=='f'
            assert sql(f"select has_table_privilege('{role}','public.datafono_conciliaciones','update,delete')").strip()=='f'
        assert sql("select has_column_privilege('authenticated','public.datafono_conciliaciones','actor','insert')").strip()=='f'
        assert sql("select has_column_privilege('authenticated','public.datafono_conciliaciones','neto','insert')").strip()=='t'
        from copy import deepcopy
        coverage=deepcopy(after["cartera_coverage"])
        extra=[r for r in coverage["tables"] if r["name"]=="datafono_conciliaciones"]
        assert len(extra)==1 and extra[0]["rls"] and not extra[0]["session_privileged"] and extra[0]["policy"]["permissive"]==False
        coverage["tables"].remove(extra[0])
        for role in ["anon","authenticated","service_role","kora_cartera_session"]:
            assert sql("select has_function_privilege('"+role+"','public.autorizar_brilla_extemporanea(uuid,text,date)','execute')").strip()==("t" if role=="authenticated" else "f")
        # Sólo datos ficticios tras capturar el catálogo. Completar defaults de la maqueta.
        sql("""create view public.tiendas_operativas as select codigo from public.origenes where activo and tipo='propia';
        grant select on public.tiendas_operativas to postgres;
        alter table public.venta_items alter column id set default gen_random_uuid();
        alter table public.creditos alter column id set default gen_random_uuid();
        create or replace function public.nova_retail_consent_current(uuid) returns boolean language sql as 'select true';
        insert into public.productos values(md5('phone')::uuid,'serializado','Ficticio');
        insert into public.unidades values(md5('unit')::uuid,'123456789012345','disponible',md5('phone')::uuid,'FICTICIA',350000,350000);
        insert into public.nova_retail_cases(source_id,cliente_id,store_code,updated_at) values(gen_random_uuid(),md5('cli')::uuid,'FICTICIA',now());
        insert into public.referencias(cliente_id,nombre,telefono) values(md5('cli')::uuid,'Referencia','000');
        set request.jwt.claim.sub='00000000-0000-4000-8000-000000000003';
        insert into storage.objects(bucket_id,name,metadata,owner_id) values('brilla-vouchers',auth.uid()||'/'||md5('req')::uuid||'/'||repeat('a',64)||'.pdf','{"size":500}',auth.uid()::text);
        with datos as (select jsonb_build_array(jsonb_build_object('cantidad',1,'precio_venta',595000,'producto_id',md5('phone')::uuid,'unidad_id',md5('unit')::uuid)) items)
        insert into public.ventas_autorizaciones(id,credito,estado,creado_por,tienda_codigo,cliente_id,tipo,items,total,detalle,consecutivo_venta)
        select md5('req')::uuid,jsonb_build_object('financiera','brilla','voucher','TEST-1','fecha_entrega',current_date-4,'vigencia',current_date-4,'cuota_inicial',0,'valor_esperado',595000,'plazo_meses',12,'soporte_brilla',auth.uid()||'/'||md5('req')::uuid||'/'||repeat('a',64)||'.pdf'),
        'pendiente',auth.uid(),'FICTICIA',md5('cli')::uuid,'credito',items,595000,kora_private.inspeccionar_venta_excepcional('FICTICIA',items)->'detalle',123 from datos;""")
        def actor(n):
            return "set role authenticated;set request.jwt.claim.sub='00000000-0000-4000-8000-00000000000"+str(n)+"';"
        approve="select public.autorizar_brilla_extemporanea(md5('req')::uuid,'Entrega tardía',(now() at time zone 'America/Bogota')::date)->>'estado';"
        cuts="select md5(string_agg(c::text,',' order by fecha)) from public.caja_cortes c"
        initial=sql(cuts)
        for n in [2,3,4]:
            try: sql(actor(n)+approve)
            except RuntimeError as e: assert 'Solo Gerencia' in str(e),e
            else: raise AssertionError('Rol no autorizado')
        for bad in [approve.replace('Entrega tardía',''),approve.replace('::date)','::date-1)'),"select public.resolver_autorizacion_venta(md5('req')::uuid,true,null);"]:
            try: sql(actor(1)+bad)
            except RuntimeError: pass
            else: raise AssertionError('Faltó control de fecha o motivo')
        assert sql("select count(*) from public.ventas where id=md5('req')::uuid").strip()=='0'
        import concurrent.futures
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            results=list(pool.map(sql,[actor(1)+"begin;"+approve+"select pg_sleep(.35);commit;",actor(1)+approve]))
        assert all(x.strip()=='aprobada' for x in results),results
        assert sql(cuts)==initial
        assert sql("""select count(*) from public.ventas v join brilla_priv.operaciones o on o.venta=v.id join public.ventas_autorizaciones a on a.id=o.solicitud
        where v.id=md5('req')::uuid and v.consecutivo=123 and v.total=595000 and o.entrega=current_date-4 and v.fecha=(now() at time zone 'America/Bogota')::date
        and a.motivo like '%Entrega tardía%' and a.resuelto_por='00000000-0000-4000-8000-000000000001'""").strip()=='1'
        for table,col in [('creditos','venta_id'),('venta_items','venta_id'),('movimientos','referencia_id')]:
            assert sql(f"select count(*) from public.{table} where {col}::text=md5('req')::uuid::text").strip()=='1'
        assert pre_refund["cartera_coverage"]==coverage
        for role in ["anon","authenticated","service_role","kora_cartera_session"]:
            assert sql("select has_table_privilege('"+role+"','kora_private.anulaciones_inicial','select,insert,update,delete')").strip()=="f"
            assert sql("select has_function_privilege('"+role+"','public.anular_credito_con_devolucion(uuid,uuid,numeric,numeric,text,boolean,uuid)','execute')").strip()==("t" if role=="authenticated" else "f")

        for role in ["anon","authenticated","kora_cartera_session"]:
            assert sql("select has_table_privilege('"+role+"','brilla_priv.excepciones','select,insert,update,delete')").strip()=="f"
            assert sql("select has_function_privilege('"+role+"','public.brilla_tareas_registro()','execute')").strip()==("t" if role=="authenticated" else "f")
        for role in ["anon","authenticated","kora_cartera_session"]:
            assert sql("select has_schema_privilege('"+role+"','brilla_priv','USAGE'),has_table_privilege('"+role+"','brilla_priv.operaciones','SELECT')").strip()=="f|f"
        assert sql("select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname in ('brilla_adjuntar','brilla_revisar')").strip()=='2'
        assert old["cartera_coverage"]==coverage
        for signature in ["registrar_remision_proveedor_definitiva(uuid,text,date,jsonb,text,text,uuid)",
                          "recibir_orden_b2b_documento(uuid,text,date,text,date,text,text,jsonb,text,uuid,text,numeric)",
                          "registrar_compra_proveedor_con_iva(uuid,text,date,text,date,text,jsonb,text,text,uuid,jsonb,numeric)"]:
            rights=sql("select has_function_privilege('anon','public."+signature+"','execute'),has_function_privilege('kora_cartera_session','public."+signature+"','execute'),has_function_privilege('authenticated','public."+signature+"','execute')")
            assert rights.strip()=="f|f|t", rights
        for key,value in [("before",before),("after",after)]:
            (out/(scenario+"-"+key+".json")).write_text(json.dumps(value))
        print(scenario+" OK",flush=True)
    finally:
        run("rm","-f","-v",name)
