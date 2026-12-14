begin;
set local lock_timeout='5s';
select kora_private.cartera_assert_ready();

-- Only an operator opening one sale gets this derived projection.
-- Never issue a delivery receipt, decision, payment or outbound permission.
create function kora_private.cartera_cruce_nova(op uuid)
returns jsonb stable language plpgsql security invoker set search_path='' as $cross$
declare
 x record;
 d date;
 n integer;
 ev record;
 cut jsonb;
 answer jsonb:='{"status":"needs_review","channels":[]}';
begin
 select f.*,l.cliente_documento doc,l.imei,l.credito_id,l.venta_id into x
 from kora_private.cartera_fuente_liquidada f join public.liquidation_operations l on l.id=f.id
 where f.id=op and f.revision is null;
 if not found then return answer; end if;
 d:=(x.fecha at time zone 'America/Bogota')::date;
 if d is null or (select count(*) from public.liquidation_operations l
   where lower(trim(l.plataforma))=x.financiera and
   case when x.financiera in ('krediya','payjoy') then lower(trim(l.external_id)) else trim(l.external_id) end=x.contrato)<>1
 then return answer; end if;

 -- New files replace the observation, never add to the previous payment count.
 if x.financiera='krediya' then
  with rows as (
   select c.cutoff,r.observation a from kora_private.cartera_krediya_independent_row r
   join kora_private.cartera_krediya_independent_cut c on c.id=r.cut_id
   where r.credit=x.contrato and not exists(select from kora_private.cartera_krediya_independent_retired t where t.cut_id=c.id)
  )
  select case when bool_and(coalesce(a->>'document'=x.doc and a->>'created'=d::text and cutoff>=d,false))
    and count(*) filter(where cutoff=(select max(cutoff) from rows))=1 then
    (jsonb_agg(jsonb_build_object('fecha',cutoff,'pagadas',a->'paid','total',a->'total',
       'atrasadas',a->'active_overdue','cerrado',a->>'status'<>'signed_approved' or (a->>'paid')::int>=(a->>'total')::int)
       order by cutoff desc)->0) when count(*)>0 then '{"conflicto":true}'::jsonb end into cut from rows;
 elsif x.financiera='payjoy' then
  with rows as (
   select c.cutoff,r a from kora_private.payjoy_independent_cut c cross join lateral jsonb_array_elements(c.observations) r
   where lower(trim(r->>'finance_order'))=x.contrato
  )
  select case when bool_and(coalesce(a->>'sale_date'=d::text and cutoff>=d,false))
    and count(*) filter(where cutoff=(select max(cutoff) from rows))=1 then
    (jsonb_agg(jsonb_build_object('fecha',cutoff,'faltantes',a->'reported_missing') order by cutoff desc)->0)
    when count(*)>0 then '{"conflicto":true}'::jsonb end into cut from rows;
 end if;
 answer:=answer||jsonb_build_object('corte',cut);
 if cut->>'conflicto'='true' or cut->>'cerrado'='true' then return answer; end if;
 if exists(select from kora_private.nova_delivery_contract t where t.lender=x.financiera and t.contract=x.contrato)
 then
  if not exists(select from kora_private.nova_delivery_contract t
    join kora_private.nova_collection_evidence e on e.source_id=t.source_id
    join public.nova_retail_cases c on c.source_id=t.source_id
    where t.lender=x.financiera and t.contract=x.contrato and e.verified_document=x.doc
      and c.store_code=x.origen and (t.recorded_at at time zone 'America/Bogota')::date=d)
  then return answer; end if;
  return answer||public.cartera_consultar_canales_credito(x.financiera,x.contrato);
 end if;

 if x.doc is null or nullif(trim(x.origen),'') is null or
 (select count(*) from public.liquidation_operations l where l.cliente_documento=x.doc
   and (l.operation_at at time zone 'America/Bogota')::date=d)<>1 or
 (select count(*) from kora_private.nova_collection_evidence e where e.verified_document=x.doc
   and (e.accepted_at at time zone 'America/Bogota')::date=d)<>1 then return answer; end if;

 select e.*,c.state into ev from kora_private.nova_collection_evidence e
 join public.kora_nova_sources s on s.solicitud_id=e.source_id and s.cliente_id=e.customer_id and s.otp_id=e.otp_id
 join public.nova_retail_cases c on c.source_id=s.solicitud_id and c.cliente_id=s.cliente_id
 join public.clientes p on p.id=e.customer_id and p.cedula=e.verified_document and p.celular=e.verified_phone
 where e.verified_document=x.doc and c.store_code=x.origen and (e.accepted_at at time zone 'America/Bogota')::date=d
 and s.revoked_at is null and s.consent->'granted'='true'::jsonb and s.consent->'revoked'='false'::jsonb
 and s.registration->>'p_cedula'=e.verified_document and s.registration->>'p_celular'=e.verified_phone
 and c.state in ('authorized','review') and c.rejected_at is null and c.delivered_at is null
 and not exists(select from kora_private.nova_collection_prelaunch_sources a where a.source_id=e.source_id)
 and not exists(select from kora_private.nova_delivery_contract a where a.source_id=e.source_id);
 if not found then return answer; end if;
 if exists(select from public.credit_portfolio_obligations o where
 (o.operation_id=op or (lower(trim(o.plataforma))=x.financiera and lower(trim(o.external_credit_id))=lower(x.contrato)))
 and (o.operation_id is distinct from op or o.pre_nova is true or o.status is null or o.status not in ('active','current','late','delinquent')
 or coalesce(o.outstanding_amount,0)<=0 or (o.cliente_id is not null and o.cliente_id<>ev.customer_id)
 or (o.cliente_documento_snapshot is not null and o.cliente_documento_snapshot<>x.doc)
 or lower(trim(o.plataforma)) is distinct from x.financiera or lower(trim(o.external_credit_id)) is distinct from lower(x.contrato)))
 then return answer; end if;

 select count(*) into n from public.ventas v join public.creditos cr on cr.venta_id=v.id
 where v.cliente_id=ev.customer_id and v.anulada is false and v.fecha::date=d and v.created_at>=ev.accepted_at
 and v.tienda_codigo=x.origen and lower(trim(cr.financiera))=x.financiera
 and (x.venta_id is null or x.venta_id=v.id) and (x.credito_id is null or x.credito_id=cr.id)
 and (case when nullif(trim(cr.contrato_ref),'') is not null then
   case when x.financiera in ('krediya','payjoy') then lower(trim(cr.contrato_ref)) else trim(cr.contrato_ref) end=x.contrato
   else x.imei ~ '^[0-9]{15}$' end)
 and (nullif(trim(x.imei),'') is null or
   ((select count(*) from public.liquidation_operations l where l.imei=x.imei)=1 and
   (select count(*) from public.venta_items i join public.unidades u on u.id=i.unidad_id where i.venta_id=v.id and u.imei=x.imei)=1));
 if n<>1 or (select count(*) from public.ventas v join public.creditos cr on cr.venta_id=v.id
  where v.cliente_id=ev.customer_id and v.fecha::date=d and v.anulada is not true)<>1 then return answer; end if;
 return answer||jsonb_build_object('status','recorded','channels',ev.channels,'revision_nova',ev.state='review');
end $cross$;
revoke all on function kora_private.cartera_cruce_nova(uuid) from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;

do $patch$
declare
 src text:=pg_get_functiondef('public.cartera_ventas_liquidadas(uuid,uuid,text,date,text,text)'::regprocedure);
 anchor text:=$a$'proxima',n.proxima,'historial'$a$;
begin
 if md5(src)<>'cf3b0f01bc49a6e8ead5a6b2af17406b' or position(anchor in src)=0 then raise exception 'unexpected_liquidaciones'; end if;
 execute replace(src,anchor,$a$'cruce',case when p_id is not null and f.revision is null then kora_private.cartera_cruce_nova(f.id) end,'proxima',n.proxima,'historial'$a$);
end $patch$;
select kora_private.cartera_assert_ready();
notify pgrst,'reload schema';
commit;
