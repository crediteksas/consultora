import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {build} = require('../../creditek/erp/giros-ejecutivo.js');
const executive = {id:'one',nombre:'Ejecutivo ficticio'};
const period = {from:'2026-01-01',to:'2026-01-31',detail:[]};
function input(credits) {
  return {
    origenes:[
      {codigo:'t1',nombre:'Local',tipo:'aliado',ejecutivo_id:'two',aliases:['Antiguo local']},
      {codigo:'t2',nombre:'Sin giros',tipo:'aliado',ejecutivo_id:'one',activo:false},
      {codigo:'interna',nombre:'Propia',tipo:'propia',aliases:['Interior']}
    ],
    aliados:[{id:'c',nombre_comercial:'Grupo',ejecutivo_id:'one'}],
    aliados_sedes:[{origen_codigo:'t1',aliado_id:'c',nombre:'Sede principal'}],
    payment_orders:[], payment_items:[], liquidation_operations:[],
    creditos_historicos_plataforma:credits.map((values,i)=>({
      plataforma:'alo',fecha_credito:'2025-12-28',estado:'activo',establecimiento:'Antiguo local',
      pagado_antes_inicio:true,pago_neto_historico:10.25,codigo_credito:String(i),...values
    }))
  };
}

test('Se usa el ejecutivo actual y la fecha bancaria o la del calendario, incluso al cruzar de año',()=>{
  const data=input([
    {ejecutivo_historico_id:'two'},
    {plataforma:'payjoy',fecha_credito:'2025-12-31'},
    {plataforma:'krediya',fecha_credito:'2026-01-26'},
    {datos_origen:{fecha_real_pago:'2025-12-31'}},
    {fecha_credito:'2025-11-01',politica_historica_snapshot:{fecha_pago_bancario:'2026-01-04'}},
    {datos_origen:{fecha_real_pago:'ilegible'}},
    {politica_historica_snapshot:{fecha_pago_bancario:'2026-01-07'},datos_origen:{fecha_real_pago:'2026-01-05'}}
  ]);
  const result=build(data,period,executive);
  assert.equal(result.total,30.75);
  assert.deepEqual(result.historicos.map(h=>h.fecha),['2026-01-01','2026-01-01','2026-01-04']);
  assert.deepEqual(result.tiendas.map(t=>[t.tienda,t.total]),[['Sede principal',30.75],['Sin giros',0]]);
  assert.equal(build(data,period,{id:'two',nombre:'Otro'}).total,0);
  const audit=build(data,{...period,from:'2025-12-28'},executive);
  assert.deepEqual(audit.pendientes.map(r=>r.Motivo),['Fecha bancaria informada ilegible','Fechas bancarias contradictorias']);
  assert.equal(audit.pendientes[0].Valor,10.25);
  assert.equal(build(data,{...period,from:'2025-12-28'},{id:'two',nombre:'Otro'}).pendientes.length,0);
});

test('Una orden pagada fuera del período cubre el crédito solo en la misma plataforma',()=>{
  const data=input([{codigo_credito:'shared'},{codigo_credito:'shared',plataforma:'krediya'}]);
  data.payment_orders.push({id:'p',payment_kind:'aliado',estado:'conciliado',fecha_pagada:'2025-12-31'});
  data.payment_items.push({payment_order_id:'p',operation_id:'o'});
  data.liquidation_operations.push({id:'o',plataforma:'Aló',external_id:'shared'});
  const result=build(data,period,executive);
  assert.equal(result.total,10.25);
  assert.equal(result.historicos[0].plataforma,'KrediYA');
  data.creditos_historicos_plataforma.push({...data.creditos_historicos_plataforma[1]});
  assert.throws(()=>build(data,period,executive),/repetido/);
});

test('Incluye clientes exclusivamente históricos y alias únicos por plataforma. Descarta propios, ambiguos y pendientes',()=>{
  const old={establecimiento:'Independiente',tipo_establecimiento:'aliado',ejecutivo_historico_id:'one'};
  const data=input([old,{establecimiento:'Etiqueta operativa'},
    {...old,establecimiento:'Interior'},{...old,establecimiento:'Ambigua'},
    {...old,datos_origen:{origen_codigo:'desconocido'}},
    {...old,ejecutivo_historico_id:null},{...old,pago_neto_historico:null},
    {estado:'cancelado'},{estado:'anulado'},{estado:'consulta'},{pagado_antes_inicio:false}
  ]);
  data.liquidation_operations.push({plataforma:'alo',establishment_name:'Etiqueta operativa',origen_codigo:'t1'});
  data.origenes[0].aliases.push('Ambigua');
  data.origenes[2].aliases.push('Ambigua');
  const result=build(data,period,executive);
  assert.equal(result.registros,2);
  assert.equal(result.total,20.50);
  assert.equal(result.tiendas.find(t=>t.historica).tienda,'Independiente');
  assert.equal(result.pendientes.length,3);
  assert.match(result.pendientes[0].Motivo,/ambigua/);
  assert.equal(result.pendientes[2].Valor,null);
});
