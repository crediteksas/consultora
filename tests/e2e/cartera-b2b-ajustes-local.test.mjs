// Datos ficticios y consultas locales; se prohíben escrituras financieras.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium} from '@playwright/test';
import XLSX from 'xlsx';

const excelPath=process.env.KORA_REPORT_EXCELJS_PATH;
const root=process.cwd();
async function start(browser,{allowed=true,failPending=false}={}){
 const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.clock.install({time:new Date('2026-12-03T17:00:00Z')});
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.hostname==='cdn.jsdelivr.net'&&u.pathname==='/npm/exceljs@4.4.0/dist/exceljs.min.js'){if(excelPath)return route.fulfill({contentType:'text/javascript',body:await readFile(excelPath)});return route.continue();}
  if(u.hostname!=='kora.test')return route.abort();
  if(/sidebar\.js|kora-access-control\.js|kora-environment|supabase-js/.test(u.pathname))return route.fulfill({contentType:'text/javascript',body:''});
  const f=resolve(root,'.'+u.pathname);if(!f.startsWith(root+'/'))return route.abort();
  try{return route.fulfill({contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png'})[extname(f)]||'application/octet-stream',body:await readFile(f)});}catch{return route.fulfill({status:404,body:''});}
 });
 await page.addInitScript(({allowed,failPending})=>{
  const id=allowed?'6de0ad26-64af-4966-8cd9-d468880af627':'00000000-0000-4000-8000-000000000002';
  window.__KORA_ENV__={};window.auditReads=[];window.calls=[];window.failHistory=false;window.failPending=failPending;
  const pending=[
   {id:'pending-old',referencia:'PENDIENTE-SEPT',cliente_codigo:'C',nombre_auditado:'Cliente ficticio C',saldo_base:500,saldo_objetivo:800,motivo:'Revisión pendiente ficticia',estado:'pendiente',created_at:'2026-09-01'},
   {id:'pending-stale',referencia:'PENDIENTE-CAMBIADO',cliente_codigo:'D',nombre_auditado:'Cliente ficticio D',saldo_base:200,saldo_objetivo:300,motivo:'Saldo modificado ficticio',estado:'pendiente',created_at:'2026-10-01'},
  ];
  const history=Array.from({length:500},(_,i)=>({id:'old-'+String(i).padStart(3,'0'),referencia:'HISTORICO-ANTERIOR-'+i,cliente_codigo:'C',nombre_auditado:'Cliente ficticio C',fecha_corte:'2026-08-01',saldo_base:100,saldo_objetivo:200,motivo:'Auditoría ficticia antigua',estado:'aplicado',autorizado_at:'2026-08-01T17:00:00Z'}));
  history.push({id:'history-one',referencia:'HISTORICO-OCTUBRE',cliente_codigo:'C',nombre_auditado:'Cliente ficticio C',fecha_corte:'2026-10-01',saldo_base:500,saldo_objetivo:700,motivo:'Motivo auditado ficticio',estado:'aplicado',autorizado_at:'2026-11-01T04:30:00Z',autorizado_por:id,movimiento_id:'mov-history-one'});
  history.push({id:'history-two',referencia:'HISTORICO-OTRO',cliente_codigo:'D',nombre_auditado:'Cliente ficticio D',fecha_corte:'2026-10-10',saldo_base:200,saldo_objetivo:400,motivo:'Otra auditoría ficticia',estado:'aplicado',autorizado_at:'2026-10-15T12:00:00Z',autorizado_por:id,movimiento_id:'mov-history-two'});
  const data={origenes:[{codigo:'C',nombre:'Cliente ficticio C',tipo:'cliente_b2b',activo:true},{codigo:'D',nombre:'Cliente ficticio D',tipo:'cliente_b2b',activo:true}],v_cartera_clientes_b2b:[{cuenta_id:'c1',cliente_codigo:'C',cliente:'Cliente ficticio C',saldo:500},{cuenta_id:'c2',cliente_codigo:'D',cliente:'Cliente ficticio D',saldo:250}],movimientos_cartera:[{id:'m1',cuenta_id:'c1',tienda_codigo:'C',efecto:'debito',monto:500,fecha_efectiva:'2026-08-01',concepto:'Saldo ficticio C'},{id:'m2',cuenta_id:'c2',tienda_codigo:'D',efecto:'debito',monto:250,fecha_efectiva:'2026-08-01',concepto:'Saldo ficticio D'}],cuenta_corriente:[],saldos_iniciales_cartera:[],proveedores:[],ajustes_auditoria_cartera_b2b:[...pending,...history]};
  window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{user:{id}}}})},rpc:async(name,args)=>{window.calls.push({name,args});if(name==='kora_registrar_exportacion')return {};throw Error('Operación financiera inesperada: '+name)},from(table){let filters=[];return {select(){return this},eq(k,v){filters.push([k,v]);return this},in(){return this},order(){return this},single:async()=>({data:{id,activo:true,rol:allowed?'gerencia':'auditoria',nombre:'Gerente ficticio'}}),range:async(a,b)=>{const state=filters.find(([key])=>key==='estado')?.[1];if(table==='ajustes_auditoria_cartera_b2b'){window.auditReads.push({state,a,b});if((state==='pendiente'&&window.failPending)||(state==='aplicado'&&window.failHistory))return {error:{message:'Fallo simulado'}};}const rs=(data[table]||[]).filter(row=>filters.every(([key,val])=>row[key]===val));return {data:rs.slice(a,b+1)};}}}})};
 },{allowed,failPending});
 await page.goto('https://kora.test/creditek/erp/cartera-b2b.html');
 await page.locator('#actualizar').waitFor();
 assert.deepEqual(await page.evaluate(()=>window.auditReads),[]);
 await page.locator('#actualizar').click();
 await page.locator('#rows').getByText('Cliente ficticio C').waitFor({timeout:10000});
 return {page,errors};
}

