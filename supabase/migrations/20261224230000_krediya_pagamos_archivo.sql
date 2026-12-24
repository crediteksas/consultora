-- Completar la venta que ya quedó pendiente en el archivo. No se mueve ninguna
-- operación, no se importa de nuevo y no se aprueba ni se autoriza un pago.
set local lock_timeout = '3s';

-- El motor histórico reconstruye las órdenes al repetir el cálculo. Si el
-- archivo tiene una tarifa pendiente o resuelta, proteger también sus demás
-- órdenes. Una excepción deshace íntegramente la sentencia y el recálculo.
create function kora_private.krediya_conservar_orden_archivo()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' then
   if old.plataforma<>'krediya' or
      (old.policy_snapshot->'decision_precio') is not distinct from (new.policy_snapshot->'decision_precio')
      or not exists(select from public.payment_orders where liquidation_id=old.liquidation_id)
   then return new; end if;
 elsif not exists(select from public.liquidations where id=old.liquidation_id and plataforma='krediya')
       or exists(select from kora_private.liquidaciones_retiradas
                 where liquidation_id=old.liquidation_id and retirado_por=auth.uid() and snapshot is not null)
 then return old;
 end if;
 if exists(
    select from public.liquidation_source_rows a
    join public.liquidation_source_rows b on b.file_id=a.file_id
    join public.liquidation_incidents i on i.liquidation_id=b.liquidation_id
    where a.liquidation_id=old.liquidation_id and i.tipo='krediya_regla_precio_ausente'
 ) then
   raise exception 'El archivo ya tiene órdenes para esta liquidación. Actualiza el detalle y conserva el cálculo registrado.';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function kora_private.krediya_conservar_orden_archivo() from public, anon, authenticated, service_role;
create trigger krediya_conservar_orden_archivo before delete on public.payment_orders
 for each row execute function kora_private.krediya_conservar_orden_archivo();
create trigger krediya_conservar_decision_archivo before update of policy_snapshot on public.liquidation_operations
 for each row execute function kora_private.krediya_conservar_orden_archivo();

