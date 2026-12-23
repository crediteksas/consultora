import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const src=fs.readFileSync('creditek/erp/aliados-liquidaciones-app.js','utf8');
const helpers=src.slice(src.indexOf('  function groupPending('),src.indexOf('  function renderBatches()'));
const groupPending=Function(helpers+';return groupPending')();
const rows=['root','a','b','c'].map(id=>({id,plataforma:'krediya',originalBatch:'root',fecha_corte:'2026-01-01',liquidation_operations:Array.from({length:id==='root'?12:1},(_,i)=>({id:id+i}))}));
test('un solo archivo conserva sus 15 operaciones',()=>{
 const g=groupPending(rows);
 assert.equal(g.length,1);
 assert.equal(new Set(g.flat(1).flatMap(b=>b.liquidation_operations.map(o=>o.id))).size,15);
 assert.deepEqual(g[0],rows);
});
test('no unir otros archivos por fecha ni suponer pertenencia sin evidencia',()=>{
 const g=groupPending([...rows,{...rows[0],id:'otra',originalBatch:'otra'},{...rows[0],id:'sin',originalBatch:null}]);
 assert.equal(g.length,3);
});
test('Addi y eCredit se agrupan por fecha y plataforma sin perder detalle',()=>{
 const a={id:'a',addiId:'a',fecha_corte:'2026-01-01',plataforma:'addi'};
 const items=[a,{...a,id:'b',addiId:'b'},{...a,id:'c',fecha_corte:'2026-01-02'},{id:'d',ecredit:true,plataforma:'ecredit',fecha_corte:a.fecha_corte}];
 assert.deepEqual(groupPending(items).map(x=>x.length),[2,1,1]);
});
