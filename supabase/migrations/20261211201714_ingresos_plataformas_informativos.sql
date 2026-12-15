-- Archivo documental de consulta. No FK, disparadores ni escrituras al libro operativo.
create table public.ingresos_plataformas_extractos (
  id uuid primary key default gen_random_uuid(),
  cuenta_referencia text not null check (length(cuenta_referencia) between 1 and 80),
  mes date not null check (extract(day from mes)=1),
  archivo text not null check (length(archivo) between 1 and 200),
  archivo_sha256 text not null check (archivo_sha256 ~ '^[a-f0-9]{64}$'),
  contenido_sha256 text not null check (contenido_sha256 ~ '^[a-f0-9]{64}$'),
  cantidad integer not null check (cantidad between 0 and 10000),
  abonos jsonb not null check (jsonb_typeof(abonos)='array' and jsonb_array_length(abonos)=cantidad),
  creado_en timestamptz not null default now(),
  unique(cuenta_referencia,mes),
  unique(cuenta_referencia,archivo_sha256)
);
comment on table public.ingresos_plataformas_extractos is
  'Archivo informativo privado: no afecta saldos, caja, cartera, cobros ni liquidaciones. Importación administrada e idempotente por cuenta/mes. Solo abonos documentales identificados o pendientes de identificar.';
alter table public.ingresos_plataformas_extractos enable row level security;
revoke all on public.ingresos_plataformas_extractos from public,anon,authenticated,service_role,kora_cartera_session,kora_cartera_operator;
grant select on public.ingresos_plataformas_extractos to authenticated;
create policy ingresos_plataformas_lectura on public.ingresos_plataformas_extractos
for select to authenticated using (exists (
  select 1 from public.perfiles p where p.id=(select auth.uid()) and p.activo
  and ((p.id='6de0ad26-64af-4966-8cd9-d468880af627'::uuid and p.rol='gerencia')
    or (p.id='d1782db6-bacc-4caf-af6f-ce1b8d1c0391'::uuid and p.rol='auditoria'))
));
create policy cartera_dedicated_deny on public.ingresos_plataformas_extractos
as restrictive for all to authenticated
using (not (select kora_cartera_policy.cartera_principal_restringido()))
with check (not (select kora_cartera_policy.cartera_principal_restringido()));
