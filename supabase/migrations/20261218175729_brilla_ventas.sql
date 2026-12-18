-- Fase 1 · Solo Ventas y Caja de tiendas propias. Registro y revisión de entregas.
begin;
-- No instalar si otro cambio ha desactivado o reordenado la protección de caja.
do $orden$
begin
 if not exists (select 1 from pg_trigger where tgrelid='public.ventas'::regclass
    and tgname='caja_ciclo_ventas' and tgname > 'b_brilla_fecha_entrega'::name
    and tgenabled in ('O','A') and (tgtype & 7)=7 and tgqual is null
    and tgfoid='public.caja_guardar_movimiento()'::regprocedure)
 then raise exception 'Falta el control de caja previo a la inserción de ventas. Revisa su orden.'; end if;
end $orden$;
create schema brilla_priv;
revoke all on schema brilla_priv from public, anon, authenticated;
do $financieras$
declare anterior text;
begin
 select pg_get_expr(conbin,conrelid) into strict anterior from pg_constraint
 where conrelid='public.creditos'::regclass and conname='creditos_financiera_check' and contype='c';
 execute format('alter table public.creditos drop constraint creditos_financiera_check, add constraint creditos_financiera_check check ((%s) or financiera=%L)', anterior, 'brilla');
end $financieras$;
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('brilla-vouchers','brilla-vouchers',false,10485760,array['application/pdf','image/png','image/jpeg']);
create policy brilla_adjuntar on storage.objects for insert to authenticated
with check (bucket_id='brilla-vouchers' and split_part(name,'/',1)=auth.uid()::text
  and name ~ '^[a-f0-9-]{36}/[a-f0-9-]{36}/[a-f0-9]{64}\.(pdf|png|jpg)$'
  and (public.tienda_actual() is not null or public.es_central()));

-- La autorización de Retail y la visibilidad de la solicitud se comprueban en cada lectura.
create policy brilla_revisar on storage.objects for select to authenticated
using (bucket_id='brilla-vouchers' and (select public.puede_autorizar_venta_excepcional())
  and exists (select 1 from public.ventas_autorizaciones a
   where a.estado='pendiente' and a.credito->>'financiera'='brilla'
   and a.credito->>'soporte_brilla'=objects.name and a.creado_por::text=objects.owner_id
   and a.id::text=split_part(objects.name,'/',2)));

create table brilla_priv.operaciones (
 solicitud uuid primary key references public.ventas_autorizaciones(id),
 venta uuid unique references public.ventas(id), fuente_nova uuid not null,
 voucher text not null check (voucher ~ '^[A-Z0-9][A-Z0-9-]{0,59}$'),
 entrega date not null check(isfinite(entrega)),
 vigencia date not null check(isfinite(vigencia)), soporte text unique not null,
 aporte numeric not null check(aporte>=0 and aporte=trunc(aporte)),
 financiado numeric not null check(financiado>=1 and financiado=trunc(financiado) and financiado<1e12),
 costo numeric generated always as (round(financiado/20,2)) stored,
 neto numeric generated always as (financiado-round(financiado/20,2)) stored,
 rechazada boolean not null default false
);
create unique index brilla_un_voucher on brilla_priv.operaciones(voucher) where not rechazada;
alter table brilla_priv.operaciones enable row level security;
revoke all on all tables in schema brilla_priv from public,anon,authenticated;

-- El resultado de otros prestamistas no decide la autorización Brilla.
create function brilla_priv.registrar() returns trigger language plpgsql security definer set search_path='' as $$
declare c jsonb:=new.credito; n uuid; ruta text:=c->>'soporte_brilla'; a numeric; f numeric; medio text;
begin
 if tg_op='INSERT' then
  if coalesce(c->>'fecha_entrega','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (c->>'fecha_entrega')::date>(now() at time zone 'America/Bogota')::date then
    raise exception 'Selecciona la fecha real de entrega. No puede ser futura.';
  end if;
  if new.tipo<>'credito' or new.creado_por is distinct from auth.uid() or not exists(
    select 1 from public.tiendas_operativas where codigo=new.tienda_codigo
  ) then raise exception 'Brilla requiere una tienda propia'; end if;
  select source_id into n from public.nova_retail_cases where cliente_id=new.cliente_id
   and store_code=new.tienda_codigo order by updated_at desc nulls last,source_id limit 1;
  if n is null or public.nova_retail_consent_current(n) is not true or not exists(
   select 1 from public.referencias where cliente_id=new.cliente_id and btrim(nombre)<>'' and btrim(telefono)<>''
  ) then raise exception 'Completa el registro de NOVA, la autorización de datos y las referencias'; end if;
  if ruta is null or ruta !~ ('^'||new.creado_por||'/'||new.id||'/[a-f0-9]{64}\.(pdf|jpg|png)$')
    or not exists(select 1 from storage.objects where bucket_id='brilla-vouchers' and name=ruta
       and owner_id=new.creado_por::text and (metadata->>'size')::bigint between 1 and 10485760)
    then raise exception 'Adjunta el voucher de esta venta'; end if;
  a:=(c->>'cuota_inicial')::numeric; f:=(c->>'valor_esperado')::numeric; medio:=c->>'medio_pago_complementario';
  if new.total is null or a+f is distinct from new.total or coalesce((c->>'plazo_meses')::int,0) not between 1 and 999
    or (a>0 and (coalesce(medio,'') not in ('efectivo','transferencia','tarjeta','otro')
      or (medio<>'efectivo' and coalesce(btrim(c->>'referencia_pago_complementario'),'')='')))
    or (a=0 and medio is not null) then raise exception 'Revisa las cuotas, el financiado y el aporte'; end if;
  if exists(select 1 from brilla_priv.operaciones where voucher=upper(btrim(c->>'voucher')) and not rechazada)
    then raise exception 'Voucher Brilla ya registrado. Consulta la venta antes de continuar.'; end if;
  insert into brilla_priv.operaciones(solicitud,fuente_nova,voucher,entrega,vigencia,soporte,aporte,financiado)
    values(new.id,n,upper(btrim(c->>'voucher')),(c->>'fecha_entrega')::date,(c->>'vigencia')::date,ruta,a,f);
 elsif new.estado='rechazada' then
  update brilla_priv.operaciones set rechazada=true where solicitud=new.id and venta is null;
 end if;
 if new.estado in ('registrada','aprobada') then
  update brilla_priv.operaciones o set venta=v.id from public.ventas v join public.creditos cr on cr.venta_id=v.id
   where o.solicitud=new.id and not o.rechazada and v.id=(new.resultado->>'venta_id')::uuid
    and v.cliente_id=new.cliente_id and v.tienda_codigo=new.tienda_codigo and v.fecha=o.entrega and v.total=o.aporte+o.financiado
    and cr.financiera='brilla' and cr.medio_pago_complementario is not distinct from nullif(c->>'medio_pago_complementario','')
    and cr.valor_esperado_financiera=o.financiado and cr.cuota_inicial=o.aporte;
  if not found then raise exception 'El crédito Brilla no coincide con la venta'; end if;
 end if;
 return new;
end $$;
create trigger brilla_registro after insert or update of estado,resultado on public.ventas_autorizaciones
 for each row when (new.credito->>'financiera'='brilla') execute function brilla_priv.registrar();

create function brilla_priv.respaldo() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from brilla_priv.operaciones where venta=new.venta_id
     and aporte=new.cuota_inicial and financiado=new.valor_esperado_financiera)
    or (select count(*) from public.creditos where venta_id=new.venta_id)<>1
 then raise exception 'Falta vincular un único crédito con su voucher Brilla'; end if;
 return new;
