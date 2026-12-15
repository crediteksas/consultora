import test from 'node:test';import assert from 'node:assert/strict';import D from '../../creditek/erp/ingresos-plataformas-domain.js';const {build,cents,archive}=D;
const row=(key='ficticio:1',amount='100.25',description='PAGO DE PROV PAYJOY COLOMBIA')=>({key,amount,description,date:'2026-01-02',balance:'500.25',source:'ficticio.pdf',page:1});
const data=bank=>({bank,coveredMonths:['2026-01'],manual:[{id:'manual-ficticio',platform:'payjoy',amount:'100.25',state:'activo',bankDate:null}]});
test('un abono y su confirmacion manual cuentan una sola vez',()=>{const r=build(data([row()]),'2026-01-01','2026-01-31');assert.equal(r.total,10025);assert.equal(r.manual.length,1);assert.equal(r.manual[0].candidates.length,1);});
test('relectura exacta no duplica; lineas distintas iguales se conservan',()=>{const r=build(data([row(),row(),row('ficticio:2')]),'2026-01-01','2026-01-31');assert.equal(r.total,20050);assert.equal(r.duplicates,1);assert.equal(r.manual[0].candidates.length,2);});
test('linea de origen modificada aborta',()=>assert.throws(()=>build(data([row(),row('ficticio:1','200')]),'2026-01-01','2026-01-31'),/Conflicto/));
test('prestamos, intereses, Meico y reversos no son recibidos de plataformas',()=>{const r=build(data([row('a','100','ABONO INTERESES AHORROS'),row('b','100','PAGO DE PROV MEICO S.A.'),row('c','-100'),row('d','100','RETIRO ENCARGO FIDUCIARIO VILLA CAMPESTRE')]),'2026-01-01','2026-01-31');assert.equal(r.total,0);});
test('remitente no identificado queda separado',()=>{const r=build(data([row('a','100','PAGO INTERBANC KASHPORT')]),'2026-01-01','2026-01-31');assert.equal(r.total,0);assert.equal(r.unclassified.length,1);});
test('mes sin extracto no se trata como cobertura cero',()=>{const r=build(data([]),'2026-01-01','2026-02-28');assert.deepEqual(r.missingMonths,['2026-02']);});
test('fechas inclusivas y plataforma filtrada',()=>{const r=build(data([row()]),'2026-01-02','2026-01-02','alo');assert.equal(r.total,0);assert.equal(r.manual.length,0);});
test('calculo exacto y validacion de entrada',()=>{assert.equal(cents('0.01'),1);assert.equal(cents('100'),10000);assert.throws(()=>cents('1.001'));assert.throws(()=>build(data([]),'2026-02-30','2026-03-01'));});
test('no muta las fuentes originales',()=>{const d=data([row()]),before=JSON.stringify(d);build(d,'2026-01-01','2026-01-31');assert.equal(JSON.stringify(d),before);});


const document=()=>({cuenta_referencia:'Ficticia 0001',mes:'2026-01-01',archivo:'ficticio.pdf',archivo_sha256:'a'.repeat(64),contenido_sha256:'b'.repeat(64),cantidad:1,abonos:[row()]});
test('archivo mensual conserva cobertura y confirma solo como referencia',()=>{const a=archive([document()],[{id:'f',plataforma:'payjoy',importe:'100.25',estado:'activo',fecha:null}]);assert.equal(build(a,'2026-01-01','2026-01-31').total,10025);});
test('archivo no permite repetición mensual, líneas duplicadas ni varias cuentas mezcladas',()=>{assert.throws(()=>archive([document(),document()]),/duplicado/);assert.throws(()=>archive([document(),{...document(),cuenta_referencia:'Otra'}]),/una cuenta/);assert.throws(()=>archive([{...document(),cantidad:2,abonos:[row(),row()]}]),/inválido/);});
test('archivo incompleto, hash ausente o fecha de otro mes bloquea el resultado',()=>{assert.throws(()=>archive([{...document(),cantidad:2}]),/incompleto/);assert.throws(()=>archive([{...document(),archivo_sha256:''}]),/evidencia/);assert.throws(()=>archive([{...document(),abonos:[{...row(),date:'2026-02-01'}]}]),/inválido/);});
test('confirmaciones anuladas no cuentan ni como referencia',()=>{const a=archive([document()],[{plataforma:'payjoy',importe:'100',estado:'anulado'}]);assert.equal(build(a,'2026-01-01','2026-01-31').manual.length,0);});
test('manuales con fecha quedan dentro del corte y los que no tienen fecha son solo referencias',()=>{
 const d=data([row()]);
 for(const bankDate of ['2025-12-31','2026-01-01','2026-01-31','2026-02-01'])d.manual.push({...d.manual[0],id:bankDate,bankDate});
 const r=build(d,'2026-01-01','2026-01-31');
 assert.deepEqual(r.manual.map(x=>x.bankDate),[null,'2026-01-01','2026-01-31']);
 assert.equal(r.total,10025);
});
test('la serie mensual se detiene en diciembre del último año representable',()=>{
 assert.equal(build(data([]),'9999-12-01','9999-12-31').months.length,1);
});

