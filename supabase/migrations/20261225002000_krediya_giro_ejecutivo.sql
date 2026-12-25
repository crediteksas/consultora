-- Una instrucción de giro por ejecutivo del mismo archivo de KrediYA.
-- Instalar no reemite documentos ni cambia pagos, soportes o permisos.
set local lock_timeout='3s';
do $guard$
begin
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('kora_private.payment_dispatch_create(uuid,jsonb)'))
     is distinct from '1a91b408914d1b0d2cd67797b9d1ac6b'
 then raise exception 'Cambió la emisión de órdenes de pago. Verifica la versión antes de aplicar'; end if;
end $guard$;

create or replace function kora_private.payment_dispatch_create(p_request uuid,p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d public.payment_dispatches%rowtype; item jsonb; snap jsonb; has_fin boolean; result jsonb;n integer:=0;
 v_files uuid[]; v_lots uuid[]; v_refs text[]; v_transfer jsonb;
begin
 if auth.uid() is null or not (coalesce(public.es_controlador_financiero(),false) or coalesce(public.tiene_capacidad_aliados('revisor'),false))
  then raise exception 'No autorizado para emitir órdenes'; end if;
 if p_request is null or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500
  then raise exception 'Selecciona entre 1 y 500 pagos'; end if;
 select bool_or(x->>'report_ref' ~ '^(FIN|BP)-') into has_fin from jsonb_array_elements(p_rows) x;
 if has_fin and not coalesce(public.es_controlador_financiero(),false) then raise exception 'Sin acceso a gastos generales'; end if;
 if (select count(distinct x->>'report_ref') from jsonb_array_elements(p_rows) x)<>jsonb_array_length(p_rows)
  then raise exception 'La selección contiene pagos duplicados'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 select * into d from public.payment_dispatches where request_id=p_request;
 if found then
  if d.created_by is distinct from auth.uid() or
   (select array_agg(report_ref order by report_ref) from public.payment_dispatch_items where dispatch_id=d.id)
   is distinct from (select array_agg(x->>'report_ref' order by x->>'report_ref') from jsonb_array_elements(p_rows) x)
   or exists(select from public.payment_dispatch_items i join jsonb_array_elements(p_rows) x
     on x->>'report_ref'=i.report_ref where i.dispatch_id=d.id
     and x->'executive_transfer' is distinct from i.snapshot->'executive_transfer')
   then raise exception 'La solicitud corresponde a otra orden'; end if;
 else
  insert into public.payment_dispatches(request_id,created_by,has_financial,issued_by_name) values(p_request,auth.uid(),has_fin,(select nombre from public.perfiles where id=auth.uid())) returning * into d;
  -- Lock sources in one deterministic order. The unique reference is the final
  -- cross-session safeguard, even when two browsers issue simultaneously.
  for item in select x from jsonb_array_elements(p_rows) x order by x->>'report_ref' loop
   snap:=kora_private.payment_dispatch_snapshot(item->>'report_ref');
   if exists(select 1 from public.payment_dispatch_items where report_ref=item->>'report_ref')
    then raise exception 'El pago ya tiene una orden emitida. Consulta la orden guardada: %',item->>'report_ref'; end if;
   if (snap->>'valor')::numeric is distinct from (item->>'valor')::numeric
    or snap->>'beneficiary_name' is distinct from item->>'beneficiary_name'
    or snap->>'beneficiary_identification' is distinct from item->>'beneficiary_identification'
    or snap->'bank_snapshot'->>'bank' is distinct from item->'bank_snapshot'->>'bank'
    or snap->'bank_snapshot'->>'account_type' is distinct from item->'bank_snapshot'->>'account_type'
    or snap->'bank_snapshot'->>'account_number' is distinct from item->'bank_snapshot'->>'account_number'
    or (item->>'report_ref' like 'BP-%' and
        snap->>'destination_instructions' is distinct from item->>'destination_instructions')
    then raise exception 'El pago cambió desde la selección; actualiza antes de emitir'; end if;
   -- El documento conserva un ítem por PO. La instrucción de giro es común
   -- únicamente para ejecutivos del mismo archivo repartido entre varios lotes.
   v_transfer:=null;
   if snap->>'report_ref' like 'PO-%' and snap->>'payment_kind'='ejecutivo'
      and snap->'liquidations'->>'plataforma'='krediya' then
     if snap->>'report_ref' is distinct from 'PO-'||(snap->>'id') then
       raise exception 'Referencia de orden inválida';
     end if;
     select array_agg(distinct r.file_id) into v_files
       from public.liquidation_source_rows r where r.liquidation_id=(snap->>'liquidation_id')::uuid;
     if cardinality(v_files)>1 then raise exception 'El origen del giro de KrediYA es ambiguo'; end if;
     if cardinality(v_files)=1 and v_files[1] is not null then
       -- Si otro proceso está cambiando una PO del conjunto no se emite una
       -- selección parcial. Los ítems de esta misma emisión siguen incluidos.
       with elegibles as (
         select p.id,p.liquidation_id
         from public.payment_orders p join public.liquidations l on l.id=p.liquidation_id
         where p.payment_kind='ejecutivo' and l.plataforma='krediya'
           and p.beneficiary_id=(snap->>'beneficiary_id')::uuid
           and p.bank_account_id=(snap->>'bank_account_id')::uuid
           and p.bank_snapshot=snap->'bank_snapshot'
           and l.fecha_corte=(snap->'liquidations'->>'fecha_corte')::date
           and p.estado='programado' and p.authorized_by is not null and p.authorized_at is not null
           and not coalesce(p.historico_inicial,false) and not coalesce(p.recovery_review_required,false)
           and p.soporte_path is null and p.fecha_pagada is null and p.paid_by is null and p.valor>0
           and l.approved_at is not null and l.frozen_at is not null
           and exists(select from public.liquidation_source_rows r
             where r.liquidation_id=p.liquidation_id and r.file_id=v_files[1])
           and not exists(select from public.payment_dispatch_items i
             where i.report_ref='PO-'||p.id and i.dispatch_id<>d.id)
           and not exists(select from public.payment_destination_corrections c
             where c.item_kind='payment_order' and c.item_id=p.id and c.status='pendiente')
         order by p.id for update of p nowait
       )
       select array_agg('PO-'||e.id order by e.id),array_agg(distinct e.liquidation_id)
         into v_refs,v_lots from elegibles e;
       if cardinality(v_lots)>1 then
         if cardinality(v_refs) not between 2 and 50 or not ('PO-'||(snap->>'id'))=any(v_refs)
            or exists(select from public.liquidation_source_rows r where r.liquidation_id=any(v_lots)
              and r.file_id is distinct from v_files[1])
            or not exists(select from public.liquidation_imported_files f
              join public.liquidations root on root.id=f.liquidation_id
              where f.id=v_files[1] and root.plataforma='krediya'
                and root.fecha_corte=(snap->'liquidations'->>'fecha_corte')::date
                and f.detected_cutoff=root.fecha_corte)
            or exists(select from public.payment_orders p where p.id=any(
              select substring(x from 4)::uuid from unnest(v_refs) x)
              and (p.cutoff_snapshot is distinct from (snap->'liquidations'->>'fecha_corte')::date
                 or p.platform_snapshot is distinct from 'krediya'))
         then raise exception 'No se pudo verificar el conjunto de pagos de KrediYA'; end if;
         if item->'bank_snapshot' is distinct from snap->'bank_snapshot'
            or item->>'bank_account_id' is distinct from snap->>'bank_account_id'
            or item->>'beneficiary_id' is distinct from snap->>'beneficiary_id'
            or item->>'liquidation_id' is distinct from snap->>'liquidation_id'
         then raise exception 'El destino o la liquidación del giro cambió. Actualiza la selección'; end if;
         v_transfer:=jsonb_build_object('file_id',v_files[1],'refs',v_refs);
         if (select count(*) from jsonb_array_elements(p_rows) x
             where x->>'report_ref'=any(v_refs) and x->'executive_transfer'=v_transfer)<>cardinality(v_refs)
         then raise exception 'Selecciona el giro completo del ejecutivo de KrediYA y actualiza las órdenes'; end if;
         snap:=snap||jsonb_build_object('executive_transfer',v_transfer);
       end if;
     end if;
   end if;
   if item->'executive_transfer' is distinct from v_transfer then
     raise exception 'La agrupación solicitada no corresponde a estas órdenes';
   end if;
   n:=n+1;
   insert into public.payment_dispatch_items(dispatch_id,report_ref,snapshot,position) values(d.id,item->>'report_ref',snap,n);
  end loop;
  insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
   values(auth.uid(),'orden_pago_emitida','payment_dispatches',d.id,jsonb_build_object('consecutivo',d.consecutive,'pagos',jsonb_array_length(p_rows)));
 end if;
 select to_jsonb(d)||jsonb_build_object('payment_dispatch_items',coalesce(jsonb_agg(to_jsonb(i) order by i.position),'[]'::jsonb)) into result
  from public.payment_dispatch_items i where i.dispatch_id=d.id;
 return result;
end $$;
