import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const read=p=>readFileSync(p,'utf8');
const ddl=read('supabase/migrations/20261224212700_aplicaciones_proveedor_centavos.sql');
const base=read('supabase/migrations/20260925161938_banco_abonos_proveedores_final.sql');
const tabla='public.banco_creditek_aplicaciones_proveedor';
const origen=base.slice(base.indexOf('create table '+tabla),base.indexOf('create table public.banco_creditek_movimientos'));
for(const modo of ['rebuild','upgrade']) test('centavos sin cambios de permisos '+modo,async()=>{
  const db=await PGlite.create();
  try {
    await db.exec(`create role anon; create role authenticated;
      create table public.banco_creditek_pagos_proveedor(id uuid primary key);
      create table public.facturas_proveedor(id uuid primary key);
      create table public.pagos_proveedor(id uuid primary key);
      ${origen}
      alter table ${tabla} enable row level security;
      revoke all on ${tabla} from public,anon,authenticated;
      grant select on ${tabla} to authenticated;`);
    const insertar=async monto=>db.exec(`with a as (insert into public.banco_creditek_pagos_proveedor values(gen_random_uuid()) returning id),
      b as (insert into public.facturas_proveedor values(gen_random_uuid()) returning id),
      c as (insert into public.pagos_proveedor values(gen_random_uuid()) returning id)
      insert into ${tabla} select a.id,b.id,c.id,${monto},1 from a,b,c;`);
    if(modo==='upgrade') await insertar(8);
    const catalogo=async()=>{
      const {snapshot}= (await db.query(read('scripts/supabase-compat/catalog-query.sql'))).rows[0];
      delete snapshot.captured_at;
      return snapshot;
    };
    const before=await catalogo();
    await db.exec('begin;'+ddl+'commit;');
    const after=await catalogo();
    assert.deepEqual(after,before);
    await insertar(0.05);
    assert.equal(Number((await db.query('select sum(monto) total from '+tabla)).rows[0].total),modo==='upgrade'?8.05:0.05);
    for(const role of ['anon','authenticated']){
      await db.exec('set role '+role);
      await assert.rejects(db.exec('update '+tabla+' set monto=1'),/permission denied/);
      await assert.rejects(db.exec('insert into '+tabla+' default values'),/permission denied/);
      await db.exec('reset role');
    }
    if(process.env.KORA_CENTAVOS_CAPTURE){
      const dir=process.env.KORA_CENTAVOS_CAPTURE;
      mkdirSync(dir,{recursive:true});
      for(const [name,data] of Object.entries({before,after}))writeFileSync(dir+'/'+modo+'-'+name+'.json',JSON.stringify(data,null,2)+'\n');
    }
  }finally{await db.close();}
});
