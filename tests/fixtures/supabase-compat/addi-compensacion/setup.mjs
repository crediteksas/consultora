import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

// Pruebas con tablas y usuarios ficticios. Se instalan las funciones anteriores
// reales y luego la migración nueva; nunca se conecta a KORA productivo.
const previous = readFileSync('supabase/migrations/20260923193010_addi_compensaciones_tras_conciliacion.sql', 'utf8');
const acceptanceMigration = readFileSync('supabase/migrations/20260912232713_compensaciones_revision_gestion_aceptacion_tienda.sql', 'utf8');
const oldAuthorization = readFileSync('supabase/migrations/20260924043449_addi_autorizacion_pago_antes_compensacion.sql', 'utf8');
const migration = readFileSync('supabase/migrations/20261211171709_addi_compensaciones_sin_autorizacion_individual.sql', 'utf8');
const preparation = previous.slice(previous.indexOf('create function cobros_private.addi_preparar_compensacion'), previous.indexOf('-- Una anulación bancaria'));
const bankReversal = previous.slice(previous.indexOf('create function cobros_private.addi_proteger_aplicacion'), previous.indexOf('-- Gestión usa la misma cola'));
const applyFunction = previous.slice(previous.indexOf('create or replace function compensaciones_private.aplicar'), previous.lastIndexOf('commit;'));
const acceptFunction = acceptanceMigration.slice(acceptanceMigration.indexOf('CREATE FUNCTION compensaciones_private.aceptar'), acceptanceMigration.indexOf('CREATE FUNCTION compensaciones_private.recibidas'));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actors = { manager: id(1), reviewer: id(2), auditor: id(3), store: id(4), inactive: id(5), anonymous: id(6), otherStore: id(7) };

