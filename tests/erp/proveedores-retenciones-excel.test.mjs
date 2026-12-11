import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import fflate from '../../creditek/erp/vendor/fflate-0.8.3.js';
import XLSX from '../../creditek/erp/vendor/cobra-krediya/xlsx-0.20.3.full.min.js';
import '../../creditek/erp/proveedores-retenciones-anuales.js';

const {resumir,tablas} = globalThis.CreditekRetencionesAnuales;
const emisor = '=SUM(1,2) & Tienda <ficticia>';
const cufe = 'a'.repeat(96);
const fuentes = [
  {id:'p',nombre:emisor,proveedores_retencion_automatica:[{}]},
  {id:'o',nombre:'Otro ficticio',proveedores_retencion_automatica:[{}]},
];
const doc = {proveedor_id:'p',fecha:'2026-09-15'};
const datos = resumir(fuentes,[
  {...doc,folio:'001',cufe,operativa:true,retenciones:[{tipo:'ReteFuente',valor:'5.21',fecha:doc.fecha,descontada_al_registrar:true}]},
  {...doc,folio:'001',cufe,documental:892,calculada:933},
  {...doc,folio:'002',documental:0},
  {...doc,folio:'003'},
  {...doc,folio:'004',proveedor_id:'o',calculada:314},
  {...doc,folio:'Fuera',fecha:'2026-03-01',documental:470},
],'2026','09','11');
const opciones = {tablas:tablas(datos,'p'),periodo:'Septiembre a noviembre de 2026',
  proveedor:emisor,archivo:'Prueba-retenciones.xlsx',notas:['Nota ficticia'],alcance:'Alcance ficticio'};
const modulo = await readFile(new URL('../../creditek/erp/proveedores-retenciones-excel.js',import.meta.url),'utf8');
const logo = await readFile(new URL('../../creditek/shared/branding/creditek-logo.png',import.meta.url));
async function ejecutar(cambios={},respuesta={ok:true,arrayBuffer:async()=>Uint8Array.from(logo).buffer}) {
  let archivo, clic = false;
  const enlace = {remove(){},click(){clic = true;}};
  const entorno = {fflate,Blob,setTimeout(){},fetch:async url => {
    assert.equal(url,'/creditek/shared/branding/creditek-logo.png'); return respuesta;
  }, URL:{createObjectURL(blob){archivo=blob;return 'blob:local';}},
  document:{createElement:()=>enlace,body:{append(){}}}};
  runInNewContext(modulo,entorno);
  await entorno.CreditekRetencionesExcel.descargar({...opciones,...cambios});
  return {enlace,clic,archivo};
}

test('Excel del período: resumen por proveedor, precisión y detalle completo con totales de la consulta',async()=>{
  const {archivo,clic,enlace} = await ejecutar();
  assert.ok(clic);
  assert.equal(enlace.download,'Prueba-retenciones.xlsx');
  const bytes = new Uint8Array(await archivo.arrayBuffer());
  const libro = XLSX.read(bytes,{type:'array',cellNF:true,sheetStubs:true});
  assert.deepEqual(libro.SheetNames,['Resumen','Detalle por folio']);
  const resumen = libro.Sheets.Resumen, soporte = libro.Sheets['Detalle por folio'];
  assert.deepEqual([resumen.A5.v,resumen.B9.v,resumen.B10.v],[5.21,5.21,5.21]);
  assert.deepEqual([resumen.C9.v,resumen.D9.v],[3,1]);
  assert.equal(resumen.A9.v,emisor);
  assert.equal(resumen.A9.t,'s'); assert.equal(resumen.A9.f,undefined);
  assert.ok(resumen.B2.v.includes(opciones.periodo));
  assert.equal(soporte.B7.v,'001'); assert.equal(soporte.B7.t,'s');
  assert.equal(soporte.M7.v,cufe);
  assert.deepEqual([soporte.D7.v,soporte.I7.v,soporte.J7.v],[5.21,8.92,9.33]);
  assert.deepEqual([soporte.D7.t,soporte.D8.v,soporte.D9?.v],['n',0,undefined]);
  assert.ok(soporte.D7.z.includes('0.00'));
  assert.equal(soporte['!autofilter'].ref,'A6:M9');
  const parts = fflate.unzipSync(bytes);
  assert.deepEqual(Buffer.from(parts['xl/media/creditek.png']),logo);
  for (const n of [1,2]) {
    assert.match(fflate.strFromU8(parts['xl/worksheets/_rels/sheet'+n+'.xml.rels']),new RegExp('drawing'+n+'\\.xml'));
    assert.match(fflate.strFromU8(parts['xl/drawings/_rels/drawing'+n+'.xml.rels']),/media\/creditek\.png/);
    const drawing = fflate.strFromU8(parts['xl/drawings/drawing'+n+'.xml']);
    const [,cx,cy] = /<xdr:ext cx="(\d+)" cy="(\d+)"/.exec(drawing);
    assert.ok(Math.abs(cx/cy-logo.readUInt32BE(16)/logo.readUInt32BE(20))<1e-5);
  }
  const detalle = fflate.strFromU8(parts['xl/worksheets/sheet2.xml']);
  assert.doesNotMatch(detalle,/Otro ficticio|Fuera|<f>/);
  assert.match(detalle,/state="frozen"/);
});

test('se cancela si cambian los filtros o el acceso, y un logo no disponible se informa',async()=>{
  const {archivo,clic} = await ejecutar({isCurrent:()=>false});
  assert.equal(archivo,undefined); assert.equal(clic,false);
  await assert.rejects(ejecutar({},{ok:false}),/logo/);
});
