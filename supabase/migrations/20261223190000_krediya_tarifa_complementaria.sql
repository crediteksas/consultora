-- Un archivo, una consignación. Cada excepción tiene revisión independiente.
create function kora_private.krediya_diferir_tarifa(p_id uuid)
returns integer language plpgsql security invoker set search_path='' as $$
declare
 l public.liquidations%rowtype;
 o public.liquidation_operations%rowtype;
 diferidas uuid[]:='{}';
 pendientes integer;
 tarifa numeric;
 nuevo uuid;
 filas integer;
 movidas integer:=0;
 originales uuid[];
 archivo uuid;
begin
 select * into l from public.liquidations where id=p_id and plataforma='krediya'
   and estado in ('importada','con_novedades') and frozen_at is null
   and approved_by is null and approved_at is null for update;
 if not found then return 0; end if;
 lock table public.krediya_price_rules in share mode;
 for o in select * from public.liquidation_operations
   where liquidation_id=p_id and plataforma='krediya' and reconocida
   order by id for update
 loop
   if o.operation_at is null then
     insert into public.liquidation_incidents(liquidation_id,operation_id,tipo,descripcion,bloquea_aprobacion,estado)
     select p_id,o.id,'fecha_operacion_ausente','Verificar fecha de venta en origen.',true,'abierta'
     where not exists(select from public.liquidation_incidents where operation_id=o.id and tipo='fecha_operacion_ausente' and estado='abierta');
     continue;
   end if;
   -- Igual precedencia que aliados_contexto_precio_krediya, sin suplantar usuarios.
   begin
   if o.policy_snapshot->'decision_precio'->>'ambito'='venta_v1' then
     tarifa:=nullif(o.policy_snapshot->'decision_precio'->>'pagamos','')::numeric;
   else
     select r.pagamos into tarifa from public.krediya_price_rules r
      where r.referencia_clave in ('ref:'||regexp_replace(lower(coalesce(o.referencia,'')),'[^a-z0-9]','','g'),
        lower(btrim(coalesce(o.modelo,o.referencia,''))))
       and r.activo and r.vigente_desde<=(o.operation_at at time zone 'America/Bogota')::date
       and (r.vigente_hasta is null or r.vigente_hasta>=(o.operation_at at time zone 'America/Bogota')::date)
      order by (r.referencia_clave like 'ref:%') desc,r.vigente_desde desc,r.created_at desc limit 1;
     tarifa:=coalesce(tarifa,nullif(o.policy_snapshot->'pagamos_fuente_manual'->>'pagamos','')::numeric);
   end if;
   exception when invalid_text_representation or numeric_value_out_of_range then tarifa:=null;
   end;
   if tarifa is null or tarifa<=0 or tarifa::text in ('NaN','Infinity','-Infinity') then diferidas:=array_append(diferidas,o.id); end if;
 end loop;
 if cardinality(diferidas)=0 then return 0; end if;
 select id into archivo from public.liquidation_imported_files where liquidation_id=p_id;
 select array_agg(id order by id) into originales from public.liquidation_operations where liquidation_id=p_id;
 if exists(select from public.payment_orders where liquidation_id=p_id)
  or exists(select from public.liquidation_calculations where liquidation_id=p_id or operation_id=any(diferidas))
  or exists(select from public.liquidation_bonuses where liquidation_id=p_id or operation_id=any(diferidas))
  or exists(select from public.liquidation_approvals where liquidation_id=p_id)
  or exists(select from public.payment_items i join public.liquidation_operations x on x.id=i.operation_id where x.liquidation_id=p_id)
 then raise exception 'El lote ya tiene gestión financiera'; end if;
 if l.fecha_corte is null or (select count(*) from public.liquidation_imported_files where liquidation_id=p_id)<>1
 or exists(select from public.liquidation_source_rows r where r.liquidation_id=p_id and not exists(
   select from public.liquidation_imported_files f where f.id=r.file_id and f.liquidation_id=p_id and f.sha256 is not null))
 then raise exception 'Archivo o corte inconsistente'; end if;
 select count(*) into pendientes from public.liquidation_operations where liquidation_id=p_id and reconocida;
 for o in select * from public.liquidation_operations where liquidation_id=p_id and id=any(diferidas) order by id
 loop
   if nullif(btrim(o.source_key),'') is null or (select count(*) from public.liquidation_operations
      where liquidation_id=p_id and source_key=o.source_key)<>1
      or not exists(select from public.liquidation_source_rows where liquidation_id=p_id and source_key=o.source_key)
   then raise exception 'Falta vínculo inequívoco con el archivo'; end if;
   nuevo:=p_id;
   if pendientes>1 then
     insert into public.liquidations(plataforma,estado,periodo_desde,periodo_hasta,fecha_corte,imported_at,imported_by,idempotency_key)
       values('krediya','con_novedades',l.periodo_desde,l.periodo_hasta,l.fecha_corte,l.imported_at,l.imported_by,o.id)
       returning id into nuevo;
     update public.liquidation_operations set liquidation_id=nuevo where id=o.id and liquidation_id=p_id;
     if not found then raise exception 'Operación no disponible'; end if;
     update public.liquidation_source_rows set liquidation_id=nuevo where liquidation_id=p_id and source_key=o.source_key;
     get diagnostics filas=row_count;
     if filas=0 then raise exception 'Sin filas del archivo'; end if;
     update public.liquidation_incidents set liquidation_id=nuevo where liquidation_id=p_id and operation_id=o.id;
     insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
      values(auth.uid(),'krediya_separacion_automatica','liquidations',p_id,
       jsonb_build_object('destino',nuevo,'operacion',o.id,'filas',filas,'cola','auditoria','motivo','pagamos_ausente'));
     pendientes:=pendientes-1;
     movidas:=movidas+1;
   end if;
   insert into public.liquidation_incidents(liquidation_id,operation_id,tipo,descripcion,bloquea_aprobacion,estado)
     select nuevo,o.id,'krediya_regla_precio_ausente','Completar PAGAMOS en Auditoría antes de liquidar esta venta.',true,'abierta'
     where not exists(select from public.liquidation_incidents where operation_id=o.id and tipo='krediya_regla_precio_ausente' and estado='abierta');
 end loop;
 if (select array_agg(x.id order by x.id) from public.liquidation_operations x
     join public.liquidations g on g.id=x.liquidation_id
     where (g.id=p_id or g.idempotency_key=any(diferidas))
       and g.plataforma=l.plataforma and g.fecha_corte=l.fecha_corte
       and exists(select from public.liquidation_source_rows r where r.liquidation_id=g.id
           and r.source_key=x.source_key and r.file_id=archivo)) is distinct from originales
    or exists(select from public.payment_items where operation_id=any(originales))
    or exists(select from public.payment_orders p join public.liquidations g on g.id=p.liquidation_id
              where g.id=p_id or g.idempotency_key=any(diferidas))
    or (select count(*) from public.liquidation_incidents where operation_id=any(diferidas)
       and tipo='krediya_regla_precio_ausente' and estado='abierta')<>cardinality(diferidas)
 then raise exception 'Inconsistencia entre operaciones, archivo, novedades u órdenes'; end if;
 return movidas;
