-- El archivo original determina el conjunto. El cliente solo confirma el detalle
-- revisado. Se conserva la función privada, su OID, sus permisos y la RPC pública.
set local lock_timeout = '3s';
do $base$
begin
  if (select md5(prosrc) from pg_proc where oid=to_regprocedure(
    'liquidaciones_api_private.cambiar_estado_liquidacion(uuid,text,text)'))
    is distinct from 'd427f59f941a5182a5f8fa94e82afdf6'
  then raise exception 'Cambió la transición de liquidaciones. Verifica la versión antes de aplicar'; end if;
end $base$;

CREATE OR REPLACE FUNCTION liquidaciones_api_private.cambiar_estado_liquidacion(p_id uuid, p_estado text, p_comentario text DEFAULT NULL::text)
 RETURNS public.liquidations
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.liquidations%rowtype;
  v_anterior text;
  v_event text;
  prefijo constant text := 'krediya_archivo_v1:';
  v_archivo public.liquidation_imported_files%rowtype;
  v_lotes uuid[] := array[p_id];
  v_id uuid;
  v_grupo boolean := false;
  v_actual jsonb;
  v_visto jsonb;
  v_completo boolean;
begin
  if auth.uid() is null then raise exception 'No autorizado'; end if;
  select * into v from public.liquidations where id=p_id for update;
  if not found then raise exception 'Liquidación no encontrada'; end if;

  -- Las llamadas de versiones anteriores no pueden aprobar ni la raíz ni un
  -- complemento suelto. Si falta una fuente, la auditoría también lo delata.
  if p_estado in ('revisada','aprobada') then
    v_grupo := coalesce(left(p_comentario,length(prefijo))=prefijo,false);
  end if;
  if v_grupo and v.plataforma is distinct from 'krediya' then
    raise exception 'La confirmación de archivo solo aplica a KrediYA';
  end if;
  if p_estado='aprobada' and v.plataforma='krediya' and not v_grupo and (
    exists(select from public.liquidation_source_rows r
      left join public.liquidation_imported_files f on f.id=r.file_id
      where r.liquidation_id=p_id and f.liquidation_id is distinct from p_id)
    or exists(select from public.liquidation_imported_files f
      join public.liquidation_source_rows r on r.file_id=f.id
      where f.liquidation_id=p_id and r.liquidation_id is distinct from p_id)
    or exists(select from public.liquidation_operations o
      where o.liquidation_id=p_id and o.id=v.idempotency_key)
    or exists(select from public.audit_log a where a.tabla='liquidations'
      and a.accion in ('separar_comercio_pendiente','krediya_separacion_automatica')
      and (a.registro_id::text=p_id::text or a.detalle->>'destino'=p_id::text))
  ) then
    raise exception 'Actualiza Liquidaciones y aprueba el archivo completo de KrediYA';
  end if;

  if v_grupo then
    if not coalesce(public.tiene_capacidad_aliados(case when p_estado='aprobada' then 'aprobador' else 'revisor' end),false)
      or coalesce(kora_cartera_policy.cartera_principal_restringido(),true)
    then raise exception 'No autorizado'; end if;
    if jsonb_typeof(substring(p_comentario from length(prefijo)+1)::jsonb) is distinct from 'array' then
      raise exception 'Actualiza el detalle del archivo';
    end if;
    v_visto := substring(p_comentario from length(prefijo)+1)::jsonb;
    if (select count(*) from public.liquidation_imported_files where liquidation_id=p_id)<>1 then
      raise exception 'Abre la liquidación principal del archivo de KrediYA';
    end if;
    select * into strict v_archivo from public.liquidation_imported_files where liquidation_id=p_id;
    if v.fecha_corte is null or v_archivo.detected_cutoff is distinct from v.fecha_corte
      or coalesce(v_archivo.sha256,'') !~ '^[0-9a-fA-F]{64}$'
    then raise exception 'No se pudo verificar el archivo original'; end if;

    -- La raíz bloqueada serializa las confirmaciones. Primero los lotes, luego
    -- sus dependencias, en el mismo orden que la edición por venta.
    select array_agg(distinct r.liquidation_id order by r.liquidation_id) into v_lotes
      from public.liquidation_source_rows r where r.file_id=v_archivo.id;
    if not coalesce(p_id=any(v_lotes),false) or cardinality(v_lotes)<2
      or array_position(v_lotes,null) is not null
    then raise exception 'No se pudo verificar el conjunto del archivo'; end if;
    perform 1 from public.liquidations where id=any(v_lotes) order by id for update;
    perform 1 from public.liquidation_operations where liquidation_id=any(v_lotes) order by id for update;
    perform 1 from public.liquidation_source_rows where liquidation_id=any(v_lotes) or file_id=v_archivo.id order by id for update;
    perform 1 from public.liquidation_imported_files where liquidation_id=any(v_lotes) order by id for update;
    perform 1 from public.liquidation_incidents where liquidation_id=any(v_lotes) order by id for update;
    perform 1 from public.liquidation_calculations where liquidation_id=any(v_lotes) order by id for update;
    perform 1 from public.payment_orders where liquidation_id=any(v_lotes) order by id for update;

    if (select array_agg(l.id order by l.id) from public.liquidations l where l.id=any(v_lotes)
          and l.plataforma='krediya' and l.fecha_corte=v.fecha_corte) is distinct from v_lotes
      or (select array_agg(distinct r.liquidation_id order by r.liquidation_id)
          from public.liquidation_source_rows r where r.file_id=v_archivo.id) is distinct from v_lotes
      or (select count(*) from public.liquidation_imported_files f where f.liquidation_id=any(v_lotes))<>1
      or not exists(select from public.liquidation_imported_files f where f.id=v_archivo.id
          and f.liquidation_id=p_id and f.detected_cutoff=v.fecha_corte and f.sha256=v_archivo.sha256)
      or exists(select from public.liquidation_source_rows r where r.liquidation_id=any(v_lotes)
          and r.file_id is distinct from v_archivo.id)
      or exists(select from public.liquidation_operations o where o.liquidation_id=any(v_lotes) and
          (o.plataforma is distinct from 'krediya' or nullif(btrim(o.source_key),'') is null or not exists(
            select from public.liquidation_source_rows r where r.file_id=v_archivo.id
            and r.liquidation_id=o.liquidation_id and r.source_key=o.source_key)))
      or exists(select from public.liquidation_operations o where o.liquidation_id=any(v_lotes)
          group by o.source_key having count(*)>1)
    then raise exception 'El archivo contiene ventas sin vínculo inequívoco. Actualiza la información'; end if;

    -- Cada separación conserva una sola operación y su identificación original.
    if exists(select from public.liquidations l where l.id=any(v_lotes) and (
          not exists(select from public.liquidation_operations o where o.liquidation_id=l.id)
          or (l.id<>p_id and ((select count(*) from public.liquidation_operations o
            where o.liquidation_id=l.id)<>1 or not exists(select from public.liquidation_operations o
              where o.liquidation_id=l.id and o.id=l.idempotency_key)
            or (select count(*) from public.audit_log a where a.tabla='liquidations'
              and a.accion in ('separar_comercio_pendiente','krediya_separacion_automatica')
              and a.registro_id::text=p_id::text and a.detalle->>'destino'=l.id::text
              and a.detalle->>'operacion'=l.idempotency_key::text)<>1))))
      or (select count(*) from public.audit_log a where a.tabla='liquidations'
          and a.accion in ('separar_comercio_pendiente','krediya_separacion_automatica')
          and (a.registro_id::text=any(v_lotes::text[]) or a.detalle->>'destino'=any(v_lotes::text[])))
          <>cardinality(v_lotes)-1
    then raise exception 'No se pudo confirmar la composición del archivo de KrediYA'; end if;

    -- Aceptar partes ya congeladas sin volver a revisarlas ni a aprobarlas.
    if exists(select from public.liquidations l where l.id=any(v_lotes) and not coalesce(
       (l.estado in ('aprobada','programada','pagada','conciliada','cerrada') and l.approved_at is not null
         and l.approved_by is not null and l.frozen_at is not null)
       or (l.approved_at is null and l.approved_by is null and l.frozen_at is null
         and ((l.estado='revisada' and l.reviewed_at is not null and l.reviewed_by is not null)
           or (p_estado='revisada' and l.estado='calculada'))
         and not exists(select from public.liquidation_approvals a where a.liquidation_id=l.id
           and a.etapa='aprobacion' and a.decision='aprobada')),false))
    then raise exception 'Completa el cálculo y la revisión de todas las ventas del archivo antes de aprobar'; end if;

    if exists(select from public.liquidation_operations o join public.liquidations l on l.id=o.liquidation_id
      where l.id=any(v_lotes) and l.frozen_at is null and o.reconocida and
        (coalesce(o.pagamos,0)<=0 or not exists(select from public.liquidation_calculations c
          where c.operation_id=o.id and c.liquidation_id=l.id and c.pagamos=o.pagamos)))
    then raise exception 'Hay ventas sin PAGAMOS o sin cálculo vigente en el archivo'; end if;
    select jsonb_agg(jsonb_build_object(
      'id',l.id,'estado',l.estado,'operaciones',(select jsonb_agg(o.id order by o.id)
         from public.liquidation_operations o where o.liquidation_id=l.id),
      'total_pagar',l.total_pagar,'total_pago_aliados',l.total_pago_aliados,
      'total_pago_tiendas',l.total_pago_tiendas,'total_bonos',l.total_bonos,
      'total_utilidad_creditek',l.total_utilidad_creditek) order by l.id),
      bool_and(l.frozen_at is not null or (p_estado='revisada' and l.estado='revisada'))
      into v_actual,v_completo from public.liquidations l where l.id=any(v_lotes);
    if v_visto is distinct from v_actual then
      -- Reenvío idéntico tras perder la respuesta: no emitir eventos ni mutar.
      if v_completo and exists(select from public.audit_log a where a.tabla='liquidations'
            and a.registro_id::text=any(v_lotes::text[]) and a.accion='aliados_liquidacion_'||p_estado
            and a.detalle->>'comentario'=p_comentario)
        and (select jsonb_agg(x-'estado' order by n) from jsonb_array_elements(v_visto) with ordinality t(x,n))
          = (select jsonb_agg(x-'estado' order by n) from jsonb_array_elements(v_actual) with ordinality t(x,n))
      then return v; end if;
      raise exception 'El archivo cambió. Actualiza y vuelve a revisar las ventas y los importes';
    end if;
  end if;

  -- La misma transición oficial, una vez por registro pendiente. Una excepción
  -- revierte todas las transiciones, sus eventos, aprobaciones y auditoría.
  foreach v_id in array v_lotes loop
    if v_grupo then
      select * into strict v from public.liquidations where id=v_id;
      if v.frozen_at is not null or (p_estado='revisada' and v.estado='revisada') then continue; end if;
    end if;
    v_anterior=v.estado;

    if p_estado='validada' then
      if not public.tiene_capacidad_aliados('revisor') then raise exception 'Solo Maite/revisor puede validar'; end if;
      -- Compatibilidad con pantallas abiertas: Validar realiza el cálculo, no
      -- deja al usuario en un ciclo de validación por datos administrativos.
      return public.aliados_calcular_liquidacion(v_id);
    elsif p_estado='revisada' then
      if not public.tiene_capacidad_aliados('revisor') then raise exception 'Solo Maite/revisor puede revisar'; end if;
      if v.estado<>'calculada' then raise exception 'Transición inválida'; end if;
      update public.liquidations set estado='revisada',reviewed_by=auth.uid(),reviewed_at=now(),updated_at=now() where id=v_id returning * into v;
      insert into public.liquidation_approvals(liquidation_id,etapa,decision,comentario) values(v_id,'revision','aprobada',p_comentario) on conflict do nothing;
      v_event='liquidation.reviewed';
    elsif p_estado='con_novedades' then
      if not public.tiene_capacidad_aliados('aprobador') then raise exception 'Solo Óscar/aprobador puede devolver la liquidación'; end if;
      if v.estado not in('calculada','revisada') then raise exception 'Transición inválida'; end if;
      if nullif(btrim(p_comentario),'') is null then raise exception 'El motivo es obligatorio'; end if;
      update public.liquidations set estado='con_novedades',reviewed_at=null,reviewed_by=null,updated_at=now() where id=v_id returning * into v;
      insert into public.liquidation_approvals(liquidation_id,etapa,decision,comentario) values(v_id,'revision','correccion',p_comentario) on conflict do nothing;
      v_event='liquidation.has_incidents';
    elsif p_estado='aprobada' then
      if not public.tiene_capacidad_aliados('aprobador') then raise exception 'Solo Óscar/aprobador puede aprobar'; end if;
      if v.approved_at is not null and v.frozen_at is not null then return v; end if;
      if v.estado<>'revisada' then raise exception 'Transición inválida'; end if;
      if exists(select 1 from public.liquidation_incidents where liquidation_id=v_id and bloquea_aprobacion and estado='abierta') then raise exception 'Existen novedades que bloquean la aprobación'; end if;
      if exists(select 1 from public.liquidation_operations where liquidation_id=v_id and tipo_establecimiento='propia' and (v.plataforma<>'krediya' or reconocida) and coalesce(pagamos,0)<=0) then raise exception 'operacion_tienda_sin_pagamos'; end if;
      if exists(select 1 from public.liquidation_operations where liquidation_id=v_id and tipo_establecimiento='propia' and (v.plataforma<>'krediya' or reconocida) and diferencia_inicial<>0 and diferencia_revisada_at is null) then raise exception 'diferencia_inicial_sin_revisar'; end if;
      -- Las cuentas pendientes se completan en Tesorería, sin recalcular el lote.
      update public.liquidations set estado='aprobada',approved_by=auth.uid(),approved_at=now(),frozen_at=now(),updated_at=now() where id=v_id returning * into v;
      insert into public.liquidation_approvals(liquidation_id,etapa,decision,comentario) values(v_id,'aprobacion','aprobada',p_comentario) on conflict do nothing;
      v_event='liquidation.approved';
    else
      raise exception 'Transición no habilitada por este RPC';
    end if;

    insert into public.liquidation_domain_events(event_type,aggregate_type,aggregate_id,payload,idempotency_key)
      values(v_event,'liquidation',v_id,jsonb_build_object('liquidation_id',v_id),v_id||':'||p_estado)
      on conflict(idempotency_key) do nothing;
    insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
      values(auth.uid(),'aliados_liquidacion_'||p_estado,'liquidations',v_id,jsonb_build_object('anterior',v_anterior,'nuevo',p_estado,'comentario',p_comentario));
  end loop;
  if v_grupo then
    if exists(select from public.liquidations l where l.id=any(v_lotes) and
        ((p_estado='aprobada' and (l.frozen_at is null or l.approved_at is null or l.approved_by is null))
         or (p_estado='revisada' and l.frozen_at is null and l.estado is distinct from 'revisada')))
    then raise exception 'No se completó el cambio del archivo'; end if;
    select * into strict v from public.liquidations where id=p_id;
  end if;
  return v;
end;
$function$;
