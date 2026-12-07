import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {extname,resolve} from 'node:path';
import {chromium} from '@playwright/test';

test('Facturas emitidas consulta el año, conserva los cruces entre años y descarta una respuesta obsoleta',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.hostname!=='kora.test')return route.abort();
   if(/sidebar\.js|supabase-js-|kora-access-control|kora-environment/.test(url.pathname))return route.fulfill({contentType:'text/javascript',body:''});
   try{
    const path=resolve('.'+url.pathname);
    await route.fulfill({contentType:{'.js':'text/javascript','.html':'text/html','.css':'text/css'}[extname(path)],body:await readFile(path)});
   }catch{return route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(()=>{
   const invoice=(id,numero,fecha)=>({id,numero,fecha,cliente_codigo:'TEST',subtotal:100,iva:19,total:119,retencion_impresa:2,neto_impreso:117,estado_documento:'emitida'});
   const cert=(id,tipo,desde,hasta,valor_certificado)=>({id,tipo,desde,hasta,valor_certificado,cliente_codigo:'TEST'});
   const line=(id,certificado_id,factura_id,fecha)=>({id,certificado_id,factura_id,fecha,base:100,valor:2,estado:'diferencia',cliente_codigo:'TEST',referencia:'Referencia de prueba',nota:'Prueba',diferencia_base:0});
   const tables={
    perfiles:[{id:'yo',rol:'auditoria',activo:true}],origenes:[{codigo:'TEST',nombre:'Cliente de prueba',tipo:'cliente_b2b'}],
    b2b_facturas_emitidas:[invoice('i1','FISCAL-A','2026-01-05'),invoice('i2','FISCAL-B','2025-12-20')],
    b2b_certificados_cliente:[cert('c1','ICA','2025-12-01','2026-01-31',4),cert('c2','IVA','2025-01-01','2025-12-31',2)],
    b2b_retenciones_cliente:[line('r1','c1','i1','2026-01-05'),line('r2','c1','i2','2025-12-20'),line('r3','c2','i1','2025-12-29')]
   };
   window.calls=[];window.slow=false;
   function from(table){
    const filters=[];window.calls.push({table,filters});let rows=[...tables[table]];
    const q={
     select(){return q;},order(){return q;},eq(col,v){filters.push(['eq',col,v]);rows=rows.filter(r=>r[col]===v);return q;},
     in(col,vs){filters.push(['in',col,vs]);rows=rows.filter(r=>vs.includes(r[col]));return q;},
     lte(col,v){filters.push(['lte',col,v]);rows=rows.filter(r=>r[col]<=v);return q;},
     gte(col,v){filters.push(['gte',col,v]);rows=rows.filter(r=>r[col]>=v);return q;},
     async single(){return {data:rows[0]};},
     async range(a,b){if(window.slow&&table==='b2b_facturas_emitidas'){window.slow=false;await new Promise(done=>window.release=done);}return {data:rows.slice(a,b+1)};}
    };return q;
   }
   const sb={from,auth:{getSession:async()=>({data:{session:{user:{id:'yo'}}}})}};
   window.supabase={createClient:()=>sb};window.__KORA_ENV__={};
  });
  await page.goto('https://kora.test/creditek/erp/facturas-emitidas-b2b.html');
  await page.locator('#year').waitFor();
  await page.locator('#year').fill('2026');
  assert.deepEqual(await page.evaluate(()=>calls.map(r=>r.table)),['perfiles']);
  assert.equal(await page.locator('#results').isVisible(),false);
  await page.locator('#refresh').click();await page.locator('#results').waitFor();
  assert.match(await page.locator('#invoices').innerText(),/FISCAL-A/);assert.doesNotMatch(await page.locator('#invoices').innerText(),/FISCAL-B/);
  assert.match(await page.locator('#retentionReview').textContent(),/FISCAL-B/);
  assert.ok(await page.evaluate(()=>calls.some(r=>r.table==='b2b_facturas_emitidas'&&r.filters.some(f=>f.join('|')==='gte|fecha|2026-01-01')&&r.filters.some(f=>f.join('|')==='lte|fecha|2026-12-31'))));
  await page.locator('[data-invoice]').click();assert.match(await page.locator('#detailBody').textContent(),/ReteIVA/);
  await page.locator('#closeDetail').click();
  await page.evaluate(()=>{window.KoraReportExport={exportData:async r=>window.lastExport=r};});
  await page.locator('#export').click();
  assert.equal(await page.evaluate(()=>lastExport.tables[3].rows[1][4]),'FISCAL-B');
  const count=await page.evaluate(()=>calls.length);
  await page.locator('#year').fill('2025');
  assert.equal(await page.evaluate(()=>calls.length),count);
  assert.equal(await page.locator('#export').isDisabled(),true);
  assert.equal(await page.locator('#detailBody').textContent(),'');
  await page.evaluate(()=>window.slow=true);await page.locator('#refresh').click();
  await page.waitForFunction(()=>typeof window.release==='function');
  await page.locator('#search').fill('otro');await page.evaluate(()=>window.release());
  assert.equal(await page.locator('#results').isVisible(),false);
  assert.equal(await page.locator('#export').isDisabled(),true);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
