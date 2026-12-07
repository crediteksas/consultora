import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { serie2026, mesesEntre, rangosCrecimiento, compararMeses } = require('../../creditek/erp/reportes-historico.js');
const migration = await readFile(new URL('../../supabase/migrations/20260922051532_consolidar_historico_retail_2026.sql', import.meta.url), 'utf8');

test('el comparativo usa histórico en meses cerrados y ventas en el mes operativo sin duplicar', () => {
  const historico = Array.from({ length: 8 }, (_, i) => ({ anio: 2026, mes: i + 1, venta_total: (i + 1) * 100 }));
  historico.push({ anio: 2026, mes: 9, venta_total: 999999 });
  const serie = serie2026([{ fecha: '2026-09-03', total: 400 }, { fecha: '2026-09-04', total: 600 }], historico, 9);
  assert.deepEqual(serie.slice(0, 8).map(x => x.total), [100, 200, 300, 400, 500, 600, 700, 800]);
  assert.deepEqual(serie[8], { mes: 9, total: 1000, fuente: 'ventas operativas' });
  assert.equal(serie[9].total, null);
});

test('un mes pasado sin fuente queda explícitamente faltante', () => {
  const serie = serie2026([], [{ anio: 2026, mes: 1, venta_total: 100 }], 9);
  assert.deepEqual(serie[7], { mes: 8, total: null, fuente: 'sin fuente cargada' });
});

test('la migración consolida por tienda_codigo y prorratea el mensual por días calendario', () => {
  assert.match(migration, /join public\.origenes o\s+on o\.codigo = h\.tienda_codigo/s);
  assert.match(migration, /group by h\.tienda_codigo/);
  assert.match(migration, /on conflict \(tienda_codigo, anio, mes\) do update/);
  assert.match(migration, /where o\.codigo = p_tienda and o\.tipo = 'propia' and o\.activo/);
  assert.match(migration, /v_total \/ nullif\(v_dias, 0\)/);
  assert.match(migration, /histórico mensual uniforme por tienda_codigo/);
});

test('el rango atraviesa años, limita cada fuente al período y compara los mismos días del mes en curso', () => {
  const meses=mesesEntre('2026-12','2027-03'), hoy='2027-02-10';
  assert.deepEqual(rangosCrecimiento(meses, hoy),[
    {anio:2025,primero:12,ultimo:12}, {anio:2026,primero:1,ultimo:3},
    {anio:2026,primero:12,ultimo:12}, {anio:2027,primero:1,ultimo:2},
  ]);
  const ventas=[{fecha:'2026-02-09',total:20},{fecha:'2026-02-11',total:60},{fecha:'2027-02-10',total:30},{fecha:'2027-02-11',total:1000}];
  const historico=[{anio:2026,mes:2,venta_total:900,venta_total_dia:32},{anio:2027,mes:2,venta_total:3000}];
  const filas=compararMeses(ventas,historico,meses,hoy);
  assert.deepEqual(filas.map(f=>[f.base,f.actual,f.fuente]),[
    [null,null,'sin fuente cargada'],[null,null,'sin fuente cargada'],[320,30,'ventas operativas'],[null,null,'futuro'],
  ]);
  assert.equal(filas[2].delta,-90.625);
  assert.equal(compararMeses([],[{anio:2026,mes:2,venta_total:1000,venta_total_dia:25}],['2027-02'],hoy)[0].base,250);
});

test('la columna base 2025 de Crecimiento 2026 proviene solo del histórico mensual, incluso con ventas parciales en 2025', () => {
  const ventas=[{fecha:'2025-09-02',total:5},{fecha:'2025-10-01',total:11},{fecha:'2025-11-01',total:7},
    {fecha:'2026-10-01',total:1200},{fecha:'2026-11-07',total:450}];
  const historico=[{anio:2025,mes:10,venta_total:1000,venta_total_dia:32},{anio:2025,mes:11,venta_total:3000,venta_total_dia:100}];
  const filas=compararMeses(ventas,historico,['2026-09','2026-10','2026-11'],'2026-11-10');
  assert.deepEqual(filas.map(f=>[f.base,f.actual]),[[null,null],[1000,1200],[1000,450]]);
});

test('para años siguientes usa el cierre de cada tienda y completa únicamente tiendas sin histórico con ventas operativas', () => {
  const ventas=[{fecha:'2026-01-01',tienda_codigo:'A',total:5},{fecha:'2026-01-03',tienda_codigo:'B',total:30},
    {fecha:'2027-01-02',tienda_codigo:'A',total:4},{fecha:'2027-01-04',tienda_codigo:'B',total:40}];
  const historico=[{anio:2026,mes:1,tienda_codigo:'A',venta_total:100},{anio:2027,mes:1,tienda_codigo:'A',venta_total:200}];
  const [fila]=compararMeses(ventas,historico,['2027-01'],'2027-03-05');
  assert.deepEqual([fila.base,fila.actual],[130,240]);
});
