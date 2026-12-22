import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const original=readFileSync('supabase/migrations/20260923193010_addi_compensaciones_tras_conciliacion.sql','utf8');
const fn=original.slice(original.indexOf('create or replace function compensaciones_private.aplicar'),original.lastIndexOf('commit;'));
const migration=readFileSync('supabase/migrations/20261001150721_compensaciones_liquidaciones_conciliadas.sql','utf8');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
test('eCredit: preparar una vez sin saldo y aplicar una sola vez con autorización',async()=>{
 const db=await PGlite.create();try{
 await db.exec(`create schema auth;create schema compensaciones_private;
 create function auth.uid() returns uuid language sql as $$select '${id(1)}'::uuid$$;
 create table perfiles(id uuid primary key,activo boolean,rol text);
 insert into perfiles values('${id(1)}',true,'auditoria');
 create function tiene_capacidad_aliados(text) returns boolean language sql as $$select true$$;
 create table liquidations(id uuid primary key,estado text,frozen_at timestamptz,approved_at timestamptz,approved_by uuid);
 insert into liquidations values('${id(2)}','conciliada',now(),now(),'${id(3)}');
 create table retail_b2b_compensations(id uuid primary key,liquidation_id uuid,store_code text,platform text,imei text,compensation_value numeric,outsourcing_commission numeric default 0,cutoff_date date,addi_liquidacion_id uuid,reversed_at timestamptz,applied_at timestamptz,applied_by uuid,account_balance_before numeric,account_balance_after numeric);

 create table addi_liquidaciones(id uuid,cobro_expected_id uuid,estado text,neto_estimado numeric,pago_tienda numeric,utilidad_creditek numeric,consecutivo bigint);
 create table cobros_expected(id uuid,estado text,importe numeric);
 create table cobros_allocations(id uuid,deposit_id uuid,expected_id uuid,importe numeric,estado text);
 create table cobros_deposits(id uuid,estado text);
 create table cuenta_corriente(tienda_codigo text,tipo text,concepto text,monto numeric,referencia_tipo text,referencia_id text,usuario uuid);
 create table treasury_movements(unit text,direction text,type text,beneficiary text,concept text,amount numeric,movement_date date,liquidation_id uuid,compensation_id uuid,balance_before numeric,balance_after numeric,status text,requested_by uuid,idempotency_key text unique);
 create table audit_log(usuario text,accion text,tabla text,registro_id text,detalle jsonb);
 create table balance(value numeric);insert into balance values(0);
 create function tesoreria_aplicar_saldo(text,text,numeric,text) returns jsonb language plpgsql as $$declare b numeric;begin select value into b from public.balance;update public.balance set value=value+$3;return jsonb_build_object('before',b,'after',b+$3);end$$;
 `);
 await db.exec(fn);
 await db.exec(migration);
 await db.exec(`create schema ecredit_private;
 alter table perfiles add column nombre text;
 update perfiles set nombre='Admin',rol='gerencia';
 alter table retail_b2b_compensations add column operation_id uuid,add column initial_value numeric, add column commercial_value numeric,add column policy_percentage numeric,add column created_by uuid,alter column id set default gen_random_uuid(),add constraint retail_compensacion_origen_exclusivo check(true);
 create table ventas(id uuid primary key,consecutivo integer,tienda_codigo text,fecha date,total numeric,anulada boolean);
 create table ecredit_private.ecredit_liquidaciones(venta_id uuid primary key,pagamos numeric,utilidad numeric,confirmado_at timestamptz);
 create table creditos(venta_id uuid,financiera text,cuota_inicial numeric,valor_esperado_financiera numeric);
 create table venta_items(venta_id uuid,unidad_id uuid);
 create table unidades(id uuid,imei text);
 create table abonos(tienda_codigo text,fecha date,monto numeric);
 alter table cuenta_corriente add column nota text;
 create view v_cartera_retail_oficial as select 'TEST' tienda_codigo,0 saldo;
 insert into ventas values('${id(8)}',77,'TEST','2025-01-12',500,false);
 insert into creditos values('${id(8)}','ecredit',100,400);
 insert into ecredit_private.ecredit_liquidaciones values('${id(8)}',510,30,now());
 insert into venta_items values('${id(8)}','${id(9)}');
 insert into unidades values('${id(9)}','TESTIMEI');`);
 await db.exec(readFileSync('supabase/migrations/20261222165500_ecredit_compensacion_pendiente.sql','utf8'));
 const prep=`do $$
declare v record; actor uuid; pending uuid; saldo_actual numeric;
begin
 select id into strict actor from public.perfiles where activo and rol='gerencia' and nombre='Admin';
 select s.id,s.tienda_codigo,s.fecha,s.total,c.cuota_inicial,c.valor_esperado_financiera neto,
        u.imei,l.pagamos,l.utilidad into strict v
 from public.ventas s join public.creditos c on c.venta_id=s.id
 join ecredit_private.ecredit_liquidaciones l on l.venta_id=s.id
 join public.venta_items i on i.venta_id=s.id join public.unidades u on u.id=i.unidad_id
 where s.consecutivo=77 and s.tienda_codigo='TEST' and s.fecha='2025-01-12'
 and s.anulada=false and c.financiera='ecredit' and c.valor_esperado_financiera=400
 and s.total=500 and s.total-c.cuota_inicial=c.valor_esperado_financiera
 and l.pagamos=510 and l.utilidad=30 and l.confirmado_at is not null and u.imei is not null
 for update of s,c,l;
 perform pg_advisory_xact_lock(hashtextextended('compensation-store:'||v.tienda_codigo,0));
 if exists(select from public.retail_b2b_compensations where ecredit_venta_id=v.id) then return; end if;
 if exists(select from public.retail_b2b_compensations where imei=v.imei)
 or exists(select from public.cuenta_corriente where tienda_codigo=v.tienda_codigo and tipo='abono'
 and (referencia_id=v.id::text or monto=v.neto or position(v.imei in concat_ws(' ',concepto,nota))>0))
 or exists(select from public.abonos where tienda_codigo=v.tienda_codigo and fecha>=v.fecha and monto=v.neto)
 then raise exception 'Posible abono previo'; end if;
 select saldo into strict saldo_actual from public.v_cartera_retail_oficial where tienda_codigo=v.tienda_codigo;
 insert into public.retail_b2b_compensations(ecredit_venta_id,store_code,platform,cutoff_date,imei,commercial_value,
 initial_value,policy_percentage,compensation_value,outsourcing_commission,account_balance_before,account_balance_after,created_by)
 values(v.id,v.tienda_codigo,'ecredit',v.fecha,v.imei,v.total,v.cuota_inicial,1,v.neto,v.utilidad,saldo_actual,saldo_actual,actor)
 returning id into pending;
 insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
 values(actor,'ecredit_compensacion_preparada','retail_b2b_compensations',pending,
 jsonb_build_object('venta',v.id,'neto_autorizado',v.neto,'diferencia_por_aclarar',v.pagamos-v.total,
 'origen','Preparación asistida autorizada por Gerencia · TEST','aplicado',false));
end $$;`;
 const n=async q=>(await db.query(q)).rows[0].n;
 await db.exec("insert into abonos values('TEST','2025-01-12',400)");
 await assert.rejects(db.exec(prep),/previo/);
 await db.exec('truncate abonos');
 await db.exec(prep);await db.exec(prep);
 assert.equal(await n('select count(*)::int n from retail_b2b_compensations where applied_at is null and compensation_value=400'),1);
 assert.equal(await n('select count(*)::int n from cuenta_corriente'),0);
 assert.equal(await n('select count(*)::int n from treasury_movements'),0);
 const apply=()=>n('select compensaciones_private.aplicar(array(select id from retail_b2b_compensations)) n');
 await db.exec("update perfiles set rol='vendedor'");
 await assert.rejects(apply(),/autorizada/);
 await db.exec("update perfiles set rol='auditoria'; update ventas set anulada=true");
 await assert.rejects(apply(),/Revisar/);
 await db.exec("update ventas set anulada=false");
 assert.equal(await apply(),1);assert.equal(await apply(),0);
 assert.equal(await n("select count(*)::int n from cuenta_corriente where monto=400 and concepto like '%eCredit%'"),1);
 assert.equal(await n('select count(*)::int n from treasury_movements'),1);
 } finally{await db.close()}
});
