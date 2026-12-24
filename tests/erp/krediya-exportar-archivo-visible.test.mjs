import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync('creditek/erp/aliados-liquidaciones-app.js','utf8');
const body=source.slice(source.indexOf('  function batchesForExport('),source.indexOf('  function updateStateFilter()'));
function select(batches,{platform='',search='',state='',mode='pending'}={}) {
 const values={filterPlatform:platform,filterSearch:search,filterState:state,historyFrom:'',historyUntil:''};
 const $=id=>({value:values[id] || ''});
 const Summary={periodos:()=>({}),deSemana:b=>Boolean(b.inWeek)};
 const UX={traducirEstado:value=>value};
 const isHistoricalBatch=b=>Boolean(b.approved_at)||['aprobada','pagada','conciliada'].includes(b.estado);
 const PENDING_STATES=['importada','validada','con_novedades','calculada','revisada'];
 return Function('batches','$','Summary','UX','isHistoricalBatch','PENDING_STATES','listMode',body+';return batchesForExport()')
  (batches,$,Summary,UX,isHistoricalBatch,PENDING_STATES,mode);
}
const family=Array.from({length:6},(_,i)=>({id:'b'+i,plataforma:'krediya',originalBatch:'b0',fecha_corte:'2026-12-20',
 estado:i===0?'importada':i===5?'aprobada':'con_novedades',approved_at:i===5?'2026-12-21':null,
 liquidation_operations:Array.from({length:i===0?10:1},(_,j)=>({id:`${i}-${j}`,imei:`imei-${i}-${j}`}))}));
const other={id:'otro',plataforma:'krediya',originalBatch:'otro',estado:'importada',fecha_corte:'2026-12-20',liquidation_operations:[{id:'otra',imei:'otra'}]};
const payjoy={id:'pj',plataforma:'payjoy',estado:'importada',fecha_corte:'2026-12-20',liquidation_operations:[{id:'payjoy',imei:'pj'}]};
test('Excel incluye el registro que coincide con el filtro y sus ventas',()=>{
 const selected=select([...family,other,payjoy],{platform:'krediya',search:'imei-2-0'});
 assert.deepEqual(selected.map(b=>b.id),['b2']);
 const ops=selected.flatMap(b=>b.liquidation_operations.map(o=>o.id));
 assert.equal(ops.length,1);assert.equal(new Set(ops).size,1);
});
test('Excel respeta plataforma y no junta otros archivos que comparten corte',()=>{
 assert.deepEqual(select([...family,other,payjoy],{platform:'payjoy'}).map(b=>b.id),['pj']);
 assert.deepEqual(select([...family,other,payjoy],{platform:'krediya',search:'otra'}).map(b=>b.id),['otro']);
 assert.equal(select([...family,other,payjoy],{platform:'krediya',search:'no-existe'}).length,0);
});
test('historial exporta solo registros históricos seleccionados',()=>{
 assert.deepEqual(select([...family,other,payjoy],{platform:'krediya',mode:'history'}).map(b=>b.id),['b5']);
});
test('el filtro KrediYA excluye otras plataformas; otros filtros conservan comportamiento anterior',()=>{
 const addi={...payjoy,id:'addi',plataforma:'addi'};
 assert.deepEqual(select([...family,addi,payjoy],{platform:'krediya'}).map(b=>b.id),['b0','b1','b2','b3','b4']);
 assert.deepEqual(select([...family,addi,payjoy],{platform:'payjoy'}).map(b=>b.id),['addi','pj']);
});
test('Excel mantiene columnas, exporta el subconjunto y no llama liquidado a un pendiente',async()=>{
 const start=source.indexOf('  window.KoraReportData = {'),end=source.indexOf('  const ownStoreUtility',start);
 const table={heading:'Krediya',headers:['Lote'],columns:[['Lote',39]],rows:[['b0']],note:'1 lote(s) liquidados'};let exported;
 const context={window:{CreditekLiquidacionesExcel:{loadMany:async(_sb,b)=>{exported=b;return [table]}}},activeTab:'operations',batchesForExport:()=>[family[0]],isHistoricalBatch:b=>!!b.approved_at,sb:{}};
 vm.runInNewContext(source.slice(start,end),context);
 const report=await context.window.KoraReportData.prepareExcel({filters:[],tables:[]});
 assert.equal(exported.length,1);assert.equal(exported[0].id,'b0');assert.deepEqual(table.headers,['Lote']);assert.deepEqual(table.rows,[['b0']]);
 assert.match(table.note,/registro\(s\) incluidos/);assert.doesNotMatch(table.note,/lote\(s\) liquidados/);
 assert.match(report.filters[0][1],/1 registro\(s\) incluidos/);
});
