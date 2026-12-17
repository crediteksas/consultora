import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import {chromium} from '@playwright/test';
const require=createRequire(import.meta.url),XLSX=require('xlsx');

function shiftDown(rows) { const sheet=XLSX.utils.sheet_add_aoa({},rows,{origin:'A2'}); const range=XLSX.utils.decode_range(sheet['!ref']); range.s.r=1; sheet['!ref']=XLSX.utils.encode_range(range); return sheet; }
function workbook({summary=true,initialTotal='$120,000.00',duplicate=false,shifted=false,shiftTransactions=false,duplicateRow=false,duplicateHeader=false,detalleNombre='Transacciones'}={}) {
  const wb=XLSX.utils.book_new();
  if(summary) { const summarySheet=XLSX.utils.aoa_to_sheet([
    ['Transacciones del 16 diciembre al 16 diciembre 2026'],['Código de reporte:'],['TEST'],['Ventas Totales:'],[2],['Ventas Canceladas:'],[0],[],[null,null,'A Pagar a PayJoy','A Pagar a CREDITEK S.A.S.'],['Enganches:',null,initialTotal,'--'],['Enganches Cancelados:',null,'$0.00','--'],['Total Enganches:',null,initialTotal,'--'],[],['Parcialidades:',null,'$0.00','--'],['Total Parcialidades Canceladas:',null,'$0.00','--'],['Total Parcialidades:',null,'$0.00','--'],[],['Compras:',null,'--','$1,500,000.00'],['Compras Canceladas:',null,'--','$0.00'],['Total Compra:',null,'--','$1,500,000.00'],[],['Comisiones Parcialidades:',null,'--','$0.00'],['Comisiones Canceladas Parcialidades:',null,'--','$0.00'],['Total Comisiones:',null,'--','$0.00'],[],['Comisiones Fuerza de Ventas:',null,'--','$0.00'],['Comisiones Canceladas Fuerza de ventas:',null,'--','$0.00'],['Total Comisiones Fuerza de Ventas:',null,'--','$0.00'],['Transferencia Total COP',null,initialTotal,'$1,500,000.00']
  ]); const rows=XLSX.utils.sheet_to_json(summarySheet,{header:1,defval:null}); XLSX.utils.book_append_sheet(wb,shifted?shiftDown(rows):summarySheet,'Resumen'); }
  const transactions=XLSX.utils.aoa_to_sheet([
    ['transaction time','merchant name','device','transaction type','device family','device model','imei','sales clerk id','sales clerk name','months','finance product','owed by PayJoy','owed by CREDITEK S.A.S.','national id'],
    ['December 16, 2026 4:21 pm','COMERCIO PRUEBA','D-UNO','purchaseAmount','Equipo','Modelo','111111111111111',1,'Prueba',8,'PHONE_FINANCE',900000,null,'1001'],
    ['December 16, 2026 4:22 pm','COMERCIO PRUEBA',duplicate?'d-uno':'D-DOS','purchaseAmount','Equipo','Modelo','222222222222222',1,'Prueba',8,'PHONE_FINANCE',600000,null,'1002'],
    ['December 16, 2026 4:22 pm','COMERCIO PRUEBA',duplicate?'d-uno':'D-DOS','purchaseOutOfPocket','Equipo','Modelo','222222222222222',1,'Prueba',8,'PHONE_FINANCE',null,120000,'1002'],
  ]); if(duplicateHeader) XLSX.utils.sheet_add_aoa(transactions,[['owed by PayJoy']],{origin:'O1'}); const firstRows=XLSX.utils.sheet_to_json(transactions,{header:1,defval:null}); if(duplicateRow) XLSX.utils.sheet_add_aoa(transactions,[firstRows[1]],{origin:-1}); const trRows=XLSX.utils.sheet_to_json(transactions,{header:1,defval:null}); XLSX.utils.book_append_sheet(wb,shiftTransactions?shiftDown(trRows):transactions,detalleNombre);
  return XLSX.write(wb,{bookType:'xlsx',type:'buffer'});
}

