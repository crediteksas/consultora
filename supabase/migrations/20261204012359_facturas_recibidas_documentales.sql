create table public.facturas_recibidas_documentales (
  id uuid primary key,
  proveedor_id uuid not null references public.proveedores(id),
  cufe text not null unique check (cufe ~ '^[0-9a-f]{96}$'),
  folio text not null check (length(folio) between 1 and 80),
  folio_clave text generated always as (regexp_replace(upper(folio), '[^A-Z0-9]', '', 'g')) stored,
  fecha_emision date not null,
  nit_emisor text not null check (nit_emisor ~ '^[0-9]{5,15}$'),
  nit_receptor text not null check (nit_receptor = '901259859'),
  iva numeric(16,2) not null check (iva >= 0),
  total numeric(16,2) not null check (total > 0 and iva <= total),
  pdf_path text generated always as ('compras/evidencia/historico/' || id::text || '.pdf') stored,
  xml_path text generated always as ('compras/evidencia/historico/' || id::text || '.xml') stored,
  registrado_por uuid not null default auth.uid(),
  registrado_en timestamptz not null default now(),
  unique (proveedor_id, folio_clave)
);

comment on table public.facturas_recibidas_documentales is
  'Archivo fiscal documental. No forma parte de cartera, compras operativas, inventario, caja ni retenciones.';

alter table public.facturas_recibidas_documentales enable row level security;
revoke all on public.facturas_recibidas_documentales from public, anon, authenticated;
grant select on public.facturas_recibidas_documentales to authenticated;
grant insert (id, proveedor_id, cufe, folio, fecha_emision, nit_emisor, nit_receptor, iva, total)
on public.facturas_recibidas_documentales to authenticated;

create policy recibidas_documentales_lectura on public.facturas_recibidas_documentales
for select to authenticated using ((select public.es_central()));

create policy recibidas_documentales_alta on public.facturas_recibidas_documentales
for insert to authenticated with check (
  (select public.es_central()) and registrado_por = (select auth.uid())
  and fecha_emision <= (now() at time zone 'America/Bogota')::date
  and exists (
    select 1 from public.proveedores p
    where p.id = proveedor_id
      and regexp_replace(split_part(coalesce(p.nit, ''), '-', 1), '[^0-9]', '', 'g') = nit_emisor
  )
  and not exists (
    select 1 from public.facturas_proveedor f
    where f.proveedor_id = facturas_recibidas_documentales.proveedor_id
      and (regexp_replace(upper(f.numero), '[^A-Z0-9]', '', 'g') = folio_clave
        or substring(f.numero from '([0-9]+)[[:space:]]*$') = substring(folio from '([0-9]+)[[:space:]]*$'))
  )
  and not exists (
    select 1 from public.factura_proveedor_evidencia e where lower(e.cufe) = facturas_recibidas_documentales.cufe
  )
  and (
    select count(*) from storage.objects o
    where o.bucket_id = 'proveedores-soportes-privados'
      and o.name in (pdf_path, xml_path)
      and o.owner_id = (select auth.uid())::text
  ) = 2
);
