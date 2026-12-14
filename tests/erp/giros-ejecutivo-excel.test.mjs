import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {executiveSections, executiveWorkbook} = require('../../creditek/erp/exogena-workbook.js');
const excel = process.env.KORA_EXCELJS_TEST;
const sample = {
  nombre: 'Ejecutiva de prueba', desde: '2026-03-01', hasta: '2026-03-31',
  pendientes:[{Referencia:'Sin fecha',Tienda:'Sede sur',Plataforma:'Aló Credit',Motivo:'Fecha ilegible',Valor:16}],
  total: 210.75, totalOrdenes: 200.25, totalHistorico: 10.5, ordenes: 1, registros: 2,
  tiendas: [
    {cliente:'Comercio ficticio', tienda:'Sede norte', total:100.25},
    {cliente:'Comercio ficticio', tienda:'Sede sur', total:110.5},
    {cliente:'=1+1', tienda:'Sede sin giros', total:0}
  ],
  detalle: [
    {fecha:'2026-03-02', tienda:'Sede norte', plataforma:'alo', pago:'id-privado', valor:100.25},
    {fecha:'2026-03-02', tienda:'Sede sur', plataforma:'alo', pago:'id-privado', valor:100}
  ],
  historicos: [
    {fecha:'2026-03-05', tienda:'Sede sur', plataforma:'krediya', registros:2, nota:'Fecha estimada', valor:10.5}
  ]
};

test('El Excel por ejecutivo consolida las sedes y conserva la trazabilidad sin repetir el importe', () => {
  const [stores, clients, detail, historical] = executiveSections(sample);
  assert.deepEqual(stores.rows.map(r=>r[2]), [110.5,100.25,0]);
  assert.deepEqual(clients.rows, [['Comercio ficticio',2,210.75],['=1+1',1,0]]);
  assert.deepEqual(detail.rows.map(r=>r.slice(2)), [['Aló Credit',1,100.25],['Aló Credit',1,100]]);
  assert.deepEqual(historical.rows[0].slice(2), ['KrediYA',2,'Fecha estimada',10.5]);
  assert.throws(()=>executiveSections({...sample, total:200.25}), /acumulado/);
  assert.throws(()=>executiveSections({...sample, detalle:[]}), /acumulado/);
});

test('El libro conserva el logo, el total superior en COP, los nombres como texto y las hojas vacías', {skip:!excel}, async()=>{
  const ExcelJS = require(excel);
  const logo = {base64:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO3ZkZcAAAAASUVORK5CYII=', width:1, height:1};
  const empty = {...sample, tiendas:[], detalle:[], historicos:[], total:0, totalOrdenes:0, totalHistorico:0, ordenes:0, registros:0};
  const inactive = {...empty, tiendas:[{cliente:'Sin pagos', tienda:'Sede inactiva', total:0, activo:false}]};
  for(const portfolio of [sample, empty, inactive]){
    const wb = executiveWorkbook(ExcelJS, portfolio, logo);
    const saved = new ExcelJS.Workbook();
    await saved.xlsx.load(await wb.xlsx.writeBuffer());
    assert.deepEqual(saved.worksheets.map(s=>s.name), ['Por tienda','Por cliente','Detalle','Histórico declarado']);
    const amounts = saved.worksheets.map(s=>s.getCell('A7').result ?? s.getCell('A7').value);
    assert.deepEqual(amounts,[portfolio.total,portfolio.total,portfolio.totalOrdenes,portfolio.totalHistorico]);
    for(const sheet of saved.worksheets){
      assert.equal(sheet.getImages().length,1);
      assert.match(sheet.getCell('A7').numFmt, /0\.00/);
      assert.match(sheet.getCell('A3').value,/Ejecutiva de prueba/);
    }
    if(portfolio===sample){
      const history=saved.getWorksheet('Histórico declarado');
      assert.match(history.getCell('A13').value,/excluidos/);
      assert.equal(history.getCell('F14').value,16);
      assert.equal(history.getCell('A7').formula,'ROUND(SUM(F11:F11),2)');
      assert.equal(saved.getWorksheet('Por cliente').getCell('A12').value,'=1+1');
      assert.equal(saved.getWorksheet('Por tienda').getCell('C13').value,0);
    }
  }
});
