-- La entrega y el voucher originales permanecen en operaciones.
-- La fecha contable sólo se establece dentro de la autorización de Gerencia.
alter table brilla_priv.operaciones add column fecha_contable date
 check (fecha_contable is null or fecha_contable > entrega);

do $patch$
declare f regprocedure; s text; a text; b text;
begin
 f:='brilla_priv.fecha_entrega()'::regprocedure;
 s:=pg_get_functiondef(f);
 a:='select o.entrega into dia';
 b:='select coalesce(o.fecha_contable,o.entrega) into dia';
 if strpos(s,a)=0 then raise exception 'Revisar fecha Brilla'; end if;
 execute replace(s,a,b);
 f:='brilla_priv.registrar()'::regprocedure;
 s:=pg_get_functiondef(f);
 a:='v.fecha=o.entrega and v.total';
 b:='v.fecha=coalesce(o.fecha_contable,o.entrega) and v.total';
 if strpos(s,a)=0 then raise exception 'Revisar respaldo Brilla'; end if;
 execute replace(s,a,b);
end $patch$;

create function public.autorizar_brilla_extemporanea(p_id uuid,p_motivo text,p_fecha date)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
 r public.ventas_autorizaciones;
 o brilla_priv.operaciones;
 hoy date:=(now() at time zone 'America/Bogota')::date;
 cierre date;
 respuesta jsonb;
begin
 if public.puede_autorizar_venta_excepcional() is not true
    or not exists(select from public.perfiles where id=auth.uid() and activo and rol='gerencia')
 then raise exception 'Solo Gerencia puede autorizar una entrega Brilla extemporánea'; end if;
 select * into r from public.ventas_autorizaciones where id=p_id for update;
 if not found or r.tipo is distinct from 'credito' or r.credito->>'financiera' is distinct from 'brilla'
 then raise exception 'Se requiere una solicitud Brilla'; end if;
 select * into o from brilla_priv.operaciones where solicitud=p_id for update;
 if not found or o.rechazada then raise exception 'Voucher Brilla no disponible'; end if;
 if r.estado='aprobada' and o.venta=p_id and o.fecha_contable is not null then return r.resultado; end if;
 if r.estado is distinct from 'pendiente' or o.venta is not null or o.fecha_contable is not null
 then raise exception 'La solicitud ya fue resuelta. Actualiza la lista'; end if;
 if p_fecha is distinct from hoy or o.entrega>=hoy then raise exception 'Actualiza la fecha de contabilización'; end if;
 if length(btrim(coalesce(p_motivo,''))) not between 5 and 300 then raise exception 'Indica un motivo de 5 a 300 caracteres'; end if;
 if o.entrega is distinct from (r.credito->>'fecha_entrega')::date
 or o.voucher is distinct from upper(btrim(r.credito->>'voucher'))
 or o.soporte is distinct from r.credito->>'soporte_brilla'
 or o.aporte+o.financiado is distinct from r.total
 or not exists(select from storage.objects where bucket_id='brilla-vouchers' and name=o.soporte
 and owner_id=r.creado_por::text and (metadata->>'size')::bigint between 1 and 10485760)
 then raise exception 'Verifica el voucher y los valores de la solicitud'; end if;
 perform public.caja_exigir_apertura(r.tienda_codigo,hoy,false);
 select max(fecha) into cierre from public.caja_cortes where tienda_codigo=r.tienda_codigo
  and fecha>=o.entrega and estado in ('validada','autorizada');
 if cierre is null or cierre>=hoy then raise exception 'No corresponde una contabilización extemporánea en esta fecha'; end if;
 update brilla_priv.operaciones set fecha_contable=hoy where solicitud=p_id;
 respuesta:=public.resolver_autorizacion_venta(p_id,true,
   format('Brilla extemporánea · entrega %s · cierre %s · contabilizada %s · %s',o.entrega,cierre,hoy,btrim(p_motivo)));
 if not exists(select from brilla_priv.operaciones b join public.ventas v on v.id=b.venta
    where b.solicitud=p_id and b.venta=p_id and v.fecha=hoy and v.consecutivo=r.consecutivo_venta and v.total=r.total)
 then raise exception 'No fue posible confirmar la contabilización de Brilla'; end if;
 return respuesta;
end $fn$;
revoke all on function public.autorizar_brilla_extemporanea(uuid,text,date) from public,anon,authenticated,service_role;
grant execute on function public.autorizar_brilla_extemporanea(uuid,text,date) to authenticated;
