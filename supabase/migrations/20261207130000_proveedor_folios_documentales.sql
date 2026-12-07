begin;

create table public.proveedor_folios_documentales (
  id uuid primary key default gen_random_uuid(),
  proveedor_id uuid not null references public.proveedores(id),
  cufe text not null unique check (cufe ~ '^[0-9a-f]{96}$'),
  folio text not null check (length(folio) between 1 and 80 and folio ~ '[A-Za-z0-9]'),
  folio_clave text generated always as (regexp_replace(upper(folio), '[^A-Z0-9]', '', 'g')) stored,
  fecha_emision date not null,
  total numeric(16,2) not null check (total > 0 and total < 1e14),
  retefuente_documental numeric(16,2) check (retefuente_documental between 0 and total),
  retefuente_calculada numeric(16,2) check (retefuente_calculada between 0 and total),
  fuente text not null check (length(trim(fuente)) between 1 and 500),
  archivo_historico_id uuid unique references public.facturas_recibidas_documentales(id),
  pdf_sha256 text check (pdf_sha256 ~ '^[0-9a-f]{64}$'),
  pdf_path text generated always as (
    case when pdf_sha256 is null then null
      when archivo_historico_id is not null then 'compras/evidencia/historico/' || archivo_historico_id::text || '.pdf'
      else 'compras/evidencia/complementario/' || proveedor_id::text || '/' || cufe || '/' || pdf_sha256 || '.pdf'
    end) stored,
  registrado_por uuid not null,
  registrado_en timestamptz not null default now(),
  documentado_por uuid,
  documentado_en timestamptz,
  constraint folio_documental_tipo check (
    num_nonnulls(retefuente_documental, retefuente_calculada) = 1
    and (retefuente_documental is not null) = (pdf_sha256 is not null)
    and (retefuente_documental is not null) = (documentado_por is not null)
    and (retefuente_documental is not null) = (documentado_en is not null)
    and (archivo_historico_id is null or pdf_sha256 is not null)
  ),
  unique (proveedor_id, folio_clave)
);
comment on table public.proveedor_folios_documentales is
  'Evidencia y referencias para informes de proveedores. El archivo es independiente de compras, saldos y certificados.';

alter table public.proveedor_folios_documentales enable row level security;
revoke all on public.proveedor_folios_documentales from public, anon, authenticated, service_role;
grant select on public.proveedor_folios_documentales to authenticated;
create policy folios_documentales_lectura on public.proveedor_folios_documentales
  for select to authenticated using ((select public.es_central()));
create policy cartera_dedicated_deny on public.proveedor_folios_documentales
  as restrictive for all to authenticated
  using (not (select kora_cartera_policy.cartera_principal_restringido()))
  with check (not (select kora_cartera_policy.cartera_principal_restringido()));

-- The existing bucket authorizes central inserts/reads and prevents overwrites
-- and deletes everywhere under compras/evidencia/. Narrow the new prefix.
create policy proveedor_folios_storage on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'proveedores-soportes-privados' or name not like 'compras/evidencia/complementario/%'
    or not (select kora_cartera_policy.cartera_principal_restringido()))
  with check (bucket_id <> 'proveedores-soportes-privados' or name not like 'compras/evidencia/complementario/%'
    or (not (select kora_cartera_policy.cartera_principal_restringido())
      and name ~ '^compras/evidencia/complementario/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{96}/[0-9a-f]{64}[.]pdf$'
      and owner_id = (select auth.uid())::text));

