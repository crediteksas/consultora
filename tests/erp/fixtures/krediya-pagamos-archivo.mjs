// Solo para una base temporal vacía. Los usuarios, ventas, comercios y órdenes son ficticios.
import {readFileSync} from 'node:fs';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const migration = path => read('../../../supabase/migrations/' + path + '.sql');
const catalog = migration('20260907173853_liquidaciones_calculo_antes_de_tesoreria');
const pricing = migration('20261126174052_krediya_correccion_precios_por_venta');
const treasury = migration('20260902160256_aliados_ordenes_pago_informe');
const eligibility = migration('20260910170801_krediya_estados_pago_y_seguimiento');

export const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
export const actor = id(1);
export const file = id(2);
export const motorola = {sale:id(106), lot:id(24), price:689900, paid:490000};
export const honor = {sale:id(110), lot:id(25), price:750000, paid:540000};
export const rpc = 'public.krediya_completar_pagamos(uuid,uuid,numeric,numeric,text)';

// Los permisos de usuario y el JWT son simulados. Se ejecutan el motor, el
// editor, la preparación de catálogo y el cálculo de bonos de las migraciones.
export const setupSQL = `
create role anon;
create role authenticated;
create role service_role;
create extension unaccent;
create schema auth;
create schema kora_private;
create schema krediya_private;
create schema kora_cartera_policy;
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('test.actor',true),'')::uuid $$;
create function public.tiene_capacidad_aliados(text) returns boolean language sql stable as $$
 select $1 = 'revisor' and current_setting('test.role',true)='revisor' $$;
create function kora_cartera_policy.cartera_principal_restringido() returns boolean language sql stable as $$
 select current_setting('test.restricted',true)='yes' $$;
select set_config('test.actor','${actor}',false), set_config('test.role','revisor',false), set_config('test.restricted','no',false);
${read('./calculo-antes-tesoreria.sql')}
alter table liquidations add primary key(id);
alter table liquidation_operations add primary key(id), add foreign key(liquidation_id) references liquidations, add unique(liquidation_id,source_key);
alter table liquidation_incidents add primary key(id), add unique(liquidation_id,operation_id,tipo);
alter table liquidation_calculations add unique(operation_id), add foreign key(operation_id) references liquidation_operations;
alter table liquidation_bonuses add primary key(id), add foreign key(operation_id) references liquidation_operations;
alter table payment_orders add column secuencia_beneficiario integer not null default 0;
alter table payment_orders add primary key(id), add unique(liquidation_id,beneficiary_id,secuencia_beneficiario),
 add unique(idempotency_key), add foreign key(liquidation_id) references liquidations, add check(valor>0);
alter table payment_items add primary key(id), add foreign key(payment_order_id) references payment_orders,
 add foreign key(operation_id) references liquidation_operations, add foreign key(bonus_id) references liquidation_bonuses;
create unique index pago_principal_unico on payment_items(operation_id,concepto) where bonus_id is null;
alter table krediya_diferencias add unique(operation_id);
create table liquidation_approvals(id uuid primary key default gen_random_uuid(), liquidation_id uuid references liquidations,
 etapa text, decision text, actor_id uuid default auth.uid(), comentario text);
create table liquidation_imported_files(id uuid primary key,liquidation_id uuid references liquidations,sha256 text,original_name text,detected_cutoff date);
create table liquidation_source_rows(id uuid primary key default gen_random_uuid(),liquidation_id uuid references liquidations,
 file_id uuid references liquidation_imported_files,sheet_name text,row_number integer,source_key text,original_data jsonb,unique(file_id,sheet_name,row_number));
create table aliados_reversiones(original_operation_id uuid,cancellation_operation_id uuid,snapshot jsonb);
create table kora_private.liquidaciones_retiradas(liquidation_id uuid primary key,retirado_por uuid,retirado_at timestamptz,motivo text,snapshot jsonb);
${catalog.slice(0,catalog.indexOf('CREATE OR REPLACE FUNCTION kora_private.calcular_liquidacion_sin_datos_pago'))}
${migration('20260908035826_krediya_bonos_solo_aliados_sin_override')}
${eligibility.slice(0,eligibility.indexOf('-- Backfill'))}
${migration('20260910214553_krediya_firmados_a_tesoreria')}
${pricing.slice(pricing.indexOf('CREATE OR REPLACE FUNCTION public.aliados_contexto_precio_krediya'))}
${treasury.match(/create or replace function public\.aliados_preparar_orden_pago\(\)[\s\S]+?for each row execute function public\.aliados_refrescar_items_orden_pago\(\);/)[0]}

insert into ejecutivos(id,nombre,esquema_comision) values('${actor}','Ejecutivo Prueba','{"tipo":"fijo","valor":30000}');
insert into origenes(codigo,nombre,tipo,ejecutivo_id) values('TEST','Comercio Prueba','aliado','${actor}');
insert into liquidation_beneficiaries(id,tipo,nombre,ejecutivo_id,origen_codigo) values
 ('${id(11)}','ejecutivo','Ejecutivo Prueba','${actor}',null),
 ('${id(12)}','ejecutivo','Gestión Prueba',null,null),
 ('${id(13)}','ejecutivo','Operación Prueba',null,null),
 ('${id(14)}','aliado','Comercio Prueba',null,'TEST');
insert into krediya_bonus_rules(tipo_establecimiento,valor,vigente_desde,concepto,beneficiary_id) values
 ('aliado',5000,'2026-01-01','gestion_krediya','${id(12)}'), ('aliado',15000,'2026-01-01','operacion','${id(13)}');
insert into krediya_price_rules(referencia_clave,precio_venta,pagamos,vigente_desde) values('ref:equipobase',900000,630000,'2026-01-01');
insert into liquidations(id,plataforma,fecha_corte)
 select ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,'krediya','2026-12-20' from generate_series(20,25) n;
insert into liquidation_imported_files values('${file}','${id(20)}',repeat('a',64),'archivo_prueba.xlsx','2026-12-20');
with ventas as (
 select n,case n when 6 then 24 when 10 then 25 when 13 then 21 when 14 then 22 when 15 then 23 else 20 end lote,
  case n when 6 then 689900 when 10 then 750000 else 900000 end precio
 from generate_series(1,15) n
)
insert into liquidation_operations(id,liquidation_id,plataforma,source_key,external_id,tipo_establecimiento,origen_codigo,
 ejecutivo_id,operation_at,referencia,monto_credito,monto_base,inicial,reconocida,normalized_data,policy_snapshot)
 select ('00000000-0000-4000-8000-' || lpad((100+n)::text,12,'0'))::uuid,
  ('00000000-0000-4000-8000-' || lpad(lote::text,12,'0'))::uuid,
  'krediya',n::text,'credito-prueba-'||n,'aliado','TEST','${actor}','2026-12-18T17:00:00Z',
  case n when 6 then 'MOTOROLA G05 256GB 4RAM' when 10 then 'HONOR HONOR PLAY 20A 4G 128GB 4RAM' else 'Equipo Base' end,
  precio-100000,precio-100000,100000,true,
  jsonb_build_object('valorComercial',precio,'movimientos','[{"original":{"estado del contrato":"firmado","estado del pago":"pagado"}}]'::jsonb),'{}'
 from ventas;
insert into liquidation_source_rows(liquidation_id,file_id,sheet_name,row_number,source_key,original_data)
 select liquidation_id,'${file}','data',source_key::int,source_key,
  jsonb_build_object('precio',case source_key when '6' then '$ 689.900,00' when '10' then '$ 750.000,00' else '$ 900.000,00' end)
 from liquidation_operations;
select krediya_private.calcular_y_enviar_aprobacion(id) from liquidations where id in ('${id(21)}','${id(22)}','${id(23)}');
update liquidations set estado='revisada',reviewed_by='${actor}',reviewed_at=now() where estado='calculada';
insert into liquidation_approvals(liquidation_id,etapa,decision) select id,'revision','aprobada' from liquidations where estado='revisada';
update liquidations set estado='con_novedades' where id in ('${motorola.lot}','${honor.lot}');
insert into liquidation_incidents(liquidation_id,operation_id,tipo,estado,bloquea_aprobacion)
 select liquidation_id,id,'krediya_regla_precio_ausente','abierta',true from liquidation_operations where source_key in ('6','10');
`;