test('pendientes y consulta histórica respetan periodo, cliente y saldos',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const {page,errors}=await start(browser);
  await page.locator('#ajustesB2B').getByText('PENDIENTE-SEPT',{exact:false}).waitFor();
  assert.doesNotMatch(await page.locator('#ajustesB2B').innerText(),/HISTORICO-OCTUBRE|HISTORICO-OTRO/);
  assert.equal(await page.locator('[data-autorizar-b2b="pending-old"]').isEnabled(),true);
  assert.equal(await page.locator('[data-autorizar-b2b="pending-stale"]').isDisabled(),true);
  assert.match(await page.locator('#ajustesB2B').innerText(),/saldo cambió/);
  const before=await page.locator('#kSaldo').innerText();
  await page.locator('#historialAjustesBtn').click();
  assert.equal(await page.locator('#historialAjustes').isVisible(),true);
  assert.equal(await page.locator('#histResultados article').count(),0);
  assert.equal(await page.locator('#histExcel').isDisabled(),true);
  await page.locator('#histDesde').fill('2026-10-01');await page.locator('#histHasta').fill('2026-10-31');
  await page.locator('#histCliente').selectOption('C');await page.locator('#histConsultar').click();
  await page.locator('#histResultados').getByText(/HISTORICO-OCTUBRE/).waitFor();
  const result=await page.locator('#histResultados').innerText();assert.doesNotMatch(result,/HISTORICO-OTRO|PENDIENTE-SEPT/);
  assert.match(result,/Saldo antes:.*500.*Saldo auditado:.*700.*Diferencia:.*200/s);
  assert.equal(await page.locator('#kSaldo').innerText(),before);
  assert.ok(await page.evaluate(()=>auditReads.some(r=>r.state==='aplicado'&&r.a===500)),'Consulta todas las páginas');
  const pending=page.waitForEvent('download');await page.locator('#histExcel').click();const dl=await pending;
  const chunks=[];for await(const chunk of await dl.createReadStream())chunks.push(chunk);const book=XLSX.read(Buffer.concat(chunks),{type:'buffer',bookFiles:true});
  const text=JSON.stringify(Object.values(book.Sheets));assert.match(text,/HISTORICO-OCTUBRE|Motivo auditado ficticio|mov-history-one/);assert.doesNotMatch(text,/HISTORICO-OTRO|PENDIENTE-SEPT/);
  assert.ok(Object.keys(book.files).some(path=>path.startsWith('xl/media/')),'Logo incrustado');
  assert.deepEqual((await page.evaluate(()=>calls)).map(c=>c.name),['kora_registrar_exportacion']);
  const lecturasAntes = await page.evaluate(() => auditReads.length);
  await page.locator('#histCliente').selectOption('D');
  assert.equal(await page.locator('#histExcel').isDisabled(),true);
  assert.equal(await page.locator('#histPdf').isDisabled(),true);
  assert.equal(await page.locator('#histResultados article').count(),0);
  assert.equal(await page.evaluate(() => auditReads.length),lecturasAntes);
  await page.locator('#histConsultar').click();await page.locator('#histResultados').getByText(/HISTORICO-OTRO/).waitFor();
  assert.doesNotMatch(await page.locator('#histResultados').innerText(),/HISTORICO-OCTUBRE/);
  await page.evaluate(()=>window.failHistory=true);await page.locator('#histConsultar').click();
  await page.locator('#histEstado').getByText(/No se pudo consultar el historial/).waitFor();assert.equal(await page.locator('#histExcel').isDisabled(),true);assert.equal(await page.locator('#histResultados article').count(),0);
  for(const width of [390,768,1280]){await page.setViewportSize({width,height:900});assert.ok(await page.locator('#historialAjustes .box').evaluate(e=>e.scrollWidth<=e.clientWidth+1));}
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});

test('fallo de pendientes se informa y auditoría no accede al historial gerencial',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});try{
  const failed=await start(browser,{failPending:true});await failed.page.locator('#ajustesB2B').getByText(/No se pudieron consultar los ajustes pendientes/).waitFor();
  assert.equal(await failed.page.locator('[data-autorizar-b2b]').count(),0);await failed.page.close();
  const restricted=await start(browser,{allowed:false});assert.equal(await restricted.page.locator('#historialAjustesBtn').isVisible(),false);
  assert.deepEqual(await restricted.page.evaluate(()=>auditReads),[]);assert.deepEqual(await restricted.page.evaluate(()=>calls),[]);assert.deepEqual(restricted.errors,[]);
 }finally{await browser.close();}
});
