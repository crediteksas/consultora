import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {build}=require('../../creditek/erp/reportes-financieros-domain.js');
const {sections}=require('../../creditek/erp/exogena-workbook.js');
const historical=(id,plataforma,fecha_credito,rest={})=>({id,plataforma,fecha_credito,codigo_credito:id,tipo_establecimiento:'aliado',pagado_antes_inicio:true,pago_neto_historico:20.15,establecimiento:'Prueba',...rest});
function run(records,from='2026-01-01',to='2027-12-31',data={},annual=true){
 const raw={origenes:[{codigo:'demo',tipo:'aliado',nombre:'Prueba'}],liquidation_beneficiaries:[{id:'example',activo:true,origen_codigo:'demo',identificacion:'FICTICIO-1',nombre:'Nombre de prueba'}],creditos_historicos_plataforma:records,...data};
 const before=JSON.stringify(raw),report=build(raw,from,to,{calendarioHistorico:annual});report.period={from,to};
 const sheets=new Map(sections(report,raw));
 assert.equal(before,JSON.stringify(raw));return {report,sheets};
}
test('PayJoy estima un día calendario incluso fin de semana y año nuevo',()=>{
 const r=run([historical('fri','PayJoy','2026-07-31'),historical('sat','payjoy','2026-08-01'),historical('dec','payjoy','2026-12-31')]);
 assert.deepEqual(r.report.historicalDetails.map(t=>t.Fecha),['2026-08-01','2026-08-02','2027-01-01']);
 assert.ok(r.report.historicalDetails.every(t=>t['Fecha real pago']==='No informada'&&/Estimada/.test(t['Criterio fecha'])));
});
test('Aló y KrediYA: cada venta de lunes a domingo va al jueves de la semana siguiente',()=>{
 for(const p of ['Aló Credit','KrediYA']){
  const dates=['24','25','26','27','28','29','30'].map(v=>'2026-08-'+v);
  const {report}=run(dates.map((d,i)=>historical('day'+i,p,d)));
  assert.deepEqual(report.historicalDetails.map(t=>t['Fecha estimada de pago']),dates.map(()=>'2026-09-03'));
  assert.deepEqual(report.historicalDetails.map(t=>t['Fecha del crédito']),dates);
 }
});
test('sube de año sin cambiar el año original del crédito',()=>{
 const {report}=run([historical('dec','krediya','2026-12-31')],'2027-01-07','2027-01-07');
 assert.equal(report.historicalDetails[0]['Fecha del crédito'],'2026-12-31');
 assert.equal(report.historicalDetails[0].Fecha,'2027-01-07');
});
test('domingo en Bogotá y lunes UTC siguen perteneciendo al corte del domingo colombiano',()=>{
 const {report}=run([historical('pre','alo','2026-08-31T04:59:59Z'),historical('post','alo','2026-08-31T05:00:00Z')]);
 assert.deepEqual(report.historicalDetails.map(t=>[t['Fecha del crédito'],t.Fecha]),[['2026-08-30','2026-09-03'],['2026-08-31','2026-09-10']]);
});
test('la fecha real tiene prioridad aun fuera del mes estimado; no altera el valor ni produce movimientos',()=>{
 for(const props of [{datos_origen:{fecha_real_pago:'2026-10-02'}},{politica_historica_snapshot:{fecha_pago_bancario:'2026-10-03T04:55:00Z'}}]){
  const rows=[historical('real','alo','2026-08-30',props)];assert.equal(run(rows,'2026-09-01','2026-09-30').report.historicalDetails.length,0);
  const {report,sheets}=run(rows,'2026-10-01','2026-10-31');const x=report.historicalDetails[0];
  assert.equal(x['Fecha estimada de pago'],null);assert.equal(x['Fecha real pago'],'2026-10-02');assert.equal(x.Valor,20.15);assert.equal(report.details.length,0);assert.equal(report.ledger.length,0);assert.equal(sheets.get('Historicos por mes')[0]['Mes para el informe'],'2026-10');
 }
});
test('filtro, hojas mensuales, detalle y total por persona usan período de pago sin duplicar',()=>{
 const records=[historical('A','payjoy','2026-07-31'),historical('B','krediya','2026-07-29')];
 assert.equal(run(records,'2026-07-01','2026-07-31').report.historicalDetails.length,0);
 const {sheets}=run(records,'2026-08-01','2026-08-31');
 assert.equal(sheets.get('Totales por persona')[0]['Históricos declarados conocidos'],40.3);
 assert.equal(sheets.get('Totales por persona')[0]['Pagos registrados'],0);
 assert.deepEqual(sheets.get('Detalle historico').map(t=>[t['Fecha del crédito'],t['Fecha estimada de pago'],t['Fecha real pago']]),[['2026-07-31','2026-08-01','No informada'],['2026-07-29','2026-08-06','No informada']]);
 assert.ok(sheets.get('Historicos por mes').every(t=>t['Mes para el informe']==='2026-08'&&/Estimada/.test(t['Criterio fecha'])));
 assert.equal(sheets.get('Clientes historicos').length,0);
 assert.equal(run(records,'2026-01-01','2026-12-31').sheets.get('Totales por persona')[0]['Total conocido del período'],40.3);
});
test('sin regla no se inventa fecha de pago y queda la fecha de referencia; un comercio no identificado tampoco recibe calendario',()=>{
 const {report,sheets}=run([historical('X','Otra','2026-06-03'),historical('Y','alo','2026-06-07',{tipo_establecimiento:null,establecimiento:'No identificada'})],'2026-06-01','2026-06-30');
 assert.ok(report.historicalDetails.every(r=>r['Fecha estimada de pago']===null&&r['Fecha para el informe']===null));
 assert.ok(sheets.get('Historicos por mes').every(t=>t['Mes para el informe']==='Sin fecha'));
});
test('otras consultas conservan el período de venta y las tiendas propias y duplicados siguen excluidos',()=>{
 const record=historical('A','alo','2026-08-30');
 assert.equal(run([record],'2026-08-01','2026-08-31',{},false).report.historicalDetails[0].Fecha,'2026-08-30');
 const raw={payment_items:[{operation_id:'O',payment_order_id:'P'}],liquidation_operations:[{id:'O',plataforma:'alo',external_id:'A'}],payment_orders:[{id:'P',estado:'pagado',payment_kind:'aliado',fecha_pagada:'2026-09-04',valor:20.15,bank_snapshot:{holder_identification:'FICTICIO-1',holder:'Prueba'}}]};
 const r=run([record,historical('B','alo','2026-08-30',{tipo_establecimiento:'propia'})],undefined,undefined,raw);
 assert.equal(r.report.excluded.length,2);assert.equal(r.report.historicalDetails.length,0);assert.equal(r.report.details.length,1);
});
test('XLSX serializado conserva la fecha del crédito, la estimada y el estado de la fecha real',{skip:!process.env.KORA_EXCELJS_TEST},async()=>{
 const ExcelJS=require(process.env.KORA_EXCELJS_TEST),{workbook}=require('../../creditek/erp/exogena-workbook.js');
 const {report}=run([historical('E','alo','2026-08-30')],'2026-09-01','2026-09-30');
 const wb=await workbook(ExcelJS,report,{}, {width:1,height:1,base64:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO3ZkZcAAAAASUVORK5CYII='});
 const saved=new ExcelJS.Workbook();await saved.xlsx.load(await wb.xlsx.writeBuffer());
 const sheet=saved.getWorksheet('Detalle historico'),labels=sheet.getRow(6).values;
 function cell(key){return sheet.getRow(7).getCell(labels.indexOf(key)).value;}
 assert.equal(cell('Fecha del crédito'),'2026-08-30');assert.equal(cell('Fecha real pago'),'No informada');assert.equal(cell('Fecha estimada de pago'),'2026-09-03');assert.equal(cell('Valor'),20.15);
});
test('fecha bancaria informada ilegible se conserva para revisión por venta y nunca se reemplaza por el calendario',()=>{
 for(const invalid of ['02/09/2026',46500,'2026-09-02T10:00:00','2026-09-02 10:00:00','2026-02-31']){
  const r=[historical('I','payjoy','2026-08-31',{datos_origen:{fecha_real_pago:invalid}})];
  const {report,sheets}=run(r,'2026-08-01','2026-08-31');
  assert.deepEqual(report.historicalDetails,[]);assert.equal(sheets.get('Totales por persona').length,0);
  assert.equal(sheets.get('Por validar')[0].Valor,20.15);assert.equal(report.incomplete[0]['Fecha real pago'],'Por validar');
  assert.equal(report.incomplete[0]['Fecha estimada de pago'],null);assert.match(report.incomplete[0].Evidencia,/bancaria informada ilegible/);
  const september=run(r,'2026-09-01','2026-09-30').report;
  assert.equal(september.historicalDetails.length,0);assert.equal(september.incomplete.length,0);
 }
});
test('sin fecha real válida ni venta válida no asigna importe a ningún período ni inventa mes',()=>{
 for(const value of ['2026-08-31T12:00:00','2026-02-31','desconocida','',null]){
  for(const year of ['2025','2026','2027']){
   const {report,sheets}=run([historical('F','alo',value)],year+'-01-01',year+'-12-31');
   assert.equal(report.incomplete.length,1);const warning=report.incomplete[0];assert.equal(warning.Valor,null);assert.equal(warning.Fecha,'');
   assert.equal(warning['Fecha estimada de pago'],null);assert.match(warning.Evidencia,/sin período asignable/);
   assert.equal(sheets.get('Totales por persona').length,0);assert.equal(sheets.get('Historicos por mes').length,0);
  }
 }
});
test('si la venta es ilegible una fecha bancaria válida conserva el importe en el mes real',()=>{
 const rows=[historical('F','alo','2026-08-31T12:00:00',{datos_origen:{fecha_real_pago:'2026-10-02'}})];
 assert.equal(run(rows,'2026-08-01','2026-08-31').report.historicalDetails.length,0);
 const {report,sheets}=run(rows,'2026-10-01','2026-10-31');assert.equal(report.historicalDetails[0].Fecha,'2026-10-02');
 assert.equal(report.historicalDetails[0]['Fecha estimada de pago'],null);assert.equal(sheets.get('Totales por persona')[0]['Total conocido del período'],20.15);
});
test('dos fuentes bancarias incompatibles quedan por validar sin estimación; las coincidentes se cuentan una sola vez',()=>{
 for(const [other,pass] of [['2026-09-02',true],['2026-09-03',false]]){
  const r=run([historical('Z','alo','2026-08-28',{datos_origen:{fecha_real_pago:'2026-09-02'},politica_historica_snapshot:{fecha_pago_bancario:other}})]).report;
  assert.equal(r.historicalDetails.length,pass?1:0);assert.equal(r.incomplete.length,pass?0:1);
  if(!pass)assert.match(r.incomplete[0].Evidencia,/contradictorias/);
 }
});
