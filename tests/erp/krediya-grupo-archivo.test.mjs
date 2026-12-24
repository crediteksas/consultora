import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const src=fs.readFileSync('creditek/erp/aliados-liquidaciones-app.js','utf8');
const helpers=src.slice(src.indexOf('  function groupPending('),src.indexOf('  function renderBatches()'));
const groupPending=Function(helpers+';return groupPending')();
const countFiles=Function(helpers+';return countKrediyaFiles')();
const groupTotals=Function('awaitingCalculation','provisionalBatch',helpers+';return groupTotals')(batch=>['importada','validada','con_novedades'].includes(batch.estado),batch=>Boolean(batch.provisional));
const fileState=Function('HISTORY_STATES',helpers+';return fileState')(['aprobada','programada','pagada','conciliada','cerrada','anulada']);
const groupRow=Function('HISTORY_STATES','awaitingCalculation','provisionalBatch','UX','esc','platformName','money','listMode',helpers+';return krediyaGroupRow')(['aprobada','programada','pagada','conciliada','cerrada','anulada'],()=>false,()=>false,{traducirEstado:v=>v,fechaAuditoria:v=>v,fechaCorta:v=>v},String,String,String,'history');
const rows=['root','a','b','c'].map(id=>({id,plataforma:'krediya',originalBatch:'root',fecha_corte:'2026-01-01',liquidation_operations:Array.from({length:id==='root'?12:1},(_,i)=>({id:id+i}))}));
test('un solo archivo conserva sus 15 operaciones',()=>{
 const g=groupPending(rows);
 assert.equal(g.length,1);
 assert.equal(new Set(g.flat(1).flatMap(b=>b.liquidation_operations.map(o=>o.id))).size,15);
 assert.deepEqual(g[0],rows);
});
test('contadores agrupan solo KrediYA y conservan otros registros independientes',()=>{
 assert.equal(countFiles([...rows,{id:'pj1',plataforma:'payjoy'},{id:'pj2',plataforma:'payjoy'},{id:'add1',plataforma:'addi',addiId:'add1'},{id:'add2',plataforma:'addi',addiId:'add2'}]),5);
 assert.equal(rows.reduce((n,b)=>n+b.liquidation_operations.length,0),15);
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
test('nunca muestra suma parcial si falta algún dato o hay ventas sin cálculo',()=>{
 const base={estado:'revisada',total_pago_aliados:100000,total_pago_tiendas:20000,total_bonos:5000,total_utilidad_creditek:10000,total_pagar:105000};
 assert.deepEqual(groupTotals([base,{...base,total_pago_aliados:50000}]),[190000,10000,20000,210000]);
 assert.equal(groupTotals([base,{...base,estado:'con_novedades'}]),null);
 assert.equal(groupTotals([base,{...base,total_bonos:null}]),null);
 assert.equal(groupTotals([base,{...base,total_pago_aliados:'Infinity'}]),null);
 assert.equal(groupTotals([base,{...base,provisional:true}]),null);
});
test('conserva estados terminales aunque el lote tenga fecha de aprobación',()=>{
 for(const estado of ['pagada','conciliada','cerrada','anulada']) assert.equal(fileState({estado,approved_at:'2026-12-20'}),estado);
 assert.equal(fileState({estado:'revisada',approved_at:'2026-12-20'}),'aprobada');
});
test('identifica la venta excluida y no la cuenta como pagada',()=>{
 const b={id:'r',originalBatch:'r',plataforma:'krediya',estado:'pagada',approved_at:'fecha',fecha_corte:'fecha',liquidation_operations:[{id:'a',reconocida:true},{id:'b',reconocida:false}]};
 const html=groupRow([b],0);
 assert.match(html,/1 pagada/);assert.match(html,/1 excluida\/no reconocida/);assert.doesNotMatch(html,/2 pagadas/);
});
test('fecha y totales de la fila pertenecen solo al subconjunto seleccionado',()=>{
 const base={id:'r',originalBatch:'r',plataforma:'krediya',estado:'revisada',imported_at:'2026-12-01',fecha_corte:'2026-12-01',liquidation_operations:[{id:'a'}],total_pago_aliados:100,total_pago_tiendas:0,total_bonos:0,total_utilidad_creditek:10,total_pagar:100};
 const child={...base,id:'c',estado:'pagada',approved_at:'2026-12-22',liquidation_operations:[{id:'b'}],total_pago_aliados:200,total_pagar:200};
 const html=groupRow([base,child],0,[child]);
 assert.match(html,/2026-12-22/);assert.doesNotMatch(html,/2026-12-01<\/td><td>krediya/);
 assert.match(html,/<td>200<\/td>/);assert.doesNotMatch(html,/<td>300<\/td>/);assert.match(html,/Solo registros que coinciden/);
});
