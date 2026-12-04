import {chromium,webkit} from '/Users/oscarm/Creditek/baseline/consultora/node_modules/playwright-core/index.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const root='/Users/oscarm/.codex/worktrees/ventas-anulacion-cierre/consultora',out=root+'/releases/ventas-anulacion-cierre-20261204';
const html=readFileSync(root+'/creditek/erp/ventas.html','utf8');
const css=html.match(/<style>([\s\S]*?)<\/style>/)[1];
const modal=html.slice(html.indexOf('<div class="modal-bg" id="modalAjusteVenta">'),html.indexOf('<!-- Wizard: nueva venta -->'));
const functions=html.slice(html.indexOf('function abrirAjusteVenta()'),html.indexOf('// La base de datos controla'));
const stub=`let detalleVentaActiva={id:'fiction-sale',nota:'',tipo:'contado'},detalleCreditoActivo=null,currentUser={id:'fiction-manager'};let calls=0,attempt=0;const puedeAjustarVentas=()=>true,fmtCOP=n=>'$ '+n;const mostrarBanner=t=>document.getElementById('resultado').textContent=t;const cargarVentas=async()=>{};const sb={auth:{getSession:async()=>({data:{session:{user:{id:currentUser.id}}}})},rpc:async()=>{calls++;if(!attempt++)throw Error('Respuesta perdida ficticia');return{data:{ok:true,ajuste_id:'fiction-receipt',preserva_arqueo:true,fecha_efecto:'2026-12-04',ajuste_caja:-20000,ya_aplicado:true}}}};`;
const fixture=`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Prueba ficticia — anulación</title><style>${css}</style><body><div id="resultado"></div><div id="modalDetalleVenta"></div>${modal}<script>${stub}\n${functions}\ndocument.getElementById('ajusteTipo').addEventListener('change',actualizarCamposAjuste);document.getElementById('btnAplicarAjuste').addEventListener('click',aplicarAjusteVenta);document.getElementById('btnCancelarAjuste').addEventListener('click',cerrarAjusteVenta);abrirAjusteVenta();</script></body></html>`;
writeFileSync(out+'/visual-fixture.html',fixture);const checks=[];
for(const [name,engine] of Object.entries({chromium,webkit})){
 const browser=await engine.launch({headless:true,...(name==='chromium'?{channel:'chrome'}:{})});try{for(const width of [390,1440]){
  const page=await browser.newPage({viewport:{width,height:900}});await page.route('**/*',r=>r.abort());await page.setContent(fixture);
  await page.locator('#ajusteTipo').selectOption('anulacion');await page.locator('#ajusteMotivo').fill('Producto ficticio devuelto en buen estado');
  await page.locator('#btnAplicarAjuste').click();assert.match(await page.locator('#ajusteVentaErr').innerText(),/regresaron/);assert.equal(await page.evaluate(()=>calls),0);
  await page.locator('#ajusteDevolucionConfirmada').check();await page.locator('#ajusteReembolsoAutorizado').check();
  await page.screenshot({path:out+`/anulacion-${name}-${width}.png`,fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const box=await page.locator('#modalAjusteVenta .modal-box').boundingBox();assert(box.x>=0&&box.x+box.width<=width);
  page.on('dialog',d=>d.accept());await page.locator('#btnAplicarAjuste').click();await page.waitForFunction(()=>!document.getElementById('btnAplicarAjuste').disabled);
  assert.match(await page.locator('#ajusteVentaErr').innerText(),/Respuesta perdida/);await page.locator('#btnAplicarAjuste').click();await page.waitForFunction(()=>document.getElementById('resultado').textContent.includes('Arqueo original conservado'));
  assert.equal(await page.evaluate(()=>calls),2);checks.push({engine:name,width,checks:['return-required','no-horizontal-overflow','controls-visible','lost-response-retry','single-receipt-presented']});await page.close();
 }}finally{await browser.close()}
}
writeFileSync(out+'/visual-result.json',JSON.stringify({passed:true,scope:'Exact modal and client functions; fake RPC; no real session or network',checks},null,2)+'\n');console.log(JSON.stringify({passed:true,viewports:checks.length}));
