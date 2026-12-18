-- Complemento acotado al fixture de Cartera y Caja, sin datos operativos.
alter table storage.objects add column bucket_id text, add column name text, add column metadata jsonb, add column owner_id text;
alter table storage.buckets alter column id type text using id::text, add column name text, add column public boolean, add column file_size_limit bigint, add column allowed_mime_types text[];
alter table public.creditos add constraint creditos_financiera_check check(financiera in ('payjoy','krediya','alocredit','addi','ecredit'));
alter table public.ventas_autorizaciones alter column id type uuid using gen_random_uuid(),add primary key(id),add column credito jsonb,add column estado text,add column resultado jsonb,add column creado_por uuid,add column tienda_codigo text,add column cliente_id uuid,add column tipo text,add column items jsonb,add column total numeric,add column detalle jsonb,add column nota text,add column consecutivo_venta bigint,add column creado_en timestamptz default now(), add column resuelto_por uuid, add column resuelto_en timestamptz,add column motivo text;
alter table public.productos add column nombre text;
alter table public.unidades add column precio_tienda numeric;
create function public.tienda_actual() returns text language sql stable security definer set search_path='' as $$select tienda_codigo from public.perfiles where id=auth.uid() and activo$$;
create function public.puede_autorizar_venta_excepcional() returns boolean language sql stable as $$select public.es_central()$$;
grant execute on function public.puede_autorizar_venta_excepcional(),public.tienda_actual() to authenticated;
drop trigger caja_ciclo_ventas on public.ventas;
CREATE TRIGGER caja_ciclo_ventas BEFORE INSERT OR DELETE OR UPDATE OF total, tipo, fecha, tienda_codigo, anulada ON public.ventas FOR EACH ROW EXECUTE FUNCTION caja_guardar_movimiento();
