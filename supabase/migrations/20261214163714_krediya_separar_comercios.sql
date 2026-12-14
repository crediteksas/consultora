-- Only new import events. The report trigger (capture_...) runs first.
-- The importer owns the new rows until commit. Never recreate a credit or file.
create function kora_private.separar_comercios_krediya()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  lote public.liquidations%rowtype;
  op record;
  destino uuid;
  restantes integer;
  movidas integer;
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

  select count(*) into restantes from public.liquidation_operations where liquidation_id=lote.id;
  for op in
    select o.id,o.source_key from public.liquidation_operations o
     where o.liquidation_id=lote.id and o.plataforma='krediya' and o.reconocida=false
       and o.origen_codigo is null
       and exists(select from public.liquidation_incidents i where i.operation_id=o.id
         and i.liquidation_id=lote.id and i.estado='abierta' and i.bloquea_aprobacion
         and i.tipo in ('comercio_no_reconocido','comercio_ambiguo'))
     order by o.id for update
  loop
    -- Keep the original nonempty even if all stores need review.
    exit when restantes<=1;
    if exists(select from public.liquidation_source_rows r
      where r.liquidation_id=lote.id and r.source_key=op.source_key
        and not exists(select from public.liquidation_imported_files f
          where f.id=r.file_id and f.liquidation_id=lote.id and f.sha256 is not null))
      then raise exception 'Archivo de origen inconsistente'; end if;
    insert into public.liquidations(plataforma,estado,periodo_desde,periodo_hasta,fecha_corte,imported_at,imported_by,idempotency_key)
      values('krediya','con_novedades',lote.periodo_desde,lote.periodo_hasta,lote.fecha_corte,lote.imported_at,lote.imported_by,op.id)
      returning id into destino;
    update public.liquidation_operations set liquidation_id=destino where id=op.id and liquidation_id=lote.id;
    if not found then raise exception 'Operación no disponible'; end if;
    update public.liquidation_source_rows set liquidation_id=destino where liquidation_id=lote.id and source_key=op.source_key;
    get diagnostics movidas=row_count;
    if movidas=0 then raise exception 'Falta fila de origen para separar el comercio'; end if;
    update public.liquidation_incidents set liquidation_id=destino where liquidation_id=lote.id and operation_id=op.id;
    if not found then raise exception 'Novedad no disponible'; end if;
    insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
      values(auth.uid(),'krediya_separacion_automatica','liquidations',lote.id,
        jsonb_build_object('destino',destino,'operacion',op.id,'filas',movidas,'cola','auditoria'));
    restantes:=restantes-1;
  end loop;
  if lote.estado='con_novedades' and not exists(select from public.liquidation_incidents
    where liquidation_id=lote.id and estado='abierta') then
    update public.liquidations set estado='importada' where id=lote.id;
  end if;
  return new;
end $$;
revoke all on function kora_private.separar_comercios_krediya() from public,anon,authenticated,service_role;
create trigger zz_separar_comercios_krediya after insert on public.liquidation_domain_events
for each row when (new.event_type='liquidation.imported' and new.aggregate_type='liquidation' and new.payload->>'platform'='krediya')
execute function kora_private.separar_comercios_krediya();
