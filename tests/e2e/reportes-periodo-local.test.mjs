import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {html,appSource,cacheSource,backend,fixtures} from '../fixtures/reportes-periodo/harness.mjs';
const plain=s=>s.replace(/\s/g,'');
const evidence=process.env.KORA_FICTIONAL_SCREENSHOTS;
async function pageFixture(browser,role='gerencia',entrada=null,hoy='2026-11-25T17:00:00Z'){
 const page=await browser.newPage({viewport:{width:1440,height:1050},reducedMotion:'reduce'}),errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));
 let cssLoaded=false;page.on('response',r=>{if(r.url()==='https://cdn.jsdelivr.net/npm/tailwindcss@2.2.19/dist/tailwind.min.css'&&r.ok())cssLoaded=true;});
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(route.request().method()==='GET'&&(url.href==='https://cdn.jsdelivr.net/npm/tailwindcss@2.2.19/dist/tailwind.min.css'||url.href==='https://unpkg.com/lucide@1.27.0/dist/umd/lucide.min.js'||['fonts.googleapis.com','fonts.gstatic.com'].includes(url.hostname)))return route.continue();
  if(url.hostname!=='kora.test'){external.push(url.hostname);return route.abort();}
  if(url.pathname==='/creditek/erp/reportes.html')return route.fulfill({contentType:'text/html',body:html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'')});
  const p=resolve(process.cwd(),'.'+url.pathname);if(!p.startsWith(process.cwd()+'/'))return route.abort();
  try{return route.fulfill({contentType:({'.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.png':'image/png'})[extname(p)]||'application/octet-stream',body:await readFile(p)});}catch{return route.fulfill({status:404,body:''});}
 });
 if(process.env.KORA_TEST_PUBLIC_ASSETS_HAR) await page.routeFromHAR(process.env.KORA_TEST_PUBLIC_ASSETS_HAR,{url:/^https:\/\/(cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com)\//});
 await page.goto('https://kora.test/creditek/erp/reportes.html'+(entrada||''),{waitUntil:'networkidle'});
 assert.equal(cssLoaded,true,'Tailwind real cargado; APIs de negocio bloqueadas');
 await page.addScriptTag({content:`window.makeBackend=${backend.toString()};`});
 await page.evaluate(({data,role,hoy})=>{
  data.perfiles=[{id:'fictional-user',nombre:'Operador ficticio',activo:true,rol:role,tienda_codigo:['admin_tienda','asesor'].includes(role)?'S01':null}];
  data.origenes=[{codigo:'S01',nombre:'Tienda ficticia Uno',ciudad:'Ciudad ficticia',tipo:'propia',activo:true},{codigo:'S02',nombre:'Tienda ficticia Dos',ciudad:'Ciudad ficticia',tipo:'propia',activo:true}];
  data.venta_items_lectura=data.ventas.filter(v=>!v.anulada&&v.fecha<='2026-11-25').map(v=>{const cost=v.tienda_codigo==='S01'?60:110;v.venta_items[0].costo_congelado=cost;return {id:'item-'+v.id,venta_id:v.id,cantidad:1,costo_congelado:cost,ventas:{tienda_codigo:v.tienda_codigo,fecha:v.fecha,anulada:false}};});
  window.fixtureData=data;window.fixtureCalls=[];window.fixtureFailure={};window.fixtureRole=role;
  window.__KORA_ENV__={};window.supabase={createClient:()=>window.makeBackend(data,window.fixtureCalls,window.fixtureFailure)};
  window.CreditekTableroUtilidad={authorizedExpenses:async()=>[]};window.KoraAlertasCelulares={mount(){}};window.Chart=class{destroy(){}};
  const NativeDate=Date;window.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[hoy]));}static now(){return new NativeDate(hoy).getTime();}};
 },{data:fixtures(),role,hoy});
 await page.addScriptTag({url:'https://kora.test/design-system/components/kora-product.js'});
 await page.addScriptTag({content:cacheSource});await page.addScriptTag({content:appSource});
 if(entrada!==null){
   await page.addScriptTag({url:'https://kora.test/creditek/erp/reportes-historico.js'});
   await page.evaluate(`sb.rpc=()=>({order(){return this},range:async()=>({data:[],error:null})});`);
   const principal=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].find(x=>x[1].includes('async function cargarPresupuesto()'))[1];
   await page.addScriptTag({content:principal.slice(appSource.length)});
   await expect(page.locator('#app')).toBeVisible();
 }else await page.evaluate(`(async()=>{await verificarAuth();document.getElementById('app').classList.remove('hidden');document.getElementById('tbody-presupuesto').closest('details').open=true;document.getElementById('auth-guard').classList.add('hidden');sb.rpc=()=>({order(){return this},range:async()=>({data:[],error:null})});})()`);
 return {page,errors,external};
}
test('Dashboard: presupuesto completo y utilidad en el mismo cuadro, solo ficticios',async t=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  await t.test('más de 1000 ventas, utilidad y tabla legible en escritorio/móvil',async()=>{
   const {page,errors,external}=await pageFixture(browser);
   await page.evaluate(`(async()=>{await cargarPresupuesto();const cache=crearCacheRefresco();const rentabilidad=cargarRentabilidadTienda(cache);await cargarVentas(cache,rentabilidad);})()`);
   const table=page.locator('#tbody-ventas').locator('..');
   assert.match(await table.innerText(),/Utilidad del período/i);assert.doesNotMatch(await table.innerText(),/sem\. pasada/);
   assert.match(plain(await table.innerText()),/24\.000/);assert.match(plain(await table.innerText()),/-\$6\.050/);
   assert.match(plain(await page.locator('#tbody-presupuesto').innerText()),/60\.500/);
   for(const width of [1440,390]){
    await page.setViewportSize({width,height:1050});await table.scrollIntoViewIfNeeded();
    assert.equal(await table.isVisible(),true);const box=await table.boundingBox();assert.ok(box&&box.width>0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(evidence){await mkdir(evidence,{recursive:true});await page.screenshot({path:resolve(evidence,`utilidad-${width}.png`)});}
   }
   await page.addScriptTag({url:'https://kora.test/creditek/erp/kora-report-export.js'});
   const exported=await page.evaluate(()=>{document.querySelectorAll('section').forEach(s=>{if(!s.querySelector('#tbody-ventas'))s.hidden=true;});return KoraReportExport.snapshot({rol:'gerencia',nombre:'Operador ficticio'}).tables.find(t=>t.sourceId==='tbody-ventas');});
   assert.equal(exported.headers.length,7);assert.match(exported.headers[6],/Utilidad del período/i);assert.equal(exported.rows[0].length,7);
   assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await page.close();
  });
  await t.test('cambiar tienda recalcula presupuesto y elimina tiendas excluidas',async()=>{
   const {page,errors}=await pageFixture(browser);await page.evaluate(`(async()=>{await cargarPresupuesto();tiendasFiltro=['S02'];await cargarPresupuesto();})()`);
   const text=await page.locator('#tbody-presupuesto').innerText();assert.match(text,/Tienda ficticia Dos/);assert.doesNotMatch(text,/Uno|Tres/);assert.match(plain(text),/60\.500/);assert.deepEqual(errors,[]);await page.close();
  });
  await t.test('error de paginación sustituye resultados previos por aviso',async()=>{
   const {page,errors}=await pageFixture(browser);await page.evaluate(`(async()=>{await cargarPresupuesto();fixtureFailure.table='ventas';fixtureFailure.from=500;try{await cargarPresupuesto();}catch{}})()`);
   const text=await page.locator('#tbody-presupuesto').innerText();assert.match(text,/No se pudo completar/);assert.doesNotMatch(text,/60\.500|0\.0%/);assert.deepEqual(errors,[]);await page.close();
  });
  await t.test('admin_tienda mantiene seis columnas sin utilidad central',async()=>{
   const {page,errors}=await pageFixture(browser,'admin_tienda');await page.evaluate(`cargarVentas({obtener:async()=>({data:fixtureData.ventas.slice(0,1)})},cargarRentabilidadTienda({}))`);
   const row=page.locator('#tbody-ventas tr').first();assert.equal(await row.locator('td').count(),6);
   assert.equal(await page.getByRole('columnheader',{name:'Utilidad del período',exact:true}).isVisible(),false);
   await page.addScriptTag({url:'https://kora.test/creditek/erp/kora-report-export.js'});
   const exported=await page.evaluate(()=>{document.querySelectorAll('section').forEach(s=>{if(!s.querySelector('#tbody-ventas'))s.hidden=true;});return KoraReportExport.snapshot({rol:'admin_tienda',nombre:'Operador ficticio',tienda_codigo:'S01'}).tables.find(t=>t.sourceId==='tbody-ventas');});
   assert.equal(exported.headers.length,6);assert.equal(exported.rows[0].length,6);assert.ok(exported.headers.every(x=>!x.includes('Utilidad')));
   assert.deepEqual(errors,[]);await page.close();
  });
 }finally{await browser.close();}
});

