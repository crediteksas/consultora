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

test('Brilla · registro único, control de Gerencia y seguimiento documental',async t=>{
 const db=new PGlite(); t.after(()=>db.close());
 await db.exec(base.replace('uuid,text,p_tipo text,uuid,jsonb,p_credito','uuid,p_tienda_codigo text,p_tipo text,p_cliente_id uuid,jsonb,p_credito'));
 await db.exec(ventas);
 await db.exec(`
 alter table perfiles add column tienda_codigo text default 'T1';
 alter table ventas_autorizaciones add column consecutivo_venta bigint default 1;
 create table clientes(id uuid,autorizacion_datos boolean);
 insert into clientes values('${client}',true);
 delete from nova_retail_cases; delete from referencias;
 update perfiles set rol='admin_tienda' where id='${uid}';
 update perfiles set rol='gerencia' where id='${client}';
 `);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261222224118_brilla_pendiente.sql',import.meta.url),'utf8'));
 await db.exec(`insert into brilla_priv.excepciones(voucher,cliente,tienda,responsable,entrega,financiado,plazo)
 values ('TEST','${client}','T1','${uid}','${dia()}',4000000,12)`);
 const attempt=(n,v='TEST',attach=true)=>sale(n,v,true,attach).replace('"cuota_inicial":500000','"cuota_inicial":0').replace('3500000','4000000').replace('"efectivo"','null');
 const tasks=async()=> (await db.query('select brilla_tareas_registro() t')).rows[0].t.pendientes.length;
 assert.equal((await db.query("select registrar_venta_con_autorizacion(null,'T1','credito',$1,null,$2,null) p",[client,JSON.stringify({financiera:'brilla',voucher:'TEST',fecha_entrega:dia(),cuota_inicial:0,valor_esperado:4000000,plazo_meses:12})])).rows[0].p,true);
 await assert.rejects(db.exec(attempt(1,'OTHER')),/NOVA/);
 await assert.rejects(db.exec(attempt(2,'TEST',false)),/Adjunta/);
 await assert.rejects(db.exec(attempt(3).replace('pendiente','registrada')),/NOVA/);
 await db.exec(attempt(4)); assert.equal(await tasks(),1);
 await assert.rejects(db.exec(attempt(5)),/NOVA/);
 await db.exec(`set test.uid='${may}'`);
 await assert.rejects(db.exec("update ventas_autorizaciones set estado='aprobada'"),/Gerencia/);
 await db.exec(`set test.uid='${client}';`+book(4).replace('3500000,500000,\'efectivo\'','4000000,0,null')+"update ventas_autorizaciones set estado='aprobada'");
 await db.exec(`set test.uid='${uid}';insert into nova_retail_cases values(gen_random_uuid(),'${client}','T1',now())`);
 assert.equal(await tasks(),1);
 await db.exec(`insert into referencias values('${client}','Prueba','0000');set test.consent='false'`);
 assert.equal(await tasks(),1);
 await db.exec("set test.consent='true'");assert.equal(await tasks(),0);
 assert.equal((await db.query('select count(*) n from ventas')).rows[0].n,1);
});
