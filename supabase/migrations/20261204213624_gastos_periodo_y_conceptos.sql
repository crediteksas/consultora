begin;

alter table public.gastos
  add column periodo_gasto date,
  add constraint gastos_periodo_primer_dia
    check (
      extract(day from periodo_gasto) = 1
      and periodo_gasto <= (created_at at time zone 'America/Bogota')::date
    ),
  add column fecha_resultado date generated always as (
    case
      when periodo_gasto is null then (created_at at time zone 'America/Bogota')::date
      when (created_at at time zone 'America/Bogota')::date < periodo_gasto + interval '1 month'
        then (created_at at time zone 'America/Bogota')::date
      else periodo_gasto
    end
  ) stored;

create index gastos_fecha_resultado_aprobados
  on public.gastos (fecha_resultado) where estado = 'aprobado';

insert into public.conceptos_gasto (nombre, activo, preautorizado)
select nuevo.nombre, true, false
from (values ('Seguridad social'), ('Contabilidad'), ('Administración'),
  ('Software y licencias'), ('Publicidad'), ('Bonos comerciales')) as nuevo(nombre)
where not exists (
  select 1 from public.conceptos_gasto c
  where lower(trim(c.nombre)) = lower(nuevo.nombre)
);

commit;
