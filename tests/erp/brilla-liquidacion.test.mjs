import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../../creditek/erp/brilla-liquidacion.js';

const brilla = globalThis.CreditekBrillaLiquidacion;

test('Brilla descuenta 5% y presenta lo esperado sin declarar recibido el dinero', () => {
  assert.equal(brilla.COMISION, 0.05);
  assert.equal(brilla.PLAZO_DIAS, 30);
  assert.deepEqual(brilla.calcular(1_000_000), {
    valorFinanciado: 1_000_000, comision: 50_000, netoEstimado: 950_000, plazoDias: 30,
  });
  assert.deepEqual(brilla.calcular('1234.50'), {
    valorFinanciado: 1234.5, comision: 61.73, netoEstimado: 1172.77, plazoDias: 30,
  });
  assert.deepEqual(brilla.calcular(0.1), {
    valorFinanciado: 0.1, comision: 0.01, netoEstimado: 0.09, plazoDias: 30,
  });
});

test('Brilla rechaza valores inválidos, ambiguos o sin precisión segura', () => {
  for (const valor of [0, -1, '', ' ', null, true, '1,000', '1e3', 'abc', 100.001, Infinity, NaN, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => brilla.calcular(valor), /valor financiado positivo/);
  }
});

test('Aporte separado, sin recargo ni ajuste de precios',()=>{
  assert.deepEqual(brilla.venta(4000000,500000),{total:4000000,aporte:500000,valorFinanciado:3500000,comision:175000,netoEstimado:3325000,plazoDias:30});
  assert.equal(brilla.venta(2280000).netoEstimado,2166000);
  for (const a of [-10,0.01,4000000,5000000,NaN]) assert.throws(()=>brilla.venta(4000000,a));
});
test('El cruce aísla duplicados, discrepancias, ausencias y ventas ya liquidadas',()=>{
  const ventas=['A','B','C','D','E','F'].map(voucher=>({voucher,financiado:100,neto:95,lote:voucher==='C'?'lote':null}));
  const filas=brilla.leerCorte('voucher;financiado;neto\na;100;95\nB;100;95\nb;100;95\nC;100;95\nD;110;95\nE;100;90\nG;100;95');
  assert.deepEqual(brilla.cruzar(ventas,filas).map(r=>r.incidencia),['','Voucher repetido','Voucher repetido','Ya incluida en un lote','Financiado distinto','Neto distinto','Sin venta disponible','Fuera del archivo']);
  for(const row of ['=X,1,1','A,-10,0','A,100.000,95','A,1,2,3']) assert.throws(()=>brilla.leerCorte('voucher,financiado,neto\n'+row));
});

test('El soporte se reintenta sin sobrescribir. Una sesión vencida bloquea el envío',async()=>{
 const {runInNewContext}=await import('node:vm');
 const {readFile}=await import('node:fs/promises');
 const window={CreditekBrillaLiquidacion:brilla};
 runInNewContext(await readFile(new URL('../../creditek/erp/brilla-venta.js',import.meta.url),'utf8'),{window,document:{addEventListener(){}},crypto,Uint8Array});
 const archivo={type:'application/pdf',arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer};
 const intentos=[];
 let session={user:{id:'usuario'}};
 const sb={auth:{getSession:async()=>({data:{session}})},storage:{from(bucket){
   assert.equal(bucket,'brilla-vouchers');
   return {upload:async (ruta,file,opts)=>{
     assert.equal(opts.upsert,false);
     intentos.push(ruta);
     return {error:intentos.length===2?{statusCode:'409'}:null};
   }};
 }}};
 const upload=()=>window.KoraBrillaVenta.adjuntar(sb,'solicitud',archivo);
 assert.equal(await upload(),await upload());
 assert.match(intentos[0],/^usuario\/solicitud\/[a-f0-9]{64}\.pdf$/);
 session=null;
 await assert.rejects(upload(),/sesión/);
 assert.equal(intentos.length,2);
});
