CREATE OR REPLACE FUNCTION cobros_private.sincronizar_venta_addi()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.ventas%rowtype;
  a public.addi_liquidaciones%rowtype;
  fee numeric(16,2); tax numeric(16,2); net numeric(16,2);
begin
  select * into v from public.ventas where id=new.venta_id;
  if not found then raise exception 'Venta del crédito no encontrada'; end if;
  select * into a from public.addi_liquidaciones where venta_id=new.venta_id for update;
  if lower(btrim(coalesce(new.financiera,''))) <> 'addi' or v.anulada then
    if a.id is not null and a.estado <> 'anulada' then
      if a.cobro_expected_id is not null then
        if exists(select 1 from public.cobros_allocations ca
                  where ca.expected_id=a.cobro_expected_id and ca.estado='activo') then
          raise exception 'La venta Addi tiene abonos aplicados; Gestión debe conciliarla antes de cambiarla';
        end if;
        update public.cobros_expected set estado='anulado' where id=a.cobro_expected_id;
      end if;
      update public.addi_liquidaciones set estado='anulada',updated_at=now() where id=a.id;
    end if;
    return new;
  end if;
  if new.valor_esperado_financiera is null or new.valor_esperado_financiera<=0
     or new.cuota_inicial is null or new.cuota_inicial<0
     or new.valor_esperado_financiera<>trunc(new.valor_esperado_financiera)
     or new.cuota_inicial<>trunc(new.cuota_inicial)
     or not exists (select 1 from public.origenes o
       join lateral (select p.porcentaje from cobros_private.addi_politicas p
         where p.tipo_establecimiento=o.tipo and v.fecha>=p.vigente_desde
         order by p.vigente_desde desc limit 1) p on true
       where o.codigo=v.tienda_codigo and o.activo
         and new.cuota_inicial+cobros_private.addi_redondear_peso(new.valor_esperado_financiera*p.porcentaje)=v.total)
     or (new.cuota_inicial>0 and coalesce(new.medio_pago_complementario,'') not in ('efectivo','transferencia','tarjeta','otro'))
     or (new.cuota_inicial=0 and new.medio_pago_complementario is not null)
     or (new.cuota_inicial>0 and new.medio_pago_complementario<>'efectivo' and nullif(btrim(coalesce(new.referencia_pago_complementario,'')),'') is null) then
    raise exception 'El pago pactado por Addi y el cobro complementario deben sumar el valor del artículo; identifica su medio';
  end if;
  fee:=round(new.valor_esperado_financiera*0.075,2);
  tax:=round(fee*0.19,2);
  net:=cobros_private.addi_redondear_peso(new.valor_esperado_financiera-fee-tax);
  if a.id is not null then
    if a.estado='anulada' then
      raise exception 'La liquidación Addi fue anulada; Gestión debe revisarla antes de reactivarla';
    end if;
    if a.estado='aprobada' and
      (a.credito_bruto,a.fecha_venta,a.neto_estimado)
        is distinct from (new.valor_esperado_financiera,v.fecha,net) then
      raise exception 'La liquidación Addi ya fue aprobada; primero concilia o revierte el cobro';
    end if;
    if a.estado='aprobada' then return new; end if;
    update public.addi_liquidaciones set
      credito_bruto=new.valor_esperado_financiera,tarifa_addi=fee,
      iva_tarifa=tax,neto_estimado=net,fecha_esperada=v.fecha+15,
      fecha_venta=v.fecha,tienda_codigo=v.tienda_codigo,
      estado=case when (credito_bruto,fecha_venta,neto_estimado)
                     is distinct from (new.valor_esperado_financiera,v.fecha,net)
                  then 'pendiente_revision' else estado end,
      revisada_por=case when (credito_bruto,fecha_venta,neto_estimado)
                           is distinct from (new.valor_esperado_financiera,v.fecha,net)
                        then null else revisada_por end,
      revisada_at=case when (credito_bruto,fecha_venta,neto_estimado)
                          is distinct from (new.valor_esperado_financiera,v.fecha,net)
                       then null else revisada_at end,
      updated_at=now()
    where id=a.id;
    return new;
  end if;
  insert into public.addi_liquidaciones(
    venta_id,credito_id,fecha_venta,tienda_codigo,consecutivo,vendedor,
    credito_bruto,tarifa_addi,iva_tarifa,neto_estimado,fecha_esperada)
  values(v.id,new.id,v.fecha,v.tienda_codigo,v.consecutivo,v.vendedor,
         new.valor_esperado_financiera,fee,tax,net,v.fecha+15);
  return new;
end $function$
;