create function public.krediya_completar_pagamos(
 p_operation_id uuid, p_liquidation_id uuid, p_pvp numeric, p_pagamos numeric, p_motivo text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 l public.liquidations%rowtype;
 o public.liquidation_operations%rowtype;
 src public.liquidation_source_rows%rowtype;
 f public.liquidation_imported_files%rowtype;
 c jsonb;
 previo jsonb;
 evidencia jsonb;
 precio_texto text;
 fuente text;
begin
 if auth.uid() is null or not coalesce(public.tiene_capacidad_aliados('revisor'),false)
 or coalesce(kora_cartera_policy.cartera_principal_restringido(),true) then
   raise exception 'No autorizado';
 end if;
 if p_pvp is null or p_pvp<=0 or p_pvp>=1e14 or trunc(p_pvp)<>p_pvp
 or p_pagamos is null or p_pagamos<=0 or p_pagamos>=1e14 or trunc(p_pagamos)<>p_pagamos then
   raise exception 'PVP y PAGAMOS deben ser pesos enteros positivos';
 end if;
 select * into l from public.liquidations where id=p_liquidation_id and plataforma='krediya' for update;
 if not found then raise exception 'No se encontró la liquidación indicada'; end if;
 select * into o from public.liquidation_operations
  where id=p_operation_id and liquidation_id=l.id and plataforma='krediya' for update;
 if not found or o.reconocida is not true or nullif(btrim(o.external_id),'') is null then
   raise exception 'La venta no está disponible en este lote';
 end if;

 -- Un envío repetido en otra pestaña o tras una desconexión solo puede
 -- recuperar el resultado de la misma operación, nunca volver a calcularlo.
 previo:=o.policy_snapshot->'pagamos_archivo_v1';
 if previo is not null then
   if previo->>'liquidation_id'=l.id::text and previo->>'operation_id'=o.id::text
      and o.pagamos=p_pagamos and o.valor_comercial=p_pvp
      and (previo->>'pvp')::numeric=p_pvp and (previo->>'pagamos')::numeric=p_pagamos
      and exists(select from public.liquidation_calculations where operation_id=o.id
        and liquidation_id=l.id and pagamos=p_pagamos and (policy_snapshot->>'pvp_liquidado')::numeric=p_pvp)
   then return previo||jsonb_build_object('estado',l.estado,'repetido',true); end if;
   raise exception 'La venta ya tiene otro cálculo. Actualiza el archivo';
 end if;
 if l.estado not in ('importada','validada','con_novedades') or l.frozen_at is not null
 or l.approved_at is not null or l.approved_by is not null or l.reviewed_at is not null or l.reviewed_by is not null
 or exists(select from public.liquidation_approvals where liquidation_id=l.id)
 or exists(select from public.payment_orders where liquidation_id=l.id)
 or exists(select from public.liquidation_operations where liquidation_id=l.id and id<>o.id and reconocida)
 or exists(select from public.liquidation_calculations where liquidation_id=l.id or operation_id=o.id)
 or exists(select from public.liquidation_bonuses where liquidation_id=l.id or operation_id=o.id)
 or exists(select from public.payment_items i join public.liquidation_operations x on x.id=i.operation_id where x.liquidation_id=l.id)
 or o.policy_snapshot->'decision_precio' is not null or coalesce(o.pagamos,0)<>0
 then raise exception 'La liquidación ya tiene gestión o cambió de estado. No se recalculó'; end if;
 if o.inicial is null or o.inicial<0 or p_pagamos<o.inicial then raise exception 'Revisa la inicial y el PAGAMOS antes de guardar'; end if;

 perform pg_advisory_xact_lock(hashtextextended('krediya_credito:'||lower(btrim(o.external_id)),0));
 if exists(select from public.liquidation_operations x join public.liquidations y on y.id=x.liquidation_id
    where x.id<>o.id and x.plataforma='krediya' and x.reconocida and y.estado<>'anulada'
      and lower(btrim(x.external_id))=lower(btrim(o.external_id))) then
   raise exception 'El crédito ya está reconocido en otra venta';
 end if;
 perform 1 from public.liquidation_incidents i where i.operation_id=o.id and i.liquidation_id=l.id
  and i.tipo='krediya_regla_precio_ausente' and i.estado='abierta' for update;
 if not found then raise exception 'La novedad de PAGAMOS ya no está pendiente'; end if;

 select * into strict src from public.liquidation_source_rows
  where liquidation_id=l.id and source_key=o.source_key for share;
 select * into f from public.liquidation_imported_files where id=src.file_id for share;
 if not found or f.sha256 is null or f.sha256 !~ '^[0-9a-fA-F]{64}$'
    or f.detected_cutoff is distinct from l.fecha_corte or l.fecha_corte is null
    or src.row_number is null or src.sheet_name is null
    or (select count(*) from public.liquidation_source_rows
        where file_id=f.id and sheet_name=src.sheet_name and row_number=src.row_number)<>1
 then raise exception 'No se pudo verificar el archivo original'; end if;

 -- Misma precedencia que en el editor. Nunca derivar un PVP faltante a
 -- partir del crédito y la inicial. Confirmar la fuente antes de guardarlo.
 perform pg_advisory_xact_lock(hashtext('liquidaciones_vincular_comercio'));
 lock table public.krediya_price_rules,public.krediya_bonus_rules in share mode;
 c:=public.aliados_contexto_precio_krediya(o.id);
 if coalesce((c->>'pagamos_aplicado')::numeric,0)<>0 then
   raise exception 'PAGAMOS ya está disponible. Actualiza los valores de la venta';
 end if;
 if (c->>'pvp_guardado')::numeric>0 then
   if p_pvp is distinct from (c->>'pvp_guardado')::numeric then raise exception 'El PVP registrado cambió. Actualiza la venta'; end if;
   fuente:='tarifario';
 else
   precio_texto:=regexp_replace(btrim(src.original_data->>'precio',' '||chr(160)), '^[$][ '||chr(160)||']*', '');
   if precio_texto is null or p_pvp is distinct from (o.normalized_data->>'valorComercial')::numeric
     or p_pvp is distinct from (c->>'pvp_recibido')::numeric
     or not (case
       when precio_texto ~ '^[0-9]+([.]0+)?$' and precio_texto !~ '^[1-9][0-9]{0,2}[.][0-9]{3}$'
         then precio_texto::numeric=p_pvp
       when precio_texto ~ '^([0-9]+|[0-9]{1,3}([.][0-9]{3})+)(,0+)?$'
         then replace(split_part(precio_texto,',',1),'.','')::numeric=p_pvp
       else false end)
   then raise exception 'El PVP no coincide con la fila original del reporte'; end if;
   fuente:='reporte_krediya';
 end if;

 evidencia:=jsonb_build_object('operation_id',o.id,'liquidation_id',l.id,'file_id',f.id,
   'sha256',f.sha256,'hoja',src.sheet_name,'fila',src.row_number,'fuente',fuente,'pvp',p_pvp,
   'pagamos',p_pagamos,'usuario',auth.uid(),'fecha',now());
 perform public.aliados_resolver_precio_krediya(o.id,'editar_operacion',p_pvp,p_pagamos,
   coalesce(nullif(btrim(p_motivo),''),'Completar PAGAMOS de esta venta'));
 update public.liquidation_operations set policy_snapshot=policy_snapshot||jsonb_build_object('pagamos_archivo_v1',evidencia)
  where id=o.id;
 l:=krediya_private.calcular_y_enviar_aprobacion(l.id);
 if l.id is distinct from p_liquidation_id or l.estado is distinct from 'calculada'
   or l.approved_at is not null or l.frozen_at is not null or l.approved_by is not null
   or not exists(select from public.liquidation_operations where id=o.id and liquidation_id=l.id and reconocida
     and valor_comercial=p_pvp and pagamos=p_pagamos and policy_snapshot->'pagamos_archivo_v1'=evidencia
     and policy_snapshot->'decision_precio'->>'ambito'='venta_v1'
     and (policy_snapshot->'decision_precio'->>'precio_venta')::numeric=p_pvp
     and (policy_snapshot->'decision_precio'->>'pagamos')::numeric=p_pagamos)
   or not exists(select from public.liquidation_calculations where operation_id=o.id and liquidation_id=l.id
     and pagamos=p_pagamos and (policy_snapshot->>'pvp_liquidado')::numeric=p_pvp
     and pago_aliado=p_pagamos-o.inicial)
   or exists(select from public.payment_orders p where p.liquidation_id=l.id and
      (p.estado is distinct from 'pendiente' or p.authorized_at is not null or p.authorized_by is not null
      or p.fecha_pagada is not null or p.paid_by is not null or p.soporte_path is not null
      or p.valor is distinct from (select sum(i.valor) from public.payment_items i where i.payment_order_id=p.id and i.operation_id=o.id)))
 then raise exception 'No se pudo comprobar el cálculo de la venta. No se guardaron cambios'; end if;
 insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
  values(auth.uid(),'krediya_completar_pagamos','liquidation_operations',o.id,evidencia);
 return evidencia||jsonb_build_object('estado',l.estado,'repetido',false);
end $$;
revoke all on function public.krediya_completar_pagamos(uuid,uuid,numeric,numeric,text) from public,anon,authenticated,service_role;
grant execute on function public.krediya_completar_pagamos(uuid,uuid,numeric,numeric,text) to authenticated;