test('la misma pagina y linea en meses diferentes cuenta dos abonos',()=>{
 const a=document(), b=structuredClone(a);
 b.mes='2026-02-01'; b.abonos[0].date='2026-02-02';
 const r=build(archive([a,b]),'2026-01-01','2026-02-28');
 assert.equal(r.total,20050);assert.equal(new Set(r.details.map(x=>x.key)).size,2);
});

test('Meico se cuenta aparte por línea positiva y concepto exacto',()=>{
 const x=row('x','12.34','PAGO DE PROV MEICO S.A.');
 const bank=data([x,x,{...x,key:'y'},row(),{...x,key:'z',amount:'-1'},{...x,key:'q',description:x.description+' OTRO'}]);
 const report=filter=>build(bank,'2026-01-01','2026-01-31',filter);
 assert.equal(report('').total,10025);
 assert.equal(report('').meicoTotal,2468);
 assert.equal(report('').unclassified.length,1);
 assert.equal(report('meico').details.length,0);
 assert.equal(report('payjoy').meico.length,0);
 assert.equal(report('meico').meico.length,2);
});
test('el libro suma cada línea una vez y separa los subtotales sin sumar confirmaciones',()=>{
 const entradas=['PAGO DE PROV PAYJOY COLOMBIA','PAGO DE PROV MEICO S.A.','ABONO INTERESES AHORROS','REV TRANSFERENCIA','PAGO NO APLICADO EJEMPLO','PAGO INTERBANC EMPRESA FICTICIA','TRANSFERENCIA DESDE NEQUI','RETIRO ENCARGO FIDUCIARIO'];
 const items=entradas.map((d,i)=>row(String(i),'1.10',d));
 const r=build(data([...items,items[0],row('extra','-1.10')]),'2026-01-01','2026-02-28');
 assert.equal(r.book.total,880);assert.equal(r.book.monthly[0].platforms,r.total);
 assert.equal(r.book.monthly[0].meico,r.meicoTotal);
 assert.equal(r.book.monthly[0].other,220);assert.equal(r.book.returned,220);
 assert.equal(r.book.unknown,110);assert.equal(r.book.pending.length,1);
 assert.equal(r.book.monthly[0].interest,110);assert.equal(r.book.monthly[1].total,undefined);
 assert.equal(r.book.sources.reduce((s,v)=>s+v.total,0),r.book.total);
 assert.equal(build(data(items),'2026-02-01','2026-02-28').book.total,null);
 for(const x of ['meico','payjoy'])assert.equal(build(data(items),'2026-01-02','2026-01-02',x).book,null);
});
test('el soporte de cartera acredita la aplicación y conserva la fecha y el origen sin confirmar',()=>{
 const b={...row('abono','123.45','TRANSFERENCIA DESDE NEQUI'),appliedTo:'Cliente ficticio',
  applicationDate:'2026-01-03',verifiedBy:'Soporte ficticio',proofHash:'c'.repeat(64)};
 const book=x=>build(data([x]),'2026-01-01','2026-01-31').book;
 const r=book(b);
 assert.deepEqual([r.total,r.monthly[0].b2b,r.unknown,r.rows.length],[12345,12345,0,1]);
 assert.equal(r.rows[0].date,'2026-01-02');
 assert.match(r.rows[0].kind,/2026-01-03.*titular de origen sin confirmar/);
 for(const k of ['proofHash','verifiedBy','appliedTo','applicationDate'])assert.equal(book({...b,[k]:''}).unknown,12345);
 assert.equal(book({...b,description:'REV TRANSFERENCIA'}).returned,12345);
});
