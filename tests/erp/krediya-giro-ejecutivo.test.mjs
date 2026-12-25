import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {executiveTransfers,transferRows}=createRequire(import.meta.url)('../../creditek/erp/tesoreria-pagos-unificados.js');
function payment(id,patch={}) {
  return {id,report_ref:'PO-'+id,liquidation_id:'L'+id,payment_kind:'ejecutivo',beneficiary_id:'E',bank_account_id:'C',
    platform_snapshot:'krediya',cutoff_snapshot:'2026-12-20',estado:'programado',authorized_by:'A',authorized_at:'2026-12-24',
    bank_snapshot:{bank:'Banco',account_type:'Ahorros',account_number:'000000',holder:'Persona',holder_identification:'000000'},
    valor:100, ...patch};
}
const sources=async ids=>ids.map(liquidation_id=>({liquidation_id,file_id:liquidation_id==='L3'?'otro':'uno'}));
test('misma fecha no mezcla archivos, beneficiarios, destinos, pagos cerrados ni otras plataformas',async()=>{
  const a=payment(1), b=payment(2,{bank_snapshot:Object.fromEntries(Object.entries(a.bank_snapshot).reverse())});
  const rows=[a,b,payment(3),payment(4,{beneficiary_id:'E2'}),payment(5,{bank_snapshot:{...a.bank_snapshot,otra:true}}),
    payment(6,{platform_snapshot:'addi'}),payment(7,{soporte_path:'soporte'}),payment(8,{estado:'conciliado'}),
    payment(9,{bank_account_id:'otra'}),payment(10,{authorized_at:null}),payment(11,{recovery_review_required:true}),
    payment(12,{payment_kind:'aliado'}),payment(13),payment(14,{cutoff_snapshot:'2026-12-19'})];
  const archived={payment_dispatch_items:[{report_ref:'PO-13',snapshot:rows[12]}]};
  const result=await executiveTransfers(rows,[archived],sources);
  assert.deepEqual([...result.keys()],[1,2]);
  assert.deepEqual(result.get(1),{file_id:'uno',refs:['PO-1','PO-2']});
  assert.equal(transferRows(rows).length,rows.length,'sin marcador cada referencia sigue siendo individual');
});
test('preserva importes, rechaza grupos incompletos y evita mezclar giros informados o adiciones',async()=>{
  const rows=[payment(1,{valor:'150.51'}),payment(2,{valor:'50.49'})];
  const result=await executiveTransfers(rows,[],sources);
  const marked=rows.map(p=>({...p,executive_transfer:result.get(p.id)}));
  const items=marked.map(snapshot=>({snapshot,report_ref:snapshot.report_ref,reported_paid:false}));
  const saved=structuredClone(items);
  const [line]=transferRows(marked,items);
  assert.equal(line.valor,201);
  assert.deepEqual(line.transfer_parts,marked);
  assert.deepEqual(items,saved);
  assert.throws(()=>transferRows(marked.slice(0,1)),/referencias/);
  assert.throws(()=>transferRows([marked[0],{...marked[1],beneficiary_id:'otro'}]),/referencias/);
  assert.throws(()=>transferRows([marked[0],{...marked[1],dispatch_addition:{added_at:'otra'}}],items),/referencias/);
  items[0].reported_paid=true;
  assert.throws(()=>transferRows(marked,items),/referencias/);
  const replay=await executiveTransfers(rows,[{payment_dispatch_items:items}],()=>assert.fail('No reconstruir el giro ya emitido'));
  assert.deepEqual(replay,result);
});
