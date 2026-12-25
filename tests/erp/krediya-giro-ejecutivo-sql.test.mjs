import {after,afterEach,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

// Base efímera, actores y órdenes ficticios. Se ejercita la RPC pública real.
const migration = name => readFileSync(new URL('../../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
const registry = migration('20261001025844_payment_dispatch_registry');
const previous = migration('20261005220600_supplier_bank_payment_dispatch');
const patch = migration('20261225002000_krediya_giro_ejecutivo');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const po = n => 'PO-'+id(n);
const file = id(70);
const account = id(9);
const actor = id(1);
let db;
const rows = async (sql,params=[]) => (await db.query(sql,params)).rows;
const scalar = async (...args) => Object.values((await rows(...args))[0])[0];
const payment = n => scalar('select kora_private.payment_dispatch_snapshot($1)',[po(n)]);
const dispatch = (items,key=80) => scalar('select public.payment_dispatch_create($1,$2)',[id(key),JSON.stringify(items)]);
const group = async numbers => {
  const refs = numbers.map(po).sort();
  return Promise.all(numbers.map(async n => ({...await payment(n),executive_transfer:{file_id:file,refs}})));
};
const orders = () => rows('select * from payment_orders order by id');
async function reject(items,pattern,key) {
  await db.exec('savepoint fail');
  await assert.rejects(()=>dispatch(items,key), e => {
    assert.equal(e.code,'P0001',e.message+' '+e.where);
    assert.match(e.message,pattern);
    return true;
  });
  await db.exec('rollback to savepoint fail');
}
before(async()=>{
  db=await PGlite.create();
  await db.exec(`
    create role anon; create role authenticated; create schema auth; create schema kora_private;
    create function auth.uid() returns uuid language sql as $$ select '${actor}'::uuid $$;
    create function public.es_controlador_financiero() returns boolean language sql as $$ select false $$;
    create function public.tiene_capacidad_aliados(text) returns boolean language sql as $$ select $1='revisor' $$;
    create table perfiles(id uuid primary key, nombre text);
    insert into perfiles values('${actor}','Revisor de prueba');
    create table liquidations(id uuid primary key, plataforma text default 'krediya',fecha_corte date default '2026-12-20',
      approved_at timestamptz default now(), frozen_at timestamptz default now(), estado text default 'aprobada');
    create table liquidation_imported_files(id uuid primary key, liquidation_id uuid references liquidations, detected_cutoff date default '2026-12-20');
    create table liquidation_source_rows(liquidation_id uuid references liquidations,file_id uuid references liquidation_imported_files);
    create table payment_destination_corrections(item_id uuid,status text,item_kind text);
    create table audit_log(usuario text,accion text,tabla text,registro_id text,detalle jsonb);
    create table payment_orders(id uuid primary key,liquidation_id uuid references liquidations,
      payment_kind text default 'ejecutivo',platform_snapshot text default 'krediya',cutoff_snapshot date default '2026-12-20',
      beneficiary_id uuid default '${id(2)}',bank_account_id uuid default '${account}',
      bank_snapshot jsonb default '{"bank":"Banco de prueba","account_type":"ahorros","account_number":"01234567","holder":"Ejecutivo prueba","holder_identification":"100001"}',
      estado text default 'programado',valor numeric not null,authorized_by uuid default '${actor}',
      authorized_at timestamptz default now(),historico_inicial boolean default false,recovery_review_required boolean default false,
      fecha_pagada timestamptz,paid_by uuid,soporte_path text);
    ${registry.slice(0,registry.indexOf('-- Gerencia confirmed'))}
    ${previous}
    insert into liquidations(id) select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid from generate_series(10,15) n;
    insert into liquidation_imported_files(id,liquidation_id) values('${file}','${id(10)}'),('${id(71)}','${id(14)}');
    insert into liquidation_source_rows select id,case when id<'${id(14)}' then '${file}'::uuid else '${id(71)}'::uuid end from liquidations;
    insert into liquidation_source_rows values('${id(10)}','${file}');
    insert into payment_orders(id,liquidation_id,valor) values
      ('${id(20)}','${id(10)}',300000),('${id(21)}','${id(11)}',30000),('${id(22)}','${id(12)}',30000),
      ('${id(23)}','${id(13)}',30000),('${id(24)}','${id(14)}',90000);
  `);
  const historical = await dispatch([await payment(23)],79);
  const beforeOrders=await orders();
  await db.exec('begin;'+patch+';commit;');
  assert.deepEqual(await dispatch([await payment(23)],79),historical);
  assert.deepEqual(await orders(),beforeOrders);
});
after(async()=>db?.close());
beforeEach(async()=>db.exec('begin'));
afterEach(async()=>db.exec('rollback'));
test('un giro conserva referencias, órdenes y el documento previo incluso al reintentar',async()=>{
  const original=await orders(),items=await group([22,20,21]);
  const saved=await dispatch([...items,await payment(24)]);
  const detail=saved.payment_dispatch_items;
  assert.deepEqual(detail.map(x=>x.report_ref),[20,21,22,24].map(po));
  assert.equal(detail[3].snapshot.executive_transfer,undefined,'otro archivo del mismo corte permanece independiente');
  assert.equal(detail.slice(0,3).reduce((total,x)=>total+x.snapshot.valor,0),360000);
  for(const row of detail.slice(0,3))assert.deepEqual(row.snapshot.executive_transfer,items[0].executive_transfer);
  assert.deepEqual(await dispatch([await payment(24),...items]),saved);
  await reject(items,/ya tiene una orden/,81);
  await reject([await payment(24),...await Promise.all([20,21,22].map(payment))],/otra orden/,80);
  assert.equal(await scalar('select count(*)::int from payment_dispatches'),2);
  assert.equal(await scalar('select count(*)::int from payment_dispatch_items'),5);
  assert.deepEqual(await orders(),original);
});
test('rechaza seleccionar solo parte, adulterar archivo, destino, valor, orden o marcador',async()=>{
  const items=await group([20,21,22]);
  await reject([await payment(20)],/giro completo/);
  await reject(await group([20,21]),/giro completo/);
  await reject(items.slice(0,2),/giro completo/);
  await reject([...items.slice(0,2),await payment(22)],/giro completo/);
  for(const marker of [{file_id:id(71)}, {refs:[21,20,22].map(po)}, {refs:[20,21,22,23].map(po)}, {refs:[20,21,22,24].map(po)}]) {
    await reject(items.map(x=>({...x,executive_transfer:{...x.executive_transfer,...marker}})),/giro completo/);
  }
  await reject([...items.slice(0,2),{...items[2],valor:1}],/cambió/);
  await reject([...items.slice(0,2),{...items[2],bank_snapshot:{...items[2].bank_snapshot,bank:'Otro'}}],/cambió/);
  await reject([...items.slice(0,2),{...items[2],bank_snapshot:{...items[2].bank_snapshot,holder:'Tercero'}}],/cambió/);
  await reject([...items.slice(0,2),{...items[2],beneficiary_id:id(4)}],/cambió/);
  await reject([...items,items[0]],/duplicados/);
  await reject([...items,...await group([24])],/agrupación/);
  assert.equal(await scalar('select count(*)::int from payment_dispatches'),1);
  assert.equal(await scalar('select count(*)::int from payment_dispatch_items'),1);
});
test('solo consolida ejecutivos del mismo archivo, beneficiario, cuenta y snapshot completos',async()=>{
  for(const delta of ["beneficiary_id='"+id(3)+"'","bank_account_id='"+id(4)+"'",
    "payment_kind='aliado'","bank_snapshot=bank_snapshot||'{\"otra_clave\":true}'::jsonb"]){
    await db.exec('savepoint separar');
    await db.exec("update payment_orders set "+delta+" where id='"+id(22)+"'");
    await reject(await group([20,21,22]),/giro completo/);
    const saved=await dispatch([...await group([20,21]),await payment(22)]);
    assert.equal(saved.payment_dispatch_items[2].snapshot.executive_transfer,undefined);
    await db.exec('rollback to savepoint separar');
  }
});
test('falla ante origen ambiguo o solicitud con más de 50 PO para el mismo soporte',async()=>{
  await db.exec("insert into liquidation_source_rows values('"+id(12)+"','"+id(71)+"')");
  await reject(await group([20,21,22]),/conjunto|ambiguo/);
  await db.exec(`delete from liquidation_source_rows where liquidation_id='${id(12)}' and file_id='${id(71)}';
    insert into payment_orders(id,liquidation_id,valor) select gen_random_uuid(),'${id(10)}',1 from generate_series(1,48)`);
  await reject([await payment(20)],/conjunto/);
});
