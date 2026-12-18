import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const ventas=await readFile(new URL('../../releases/brilla-retail-20261218/ventas.sql', import.meta.url),'utf8');

const dia=(offset=0)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bogota'}).format(new Date(Date.now()+offset*86400000));
const uid='11111111-1111-4111-8111-111111111111';
const may='22222222-2222-4222-8222-222222222222';
const client='33333333-3333-4333-8333-333333333333';
const id=n=>'44444444-4444-4444-8444-'+String(n).padStart(12,'0');
const base=`
create role anon; create role authenticated; create schema auth; create schema storage;
create function auth.uid() returns uuid language sql as $$ select current_setting('test.uid')::uuid $$;
create function puede_autorizar_venta_excepcional() returns bool language sql as $$ select auth.uid()='${may}'::uuid $$;
create function tienda_actual() returns text language sql as $$ select 'T1'::text $$;
create function es_central() returns bool language sql as $$ select false $$;
create function tiene_capacidad_aliados(text) returns bool language sql as $$select true$$;
create table storage.objects(bucket_id text,name text,owner_id text,metadata jsonb);
create table storage.buckets(id text,name text,public bool,file_size_limit int,allowed_mime_types text[]);
create function public.registrar_venta_con_autorizacion(uuid,text,p_tipo text,uuid,jsonb,p_credito jsonb,text)
 returns boolean language plpgsql as $$
 declare revision jsonb:='{"requiere_autorizacion":false}';
 begin
  if (revision->>'requiere_autorizacion')::boolean then return true; end if;
  return false;
 end $$;
create table ventas_autorizaciones(id uuid primary key,credito jsonb,estado text,resultado jsonb,tipo text,tienda_codigo text,creado_por uuid,cliente_id uuid,total numeric);
create table ventas(id uuid primary key,cliente_id uuid,tienda_codigo text,total numeric,fecha date,consecutivo bigint,anulada bool default false,tipo text default 'credito');
create function public.caja_guardar_movimiento() returns trigger language plpgsql as $$begin return new; end$$;
create trigger caja_ciclo_ventas before insert on ventas for each row execute function public.caja_guardar_movimiento();
create table creditos(venta_id uuid,financiera text constraint creditos_financiera_check check (financiera='addi'),valor_esperado_financiera numeric,cuota_inicial numeric,medio_pago_complementario text);
${['obtener_cuadre_caja(text,date)','cerrar_caja(text,date,numeric,text)','caja_componentes_rango(text,date,date)'].map(f=>`
 create function public.${f} returns numeric language sql as $$
 select coalesce(sum(case when lower(coalesce(c.financiera,''))='addi' and c.medio_pago_complementario is not null and c.medio_pago_complementario<>'efectivo' then 0 else c.cuota_inicial end),0)
 from public.creditos c $$;`).join('\n')}
create table cobros_deposits(id uuid primary key,importe numeric,fecha date,referencia text,estado text,fuente_tipo text,plataforma text constraint cobros_deposits_plataforma_check check (plataforma='addi'));
create table cobros_allocations(deposit_id uuid,estado text);
create table banco_creditek_movimientos(fuente_tabla text,fuente_id uuid,tipo text,monto numeric);
create table tiendas_operativas(codigo text); insert into tiendas_operativas values ('T1');
create table nova_retail_cases(source_id uuid,cliente_id uuid,store_code text,updated_at timestamptz);
insert into nova_retail_cases values(gen_random_uuid(),'${client}','T1',now());
create function nova_retail_consent_current(uuid) returns bool language sql as $$select current_setting('test.consent')::boolean$$;
create table referencias(cliente_id uuid,nombre text,telefono text);
insert into referencias values('${client}','Referencia','0000');
create table perfiles(id uuid,activo boolean,rol text);
insert into perfiles values('${uid}',true,'gerencia'),('${may}',true,'auditoria'),('${client}',true,'vendedor');
create table aliados_operadores(perfil_id uuid,activo bool);
insert into aliados_operadores select id,true from perfiles;
set test.uid='${uid}'; set test.consent='true';`;
function sale(n, voucher, pending=false, attach=true) {
 const key=id(n), path=uid+'/'+key+'/'+'a'.repeat(64)+'.pdf';
 return `
 ${attach?"insert into storage.objects values ('brilla-vouchers','"+path+"','"+uid+"','{\"size\":500}');":""}
 ${pending?'':book(n)}
 insert into ventas_autorizaciones values('${key}','${JSON.stringify({financiera:'brilla',voucher,fecha_entrega:dia(), vigencia:'2026-12-18', soporte_brilla:path, cuota_inicial:500000,valor_esperado:3500000,plazo_meses:12,medio_pago_complementario:'efectivo'})}',
 '${pending?'pendiente':'registrada'}','{"venta_id":"${key}"}','credito','T1','${uid}','${client}',4000000);`;
}
function book(n) {
 return `insert into ventas values('${id(n)}','${client}','T1',4000000,(now() at time zone 'America/Bogota')::date,${n},false);
 insert into creditos values('${id(n)}','brilla',3500000,500000,'efectivo');`;
}

