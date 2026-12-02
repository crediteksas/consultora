import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const D=require('../../creditek/erp/aliados-tesoreria-domain.js');
const rows=[
 {id:'a',date:'2026-12-02T04:59:59Z',search:'OP-000001 Comercio Álamos',amount:10},
 {id:'b',date:'2026-12-02T05:00:00Z',search:'OP-000002 Comercio Brisa',amount:20},
 {id:'c',date:'2026-12-02',search:'OP-000003 Comercio ficticio',amount:30},
 {id:'d',date:null,search:'Sin fecha',amount:40},
];
test('fechas inclusivas en Colombia y DATE sin desplazamiento de día',()=>{
 assert.deepEqual(D.historyQuery(rows,{from:'2026-12-01',to:'2026-12-01'}).rows.map(x=>x.id),['a']);
 assert.deepEqual(D.historyQuery(rows,{from:'2026-12-02',to:'2026-12-02'}).rows.map(x=>x.id),['b','c']);
});
test('búsqueda por referencia y beneficiario ignora mayúsculas y tildes',()=>{
 assert.equal(D.historyQuery(rows,{search:' ALAMOS '}).rows[0].id,'a');
 assert.equal(D.historyQuery(rows,{search:'op-000002'}).rows[0].id,'b');
 assert.equal(D.historyQuery(rows,{search:'no existe'}).total,0);
});
test('fechas invertidas no generan un informe parcial',()=>{
 const r=D.historyQuery(rows,{from:'2026-12-03',to:'2026-12-01'});
 assert.equal(r.invalid,true);assert.equal(r.total,0);assert.deepEqual(r.visible,[]);
});
test('rangos abiertos y sin fecha son explícitos',()=>{
 assert.equal(D.historyQuery(rows).total,4);
 assert.equal(D.historyQuery(rows,{from:'2026-12-02'}).total,2);
 assert.equal(D.historyQuery(rows,{to:'2026-12-01'}).total,1);
});
test('1507 resultados mantienen totales completos y páginas limitadas sin alterar entradas',()=>{
 const input=Array.from({length:1507},(_,i)=>({id:String(i).padStart(4,'0'),date:'2026-12-01',search:'ficticio',amount:100}));
 const before=structuredClone(input),r=D.historyQuery(input,{page:151});
 assert.equal(r.total,1507);assert.equal(r.visible.length,7);assert.equal(r.pages,151);
 assert.equal(r.rows.reduce((s,x)=>s+x.amount,0),150700);assert.deepEqual(input,before);
 assert.equal(D.historyQuery(input,{page:9999}).page,151);
 assert.equal(D.historyQuery(input,{page:-1}).page,1);
});
test('se respeta el límite de página y la referencia resuelve empates',()=>{
 assert.equal(D.historyQuery(rows,{pageSize:9999}).visible.length,4);
 assert.equal(D.historyQuery(rows,{pageSize:1}).visible.length,1);
 const r=D.historyQuery([{id:'b',date:'2026-12-01'},{id:'a',date:'2026-12-01'}]);
 assert.deepEqual(r.visible.map(x=>x.id),['a','b']);
});

test('descarga conserva el mismo día de Colombia usado en la consulta',()=>{
 const csv=D.paymentHistoryCsv([{paidDate:'2026-12-02T04:59:59Z',payment:{id:'fictional',valor:10},business:'Ficticio',holder:'Prueba',identification:''}]);
 assert.match(csv,/"2026-12-01"/);assert.doesNotMatch(csv,/"2026-12-02"/);
});

test('orden cronológico compara instantes equivalentes, no el texto del offset',()=>{
 const input=[{id:'later',date:'2026-12-02T01:00:00-05:00'},{id:'earlier',date:'2026-12-02T05:30:00Z'}];
 assert.deepEqual(D.historyQuery(input).rows.map(x=>x.id),['later','earlier']);
});

test('historyDay siempre devuelve texto y conserva las fechas DATE',()=>{
 assert.equal(D.historyDay('2026-12-01'),'2026-12-01');
 for(const value of [null,undefined,'','not-a-date']) assert.equal(D.historyDay(value),'');
});

test('registro sin fecha no aparece como si fuera de hoy',()=>{
 const today=D.diaBogota();
 assert.equal(D.historyQuery([{id:'missing'}],{from:today,to:today}).total,0);
});
