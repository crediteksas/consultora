// All data is fictional. No Supabase connection; any write is rejected.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium,webkit} from '@playwright/test';
const root=resolve('.'),out=resolve(process.env.KORA_TEST_PREVIEW || '../preview');
await mkdir(out,{recursive:true});
async function boot(browser,{allowed=true,view=""}={}) {
 const page=await browser.newPage({viewport:{width:1440,height:1000},locale:'es-CO'}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.hostname!=='kora.test')return route.abort();
  if(/sidebar\.js|kora-access-control\.js|kora-environment|banco-creditek\.js/.test(url.pathname))return route.fulfill({contentType:'text/javascript',body:''});
  const path=resolve(root,'.'+url.pathname);if(!path.startsWith(root+'/'))return route.abort();
  try{await route.fulfill({contentType:({'.js':'text/javascript','.css':'text/css','.html':'text/html'})[extname(path)]||'application/octet-stream',body:await readFile(path)});}catch{await route.fulfill({status:404,body:''});}
 });
 await page.addInitScript(({allowed})=>{
  window.reads=[];window.writes=[];
  const payments=Array.from({length:37},(_,i)=>({id:'pay'+String(i).padStart(3,'0'),beneficiary_name:`Beneficiario ficticio ${i}`,payment_kind:'aliado',estado:'pagado',valor:1000,
   fecha_pagada:'2026-12-01',cutoff_snapshot:'2026-12-01',platform_snapshot:'krediya',concept:'Giro de prueba',payment_items:[],soporte_path:'fictional/proof.pdf',bank_snapshot:{holder:`Titular ficticio ${i}`,account_number:'000001',bank:'Banco ficticio'},business_snapshot:{name:`Comercio de prueba ${i}`}}));
  payments.push({id:'pending',beneficiary_name:'Pendiente antiguo ficticio',payment_kind:'aliado',estado:'pendiente',valor:2000,cutoff_snapshot:'2026-01-01',payment_items:[],bank_snapshot:{holder:'Pendiente antiguo ficticio'}});
  const dispatches=Array.from({length:1507},(_,i)=>({id:'dispatch'+i,consecutive:i+1,created_at:i===1506?'2026-12-02T04:59:59Z':'2026-11-01T17:00:00Z',payment_dispatch_items:[{position:1,report_ref:'PO-pay000',snapshot:{id:'pay000',beneficiary_name:'Comercio Árbol ficticio',concept:'Pago de prueba',valor:1000,report_ref:'PO-pay000',bank_snapshot:{},payment_items:[]}}]}));
  for (const id of ['issued','new']) payments.push({id,payment_kind:'aliado',estado:'programado',valor:1000,beneficiary_id:'same',payment_items:[],platform_snapshot:'krediya',cutoff_snapshot:'2026-11-01',concept:'Giro ficticio pendiente',authorized_by:'manager-fixture',authorized_at:'2026-11-01T17:00:00Z',liquidations:{frozen_at:'2026-11-01T17:00:00Z',approved_at:'2026-11-01T17:00:00Z'},bank_snapshot:{holder:'Titular autorizado ficticio',holder_identification:'10000000',bank:'Banco ficticio',account_number:'000000001',account_type:'ahorros'}});
  dispatches[0].payment_dispatch_items.push({position:2,reported_paid:true,report_ref:'PO-issued',snapshot:{id:'issued',beneficiary_name:'Titular autorizado ficticio',concept:'Prueba',valor:1000,report_ref:'PO-issued',bank_snapshot:{}}});
  dispatches[1490].payment_dispatch_items=[];
  const movements=[{id:'expense1',aliados_gasto_id:'g1',movement_date:'2026-12-01',beneficiary:'Gasto ficticio',concept:'Prueba',amount:400,status:'conciliado'},{id:'expense2',aliados_gasto_id:'g2',movement_date:'2026-12-01',beneficiary:'Rechazado ficticio',concept:'Prueba',amount:700,status:'rechazado'}];
  window.creditekSidebar={perfil:{rol:allowed?'operaciones':'admin_tienda',activo:true,es_operador_aliados:allowed},sb:{
   from(table){let range;const q={select(){return this},order(){return this},eq(){return this},gt(){return this},range(a,b){range=[a,b];return this},then(ok,bad){window.reads.push({table,range});const rows=table==='payment_orders'?payments:table==='payment_dispatches'?dispatches:table==='treasury_movements'?movements:[];return Promise.resolve({data:range?rows.slice(range[0],range[1]+1):rows,error:null,count:rows.length}).then(ok,bad)}};return q},
   rpc:async(name)=>{if(['es_controlador_financiero','tiene_capacidad_aliados'].includes(name))return {data:false,error:null};window.writes.push(name);throw Error('Unexpected write: '+name)},
  }};
 },{allowed});
 await page.goto('https://kora.test/creditek/erp/aliados-tesoreria.html'+view);
 if(allowed)await page.waitForFunction(()=>document.querySelector('#dispatchIndicators').textContent.includes('1507'));
 return {page,errors};
}
for(const engine of ['chromium','webkit'])test(`consulta explícita, carga grande y móvil: ${engine}`,async()=>{
 const browser=await(engine==='chromium'?chromium:webkit).launch(engine==='chromium'?{channel:'chrome',headless:true}:{headless:true});
 try{
  const {page,errors}=await boot(browser);
  assert.equal(await page.locator('#supplierPaymentsSection').isVisible(),false);
  assert.equal(await page.locator('#supplierBankApprovalSection').isVisible(),true);
  await page.locator('#showSupplierPayments').click();
  assert.equal(await page.locator('#supplierPaymentsSection').isVisible(),true);
  assert.equal(await page.locator('#supplierBankApprovalSection').isVisible(),false);
  assert.equal(await page.locator('#metrics').isVisible(),false);
  await page.locator('#showOperational').click();
  assert.equal(await page.locator('#supplierBankApprovalSection').isVisible(),true);
  assert.equal(await page.locator('#supplierPaymentsSection').isVisible(),false);
  assert.equal(await page.locator('#authorizedPaymentsSection').isVisible(),false);
  await page.locator('#showPaymentSupports').click();
  assert.equal(await page.locator('#authorizedPaymentsSection').isVisible(),true);
  assert.equal(await page.locator('#expenseSupportsSection').isVisible(),true);
  assert.equal(await page.locator('#supplierBankApprovalSection').isVisible(),false);
  await page.locator('#showOperational').click();
  assert.equal(await page.locator('#paymentDispatchHistory article').count(),0);
  assert.match(await page.locator('#allyPayments').textContent(),/Pendiente antiguo ficticio/);
  assert.match(await page.locator('#authorizedAllyPayments').textContent(),/1 de 2 pagos ya incluidos/);
  assert.match(await page.locator('#authorizedAllyPayments').textContent(),/1 pago informado como girado/);
  await page.locator('#dispatchOverview').screenshot({path:resolve(out,`resumen-${engine}.png`)});
  const reads=await page.evaluate(()=>window.reads.length);
  await page.locator('#findPaymentDispatches').click();
  assert.equal(await page.evaluate(()=>window.reads.length),reads,'opening history does not repeat full load');
  assert.equal(await page.locator('#paymentDispatchHistory article').count(),0);
  assert.match(await page.locator('#historyFreshness').textContent(),/Datos cargados el.*Pulsa Actualizar/);
  assert.doesNotMatch(await page.locator('#historyFreshness').textContent(),/Invalid Date/);
  await page.locator('#historyFrom').fill('2026-11-01');await page.locator('#historyTo').fill('2026-12-02');
  await page.locator('#consultPaymentHistory').click();
  assert.equal(await page.locator('#paymentDispatchHistory article').count(),10);
  assert.match(await page.locator('#historyPage').textContent(),/Página 1 de 151/);
  assert.equal(await page.locator('#paymentDispatchHistory details div p').count(),0,'no hidden item details before expansion');
  await page.locator('#paymentDispatchHistory summary').first().click();
  await page.locator('#paymentDispatchHistory details div p').first().waitFor();
  assert.equal(await page.locator('#paymentDispatchHistory details div p').count(),1);
  await page.locator('#historyNext').click();assert.match(await page.locator('#historyPage').textContent(),/Página 2 de 151/);
  await page.locator('#historySearch').fill('OP-001507');
  assert.equal(await page.locator('#paymentDispatchHistory article').count(),0,'editing clears stale results');
  await page.locator('#consultPaymentHistory').click();assert.equal(await page.locator('#paymentDispatchHistory article').count(),1);
  await page.locator('#historySearch').fill('OP-001491');await page.locator('#consultPaymentHistory').click();
  assert.match(await page.locator('#paymentDispatchHistory').textContent(),/Sin detalle visible/);
  assert.doesNotMatch(await page.locator('#paymentDispatchHistory').textContent(),/Soportes visibles completos/);
  await page.locator('#historySearch').fill('OP-001507');
  await page.locator('#historyFrom').fill('2026-12-01');await page.locator('#historyTo').fill('2026-12-01');await page.locator('#consultPaymentHistory').click();
  assert.equal(await page.locator('#paymentDispatchHistory article').count(),1,'Bogota date, not UTC date');
  await page.locator('#historyTools').screenshot({path:resolve(out,`ordenes-escritorio-${engine}.png`)});
  await page.setViewportSize({width:390,height:844});
  await page.locator('#historyTools').screenshot({path:resolve(out,`ordenes-movil-${engine}.png`)});
  assert.ok(await page.locator('#historyTools').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'order search fits mobile');
  await page.setViewportSize({width:1440,height:1000});
  await page.locator('[data-open-dispatch]').click();
  assert.match(await page.frameLocator('#treasuryPaymentReportDialog iframe').locator('body').textContent(),/OP-001507/);
  await page.locator('[data-close-report]').click();
  await page.locator('#historyFrom').fill('2026-12-03');await page.locator('#consultPaymentHistory').click();
  assert.equal(await page.locator('#historyFilterError').isVisible(),true);assert.equal(await page.locator('#paymentDispatchHistory article').count(),0);
  await page.locator('#historyKind').selectOption('payments');await page.locator('#clearPaymentHistory').click();
  await page.locator('#historyFrom').fill('2026-12-01');await page.locator('#historyTo').fill('2026-12-02');await page.locator('#consultPaymentHistory').click();
  assert.equal(await page.locator('#paymentHistoryResults article').count(),10);assert.match(await page.locator('#historySummary').textContent(),/37\.000/);
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#exportPaymentHistory').click()]);
  const csv=await readFile(await download.path(),'utf8');assert.equal(csv.split('\r\n').length,38,'export covers all 37 results, not one page');
  await page.locator('[data-payment-detail]').first().click();assert.equal(await page.locator('#paymentDetailModal').isVisible(),true);await page.locator('#closePaymentDetail').click();
  for(let i=0;i<3;i++) await page.locator('#historyNext').click();
  assert.equal(await page.evaluate(()=>document.activeElement.id),'historyPage');
  for(let i=0;i<3;i++) await page.locator('#historyPrevious').click();
  assert.equal(await page.evaluate(()=>document.activeElement.id),'historyPage');
  await page.locator('#historyTools').screenshot({path:resolve(out,`consulta-escritorio-${engine}.png`)});
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.locator('#historyTools').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'mobile history fits');
  await page.locator('#historyTools').screenshot({path:resolve(out,`consulta-movil-${engine}.png`)});
  await page.locator('#historyKind').selectOption('expenses');await page.locator('#consultPaymentHistory').click();
  assert.equal(await page.locator('#paymentHistoryResults article').count(),2);assert.match(await page.locator('#historySummary').textContent(),/400/);assert.doesNotMatch(await page.locator('#historySummary').textContent(),/1\.100/);
  await page.locator('#showOperational').click();assert.match(await page.locator('#allyPayments').textContent(),/Pendiente antiguo ficticio/);assert.equal(await page.locator('#paymentDispatchHistory article').count(),0);
  await page.locator('#paymentReport').click();
  assert.equal(await page.locator('[data-report-ref="PO-new"]').count(),1);
  assert.equal(await page.locator('[data-report-ref="PO-issued"]').count(),0,'already emitted payment stays excluded');
  await page.locator('[data-close-selection]').click();
  assert.deepEqual(await page.evaluate(()=>window.writes),[]);assert.deepEqual(errors,[]);
 }finally{await browser.close()}
});
test('sesión sin acceso no consulta historial aunque abra la ruta directa',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{const {page}=await boot(browser,{allowed:false});await page.goto('https://kora.test/creditek/erp/aliados-tesoreria.html?vista=pagos-realizados');
 await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>window.reads.length),0);assert.equal(await page.locator('#paymentDispatchHistory article').count(),0);assert.deepEqual(await page.evaluate(()=>window.writes),[]);
 }finally{await browser.close()}
});

test('enlaces abren la sección de soportes sin modificar pagos',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{for(const [view,section] of [['?vista=pagos-proveedores','#supplierPaymentsSection'],['?vista=soportes','#authorizedPaymentsSection']]){
  const {page,errors}=await boot(browser,{view});
  assert.equal(await page.locator(section).isVisible(),true);
  assert.equal(await page.locator('#supplierBankApprovalSection').isVisible(),false);
  assert.deepEqual(await page.evaluate(()=>window.writes),[]);assert.deepEqual(errors,[]);await page.close();
 }}finally{await browser.close()}
});
