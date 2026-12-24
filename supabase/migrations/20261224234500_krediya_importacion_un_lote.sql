-- KrediYA. Los dos triggers de liquidation.imported conservan el archivo y
-- sus operaciones en el lote original. No se reprocesan importaciones previas.
do $guard$
begin
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('kora_private.separar_comercios_krediya()'))
       is distinct from '9d2a7940d1135d844c0887cac319b110'
 or (select md5(prosrc) from pg_proc where oid=to_regprocedure('kora_private.krediya_diferir_tarifa(uuid)'))
       is distinct from '2f2d6a58504513384c9d1bbc40ea2951'
 or (select md5(prosrc) from pg_proc where oid=to_regprocedure('kora_private.krediya_tarifa_importada()'))
       is distinct from '11a0288ec507d982d96b6ab71a5e0db8'
 then raise exception 'Revisar las funciones de importación KrediYA antes de actualizar'; end if;
end $guard$;

-- El importador ya registró las novedades de comercio por operación.
-- Conservamos el nombre del trigger y sus validaciones de origen.
create or replace function kora_private.separar_comercios_krediya()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
 lote public.liquidations%rowtype;
begin
 select * into lote from public.liquidations
 where id=new.aggregate_id and plataforma='krediya' and estado in ('importada','con_novedades')
   and approved_at is null and frozen_at is null and approved_by is null
   and imported_by=auth.uid() for update;
 if not found or not coalesce(public.tiene_capacidad_aliados('revisor'),false) then return new; end if;
 if not exists(select from public.liquidation_incidents where liquidation_id=lote.id
   and tipo in ('comercio_no_reconocido','comercio_ambiguo') and estado='abierta') then return new; end if;
 if exists(select from public.payment_orders where liquidation_id=lote.id)
   or exists(select from public.liquidation_calculations where liquidation_id=lote.id)
   or exists(select from public.liquidation_bonuses where liquidation_id=lote.id)
   or exists(select from public.liquidation_approvals where liquidation_id=lote.id)
   or exists(select from public.payment_items i join public.liquidation_operations o on o.id=i.operation_id where o.liquidation_id=lote.id)
 then raise exception 'El lote ya tiene gestión financiera'; end if;
 if exists(
   select from public.liquidation_incidents i
   left join public.liquidation_operations o on o.id=i.operation_id and o.liquidation_id=i.liquidation_id
   left join public.liquidation_source_rows r on r.liquidation_id=o.liquidation_id and r.source_key=o.source_key
   left join public.liquidation_imported_files f on f.id=r.file_id and f.liquidation_id=lote.id
   where i.liquidation_id=lote.id and i.tipo in ('comercio_no_reconocido','comercio_ambiguo')
     and i.estado='abierta' and i.bloquea_aprobacion and f.sha256 is null
 ) then raise exception 'Archivo de origen inconsistente'; end if;
 return new;
end $$;

-- Devuelve la cantidad de ventas trasladadas, que ahora es siempre cero.
-- La novedad se resuelve en la operación mediante aliados_resolver_precio_krediya.
create or replace function kora_private.krediya_diferir_tarifa(p_id uuid)
returns integer language plpgsql security invoker set search_path='' as $$
declare
 lote public.liquidations%rowtype;
 o public.liquidation_operations%rowtype;
 tarifa numeric;
 faltantes uuid[]:='{}';
