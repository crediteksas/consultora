create table public.factura_proveedor_evidencia (
  factura_id uuid primary key references public.facturas_proveedor(id),
  carga_id uuid not null unique,
  cufe text not null unique check (cufe ~ '^[0-9a-f]{96}$'),
  pdf_path text generated always as ('compras/evidencia/' || factura_id::text || '/' || carga_id::text || '.pdf') stored,
  xml_path text generated always as ('compras/evidencia/' || factura_id::text || '/' || carga_id::text || '.xml') stored,
  registrado_por uuid not null default auth.uid(),
  registrado_en timestamptz not null default now()
);

alter table public.factura_proveedor_evidencia enable row level security;
revoke all on public.factura_proveedor_evidencia from public, anon, authenticated;
grant select on public.factura_proveedor_evidencia to authenticated;
grant insert (factura_id, carga_id, cufe) on public.factura_proveedor_evidencia to authenticated;

-- Existing private bucket policies allow central read/insert under compras/.
-- Keep evidence immutable even if the bucket gains broader policies later.
create policy factura_evidencia_storage_no_update on storage.objects as restrictive
for update to authenticated
using (bucket_id <> 'proveedores-soportes-privados' or name not like 'compras/evidencia/%')
with check (bucket_id <> 'proveedores-soportes-privados' or name not like 'compras/evidencia/%');

create policy factura_evidencia_storage_no_delete on storage.objects as restrictive
for delete to authenticated
using (bucket_id <> 'proveedores-soportes-privados' or name not like 'compras/evidencia/%');

create policy factura_evidencia_central_lectura on public.factura_proveedor_evidencia
for select to authenticated using ((select public.es_central()));

create policy factura_evidencia_central_alta on public.factura_proveedor_evidencia
for insert to authenticated with check (
  (select public.es_central()) and registrado_por = (select auth.uid())
  and exists (
    select 1 from public.facturas_proveedor f where f.id = factura_id and f.total > 0
    and coalesce(f.origen_registro, '') not in ('saldo_inicial', 'ajuste_gerencia', 'anticipo_proveedor')
  )
  and (
    select count(*) from storage.objects o
    where o.bucket_id = 'proveedores-soportes-privados'
      and o.name in (pdf_path, xml_path)
      and o.owner_id = (select auth.uid())::text
  ) = 2
);
