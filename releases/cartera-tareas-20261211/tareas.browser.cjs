const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 for(const width of [390,1440]){
  const page=await browser.newPage({viewport:{width,height:890}});
  page.setDefaultTimeout(3500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin!=='https://prueba.invalid')return route.abort();
   const file=path.resolve('dist/kora'+url.pathname);
   if(!file.startsWith(path.resolve('dist/kora')+'/')||!fs.existsSync(file))return route.abort();
   if(file.endsWith('.html'))return route.fulfill({contentType:'text/html',body:fs.readFileSync(file,'utf8').replace(/<script[\s\S]*?<\/script>/g,'')});
   return route.fulfill({path:file});
  });
  await page.goto('https://prueba.invalid/creditek/erp/creditos-cartera.html');
  await page.evaluate(()=>{
   const tasks=Array.from({length:5},(_,i)=>({id:'task'+i,cliente:'Cliente de prueba '+i,credito:'prueba'+i,tienda:'Tienda ficticia',dia:'2026-12-11',corte:'2026-12-11',atrasadas:3,pagadas:0,historial:[],cerrada:false}));
   const query={select(){return this},eq(){return this},order(){return this},maybeSingle(){return {data:{}}},range(){return {data:[]}}};
   window.creditekSidebar={perfil:{rol:'admin_tienda'},sb:{from(){return query},async rpc(name,args){
    if(name==='cobra_quality_operator')return {data:true};
    if(name==='cartera_consultar_canales_credito')return {data:{channels:[],status:'needs_review'}};
    if(name!=='cartera_mis_tareas')throw Error(name);
    if(args.p_id){const t=tasks.find(x=>x.id===args.p_id);if(args.p_revision!==t.historial.length)throw Error('revision');
     t.historial.push({fecha:new Date().toISOString(),accion:args.p_accion,nota:args.p_nota,proxima:args.p_dia});
     t.cerrada=args.p_accion==='cerrar';if(args.p_dia)t.dia=args.p_dia;
    }
    return {data:structuredClone({hoy:'2026-12-11',tareas:tasks})};
   }}};
  });
  for(const file of ['creditos-cartera-domain.js','creditos-cartera-app.js','cartera-presentacion.js'])await page.addScriptTag({url:'/creditek/erp/'+file});
  await page.locator('#misTareasTab').filter({hasText:'· 5'}).click();
  await page.locator('.tarea-fila').first().waitFor();
  assert.equal(await page.locator('.tarea-fila').count(),5);
  assert.ok(await page.locator('#misTareas').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  for(const accion of ['seguimiento','reprogramar','cerrar']){
   await page.locator('.tarea-fila button').first().click();
   await page.locator('#permisoTarea').filter({hasText:'Por verificar'}).waitFor();
   await page.selectOption('#accionTarea',accion);
   await page.fill('#notaTarea','Nota <prueba> '+accion);
   if(accion==='reprogramar')await page.fill('#fechaTarea','2026-12-15');
   await page.click('#guardarTarea');await page.locator('#detalleTarea').waitFor({state:'hidden'});
  }
  assert.equal(await page.locator('.tarea-fila').count(),3);
  for(const filter of ['proximas','cerradas']){
   await page.selectOption('#filtroTareas',filter);
   assert.equal(await page.locator('.tarea-fila').count(),1);
   await page.locator('.tarea-fila button').click();
   assert.match(await page.innerText('#historialTarea'),/Nota <prueba>/);
   assert.equal(await page.locator('#formTarea').isVisible(),filter!=='cerradas');
   await page.click('#salirTarea');
  }
  assert.deepEqual(errors,[]);console.log('OK',width);await page.close();
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