async function fixture() {
  const db = await PGlite.create();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema cobros_private; create schema compensaciones_private;
    revoke all on schema cobros_private,compensaciones_private from public,anon;
    grant usage on schema auth,cobros_private,compensaciones_private to authenticated;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table public.perfiles(id uuid primary key, nombre text, rol text, activo boolean, tienda_codigo text, revisor boolean);
    insert into public.perfiles values
      ('${actors.manager}','Gerencia','gerencia',true,null,true),
      ('${actors.reviewer}','Gestión','auditoria',true,null,true),
      ('${actors.auditor}','Auditor sin permiso','auditoria',true,null,false),
      ('${actors.store}','Tienda','admin_tienda',true,'CK-01',false),
      ('${actors.inactive}','Inactivo','auditoria',false,null,true),
      ('${actors.otherStore}','Otra tienda','admin_tienda',true,'CK-99',false);
    create function public.es_autorizador_pagos() returns boolean language sql stable as
      $$ select exists(select 1 from public.perfiles where id=auth.uid() and rol='gerencia' and activo) $$;
    create function cobros_private.autorizado(escritura boolean) returns boolean language sql stable as
      $$ select exists(select 1 from public.perfiles where id=auth.uid() and activo and (rol='gerencia' or (not escritura and rol='auditoria'))) $$;
    create function public.tiene_capacidad_aliados(text) returns boolean language sql stable as
      $$ select coalesce((select revisor and activo from public.perfiles where id=auth.uid()),false) $$;
    create table public.origenes(codigo text primary key,nombre text,tipo text,activo boolean);
    insert into public.origenes values ('CK-01','Tienda uno','propia',true),('CK-02','Aliado','aliada',true),('CK-03','Cerrada','propia',false);
    create table public.ventas(id uuid primary key,anulada boolean default false);
    create table public.cobros_expected(id uuid primary key,estado text,importe numeric,plataforma text,venta_id uuid,fuente_tipo text);
    create table public.cobros_deposits(id uuid primary key,estado text,plataforma text);
    create table public.cobros_allocations(id uuid primary key default gen_random_uuid(),expected_id uuid,deposit_id uuid,estado text,importe numeric);
    create table public.addi_liquidaciones(id uuid primary key,venta_id uuid,consecutivo integer,tienda_codigo text,
      estado text,pago_tienda numeric,neto_estimado numeric,credito_bruto numeric,tarifa_addi numeric,iva_tarifa numeric,
      utilidad_creditek numeric,inicial_tienda numeric,fecha_venta date,fecha_esperada date,cobro_expected_id uuid,
      aprobada_por uuid,aprobada_at timestamptz,updated_at timestamptz default now());
    create function public.test_cortes(uuid[]) returns jsonb language sql security definer as $$
      select coalesce(jsonb_object_agg(a.id::text,jsonb_build_object(
        'updated_at',a.updated_at,'pago_tienda',a.pago_tienda,'neto_estimado',a.neto_estimado,
        'cobro_expected_id',a.cobro_expected_id,'credito_bruto',a.credito_bruto,
        'inicial_tienda',a.inicial_tienda,'utilidad_creditek',a.utilidad_creditek,
        'tienda_codigo',a.tienda_codigo)),'{}'::jsonb) from public.addi_liquidaciones a where a.id=any($1)
    $$;
    create table public.liquidations(id uuid primary key,estado text,frozen_at timestamptz,approved_at timestamptz,approved_by uuid);
    create table public.retail_b2b_compensations(id uuid primary key default gen_random_uuid(),
      liquidation_id uuid,operation_id uuid,addi_liquidacion_id uuid,store_code text,platform text,cutoff_date date,imei text,
      commercial_value numeric,initial_value numeric,policy_percentage numeric,compensation_value numeric,outsourcing_commission numeric,
      account_balance_before numeric,account_balance_after numeric,created_by uuid,created_at timestamptz default now(),
      applied_at timestamptz,applied_by uuid,accepted_at timestamptz,accepted_by uuid,legacy_applied boolean default false,reversed_at timestamptz);
    create unique index active_addi_comp on public.retail_b2b_compensations(addi_liquidacion_id)
      where addi_liquidacion_id is not null and reversed_at is null;
    create table public.cuenta_corriente(id bigint generated always as identity,tienda_codigo text,tipo text,concepto text,
      monto numeric,referencia_tipo text,referencia_id text,usuario uuid,created_at timestamptz default now());
    create table public.treasury_movements(id bigint generated always as identity,unit text,direction text,type text,beneficiary text,
      concept text,amount numeric,movement_date date,liquidation_id uuid,compensation_id uuid,balance_before numeric,
      balance_after numeric,status text,requested_by uuid,idempotency_key text unique);
    create table public.audit_log(id bigint generated always as identity,usuario text,accion text,tabla text,registro_id text,detalle jsonb);
    create table public.test_treasury(unit text primary key,balance numeric);
    insert into public.test_treasury values ('b2b',10000),('tercerizacion',20000);
    create function public.tesoreria_aplicar_saldo(u text,d text,a numeric,k text) returns jsonb
      language plpgsql as $$ declare before_value numeric; begin
        select balance into before_value from public.test_treasury where unit=u for update;
        update public.test_treasury set balance=balance+case when d='credit' then a else -a end where unit=u;
        return jsonb_build_object('before',before_value,'after',(select balance from public.test_treasury where unit=u));
      end $$;
    insert into public.cuenta_corriente(tienda_codigo,tipo,concepto,monto,referencia_tipo,referencia_id,usuario)
      values('CK-01','cargo','Saldo anterior ficticio',700000,'fixture','inicial','${actors.manager}');
  `);
  await db.exec(preparation);
  await db.exec(bankReversal);
  await db.exec(applyFunction);
  await db.exec(acceptFunction);
  await db.exec(`
    create function public.aplicar_compensaciones_gestion(p_ids uuid[]) returns integer language sql
      as $$select compensaciones_private.aplicar(p_ids)$$;
    create function public.aceptar_compensacion_tienda(p_id uuid) returns boolean language sql
      as $$select compensaciones_private.aceptar(p_id)$$;
  `);
  await db.exec(oldAuthorization);
  const user = actor => db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor || '']);
  async function seed(n, {store='CK-01', state='aprobada', cancelled=false, expectedState='activo', received=500000, depositState='activo'} = {}) {
    await db.query('insert into public.ventas(id,anulada) values($1,$2)', [id(1000+n), cancelled]);
    await db.query("insert into public.cobros_expected(id,estado,importe,plataforma,venta_id,fuente_tipo) values($1,$2,$3,'addi',$4,'estimacion_venta')", [id(2000+n), expectedState, 500000,id(1000+n)]);
    await db.query("insert into public.cobros_deposits(id,estado,plataforma) values($1,$2,'addi')", [id(3000+n), depositState]);
    if (received !== null) await db.query('insert into public.cobros_allocations(expected_id,deposit_id,estado,importe) values($1,$2,$3,$4)', [id(2000+n),id(3000+n),'activo',received]);
    await db.query(`insert into public.addi_liquidaciones(id,venta_id,consecutivo,tienda_codigo,estado,pago_tienda,neto_estimado,
      credito_bruto,tarifa_addi,iva_tarifa,utilidad_creditek,inicial_tienda,fecha_venta,fecha_esperada,cobro_expected_id,aprobada_por,aprobada_at)
      values($1,$2,$3,$4,$5,400000,500000,550000,30000,5700,100000,10000,'2026-12-01','2026-12-15',$6,$7,now())`,
      [id(4000+n),id(1000+n),n,store,state,id(2000+n),actors.manager]);
    return id(4000+n);
  }
  return { db, user, seed };
}

async function counts(db) {
  return (await db.query(`select
    (select count(*)::int from public.retail_b2b_compensations) compensations,
    (select count(*)::int from public.cuenta_corriente) ledger,
    (select count(*)::int from public.treasury_movements) movements,
    (select count(*)::int from public.audit_log) audit,
    (select jsonb_object_agg(unit,balance) from public.test_treasury) balances`)).rows[0];
}


export { fixture, counts, actors, id, migration };