end $$;
create constraint trigger brilla_soporte after insert or update on public.creditos deferrable initially deferred
 for each row when (new.financiera='brilla') execute function brilla_priv.respaldo();

-- Una entrega anterior entra por la autorización de Retail. Nunca se contabiliza como una venta nueva de hoy.
do $registro$
declare
 fn regprocedure:='public.registrar_venta_con_autorizacion(uuid,text,text,uuid,jsonb,jsonb,text)'::regprocedure;
 def text:=pg_get_functiondef(fn);
 actual text:=$antes$if (revision->>'requiere_autorizacion')::boolean then$antes$;
 propuesta text:=$despues$if (revision->>'requiere_autorizacion')::boolean or
   (p_tipo='credito' and p_credito->>'financiera'='brilla'
    and (p_credito->>'fecha_entrega')::date < (now() at time zone 'America/Bogota')::date) then$despues$;
begin
 if length(def)-length(replace(def,actual,''))<>length(actual) then
   raise exception 'Cambió el registro de ventas. Verifica el paso a autorización.';
 end if;
 execute replace(def,actual,propuesta);
end $registro$;

-- Después de a_fecha_venta_registrada y antes de caja_ciclo_ventas. Se mantienen los controles de cierre.
create function brilla_priv.fecha_entrega() returns trigger language plpgsql security definer set search_path='' as $$
declare dia date;
begin
 select o.entrega into dia from brilla_priv.operaciones o
 join public.ventas_autorizaciones a on a.id=o.solicitud
 -- El RPC de aprobación pasa r.id como p_registro_id. Una venta inmediata recibe otro UUID.
 where o.solicitud=new.id and a.credito->>'financiera'='brilla' and o.venta is null and not o.rechazada and a.estado='pendiente'
   and a.cliente_id=new.cliente_id and a.tienda_codigo=new.tienda_codigo;
 if found then new.fecha:=dia; end if;
 return new;
end $$;
create trigger b_brilla_fecha_entrega before insert on public.ventas
 for each row when (new.tipo='credito') execute function brilla_priv.fecha_entrega();

revoke all on all functions in schema brilla_priv from public,anon,authenticated;

-- Cambiar solo el predicado del medio de pago. Conservar la firma, permisos
-- y el resto de la definición que ya existe en cada entorno.
do $ajuste$
declare
 fn regprocedure;
 anterior text:=$antes$lower(coalesce(c.financiera,''))='addi' and c.medio_pago_complementario is not null and c.medio_pago_complementario<>'efectivo'$antes$;
 nuevo text:=$despues$lower(coalesce(c.financiera,'')) in ('addi','brilla') and c.medio_pago_complementario is not null and c.medio_pago_complementario<>'efectivo'$despues$;
 definicion text;
begin
 foreach fn in array array[
  'public.obtener_cuadre_caja(text,date)'::regprocedure,
  'public.cerrar_caja(text,date,numeric,text)'::regprocedure,
  'public.caja_componentes_rango(text,date,date)'::regprocedure
 ] loop
  definicion:=pg_get_functiondef(fn);
  if (length(definicion)-length(replace(definicion,anterior,'')))<>length(anterior) then
    raise exception 'La regla de caja de % cambió. Revisa antes de integrar.',fn;
  end if;
  execute replace(definicion,anterior,nuevo);
 end loop;
end $ajuste$;
commit;
