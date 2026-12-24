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

const {previewTotals,filePaymentSummary,fileNextAction}=Function(
 src.slice(src.indexOf('  const awaitingCalculation ='),src.indexOf('  function statesForMode('))+
 helpers+';return {previewTotals,filePaymentSummary,fileNextAction}',
)();
const mixed={
 id:'mixto', plataforma:'krediya', estado:'importada', listIssues:[], cutScope:{label:'Lote principal'},
 liquidation_operations:[
  {id:'aliado',reconocida:true,tipo_establecimiento:'aliado',ejecutivo_id:'operador'},
  {id:'tienda',reconocida:true,tipo_establecimiento:'propia'},
  {id:'excluida',reconocida:false,tipo_establecimiento:'aliado'}
 ],
 automaticContexts:[
  {operation_id:'tienda',pagamos_aplicado:350000,automatica:{disponible:true,giro:'250000.00',bonos:0,utilidad_neta:'-1000.50'}},
  {operation_id:'aliado',pagamos_aplicado:590000,automatica:{disponible:true,giro:490000,bonos:50000,utilidad_neta:106229.09}}
 ]
};
const approved={id:'previa',plataforma:'krediya',estado:'aprobada',approved_at:'2026-12-23',cutScope:{label:'Lote anterior'},
 total_pago_aliados:150000,total_pago_tiendas:70000,total_bonos:50000,total_utilidad_creditek:41000,total_pagar:200000};
const orders=[
 {id:'giro',liquidation_id:'previa',valor:'150000.00',estado:'pagado',fecha_pagada:'2026-12-23'},
 {id:'bono',liquidation_id:'previa',valor:50000,estado:'pendiente'}
];

test('el cruce de tienda propia entra en comercios y queda fuera del giro a Tesorería',()=>{
 assert.deepEqual(previewTotals(mixed),[740000,50000,105228.59,540000]);
 assert.deepEqual(groupTotals([mixed,approved]),[960000,100000,146228.59,740000]);
 assert.equal(filePaymentSummary([mixed,approved],orders),150000);
 assert.deepEqual(fileNextAction(mixed),['calculate','Liquidar lote']);
});

test('un PAGAMOS faltante impide totalizar o liquidar el archivo y no convierte un importe desconocido en cero',()=>{
 const pending={...mixed,missingPagamosIds:new Set(['aliado'])};
 assert.equal(previewTotals(pending),null);
 assert.equal(groupTotals([pending,approved]),null);
 assert.equal(fileNextAction(pending),null);
 const [own,ally]=mixed.automaticContexts;
 for(const contexts of [[own],[own,own],[own,{...ally,automatica:{disponible:false}}],[own,{...ally,automatica:{...ally.automatica,giro:null}}]])
  assert.equal(previewTotals({...mixed,automaticContexts:contexts}),null);
 for(const value of [null,0,undefined])
  assert.equal(fileNextAction({...mixed,automaticContexts:[own,{...ally,pagamos_aplicado:value}]}),null);
});

test('pagado incluye solo giros realizados o conciliados y exige órdenes completas por liquidación',()=>{
 const [principal,bonus]=orders;
 const paid=estado=>filePaymentSummary([approved],[principal,{...bonus,estado}]);
 assert.equal(paid('programado'),150000);
 assert.equal(paid('conciliado'),200000);
 assert.equal(filePaymentSummary([approved],orders.map(order=>({...order,estado:'pendiente',fecha_pagada:null}))),0);
 assert.equal(filePaymentSummary([approved],[...orders,{...bonus,id:'anulada',estado:'anulado',valor:0}]),150000);
 for(const incomplete of [null,[],[principal],[bonus],[principal,{...bonus,id:principal.id}],
    [principal,{...bonus,liquidation_id:'otra'}],[principal,{...bonus,fecha_pagada:'2026-12-23'}],
    [principal,{...bonus,valor:49999.99}],[principal,{...bonus,estado:'desconocido'}]])
  assert.equal(filePaymentSummary([approved],incomplete),null);
 const second={...approved,id:'otra'};
 // El total global coincide, pero no pertenecen a la misma liquidación.
 assert.equal(filePaymentSummary([approved,second],[{...principal,valor:400000}]),null);
 assert.equal(filePaymentSummary([mixed],[{...principal,liquidation_id:mixed.id}]),null);
});

test('cada registro usa su siguiente acción sin repetir cálculos, revisiones o aprobaciones',()=>{
 const protectedBatch={...mixed,protectExistingOrders:true};
 assert.equal(previewTotals(protectedBatch),null);
 assert.equal(fileNextAction(protectedBatch),null);
 assert.deepEqual(fileNextAction({...protectedBatch,estado:'calculada'}),['review','Marcar como revisada']);
 assert.deepEqual(fileNextAction({...protectedBatch,estado:'revisada'}),['approve','Aprobar liquidación']);
 for(const blocked of [approved,{...approved,estado:'revisada'},{...mixed,frozen_at:'2026-12-23'},
    {...mixed,cutScope:null},{...mixed,listIssues:null},{...mixed,liquidation_operations:[]}])
  assert.equal(fileNextAction(blocked),null);
 assert.equal(previewTotals({...mixed,approved_at:'2026-12-23'}),null);
});