test('Retail consulta solo el informe elegido y descarta filtros anteriores', {timeout:120000},async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  for(const [rol,ruta] of [['gerencia',''],['auditoria','#reportes'],['admin_tienda','#reportes'],['asesor','#reportes']]){
   const {page,errors}=await pageFixture(browser,rol,ruta);
   const informe=page.locator('#informe-retail'), consultar=page.locator('#consultar-informe-retail');
   const lecturas=()=>page.evaluate(()=>fixtureCalls.filter(x=>!['perfiles','origenes'].includes(x.table)));
   await expect(consultar).toBeDisabled();
   assert.deepEqual(await lecturas(),[]);
   await expect(page.locator('[data-informe-retail]:visible')).toHaveCount(0);
   await expect(informe.locator('option[value="proveedores"]')).toHaveCount(0);
   await informe.selectOption('presupuesto');
   await page.locator('#mes-inicio-retail').fill('2026-10');
   assert.deepEqual(await lecturas(),[]);
   await consultar.click();
   await expect(page.locator('[data-informe-retail="presupuesto"]')).toBeVisible();
   const consultas=await lecturas();
   assert.deepEqual([...new Set(consultas.map(x=>x.table))].sort(),['historico_mensual','presupuestos','ventas']);
   assert.ok(consultas.filter(x=>x.table==='ventas').every(x=>x.filters.some(f=>f[0]==='gte'&&f[2]==='2026-10-01')&&x.filters.some(f=>f[0]==='lte'&&f[2]==='2026-10-31')));
   await informe.selectOption('cartera');
   await expect(page.locator('[data-informe-retail]:visible')).toHaveCount(0);
   await expect(page.locator('#periodo-fijo-retail')).toHaveText('Corte actual');
   assert.equal((await lecturas()).length,consultas.length);
   assert.equal(await page.evaluate(()=>{try{KoraReportData.prepareExcel({filters:[]});return true;}catch{return false;}}),false);
   await consultar.click();await expect(page.locator('[data-informe-retail="cartera"]')).toBeVisible();
   assert.deepEqual((await lecturas()).slice(consultas.length).map(x=>x.table),['cuenta_corriente']);
   if (['asesor','admin_tienda'].includes(rol)) {
    const antesVentas=(await lecturas()).length;
    await informe.selectOption('ventas');await consultar.click();await expect(page.locator('#estado-reportes')).toHaveText('Consulta completa.');
    const ventas=(await lecturas()).slice(antesVentas);
    assert.deepEqual([...new Set(ventas.map(x=>x.table))],['ventas']);
    assert.ok(ventas.every(x=>!x.columns.includes('costo') && x.filters.some(f=>f[0]==='eq'&&f[1]==='tienda_codigo'&&f[2]==='S01')));
    await expect(page.getByRole('columnheader',{name:'Utilidad del período',exact:true})).toBeHidden();
   }
   assert.deepEqual(errors,[]);await page.close();
  }
  const {page}=await pageFixture(browser,'gerencia','');
  const informe=page.locator('#informe-retail'), boton=page.locator('#consultar-informe-retail');
  const opciones = await informe.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value).filter(Boolean));
  assert.equal(opciones.length,9);
  for (const clave of opciones) {
   const previas=await page.evaluate(()=>fixtureCalls.length);
   await informe.selectOption(clave);
   await expect(page.locator('[data-informe-retail]:visible')).toHaveCount(0);
   if (clave==='crecimiento') {
    await page.locator('#mes-inicio-retail').fill('2026-04');
    await page.locator('#mes-final-retail').fill('2026-05');
   }
   assert.equal(await page.evaluate(()=>fixtureCalls.length),previas);
   await boton.click();
   await expect(page.locator('#estado-reportes'),clave).toHaveText('Consulta completa.');
   assert.deepEqual(await page.locator('[data-informe-retail]:visible').evaluateAll(nodes=>[...new Set(nodes.map(n=>n.dataset.informeRetail))]),[clave]);
   if (clave==='crecimiento') await expect(page.locator('#tbody-crecimiento tr')).toHaveCount(2);
  }
  await informe.selectOption('categorias');
  await page.locator('[data-periodo="personalizado"]').click();
  await page.locator('#fechaDesde').fill('2026-10-01');await page.locator('#fechaHasta').fill('2026-10-31');
  await page.evaluate(()=>{const original=sb.from.bind(sb);sb.from=table=>{
   const query=original(table);const range=query.range.bind(query);
   if(table==='venta_items_lectura')query.range=async(desde,hasta)=>{
    if(desde===0)await new Promise(ok=>window.completarLectura=ok);
    return range(desde,hasta);
   };
   return query;
  };});
  await boton.click();
  await page.waitForFunction(()=>typeof window.completarLectura==='function');
  await page.locator('#fechaHasta').fill('2026-11-01');
  await page.evaluate(()=>window.completarLectura());
  await expect(boton).toBeEnabled();
  await expect(page.locator('[data-informe-retail]:visible')).toHaveCount(0);
  assert.equal(await page.evaluate(()=>reportesListos),false);
  await page.close();
  for(const [rol,ruta] of [['gerencia','#retail'],['admin_tienda','']]){
   const {page}=await pageFixture(browser,rol,ruta);
   await expect(page.locator('#selector-informe-retail')).toBeHidden();
   await page.waitForFunction(()=>reportesListos);
   assert.equal(await page.evaluate(()=>fixtureCalls.some(c=>c.table==='facturas_proveedor')),false);
   const lecturasCosto=await page.evaluate(()=>fixtureCalls.filter(c=>c.table==='venta_items_lectura'&&c.columns?.includes('id, venta_id, cantidad, costo_congelado')).map(c=>c.from));
   assert.deepEqual(lecturasCosto,rol==='gerencia'?[0,500,1000]:[],'P&L se recupera una vez por página solo en el tablero con acceso a utilidad');
   if (rol==='gerencia') {
    await page.evaluate(`fixtureFailure.table='unidades_lectura';fixtureFailure.from=0;refrescarTodo()`);
    await expect(page.locator('#estado-reportes')).toContainText('Consulta incompleta');
    assert.equal(await page.evaluate(()=>{try{KoraReportData.prepareExcel({});return true;}catch{return false;}}),false);
    await page.evaluate(`fixtureFailure.table=null;refrescarTodo()`);
    await expect(page.locator('#estado-reportes')).toContainText('Consulta completa');
   }
   await page.close();
  }
  const futuro=await pageFixture(browser,'gerencia','#reportes','2027-02-12T17:00:00Z');
  await futuro.page.locator('#informe-retail').selectOption('crecimiento');
  assert.equal(await futuro.page.locator('#mes-inicio-retail').inputValue(),'2027-01');
  await futuro.page.locator('#mes-inicio-retail').fill('2026-12');await futuro.page.locator('#mes-final-retail').fill('2027-01');
  assert.equal(await futuro.page.evaluate(()=>fixtureCalls.filter(c=>c.table==='ventas').length),0);
  await futuro.page.evaluate(()=>{fixtureData.ventas.push(
    {id:'v6',fecha:'2026-01-16',total:80,tienda_codigo:'S01',anulada:false},
    {id:'v7',fecha:'2027-01-10',total:500,tienda_codigo:'S01',anulada:false});
   fixtureData.historico_mensual.push({anio:2026,mes:1,tienda_codigo:'S01',venta_total:200});
  });
  await futuro.page.locator('#consultar-informe-retail').click();
  await expect(futuro.page.locator('#estado-reportes')).toHaveText('Consulta completa.');
  const filas=futuro.page.locator('#tbody-crecimiento tr');await expect(filas).toHaveCount(2);
  await expect(filas.nth(0)).toContainText('Dic 2026');await expect(filas.nth(0)).toContainText('Sin fuente');
  await expect(filas.nth(1)).toContainText('Ene 2027');await expect(filas.nth(1)).toContainText('150.0%');
  assert.deepEqual(futuro.errors,[]);await futuro.page.close();
 }finally{await browser.close();}
});
