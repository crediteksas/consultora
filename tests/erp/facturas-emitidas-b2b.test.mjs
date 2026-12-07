import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const c={};vm.runInNewContext(await readFile(new URL('../../creditek/erp/facturas-emitidas-b2b-domain.js',import.meta.url),'utf8'),c);const D=c.KoraFacturasEmitidas;
const f=(id,extra={})=>({id,cliente_codigo:'FICTICIO',numero:'TEST'+id,fecha:'2026-10-01',subtotal:'1000.01',iva:'190.00',total:'1190.01',retencion_impresa:'25.00',neto_impreso:'1165.01',estado_documento:'emitida',fuente_correo_id:'abcdef1234567890',...extra});
const data={invoices:[f('1'),f('2',{estado_documento:'anulada'}),f('3',{estado_documento:'anulacion_por_verificar'}),f('4',{fecha:'2025-12-01'}),f('5',{cliente_codigo:'OTRO'})],certificates:[{id:'c',cliente_codigo:'FICTICIO',tipo:'ICA',desde:'2026-01-01',hasta:'2026-10-31',valor_certificado:'25.00'}],retentions:[{id:'r1',certificado_id:'c',cliente_codigo:'FICTICIO',factura_id:'1',estado:'coincide',valor:'12.50',base:'1000.01',fecha:'2026-10-01',referencia:'FT:1',candidatas:[],nota:'',diferencia_base:'0'},{id:'r2',certificado_id:'c',cliente_codigo:'FICTICIO',factura_id:null,estado:'sin_factura',valor:'12.50',base:'1000.01',fecha:'2026-10-01',referencia:'FT:2',candidatas:[],nota:'Falta soporte',diferencia_base:null}]};
test('separa años, clientes y anulaciones sin restar retenciones de la venta',()=>{const v=D.select(data,{year:'2026',client:'FICTICIO'});assert.equal(v.totals.count,3);assert.equal(v.totals.total,1190.01);assert.equal(v.totals.subtotal,1000.01);assert.equal(v.totals.iva,190);assert.equal(v.totals.retencion_impresa,25);assert.equal(v.totals.por_revisar,1190.01);assert.equal(v.totals.anuladas,1);assert.equal(v.months[9].total,1190.01);assert.equal(v.certificates[0].diferencia_total,0);assert.equal(v.pendingRetentions.length,1);});
test('la búsqueda de una factura no elimina líneas ni cambia el certificado',()=>{const v=D.select(data,{year:'2026',client:'FICTICIO',search:'TEST1'});assert.equal(v.invoices.length,1);assert.equal(v.retentions.length,2);assert.equal(v.certificates[0].detalle_total,25);assert.equal(D.select(data,{year:2026,client:'FICTICIO',review:true}).invoices[0].id,'3');});
test('un cero fiscal válido se conserva y una cifra ausente no se convierte en cero',()=>{assert.equal(D.cents('0'),0);for(const n of [null,undefined,'','not-a-number'])assert.throws(()=>D.cents(n));assert.equal(D.sum([{n:'0.10'},{n:'0.20'}],'n'),.3);assert.equal(D.emailLink('not-a-message'),null);assert.throws(()=>D.select(data,{year:''}));});
test('el Excel mantiene separados documento, certificado y estado pendiente',()=>{const v=D.select(data,{year:'2026',client:'FICTICIO'});const r=D.report(v,new Map([['FICTICIO','Cliente de prueba']]),2026,'FICTICIO');assert.equal(r.tables.length,4);assert.equal(r.tables[0].totalRows[0][5],1190.01);assert.equal(r.tables[3].rows.length,2);assert.equal(r.tables[3].rows[1][4],'No localizada');assert.equal(r.tables[3].rows[1][8],null);});
test('consulta más de mil filas y propaga un fallo de paginación',async()=>{let n=0;const rows=await D.readAll(()=>({range:async()=>({data:Array([1000,5,0][n++]).fill({}),error:null})}));assert.equal(rows.length,1005);let k=0;await assert.rejects(D.readAll(()=>({range:async()=>k++?{error:new Error('segunda página')}: {data:Array(1000).fill({}),error:null}})),/segunda página/);});

test('los filtros del Excel son explícitos y los vínculos conservan números fuera del filtro',()=>{const v=D.select(data,{year:2026,client:'FICTICIO',search:'TEST3',review:true});const r=D.report(v,new Map(),2026,'FICTICIO');assert.equal(v.totals.total,0);assert.equal(v.totals.por_revisar,1190.01);assert.equal(r.tables[0].totalRows[1][5],1190.01);assert.equal(r.filters.find(f=>f[0]==='Búsqueda de facturas')[1],'TEST3');assert.equal(r.filters.find(f=>f[0]==='Solo anulaciones por verificar')[1],'Sí');assert.equal(r.tables[3].rows[0][4],'TEST1');assert.equal(r.tables[0].rows[0][2].toISOString(),'2026-10-01T00:00:00.000Z');});
test('consulta completa incluso cuando el servidor impone páginas menores de mil',async()=>{const sizes=[2,2,1,0],offsets=[];const rs=await D.readAll(()=>({range:async from=>{offsets.push(from);return {data:Array(sizes.shift()).fill({}),error:null};}}));assert.equal(rs.length,5);assert.deepEqual(offsets,[0,2,4,5]);});
test('las diferencias menores a un peso no aparecen como cero',()=>{assert.equal(D.difference('0.40'),'Menor a $1');assert.equal(D.difference('-0.40'),'Menor a $1');assert.equal(D.difference('0'),0);assert.equal(D.difference(null),null);});

test('el informe anual conserva el certificado que cruza diciembre y enero completo',()=>{
 const annual={...data,certificates:[{...data.certificates[0],desde:'2025-12-01'}],retentions:[
   {...data.retentions[0],factura_id:'4',fecha:'2025-12-01'},data.retentions[1]
 ]};
 const selected=D.select(annual,{year:'2026',client:'FICTICIO'});
 assert.ok(selected.invoices.every(f=>f.fecha.startsWith('2026')));
 assert.equal(selected.retentions.length,2);
 assert.equal(selected.certificates[0].detalle_total,25);
 assert.equal(D.report(selected,new Map(),'2026','FICTICIO').tables[3].rows[0][4],'TEST4');
});
