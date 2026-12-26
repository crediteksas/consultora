-- El cierre termina el trámite, no acredita la lectura de la respuesta.
-- Se conservan los triggers, sus permisos y el historial anterior al cambio.
create or replace function kora_private.read_new_terminal_incident_notice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  incident_status text;
begin
  if new.incident_id is null or new.type in
    ('incident_comment', 'incident_information_requested', 'incident_resolved') then
    return new;
  end if;
  select i.status into incident_status
    from public.kora_incidents i where i.id = new.incident_id;
  if incident_status in ('corregido', 'cerrado', 'rechazado', 'duplicado') then
    new.read_at := coalesce(new.read_at, clock_timestamp());
  end if;
  return new;
end;
$$;

create or replace function kora_private.read_terminal_incident_notices()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  closure_id bigint;
  notice_key text;
  notice_title text := 'Tu incidencia fue cerrada';
  notice_message text;
  details jsonb;
begin
  if new.status in ('corregido', 'cerrado', 'rechazado', 'duplicado') then
    update public.kora_notifications n
       set read_at = clock_timestamp()
     where n.incident_id = new.id and n.read_at is null
       and n.type in ('incident_assigned', 'incident_in_review');
  end if;

  if new.status <> 'cerrado' or old.status = 'cerrado' then
    return null;
  end if;

  -- El BEFORE UPDATE de auditoría ya registró la transición bajo el mismo
  -- bloqueo de fila. Un nuevo cierre tras reabrir tiene su propio evento.
  select h.id into strict closure_id
    from public.kora_incident_history h
   where h.incident_id = new.id and h.event_type = 'status_changed'
     and h.new_value->>'status' = 'cerrado'
   order by h.id desc limit 1;
  notice_key := 'status:' || new.id::text || ':cerrado:' || closure_id::text;
  notice_message := 'Consulta la respuesta a ' || new.incident_code || '.';
  details := jsonb_build_object(
    'incident_code', new.incident_code,
    'incident_title', new.title,
    'resolution', new.resolution_summary,
    'fixed_version', new.fixed_version,
    'responsible', public.kora_incident_user_name(new.assigned_to),
    'resolved_at', new.resolved_at,
    'closed_at', new.closed_at,
    'closure_event', closure_id::text,
    'internal_path', '/creditek/erp/incidencias.html?id=' || new.id::text
  );

  -- Si ya hay un aviso sin abrir con la misma solución de este ciclo,
  -- actualizarlo en lugar de enviar dos veces la misma respuesta.
  if old.resolved_at is not null then
    update public.kora_notifications n
       set title = notice_title, message = notice_message, metadata = details,
           deduplication_key = notice_key, created_at = now()
     where n.incident_id = new.id and n.user_id = new.user_id
       and n.type = 'incident_resolved' and n.read_at is null
       and n.deduplication_key = 'status:' || new.id::text || ':corregido'
       and n.created_at >= old.resolved_at
       and n.metadata->>'resolution' = new.resolution_summary;
    if found then return null; end if;
  end if;

  perform public.kora_notify_incident_user(
    new.user_id, 'incident_resolved', notice_title, notice_message,
    new.id, details, notice_key
  );
  return null;
end;
$$;
