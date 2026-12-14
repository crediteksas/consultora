begin;
set local lock_timeout='5s';
select kora_private.cartera_assert_ready();
-- Project only the historical exception. Never expose notes, identity or channels.
do $patch$
declare
 src text:=pg_get_functiondef('public.cartera_ventas_liquidadas(uuid,uuid,text,date,text,text)'::regprocedure);
 anchor text:=$a$select coalesce(jsonb_agg((to_jsonb(f)-'motivo')||jsonb_build_object($a$;
 addition text:=$b$with candidates as (
  select l.id,v.id sale,v.cliente_id,v.tienda_codigo,v.fecha,v.created_at,v.nota,
    count(*) over(partition by l.id) as sales,count(*) over(partition by v.id) as ops
  from public.ventas v join public.creditos cr on cr.venta_id=v.id
  join public.clientes p on p.id=v.cliente_id
  join public.liquidation_operations l on l.origen_codigo=v.tienda_codigo
    and l.cliente_documento=p.cedula and lower(trim(l.plataforma))=lower(trim(cr.financiera))
    and (l.operation_at at time zone 'America/Bogota')::date=v.fecha
    and (l.venta_id is null or l.venta_id=v.id) and (l.credito_id is null or l.credito_id=cr.id)
    and (nullif(trim(cr.contrato_ref),'') is null or
      case when lower(trim(l.plataforma)) in ('payjoy','krediya') then lower(trim(cr.contrato_ref))=lower(trim(l.external_id))
           else trim(cr.contrato_ref)=trim(l.external_id) end)
    and (case when nullif(trim(l.imei),'') is not null then exists(
        select from public.venta_items i join public.unidades u on u.id=i.unidad_id
        where i.venta_id=v.id and u.imei=l.imei)
      else l.venta_id=v.id or l.credito_id=cr.id or nullif(trim(cr.contrato_ref),'') is not null end)
  where v.anulada is false and v.created_at is not null
 ), exceptions as materialized (
  select a.id,case when count(h.action)=1 and bool_and(h.action='automatic_validation'
     and h.decision->'canProcess'='false'::jsonb and h.decision->>'state'='review')
    then 'revision' else 'verificar' end as reason
  from candidates a left join public.nova_retail_cases c
    on c.cliente_id=a.cliente_id and c.store_code=a.tienda_codigo
  left join lateral (
     select e.action,e.payload->'decision' decision
     from public.nova_retail_case_events e
     where e.source_id=c.source_id and e.at<=a.created_at
       and (e.at at time zone 'America/Bogota')::date=a.fecha
       and e.action in ('automatic_validation','review_approve','review_reject','delivery_confirmed')
     order by e.at desc,e.revision desc limit 1
  ) h on true
  where a.sales=1 and a.ops=1 and a.nota like 'Cliente vendido sin validación previa (autorizado por el vendedor).%'
  group by a.id
  having not coalesce(bool_or(h.action in ('review_approve','delivery_confirmed') or h.decision->>'state'='authorized' or h.decision->'canProcess'='true'::jsonb),false)
 )
 select coalesce(jsonb_agg((to_jsonb(f)-'motivo')||jsonb_build_object(
   'excepcion',case when f.revision is null then ex.reason end,$b$;
begin
 if md5(src)<>'2c8f5feecc7b699eb6376a215653532e' or position(anchor in src)=0 then raise exception 'unexpected_liquidaciones'; end if;
 if array_length(string_to_array(src,anchor),1)<>2 or
    array_length(string_to_array(src,'from kora_private.cartera_fuente_liquidada f'||chr(10)||' left join lateral'),1)<>2
 then raise exception 'unexpected_join'; end if;
 execute replace(replace(src,anchor,addition),'from kora_private.cartera_fuente_liquidada f'||chr(10)||' left join lateral',
   'from kora_private.cartera_fuente_liquidada f left join exceptions ex on ex.id=f.id left join lateral');
end $patch$;
select kora_private.cartera_assert_ready();
commit;