create function public.registrar_folio_documental_proveedor(
  p_proveedor_id uuid, p_cufe text, p_folio text, p_fecha_emision date, p_total numeric,
  p_retefuente_documental numeric, p_retefuente_calculada numeric, p_fuente text,
  p_pdf_sha256 text, p_archivo_historico_id uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  clave text := lower(trim(p_cufe));
  folio_visible text := trim(p_folio);
  folio_normalizado text := regexp_replace(upper(folio_visible), '[^A-Z0-9]', '', 'g');
  fuente_visible text := trim(p_fuente);
  huella text := lower(trim(p_pdf_sha256));
  retencion numeric := coalesce(p_retefuente_documental, p_retefuente_calculada);
  ruta text;
  anterior public.proveedor_folios_documentales%rowtype;
  historico public.facturas_recibidas_documentales%rowtype;
begin
  if actor is null or public.es_central() is not true
    or kora_cartera_policy.cartera_principal_restringido() is not false then
    raise exception 'Se requiere acceso central a proveedores' using errcode = '42501';
  end if;
  if p_proveedor_id is null or clave is null or clave !~ '^[0-9a-f]{96}$'
    or folio_visible is null or length(folio_visible) not between 1 and 80 or folio_normalizado = ''
    or p_fecha_emision is null or not isfinite(p_fecha_emision)
    or p_fecha_emision > (now() at time zone 'America/Bogota')::date
    or p_total is null or p_total <= 0 or p_total >= 1e14 or p_total <> round(p_total, 2)
    or num_nonnulls(p_retefuente_documental, p_retefuente_calculada) <> 1
    or retencion < 0 or retencion > p_total or retencion <> round(retencion, 2)
    or fuente_visible is null or length(fuente_visible) not between 1 and 500
    or (huella is not null and huella !~ '^[0-9a-f]{64}$')
    or (p_retefuente_documental is not null) <> (huella is not null)
    or (p_archivo_historico_id is not null and huella is null) then
    raise exception 'Verifica la identidad, importes, fuente y soporte del folio' using errcode = '22023';
  end if;
  -- Two simultaneous first submissions for the same CUFE see a single result.
  perform pg_advisory_xact_lock(hashtextextended(clave, 0));
  select * into anterior from public.proveedor_folios_documentales where cufe = clave for update;
  if found then
    if anterior.proveedor_id <> p_proveedor_id or anterior.folio_clave <> folio_normalizado
      or anterior.total <> p_total or anterior.fecha_emision <> p_fecha_emision then
      raise exception 'El CUFE ya está registrado con otra identidad o importe' using errcode = '23505';
    end if;
    if anterior.fuente = fuente_visible and anterior.pdf_sha256 is not distinct from huella
      and anterior.archivo_historico_id is not distinct from p_archivo_historico_id
      and anterior.retefuente_documental is not distinct from p_retefuente_documental
      and anterior.retefuente_calculada is not distinct from p_retefuente_calculada then
      return anterior.id;
    end if;
    if anterior.retefuente_documental is not null or p_retefuente_documental is null then
      raise exception 'El registro existente tiene otra evidencia o valor' using errcode = '23505';
    end if;
  end if;

  if exists (
    select 1 from public.facturas_recibidas_documentales h
    where h.proveedor_id = p_proveedor_id and h.folio_clave = folio_normalizado and h.cufe <> clave
  ) then
    raise exception 'El folio histórico tiene otro CUFE' using errcode = '23505';
  end if;
  select * into historico from public.facturas_recibidas_documentales where cufe = clave;
  if found and (historico.proveedor_id <> p_proveedor_id or historico.folio_clave <> folio_normalizado
    or historico.total <> p_total or historico.fecha_emision <> p_fecha_emision) then
    raise exception 'Los datos difieren del documento histórico' using errcode = '22023';
  end if;
  if p_archivo_historico_id is not null and p_archivo_historico_id is distinct from historico.id then
    raise exception 'El archivo histórico indicado no corresponde al folio' using errcode = '22023';
  end if;
  if historico.id is not null and huella is not null and p_archivo_historico_id is null then
    raise exception 'Vincula el PDF guardado en el archivo histórico' using errcode = '22023';
  end if;
  if huella is not null then
    ruta := coalesce(historico.pdf_path, 'compras/evidencia/complementario/' ||
      p_proveedor_id::text || '/' || clave || '/' || huella || '.pdf');
    -- SHA-256 is computed from the original bytes by the uploader. Verify the
    -- private immutable object, owner and upload metadata before linking it.
    if not exists (
      select 1 from storage.objects o where o.bucket_id = 'proveedores-soportes-privados'
        and o.name = ruta and (p_archivo_historico_id is not null or o.owner_id = actor::text)
        and o.metadata->>'mimetype' = 'application/pdf'
        and coalesce((o.metadata->>'size')::bigint, 0) > 0
    ) then
      raise exception 'Falta el PDF original verificado en el archivo privado' using errcode = '22023';
    end if;
  end if;
  if anterior.id is not null then
    update public.proveedor_folios_documentales set retefuente_calculada = null,
      retefuente_documental = p_retefuente_documental, fuente = fuente_visible,
      pdf_sha256 = huella, archivo_historico_id = p_archivo_historico_id,
      documentado_por = actor, documentado_en = now() where id = anterior.id;
    return anterior.id;
  end if;
  insert into public.proveedor_folios_documentales
    (proveedor_id, cufe, folio, fecha_emision, total, retefuente_documental,
     retefuente_calculada, fuente, pdf_sha256, archivo_historico_id, registrado_por, documentado_por, documentado_en)
    values (p_proveedor_id, clave, folio_visible, p_fecha_emision, p_total, p_retefuente_documental,
      p_retefuente_calculada, fuente_visible, huella, p_archivo_historico_id, actor,
      case when huella is not null then actor end, case when huella is not null then now() end)
    returning id into anterior.id;
  return anterior.id;
end
$$;
revoke all on function public.registrar_folio_documental_proveedor(uuid,text,text,date,numeric,numeric,numeric,text,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.registrar_folio_documental_proveedor(uuid,text,text,date,numeric,numeric,numeric,text,text,uuid)
  to authenticated;
commit;
