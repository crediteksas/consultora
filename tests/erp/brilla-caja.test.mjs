import test from 'node:test';
import assert from 'node:assert/strict';
import '../../creditek/erp/caja-domain.js';
import '../../creditek/erp/caja-libro-domain.js';

for(const medio of ['efectivo','transferencia','tarjeta','otro',null]) {
 test('Caja Brilla · dos artículos · '+(medio||'sin aporte'),()=>{
  const fecha='2026-12-18', esperado=medio==='efectivo'?500000:0;
  const ventas=[{id:'v1',tipo:'credito',fecha,created_at:fecha+'T12:00:00Z',total:4000000,
    creditos:[{id:'c1',financiera:'brilla',cuota_inicial:medio?500000:0,medio_pago_complementario:medio}],
    venta_items:['Equipo A','Equipo B'].map(nombre=>({productos:{nombre,tipo:'serializado'},cantidad:1,precio_venta:2000000}))
  }];
  const datos=globalThis.CreditekCajaDomain.resumirVentas(ventas);
  assert.equal(datos.totalIniciales,esperado);
  assert.equal(datos.creditosDelDia.length,1);
  assert.equal(datos.creditosDelDia[0].producto,'Equipo A + Equipo B');
  assert.equal(datos.telefonos[0].monto,2000000);
  assert.equal(datos.creditosDelDia[0].financiado,medio?3500000:4000000);
  const libro=globalThis.CreditekCajaLibro.construir({cuadre:{ok:true,fecha,apertura:0,apertura_cierre_anterior:0,ajuste_arrastre_movimientos:0,esperado},ventas,gastos:[],movimientos:[]});
  assert.equal(libro.entradas,esperado);
  assert.equal(libro.cuadra,true);
 });
}

import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import '../../creditek/erp/brilla-liquidacion.js';
const code=file=>readFileSync(new URL('../../creditek/erp/'+file,import.meta.url),'utf8');
function extract(file,start,end){
 const s=code(file);
 const i=s.indexOf(start),j=s.indexOf(end,i+1);
 assert.ok(i>=0&&j>i);
 return s.slice(i,j);
}
test('Cambio de Brilla a PayJoy y eCredit, y reinicio de pantalla',()=>{
 const elems=new Map();
 const field=id=>{
  if(!elems.has(id))elems.set(id,{dataset:{},style:{},value:'',closest(){return this},removeAttribute(){},setAttribute(){}});
  return elems.get(id);
 };
 const ctx={document:{getElementById:field,querySelector:field,addEventListener(){}},CreditekBrillaLiquidacion:globalThis.CreditekBrillaLiquidacion,venta:{items:[{precio_venta:100000}]}};
 ctx.window=ctx;
 vm.runInNewContext(code('brilla-venta.js')+'\n'+extract('ventas.html','function actualizarCamposFinanciera()', 'function itemsConTotalAddi('),ctx);
 for(const [f,locked,value] of [['brilla',true,'100000'],['payjoy',false,''],['brilla',true,'100000'],['ecredit',true,'100000'],['brilla',true,'100000']]){
  field('creditoFinanciera').value=f;
  ctx.actualizarCamposFinanciera();
  assert.equal(field('creditoValorEsperado').readOnly,locked);
  assert.equal(field('creditoValorEsperado').value,value);
  assert.equal(field('brVenta').hidden,f!=='brilla');
 }
 ctx.KoraBrillaVenta.limpiar();
 assert.equal(field('creditoValorEsperado').readOnly,false);
 assert.equal(field('creditoValorEsperado').value,'');
});
test('Pantalla calcularCuadrito usa el efectivo del servidor una sola vez',async()=>{
 for (const medio of ['efectivo','transferencia','tarjeta','otro']){
  const esperado=medio==='efectivo'?500000:0;
  const ventas=[{tipo:'credito',total:4000000,creditos:[{financiera:'brilla',cuota_inicial:500000,valor_esperado_financiera:3500000,medio_pago_complementario:medio}],venta_items:[]}];
  const ctx={sb:{from(table){return {select(){return this},eq(){return this},gte(){return this},lt(){return this},rows:table==='ventas'?ventas:[]}},
    rpc:async name=>{assert.equal(name,'calcular_efectivo_esperado_tienda');return {data:{iniciales:esperado,esperado}}}},
   window:{CreditekCajaLibroUI:{todas:async fn=>fn().rows},CreditekCajaLibro:{construir:()=>[]}},
   cajaPiloto:{calcularEfectivoEsperado:({iniciales})=>iniciales}};
  vm.runInNewContext(extract('caja.html','async function calcularCuadrito(', 'async function cargarCuadrito('),ctx);
  const c=await ctx.calcularCuadrito('T1','2026-12-18');
  assert.equal(c.totalIniciales,esperado);
  assert.equal(c.esperado,esperado);
 }
});