test('Solo fase de ventas · sin registros bancarios ni liquidaciones y con aporte una sola vez',async t=>{
 const db=new PGlite();
 t.after(()=>db.close());
 await db.exec(base);
 await db.exec(ventas);
 for (const [n,medio] of ['efectivo','transferencia','tarjeta','otro'].entries()) {
  await db.exec(sale(n+1,'BR-'+(n+1)).replaceAll('efectivo',medio).replace('"medio_pago_complementario"', '"referencia_pago_complementario":"P-001","medio_pago_complementario"'));
 }
 const r=(await db.query(`select obtener_cuadre_caja(null,null) cuadre,cerrar_caja(null,null,null,null) cierre,
 caja_componentes_rango(null,null,null) rango, (select count(*) from banco_creditek_movimientos) banco,
 (select count(*) from brilla_priv.operaciones) ventas, to_regclass('brilla_priv.lotes') lotes,
 (select sum(neto) from brilla_priv.operaciones) neto`)).rows[0];
 assert.deepEqual(r,{cuadre:'500000',cierre:'500000',rango:'500000',banco:0,ventas:4,lotes:null,neto:'13300000.00'});
 await assert.rejects(db.exec(sale(5,'BR-1')),/ya registrado/);
 assert.equal((await db.query('select count(*) n from ventas')).rows[0].n,4);
});


test('Entregas anteriores pasan por revisión, preservan la fecha y respetan el bloqueo de caja',async t=>{
 const db=new PGlite();
 t.after(()=>db.close());
 await db.exec(base);
 await db.exec(ventas);
 for(const [offset,requiere] of [[-2,true],[0,false]]) {
  const {rows}=await db.query("select registrar_venta_con_autorizacion(null,'T1','credito',null,null,$1,null) pendiente",[JSON.stringify({financiera:'brilla',fecha_entrega:dia(offset)})]);
  assert.equal(rows[0].pendiente,requiere);
 }
 await assert.rejects(db.exec(sale(7,'BR-7',true).replace(dia(),dia(1))),/futura/);
 await db.exec(sale(7,'BR-7',true).replace(dia(),dia(-2)));
 assert.equal((await db.query('select count(*) n from ventas')).rows[0].n,0);
 await db.exec(`create function cierre_test() returns trigger language plpgsql as $$
 begin if new.fecha='${dia(-2)}' then raise exception 'Arqueo cerrado'; end if; return new; end $$;
 create trigger caja_prueba_cierre before insert on ventas for each row execute function cierre_test();`);
 await assert.rejects(db.exec(book(7)),/Arqueo cerrado/);
 assert.equal((await db.query('select count(*) n from ventas')).rows[0].n,0);
 await db.exec(sale(8,'BR-8',true).replace(dia(),dia(-1)));
 await db.exec(book(8)+"update ventas_autorizaciones set estado='aprobada' where id='"+id(8)+"'");
 assert.equal((await db.query("select fecha::text fecha from ventas")).rows[0].fecha,dia(-1));
});
