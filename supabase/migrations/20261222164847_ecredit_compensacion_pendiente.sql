-- Un origen propio para el abono pendiente; sin generar movimientos.
alter table public.retail_b2b_compensations
 add column ecredit_venta_id uuid unique references ecredit_private.ecredit_liquidaciones(venta_id),
 drop constraint retail_compensacion_origen_exclusivo,
 add constraint retail_compensacion_origen_exclusivo check (
 (ecredit_venta_id is null and platform<>'ecredit' and (
 (addi_liquidacion_id is null and liquidation_id is not null and operation_id is not null)
 or (addi_liquidacion_id is not null and liquidation_id is null and operation_id is null and platform='addi')))
 or (ecredit_venta_id is not null and platform='ecredit' and addi_liquidacion_id is null
 and liquidation_id is null and operation_id is null and compensation_value>0
 and compensation_value=commercial_value-initial_value));

-- Conservar el flujo de autorización, aplicación y aceptación existente.
do $$
declare f text:=pg_get_functiondef('compensaciones_private.aplicar(uuid[])'::regprocedure);
 head text:='if c.addi_liquidacion_id is not null then';
 label text:='when ''addi'' then ''Addi'' else ''PayJoy'' end';
begin
 if position(head in f)=0 or position(label in f)=0 or position('c.ecredit_venta_id' in f)>0 then
  raise exception 'Revisar versión de aplicar'; end if;
 f:=replace(f,head,$branch$if c.ecredit_venta_id is not null then
      perform 1 from public.ventas v
      join public.creditos cr on cr.venta_id=v.id and cr.financiera='ecredit'
      join ecredit_private.ecredit_liquidaciones el on el.venta_id=v.id
      where v.id=c.ecredit_venta_id and v.anulada=false and v.tienda_codigo=c.store_code
       and v.total=c.commercial_value and cr.cuota_inicial=c.initial_value
       and cr.valor_esperado_financiera=c.compensation_value
       and el.confirmado_at is not null and el.utilidad=c.outsourcing_commission
      for update of v,cr,el;
      if not found then raise exception 'Revisar liquidación eCredit'; end if;
    elsif c.addi_liquidacion_id is not null then$branch$);
 execute replace(f,label,'when ''ecredit'' then ''eCredit'' '||label);
end $$;
