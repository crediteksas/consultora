-- Una sola transacción. Los pagos ya aplicados conservan su documento original.
set local lock_timeout = '4s';
lock table public.facturas_proveedor in access exclusive mode;
alter table public.facturas_proveedor drop constraint remision_proveedor_solo_inventario,
 add constraint remision_proveedor_con_deuda check (case when origen_registro='remision_definitiva' then
  valor_remision_definitiva is not null and valor_remision_definitiva>=0
  and huella_remision_definitiva is not null and total is not null and total=0
  and saldo is not null and iva_facturado is null and retencion_automatica_snapshot is null
  and tipo_compra is null and fecha_vencimiento is null
 else valor_remision_definitiva is null and huella_remision_definitiva is null end) not valid;

create function kora_private.compensar_remision(p_id uuid)
returns numeric language plpgsql security invoker set search_path='' as $$
declare
 d public.facturas_proveedor%rowtype;
 a record;
 aplicado numeric:=0;
 cruce numeric;
begin
 select * into strict d from public.facturas_proveedor
 where id=p_id and origen_registro='remision_definitiva' for update;
 for a in select id,saldo from public.facturas_proveedor
  where proveedor_id=d.proveedor_id and origen_registro='anticipo_proveedor' and saldo<0
  order by fecha,id for update
 loop
  exit when aplicado>=d.saldo;
  cruce:=least(d.saldo-aplicado,-a.saldo);
  update public.facturas_proveedor set saldo=saldo+cruce where id=a.id and saldo=a.saldo;
  if not found then raise exception 'Anticipo modificado'; end if;
  aplicado:=aplicado+cruce;
  insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
   values(coalesce(auth.uid()::text,'migracion_remisiones'),'APLICAR_ANTICIPO_REMISION','facturas_proveedor',d.id::text,
     jsonb_build_object('anticipo',a.id,'importe',cruce,'saldo_anticipo_previo',a.saldo,'proveedor',d.proveedor_id));
 end loop;
 if aplicado>0 then
  update public.facturas_proveedor set saldo=saldo-aplicado where id=d.id and saldo=d.saldo;
  if not found then raise exception 'Remisión modificada'; end if;
 end if;
 return aplicado;
end $$;
revoke all on function kora_private.compensar_remision(uuid) from public,authenticated,anon;

-- El total fiscal queda en cero. La recepción directa y B2B ya graba
-- valor_remision_definitiva al clasificar por primera vez la compra.
create function kora_private.reconocer_remision_proveedor()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 update public.facturas_proveedor set saldo=new.valor_remision_definitiva
 where id=new.id and saldo=0 and total=0;
 if not found then raise exception 'La remisión ya tiene saldo'; end if;
 perform kora_private.compensar_remision(new.id);
 return new;
end $$;
revoke all on function kora_private.reconocer_remision_proveedor() from public,authenticated,anon;
create trigger reconocer_remision_proveedor after update of origen_registro on public.facturas_proveedor
 for each row when (new.origen_registro='remision_definitiva' and old.origen_registro is distinct from new.origen_registro)
 execute function kora_private.reconocer_remision_proveedor();

-- Solo el conjunto autorizado. La huella incluye importes y anticipos disponibles.
do $historico$
declare
 r record; d record; aplicado numeric; suma numeric; antes numeric; huella text;
begin
 if not exists(select from public.facturas_proveedor where origen_registro='remision_definitiva') then return; end if;
 select h.huella into huella from (select md5(string_agg(concat_ws('|',id,proveedor_id,numero,fecha,valor_remision_definitiva,total,saldo,huella_remision_definitiva),';' order by id)) as huella from public.facturas_proveedor where origen_registro='remision_definitiva' or (origen_registro='anticipo_proveedor' and saldo<0 and proveedor_id in(select proveedor_id from public.facturas_proveedor where origen_registro='remision_definitiva'))) h;
 if huella is distinct from '3847d77c7ee88d78425fa4c029b9eb54' then raise exception 'Revisar cambios en documentos o anticipos'; end if;
 if exists(select from public.facturas_proveedor f where origen_registro='remision_definitiva'
    and (total<>0 or saldo<>0 or exists(select from public.pagos_proveedor p where p.factura_id=f.id)
    or exists(select from public.retenciones_factura_proveedor t where t.factura_id=f.id))) then
   raise exception 'Remisión ya gestionada'; end if;
 for r in select proveedor_id,sum(valor_remision_definitiva) valor from public.facturas_proveedor
   where origen_registro='remision_definitiva' group by proveedor_id
 loop
  select sum(saldo) into antes from public.facturas_proveedor where proveedor_id=r.proveedor_id;
  suma:=0;
  for d in select id,valor_remision_definitiva valor from public.facturas_proveedor
    where proveedor_id=r.proveedor_id and origen_registro='remision_definitiva' order by fecha,id
  loop
   update public.facturas_proveedor set saldo=d.valor where id=d.id;
   aplicado:=kora_private.compensar_remision(d.id);
   suma:=suma+aplicado;
   insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
    values('migracion_remisiones','RECONOCER_REMISION_PROVEEDOR','facturas_proveedor',d.id::text,
     jsonb_build_object('total',d.valor,'anticipo_aplicado',aplicado,'saldo_final',d.valor-aplicado));
  end loop;
  if (select sum(saldo) from public.facturas_proveedor where proveedor_id=r.proveedor_id) is distinct from antes+r.valor
    or (select sum(saldo) from public.facturas_proveedor where proveedor_id=r.proveedor_id and origen_registro='remision_definitiva') is distinct from r.valor-suma
  then raise exception 'No cuadra el saldo del proveedor'; end if;
 end loop;
end $historico$;
set constraints all immediate;
alter table public.facturas_proveedor validate constraint remision_proveedor_con_deuda;