test('importación PayJoy lee ambas hojas y conserva en el envío una venta sin inicial solo si el resumen coincide',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true}), page=await browser.newPage();
 const root=process.cwd(),errors=[];page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
 try {
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.hostname==='cdn.jsdelivr.net'&&url.pathname.endsWith('/xlsx.full.min.js'))return route.fulfill({contentType:'text/javascript',body:await readFile(resolve(root,'node_modules/xlsx/dist/xlsx.full.min.js'))});
   if(url.hostname!=='kora.test')return route.abort();
   if(/sidebar\.js|kora-access-control\.js|kora-environment/.test(url.pathname))return route.fulfill({contentType:'text/javascript',body:''});
   const file=resolve(root,'.'+url.pathname);if(!file.startsWith(root+'/'))return route.abort();
   try{return route.fulfill({contentType:({'.js':'text/javascript','.css':'text/css','.html':'text/html'})[extname(file)]||'application/octet-stream',body:await readFile(file)});}catch{return route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(()=>{
   window.testCalls=[];
   window.creditekSidebar={perfil:{rol:'auditoria',id:'gestion'},sb:{
    auth:{getSession:async()=>({data:{session:{user:{id:'gestion'},expires_at:9999999999}}}),getUser:async()=>({data:{user:{id:'gestion'}}})},
    storage:{from(){return {upload:async()=>({error:null})};}},
    from(table){let single=false,head=false;const q={select(_c,opts){head=!!opts?.head;return q;},eq(){return q;},order(){return q;},range(){return q;},contains(){return q;},maybeSingle(){single=true;return q;},then(ok,bad){let rows=table==='origenes'?[{codigo:'TEST',nombre:'COMERCIO PRUEBA',tipo:'aliado',aliases:[]}]:table==='aliados_operadores'?[{capacidad:'revisor'}]:[];return Promise.resolve({data:head?null:single?(rows[0]||null):rows,count:head?0:null,error:null}).then(ok,bad);}};return q;},
    async rpc(name,params){window.testCalls.push({name,params});if(name==='tiene_capacidad_aliados')return {data:true};if(name==='addi_liquidaciones_listar')return {data:[],error:null};if(name==='aliados_importar_liquidacion')return {data:'lote-prueba',error:null};return {data:[],error:null};}
   }};
  });
  await page.goto('https://kora.test/creditek/erp/aliados-liquidaciones.html');
  await page.evaluate(()=>document.getElementById('app').classList.remove('hidden'));
  await page.locator('#newImport').click();
  const input=page.locator('#file');
  async function validate(buffer,name){await input.setInputFiles({name,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer});await page.locator('#validateImport').click();await page.waitForFunction(()=>!document.getElementById('saveImport').disabled||document.getElementById('importError').textContent);assert.equal(await page.locator('#importError').textContent(),'');}
  await validate(workbook({initialTotal:'$130,000.00'}),'descuadrado.xlsx');
  assert.match(await page.locator('#previewIssues').textContent(),/incompleto/i);
  await validate(workbook({summary:false}),'sin-resumen.xlsx');
  assert.match(await page.locator('#previewIssues').textContent(),/incompleto/i);
  await validate(workbook({shiftTransactions:true}),'detalle-desplazado.xlsx');
  assert.match(await page.locator('#previewIssues').textContent(),/incompleto/i);
  await input.setInputFiles({name:'dispositivo-repetido.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:workbook({duplicate:true})});
  await page.locator('#validateImport').click();
  await page.waitForFunction(()=>document.getElementById('importError').textContent.includes('repetido'));
  assert.equal(await page.locator('#saveImport').isDisabled(),true);
  assert.ok(!(await page.evaluate(()=>window.testCalls)).some(c=>c.name==='aliados_importar_liquidacion'));
  await input.setInputFiles({name:'fila-repetida.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:workbook({duplicateRow:true})});
  await page.locator('#validateImport').click();
  await page.waitForFunction(()=>document.getElementById('importError').textContent.includes('repetido'));
  assert.equal(await page.locator('#saveImport').isDisabled(),true);
  assert.ok(!(await page.evaluate(()=>window.testCalls)).some(c=>c.name==='aliados_importar_liquidacion'));
  await input.setInputFiles({name:'columna-repetida.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:workbook({duplicateHeader:true})});
  await page.locator('#validateImport').click();
  await page.waitForFunction(()=>document.getElementById('importError').textContent.includes('columna relevante repetida'));
  assert.equal(await page.locator('#saveImport').isDisabled(),true);
  assert.ok(!(await page.evaluate(()=>window.testCalls)).some(c=>c.name==='aliados_importar_liquidacion'));
  await validate(workbook({shifted:true}),'confirmado.xlsx');
  assert.doesNotMatch(await page.locator('#previewIssues').textContent(),/incompleto/i);
  assert.match(await page.locator('#previewMetrics').textContent(),/Ventas sin inicial confirmadas en el resumen\s*1/);
  await page.locator('#saveImport').click();
  await page.waitForFunction(()=>window.testCalls.some(c=>c.name==='aliados_importar_liquidacion'));
  const call=(await page.evaluate(()=>window.testCalls)).find(c=>c.name==='aliados_importar_liquidacion');
  assert.equal(call.params.p_plataforma,'payjoy');
  const zero=call.params.p_operations.find(o=>o.externalId==='D-UNO');
  assert.equal(zero.inicial,0);assert.equal(zero.reconocida,true);
  assert.deepEqual(zero.evidenciaInicialCero.celdas,{ventas:'A6',compras:'D21',iniciales:'C13'});
  assert.equal(zero.movimientos.length,1);
  assert.equal(call.params.p_rows.length,3);
  assert.ok(!call.params.p_incidents.some(i=>i.sourceKey===zero.sourceMatchKey&&i.tipo==='movimiento_payjoy_incompleto'));
  await page.waitForFunction(()=>!document.getElementById('importModal').classList.contains('show'));
  await page.locator('#newImport').click();
  await validate(workbook({shiftTransactions:true}),'detalle-desplazado-fisico.xlsx');
  assert.match(await page.locator('#previewIssues').textContent(),/incompleto/i);
  await page.locator('#saveImport').click();
  await page.waitForFunction(()=>window.testCalls.filter(c=>c.name==='aliados_importar_liquidacion').length===2);
  const shifted=(await page.evaluate(()=>window.testCalls)).filter(c=>c.name==='aliados_importar_liquidacion').at(-1);
  assert.equal(shifted.params.p_rows[0].row_number,3);
  assert.equal(shifted.params.p_operations.find(o=>o.externalId==='D-UNO').reconocida,false);
  await page.waitForFunction(()=>!document.getElementById('importModal').classList.contains('show'));
  await page.locator('#newImport').click();
  await validate(workbook({detalleNombre:'Detalle'}),'otro-nombre.xlsx');
  assert.match(await page.locator('#previewIssues').textContent(),/incompleto/i);
  await page.locator('#saveImport').click();
  await page.waitForFunction(()=>window.testCalls.filter(c=>c.name==='aliados_importar_liquidacion').length===3);
  const fallback=(await page.evaluate(()=>window.testCalls)).filter(c=>c.name==='aliados_importar_liquidacion').at(-1);
  assert.equal(fallback.params.p_rows[0].sheet,'Detalle');
  assert.equal(fallback.params.p_operations.find(o=>o.externalId==='D-UNO').reconocida,false);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
