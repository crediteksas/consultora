import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const D = require('../../creditek/erp/aliados-liquidaciones-domain.js');
const establishments=[{nombre:'TIENDA A',tipo:'aliado'},{nombre:'TIENDA B',tipo:'aliado'}];
const headers=['transaction time','merchant name','device','transaction type','imei','national id','owed by PayJoy','owed by CREDITEK S.A.S.'];
const sampleRows=()=>[headers,['December 16, 2026 4:21 pm','TIENDA A','A1','purchaseAmount','111','101',900000,null],['December 16, 2026 4:30 pm','TIENDA B','B1','purchaseAmount','222','102',800000,null],['December 16, 2026 4:30 pm','TIENDA B','B1','purchaseOutOfPocket','222','102',null,100000]];
const summary=()=>[['Ventas Totales:'],[2],['Ventas Canceladas:'],[0],[null,null,'A Pagar a PayJoy','A Pagar a CREDITEK S.A.S.'],['Total Enganches:',null,'$100,000.00'],['Enganches Cancelados:',null,'$ -0.00'],['Total Compra:',null,null,'$1,700,000.00'],['Compras Canceladas:',null,null,'$ -0.00'],['Total Parcialidades:',null,'$0.00'],['Total Comisiones:',null,null,'$0.00'],['Total Comisiones Fuerza de Ventas:',null,null,'$0.00'],['Parcialidades:',null,'$0.00'],['Total Parcialidades Canceladas:',null,'$ -0.00'],['Comisiones Parcialidades:',null,null,'$0.00'],['Comisiones Canceladas Parcialidades:',null,null,'$ -0.00'],['Comisiones Fuerza de Ventas:',null,null,'$0.00'],['Comisiones Canceladas Fuerza de ventas:',null,null,'$ -0.00'],['Enganches:',null,'$100,000.00'],['Compras:',null,null,'$1,700,000.00'],['Transferencia Total COP',null,'$100,000.00','$1,700,000.00']];
const parse=(rows=sampleRows(),s=summary())=>D.importarPayjoy(rows,establishments,{resumenRows:s});
const rejected=(rows,s)=>{const p=parse(rows,s);assert.equal(p.evidenciaInicialCero.confirmada,false);const sale=p.operaciones.find(o=>o.externalId==='A1');assert.equal(sale.reconocida,false);assert.ok(sale.incidencias.includes('movimiento_payjoy_incompleto'));};
test('reconoce cero únicamente con resumen conciliado y conserva evidencia y fuente',()=>{
 const p=parse();assert.equal(p.evidenciaInicialCero.confirmada,true);const a=p.operaciones[0];assert.equal(a.reconocida,true);assert.equal(a.inicial,0);assert.equal(a.movimientos.length,1);assert.deepEqual(a.evidenciaInicialCero.celdas,{ventas:'A2',compras:'D8',iniciales:'C6'});assert.equal(a.evidenciaInicialCero.totalCompras,1700000);assert.equal(a.evidenciaInicialCero.totalIniciales,100000);assert.equal(p.operaciones[1].inicial,100000);
});
test('rechaza resumen ausente, incompleto, ambiguo, descuadrado o con ajustes',()=>{
 rejected(sampleRows(),null);for(const mutate of [s=>s.splice(5,1),s=>s.push([...s[5]]),s=>s[1][0]=3,s=>s[5][2]='$99,999.00',s=>s[7][3]='$1,700,001.00',s=>s[3][0]=1,s=>s[6][2]='$1.00',s=>s[8][3]='$1.00',s=>s[9][2]='$1.00',s=>s[10][3]='$1.00',s=>s[11][3]='$1.00',s=>s[5][2]='--',s=>s[4].push('A Pagar a PayJoy'),s=>s[12][2]='$1.00',s=>s[14][3]='$1.00']){let s=summary();mutate(s);rejected(sampleRows(),s);}
});
test('rechaza detalle incompleto, duplicado, contradictorio, negativo o con centavos',()=>{
 for(const mutate of [r=>r.pop(),r=>r.push([...r[1]]),r=>r.push([...r[3]]),r=>r.push(['December 16, 2026 4:50 pm','TIENDA A','C1','refund','333','103',10,null]),r=>r[2][2]='A1',r=>r[3][1]='OTRA',r=>r[1][6]=-900000,r=>r[1][6]=900000.01,r=>r[1][7]=1,r=>r[3][6]=1,r=>r[3][7]=900000,r=>r[1][4]='']){let r=sampleRows();mutate(r);rejected(r,summary());}
 const s=summary();s[7][3]='$1,700,000.01';rejected(sampleRows(),s);
});
test('conserva la fila física incluso con una línea vacía',()=>{let r=sampleRows();r.splice(1,0,[]);const p=parse(r);assert.equal(p.evidenciaInicialCero.confirmada,true);assert.equal(p.operaciones[0].movimientos[0].fila,3);assert.equal(p.operaciones[1].movimientos[1].fila,5);});
test('marca duplicado si el mismo device aparece en grupos distintos',()=>{let r=sampleRows();r[2][2]='A1';r[3][2]='A1';const p=parse(r);assert.equal(p.evidenciaInicialCero.confirmada,false);assert.ok(p.operaciones.every(o=>o.incidencias.includes('operacion_duplicada')&&!o.reconocida));});
test('rechaza encabezados duplicados equivalentes y conserva fila física cuando el rango inicia más abajo',()=>{
 for(const duplicated of ['owed by PayJoy','OWED-BY PAYJOY',' device ','National-ID']) {
  const rows=sampleRows(); rows[0]=[...rows[0],duplicated]; for(let i=1;i<rows.length;i++) rows[i]=[...rows[i],null]; const p=parse(rows,summary()); assert.equal(p.evidenciaInicialCero.confirmada,false); const sale=p.operaciones.find(o=>o.movimientos.some(m=>m.fila===2)); assert.equal(sale.reconocida,false);
 }
 const p=D.importarPayjoy(sampleRows(),establishments,{resumenRows:summary(),detalleFilaInicial:5});
 assert.equal(p.evidenciaInicialCero.confirmada,true);assert.equal(p.operaciones[0].movimientos[0].fila,6);
 const bad=D.importarPayjoy(sampleRows(),establishments,{resumenRows:summary(),detalleFilaInicial:0});
 assert.equal(bad.evidenciaInicialCero.confirmada,false);assert.equal(bad.operaciones[0].reconocida,false);
});

test('rechaza subtotales, transferencia o ajustes adicionales contradictorios',()=>{
 for (const mutate of [s=>s[18][2]='$99,000.00',s=>s[19][3]='$1,600,000.00',s=>s[20][2]='$0.00',s=>s[20][3]='$0.00',s=>s.splice(20,1),s=>s.push(['Ajuste',null,'$100.00']),s=>s.push(['Ajuste',null,null,'desconocido']),s=>s[18][3]='$1.00',s=>s[19][2]='$1.00']) { const s=summary(); mutate(s); rejected(sampleRows(),s); }
});
