// Solo para PGlite en memoria. Reproduce el flujo anterior con seis registros
// de liquidación y quince ventas de un único archivo ficticio.
import {readFileSync} from 'node:fs';
import {setupSQL, id, honor, motorola} from './krediya-pagamos-archivo.mjs';

const migration = name => readFileSync(new URL('../../../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
const states = migration('20260907173853_liquidaciones_calculo_antes_de_tesoreria');
const change = migration('20260907224158_aprobacion_independiente_cuentas');
const api = migration('20260910215916_liquidaciones_aprobacion_acceso_acotado');

export const root = id(20);
export const sibling = id(21);
export const manager = id(3);
export const legacySignature = 'd427f59f941a5182a5f8fa94e82afdf6';
export const publicName = 'public.aliados_cambiar_estado';
export const privateName = 'liquidaciones_api_private.cambiar_estado_liquidacion';
export const prefix = 'krediya_archivo_v1:';

// Se conservan las guardas de bonos y la trayectoria de la RPC original.
// Del parche de cuentas solo se aplica la sección correspondiente al cambio de estado.
export const legacySQL = `
${states.slice(states.indexOf('create function kora_private.proteger_bonos_pendientes()'))}
${change.slice(0,change.indexOf(" body:=pg_get_functiondef('kora_private.pendientes_tesoreria_liquidacion"))}
end;$migration$;
${api}
`;

export const baseSQL = `
${setupSQL}
${migration('20261224230000_krediya_pagamos_archivo')}
alter table public.liquidation_domain_events add unique(idempotency_key);
create or replace function public.tiene_capacidad_aliados(text) returns boolean language sql stable as $$
  select case $1
    when 'revisor' then current_setting('test.role',true) in ('revisor','aprobador')
    when 'aprobador' then current_setting('test.role',true)='aprobador'
    else false end
$$;
${legacySQL}
update public.liquidations l set idempotency_key=o.id from public.liquidation_operations o
 where l.id=o.liquidation_id and l.id<>'${root}';
insert into public.audit_log(usuario,accion,tabla,registro_id,detalle)
 select auth.uid(),case when id='${sibling}' then 'separar_comercio_pendiente' else 'krediya_separacion_automatica' end,
 'liquidations','${root}',jsonb_build_object('destino',id,'operacion',idempotency_key,'filas',1,'cola','auditoria')
 from public.liquidations where id<>'${root}';
`;

export const calculateSQL = `
select krediya_private.calcular_y_enviar_aprobacion('${root}');
${[honor,motorola].map(sale => `
select public.krediya_completar_pagamos('${sale.sale}','${sale.lot}',${sale.price},${sale.paid},'PAGAMOS en prueba local');
`).join('')}
`;

export const prepareSQL = `
${calculateSQL}
select public.aliados_cambiar_estado(id,'revisada','Revisión de prueba') from public.liquidations where estado='calculada';
select set_config('test.role','aprobador',false), set_config('test.actor','${manager}',false);
`;

export async function fingerprint(db) {
  const result = await db.query(`select l.id, l.estado, array_agg(o.id order by o.id) operaciones,
    l.total_pagar,l.total_pago_aliados,l.total_pago_tiendas,l.total_bonos,l.total_utilidad_creditek
    from public.liquidations l join public.liquidation_operations o on o.liquidation_id=l.id
    where l.plataforma='krediya' group by l.id order by l.id`);
  return result.rows.map(({id,estado,operaciones,...amounts})=>({
    id, estado, operaciones,
    ...Object.fromEntries(Object.entries(amounts).map(([key,value])=>[key,Number(value)]))
  }));
}
