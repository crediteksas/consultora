import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {allyDirectory}=createRequire(import.meta.url)('../../creditek/erp/exogena-workbook.js');
const raw={
 aliados:[{id:'x',nombre_comercial:'Cliente prueba',identificacion:'00123456-0',telefono:'310 000 0123',email:'prueba@example.invalid'}],
 aliados_sedes:[{aliado_id:'x',origen_codigo:'A',nombre:'Tienda A',direccion:'Local de prueba'},
   {aliado_id:'x',origen_codigo:'B',nombre:'Tienda B'}],
 origenes:[{codigo:'A',nombre:'Tienda A',tipo:'aliado'},{codigo:'C',nombre:'Propia',tipo:'propia'}],
 creditos_historicos_plataforma:[{id:'h',establecimiento:'Tienda A',tipo_establecimiento:'aliado'},
   {id:'i',establecimiento:'Antes',tipo_establecimiento:'aliado',cliente_documento:'comprador'},
   {id:'j',establecimiento:'Propia',tipo_establecimiento:'propia'}]
};
const payment={Código:'A',Identificación:'00123456',Tienda:'A',Valor:20};
test('Contactos de la ficha por sede sin modificar titulares, pagos ni importes',()=>{
 const report={allyTransfers:{detail:[payment,payment,{...payment,Código:'B',Identificación:'99999'}]},
   historicalDetails:[{ID:'h',Identificación:'00123456'}]};
 const before=JSON.stringify([raw,report]);
 const result=allyDirectory(report,raw);
 assert.equal(JSON.stringify([raw,report]),before);
 assert.equal(result.length,2);
 assert.equal(result[0].Origen,'Giro y Histórico');
 assert.match(result[0].Revisión,/Misma base/);
 assert.equal(result[0]['NIT / documento del aliado'],'00123456-0');
 assert.equal(result[0].Celular,'310 000 0123');
 assert.equal(result[0]['Dirección de la sede'],'Local de prueba');
 assert.equal(result[1]['Faltantes de ficha'],'Dirección');
 assert.match(result[1].Revisión,/titular/);
 assert.equal(result[1]['Documento en pagos o históricos'],'99999');
});
test('Históricos sin ficha, tiendas propias y permisos limitados no completan desde el comprador',()=>{
 const result=allyDirectory({historicalDetails:[{ID:'i'},{ID:'j'}]},raw);
 assert.equal(result.length,1);
 assert.equal(result[0].Tienda,'Antes');
 assert.equal(result[0].Correo,'');
 assert.equal(result[0].Revisión,'Sin ficha vinculada');
 assert.doesNotMatch(JSON.stringify(result),/comprador/);
 assert.deepEqual(allyDirectory({},raw),[]);
 assert.equal(allyDirectory({allyTransfers:{detail:[payment]}},{} )[0].Revisión,'Sin ficha vinculada');
});
test('Solo el documento de la hoja histórica permite comparar al titular anterior',()=>{
 const entry={ID:'h',Identificación:'00123456-0'};
 for(const source of ['Ficha actual asociada; validar titular histórico','Sin asociación inequívoca','']){
   const [r]=allyDirectory({historicalDetails:[{...entry,'Fuente identidad':source}]},raw);
   assert.equal(r['Documento en pagos o históricos'],'');
   assert.equal(r.Revisión,'Verificar identidad');
 }
 const [r]=allyDirectory({historicalDetails:[{...entry,'Fuente identidad':'Hoja de giro histórica; no acredita pago bancario'}]},raw);
 assert.equal(r['Documento en pagos o históricos'],entry.Identificación);
 assert.equal(r.Revisión,'Mismo documento');
});
test('Distintos titulares quedan señalados y una sede duplicada no mezcla datos ni bloquea el informe',()=>{
 const report={allyTransfers:{detail:[payment,{...payment,Identificación:'22222'}]}};
 assert.match(allyDirectory(report,raw)[0].Revisión,/Varios/);
 const duplicate={...raw.aliados_sedes[0],aliado_id:'otro',direccion:'Dirección en conflicto'};
 const [a,b]=allyDirectory({allyTransfers:{detail:[payment,{...payment,Código:'B'}]}},
   {...raw,aliados_sedes:[...raw.aliados_sedes,duplicate,raw.aliados_sedes[0]]});
 assert.equal(a.Revisión,'Sede duplicada · verificar');
 for(const k of ['NIT / documento del aliado','Dirección de la sede','Correo','Celular','Aliado comercial'])assert.equal(a[k],'');
 assert.equal(b.Correo,raw.aliados[0].email);
 assert.equal(b['Ficha comercial'],'Actual, a la fecha de consulta');
});