end $$;
revoke all on function kora_private.krediya_diferir_tarifa(uuid) from public,anon,authenticated,service_role;

create function kora_private.krediya_tarifa_importada()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if auth.uid() is not null and public.tiene_capacidad_aliados('revisor') and exists(
   select from public.liquidations where id=new.aggregate_id and imported_by=auth.uid())
 then
   perform kora_private.krediya_diferir_tarifa(new.aggregate_id);
   -- El trigger anterior pudo dejar un comercio sin reconocer en su propio registro.
   -- Mantener también la tarea de tarifa, para después de identificar el comercio.
   insert into public.liquidation_incidents(liquidation_id,operation_id,tipo,descripcion,bloquea_aprobacion,estado)
   select o.liquidation_id,o.id,'krediya_regla_precio_ausente','Verificar PAGAMOS tras vincular el comercio.',true,'abierta'
   from public.liquidation_operations o
   join public.liquidations c on c.id=o.liquidation_id
   where o.plataforma='krediya' and not o.reconocida and c.frozen_at is null and c.approved_at is null
     and (c.id=new.aggregate_id or c.idempotency_key=o.id)
     and exists(select from public.liquidation_source_rows r join public.liquidation_imported_files f on f.id=r.file_id
       where r.liquidation_id=c.id and r.source_key=o.source_key and f.liquidation_id=new.aggregate_id)
     and exists(select from public.liquidation_incidents i where i.operation_id=o.id and i.tipo in ('comercio_no_reconocido','comercio_ambiguo') and i.estado='abierta')
     and not exists(select from public.liquidation_incidents i where i.operation_id=o.id and i.tipo='krediya_regla_precio_ausente' and i.estado='abierta')
     and coalesce((public.aliados_contexto_precio_krediya(o.id)->>'pagamos_aplicado')::numeric,0)<=0;
 end if;
 return new;
end $$;
revoke all on function kora_private.krediya_tarifa_importada() from public,anon,authenticated,service_role;
create trigger zzz_krediya_tarifa_importada after insert on public.liquidation_domain_events
for each row when (new.event_type='liquidation.imported' and new.aggregate_type='liquidation' and new.payload->>'platform'='krediya')
execute function kora_private.krediya_tarifa_importada();
