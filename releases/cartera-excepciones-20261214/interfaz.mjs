import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=file=>readFileSync('../../creditek/erp/'+file,'utf8');
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
for(const width of [1366,390]){
 const p=await browser.newPage({viewport:{width,height:800}});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(3500);
 await p.route('**/*',r=>r.request().resourceType()==='document'?r.fulfill({contentType:'text/html',body:readFileSync('candidate/creditos-cartera.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link[^>]*>/gi,'')}):r.abort());
 await p.goto('https://example.test/');
 await p.addStyleTag({content:base('cartera-presentacion.css')});
 await p.evaluate(()=>{
  const credit={id:'1',cliente:'Ejemplo',financiera:'payjoy',contrato:'ejemplo',monto:800000,tienda:'Tienda A',historial:[],excepcion:'revision',cruce:{status:'recorded',revision_nova:true,channels:['call'],corte:{fecha:'2026-12-01',faltantes:12}}};
  window.creditekSidebar={perfil:{rol:'admin_tienda'},sb:{
   from(){return {select(){return this},order(){return this},eq(){return this},maybeSingle(){return {data:{}}},range(){return {data:[]}}}},
   async rpc(n,a){
    if(n==='cobra_quality_operator')return {data:true};
    if(n==='cartera_consultar_canales_credito')return {data:{status:'needs_review',channels:[]}};
    if(n==='cartera_ventas_liquidadas'){
     if(a.p_solicitud){credit.proxima=a.p_proxima;credit.historial.push({nota:a.p_nota,solicitud:a.p_solicitud,creada:new Date()});}
     return {data:{hoy:'2026-12-14',ventas:[credit]}};
    }
    return {error:true};
   }
  }};
 });
 await p.addScriptTag({content:base('creditos-cartera-domain.js')});
 await p.addScriptTag({content:readFileSync('candidate/creditos-cartera-app.js','utf8')});
 await p.addScriptTag({content:base('cartera-presentacion.js')});
 try{
 await p.click('#liqTab');await p.waitForSelector('#liqFilas button');
 assert.equal(await p.locator('#filtroTareas').inputValue(),'hoy');
 assert.equal(await p.locator('#filtroTareas option').count(),3);
 await p.selectOption('#liqVista','incierta');assert.equal(await p.locator('#liqFilas tr').count(),0);
 await p.selectOption('#liqVista','excepcion');await p.click('#liqFilas button');
 await p.waitForSelector('#liqExcepcion:has-text("NOVA seguía en revisión")');
 await p.waitForSelector('#liqPermiso:has-text("Llamada aceptada")');
 assert.match(await p.innerText('#liqPermiso'),/WhatsApp sin permiso.*No contactar/);
 assert.match(await p.innerText('#liqCorte'),/12.*sin confirmar/);
 await p.fill('#liqNota','Verificar saldo');await p.fill('#liqDia','2026-12-14');await p.click('#liqEdicion button');
 await p.waitForSelector('#liqHistorial li:has-text("Verificar saldo")');
 await p.click('#liqCerrar');await p.selectOption('#liqVista','hoy');await p.waitForSelector('#liqFilas button');
 assert.equal(await p.locator('#liqFilas tr').count(),1);
 assert.deepEqual(errors,[]);console.log('OK',width);
 }catch(e){console.error(errors);throw e}
 await p.close();
}
}finally{await browser.close()}