begin
 select * into lote from public.liquidations where id=p_id and plataforma='krediya'
   and estado in ('importada','con_novedades') and frozen_at is null
   and approved_by is null and approved_at is null and imported_by=auth.uid() for update;
 if not found or not coalesce(public.tiene_capacidad_aliados('revisor'),false) then return 0; end if;
 lock table public.krediya_price_rules in share mode;
 for o in select x.* from public.liquidation_operations x
   where x.liquidation_id=p_id and x.plataforma='krediya'
     and (x.reconocida or exists(
       select from public.liquidation_incidents i where i.liquidation_id=p_id and i.operation_id=x.id
         and i.tipo in ('comercio_no_reconocido','comercio_ambiguo') and i.estado='abierta'))
   order by x.id for update
 loop
   if o.operation_at is null then
     insert into public.liquidation_incidents(liquidation_id,operation_id,tipo,descripcion,bloquea_aprobacion,estado)
     select p_id,o.id,'fecha_operacion_ausente','Verificar fecha de venta en origen.',true,'abierta'
     where not exists(select from public.liquidation_incidents where operation_id=o.id and tipo='fecha_operacion_ausente' and estado='abierta');
     continue;
   end if;
   -- La misma decisión de venta, tarifa vigente y fuente manual que ve el editor.
   begin
     tarifa:=(public.aliados_contexto_precio_krediya(o.id)->>'pagamos_aplicado')::numeric;
   exception when invalid_text_representation or numeric_value_out_of_range then tarifa:=null;
   end;
   if tarifa is null or tarifa<=0 or tarifa::text in ('NaN','Infinity','-Infinity') then
     faltantes:=array_append(faltantes,o.id);
   end if;
 end loop;
 if cardinality(faltantes)=0 then return 0; end if;
 if exists(select from public.payment_orders where liquidation_id=p_id)
   or exists(select from public.liquidation_calculations where liquidation_id=p_id or operation_id=any(faltantes))
   or exists(select from public.liquidation_bonuses where liquidation_id=p_id or operation_id=any(faltantes))
   or exists(select from public.liquidation_approvals where liquidation_id=p_id)
   or exists(select from public.payment_items i join public.liquidation_operations x on x.id=i.operation_id where x.liquidation_id=p_id)
 then raise exception 'El lote ya tiene gestión financiera'; end if;
 if lote.fecha_corte is null or (select count(*) from public.liquidation_imported_files where liquidation_id=p_id)<>1
   or exists(select from public.liquidation_source_rows r where r.liquidation_id=p_id and not exists(
     select from public.liquidation_imported_files f where f.id=r.file_id and f.liquidation_id=p_id and f.sha256 is not null))
 then raise exception 'Archivo o corte inconsistente'; end if;
 if exists(
   select from public.liquidation_operations x where x.id=any(faltantes)
     and (nullif(btrim(x.source_key),'') is null
       or (select count(*) from public.liquidation_operations where liquidation_id=p_id and source_key=x.source_key)<>1
       or not exists(select from public.liquidation_source_rows where liquidation_id=p_id and source_key=x.source_key))
 ) then raise exception 'Falta vínculo inequívoco con el archivo'; end if;
 insert into public.liquidation_incidents(liquidation_id,operation_id,tipo,descripcion,bloquea_aprobacion,estado)
 select p_id,x.id,'krediya_regla_precio_ausente',
   case when x.reconocida then 'Completar PAGAMOS en Auditoría antes de liquidar esta venta.'
        else 'Verificar PAGAMOS tras vincular el comercio.' end,true,'abierta'
 from public.liquidation_operations x where x.liquidation_id=p_id and x.id=any(faltantes)
   and not exists(select from public.liquidation_incidents i where i.operation_id=x.id
     and i.tipo='krediya_regla_precio_ausente' and i.estado='abierta');
 if (select count(distinct operation_id) from public.liquidation_incidents where liquidation_id=p_id
   and operation_id=any(faltantes) and tipo='krediya_regla_precio_ausente' and estado='abierta' and bloquea_aprobacion)
   <>cardinality(faltantes)
 then raise exception 'Inconsistencia entre ventas y novedades de PAGAMOS'; end if;
 return 0;
end $$;

create or replace function kora_private.krediya_tarifa_importada()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if auth.uid() is not null and public.tiene_capacidad_aliados('revisor') then
   perform kora_private.krediya_diferir_tarifa(new.aggregate_id);
   update public.liquidations set estado='con_novedades'
   where id=new.aggregate_id and plataforma='krediya' and imported_by=auth.uid()
     and estado='importada' and frozen_at is null and approved_at is null and approved_by is null
     and exists(select from public.liquidation_incidents i where i.liquidation_id=new.aggregate_id
       and i.estado='abierta' and i.bloquea_aprobacion);
 end if;
 return new;
end $$;
