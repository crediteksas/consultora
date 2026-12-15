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
  const credit={id:'1',cliente:'Ejemplo',financiera:'payjoy',contrato:'ejemplo',monto:800000,tienda:'Tienda A',historial:[],excepcion:'revision',cruce:{status:'recorded',revision_nova:true,channels:['call'],corte:null}};
  const rows=window.rows=[credit,
    {...credit,id:'2',financiera:'alo',excepcion:'verificar',cruce:{status:'verified',channels:['whatsapp']}},
    {...credit,id:'3',financiera:'krediya',excepcion:null,cruce:{status:'verified',channels:['call','whatsapp']}},
    {...credit,id:'4',excepcion:null,cruce:{status:'no_current_authorization',channels:[]}},
    {...credit,id:'5',excepcion:null,revision:'Anulado'},
    {...credit,id:'6',excepcion:null,revision:'Revisar datos'},
    {...credit,id:'7',excepcion:null,cruce:{status:'needs_review',channels:[]}},
    {...credit,id:'8',excepcion:null,cruce:{status:'verified',channels:['call'],corte:{conflicto:true}}},
    {...credit,id:'9',excepcion:null,cruce:{status:'recorded',channels:['whatsapp'],corte:{cerrado:true,fecha:'2026-12-01'}}}
  ];
  window.writes=0;
  window.creditekSidebar={perfil:{rol:'admin_tienda'},sb:{
   from(){return {select(){return this},order(){return this},eq(){return this},maybeSingle(){return {data:{}}},range(){return {data:[]}}}},
   async rpc(n,a){
    if(n==='cobra_quality_operator')return {data:true};
    if(n==='cartera_consultar_canales_credito')return {data:{status:'needs_review',channels:[]}};
    if(n==='cartera_ventas_liquidadas'){
     if(a.p_solicitud){window.writes++;credit.proxima=a.p_proxima;credit.historial.push({nota:a.p_nota,solicitud:a.p_solicitud,creada:new Date()});}
     return {data:{hoy:'2026-12-14',ventas:a.p_id?rows.filter(x=>x.id===a.p_id):rows.map(({cruce,...x})=>x)}};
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
 assert.equal(await p.locator('#liqFilas tr').count(),7);
 for(const [i,re] of [[1,/Llamada sin permiso.*WhatsApp autorizado/],[2,/Llamada autorizada.*WhatsApp autorizado/],[3,/Sin permiso vigente.*No contactar/],[4,/Sin permiso de contacto.*No contactar/],[5,/conflicto.*No contactar/],[6,/Sin gestión activa.*No contactar/]]){
   await p.locator('#liqFilas button').nth(i).click();
   await p.locator('#liqPermiso').filter({hasText:re}).waitFor();
   assert.doesNotMatch(await p.innerText('#liqFicha'),/Entrega por verificar|Verifica el soporte|Solicitud en revisión|Validación por comprobar/i);
   assert.equal(await p.isVisible('#liqEdicion'),true);
   await p.click('#liqCerrar');
 }
 assert.equal(await p.evaluate(()=>window.writes),0);
 for(const view of ['revision','cerradas']){
   await p.selectOption('#liqVista',view);await p.click('#liqFilas button');
   await p.waitForSelector('#liqPermiso:has-text("No contactar")');
   assert.equal(await p.isVisible('#liqEdicion'),false);await p.click('#liqCerrar');
 }
 await p.selectOption('#liqVista','incierta');assert.equal(await p.locator('#liqFilas tr').count(),1);
 await p.selectOption('#liqVista','excepcion');await p.click('#liqFilas button');
 await p.waitForSelector('#liqExcepcion:has-text("NOVA seguía en revisión")');
 await p.waitForSelector('#liqPermiso:has-text("Llamada autorizada")');
 assert.match(await p.innerText('#liqPermiso'),/WhatsApp sin permiso.*venta liquidada/);
 assert.doesNotMatch(await p.innerText('#liqFicha'),/No contactar|WhatsApp autorizado/);
 assert.match(await p.innerText('#liqExcepcion'),/No requiere otra aprobación/);
 assert.doesNotMatch(await p.innerText('#liqFicha'),/Entrega por verificar|Verifica el soporte|Solicitud en revisión/i);
 assert.match(await p.innerText('#liqCorte'),/Saldo pendiente/);
 await p.fill('#liqNota','Verificar saldo');await p.fill('#liqDia','2026-12-14');await p.click('#liqEdicion button');
 await p.waitForSelector('#liqHistorial li:has-text("Verificar saldo")');
 await p.click('#liqCerrar');await p.selectOption('#liqVista','hoy');await p.waitForSelector('#liqFilas button');
 assert.equal(await p.locator('#liqFilas tr').count(),1);
 assert.equal(await p.evaluate(()=>window.writes),1);
 for(const [channels,overrides,re] of [
  [['whatsapp'],{revision_nova:false},/Llamada sin permiso.*WhatsApp autorizado/],
  [['call','whatsapp'],{},/Llamada autorizada.*WhatsApp autorizado/],
  [[],{},/Sin canales autorizados.*No contactar/],
  [['call','call'],{},/No contactar/],
  [['sms'],{},/No contactar/],
  [['call'],{revision_nova:null},/No contactar/],
  [['call'],{corte:{conflicto:true}},/No contactar/],
  [['call'],{status:'no_current_authorization'},/No contactar/],
  [['call'],{status:'needs_review'},/No contactar/]
 ]){
   await p.evaluate(([channels,extra])=>{window.rows[0].cruce={status:'recorded',revision_nova:true,channels,...extra}},[channels,overrides]);
   await p.click('#liqFilas button');await p.locator('#liqPermiso').filter({hasText:re}).waitFor();
   if(re.test('No contactar'))assert.doesNotMatch(await p.innerText('#liqPermiso'),/Llamada autorizada|WhatsApp autorizado/);
   await p.click('#liqCerrar');
 }
 assert.equal(await p.evaluate(()=>window.writes),1);assert.deepEqual(errors,[]);console.log('OK',width);
 }catch(e){console.error(errors);throw e}
 await p.close();
}
}finally{await browser.close()}
