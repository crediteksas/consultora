import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {fileTransfers,transferRows,projectAllyDispatches}=createRequire(import.meta.url)('../../creditek/erp/tesoreria-pagos-unificados.js');

const row=(id,patch={})=>({id,report_ref:'PO-'+id,liquidation_id:'L'+id,
  payment_kind:'aliado',beneficiary_id:'A',bank_account_id:'B',operations_count:1,
  platform_snapshot:'krediya',cutoff_snapshot:'2026-12-20',estado:'programado',authorized_by:'R',
  authorized_at:'2026-12-24',valor:200,bank_snapshot:{bank:'Banco',account_type:'Ahorros',
    account_number:'000000',holder:'Titular',holder_identification:'000000'},...patch});
const sources=async ids=>ids.map(liquidation_id=>({liquidation_id,file_id:'f'}));
test('suma por archivo de cada plataforma, incluso con dos referencias del mismo lote',async()=>{
  for(const platform_snapshot of ['krediya','alo','payjoy']) {
    const a=row(1,{platform_snapshot,operations_count:3});
    const rows=[a,row(2,{platform_snapshot,liquidation_id:a.liquidation_id}),row(3,{platform_snapshot:'addi'}),
      row(4,{platform_snapshot,bank_account_id:'otro'}),row(5,{platform_snapshot,beneficiary_id:'otro'}),
      row(6,{platform_snapshot,fecha_pagada:'2026-12-24'}),row(7,{platform_snapshot,soporte_path:'soporte'}),
      row(8,{platform_snapshot,bank_snapshot:{...a.bank_snapshot,account_number:'000001'}})];
    const groups=await fileTransfers(rows,[],sources);
    assert.deepEqual([...groups.keys()],[1,2]);
    const marked=rows.map(p=>({...p,ally_transfer:groups.get(p.id)}));
    const lines=transferRows(marked);
    assert.equal(lines.length,rows.length-1);
    assert.equal(lines[0].valor,400);
    assert.equal(lines[0].operations_count,4);
    assert.throws(()=>transferRows(marked.slice(1)),/referencias/);
    assert.throws(()=>transferRows([{...marked[0],payment_kind:'ejecutivo'},marked[1]]));
  }
});
function prior(){
  const marker={file_id:'f',refs:['PO-3','PO-4']};
  const payments=[row(1),row(2),...[3,4].map(i=>row(i,{liquidation_id:'L'+(i-2),beneficiary_id:'E',
    payment_kind:'ejecutivo',executive_transfer:marker}))];
  const dispatch={payment_dispatch_items:payments.map(p=>({report_ref:p.report_ref,snapshot:structuredClone(p),reported_paid:false}))};
  return {dispatch,payments};
}
const project=({dispatch,payments})=>projectAllyDispatches([dispatch],payments)[0];
test('reimpresión de la misma OP proyecta referencias completas y conserva el original',()=>{
  const f=prior(), before=structuredClone(f);
  const projected=project(f), items=projected.payment_dispatch_items;
  assert.deepEqual(f,before);
  assert.equal(transferRows(items.map(i=>i.snapshot),items).length,2);
  assert.deepEqual(items[0].snapshot.ally_transfer,{file_id:'f',refs:['PO-1','PO-2']});
  for(const p of f.payments.slice(0,2)) Object.assign(p,{estado:'pagado',paid_by:'P',fecha_pagada:'2026-12-25',soporte_path:'juntos'});
  assert.deepEqual(project(f),projected);
  f.payments[0].soporte_path='individual';
  assert.equal(project(f),f.dispatch);
});
test('no reconstruye con origen incierto, órdenes ampliadas, ya giradas o con destinos que variaron',()=>{
  for(const edit of [
    (r,p)=>p.shift(),
    (r,p)=>{p[0].valor=300;},
    (r,p)=>{p[1].bank_snapshot.account_number='000001';},
    (r,p)=>{p[0].soporte_path='previo';},
    (r,p)=>{p[0].estado='pagado';},
    r=>{r[0].reported_paid=true;},
    r=>{r[0].snapshot.dispatch_addition={added_at:'2026-12-25'};},
    r=>{r[3].snapshot.liquidation_id='L3';},
    r=>{r[3].snapshot.executive_transfer.file_id='otro';},
    r=>{r[0].snapshot.payment_kind='ejecutivo';},
  ]) {
    const f=prior();
    edit(f.dispatch.payment_dispatch_items,f.payments);
    assert.equal(project(f),f.dispatch);
  }
});
