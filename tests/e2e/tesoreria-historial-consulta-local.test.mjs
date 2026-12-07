// All data is fictional. No Supabase connection; any write is rejected.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium,webkit} from '@playwright/test';
const root=resolve('.'),out=resolve(process.env.KORA_TEST_PREVIEW || '../preview');
await mkdir(out,{recursive:true});
async function boot(browser,{allowed=true,view="",controller=false,manyPaid=false}={}) {
 const page=await browser.newPage({viewport:{width:1440,height:1000},locale:'es-CO'}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.hostname!=='kora.test')return route.abort();
  if(controller && url.pathname.endsWith('/banco-creditek.js')){
   const code=(await readFile(resolve(root,'.'+url.pathname),'utf8')).replace(/const OSCAR='[^']+';/,"const OSCAR='manager-fictional';");
   return route.fulfill({contentType:'text/javascript',body:code});
  }
  if(/sidebar\.js|kora-access-control\.js|kora-environment|supabase-js|banco-creditek\.js/.test(url.pathname))return route.fulfill({contentType:'text/javascript',body:''});
  const path=resolve(root,'.'+url.pathname);if(!path.startsWith(root+'/'))return route.abort();
  try{await route.fulfill({contentType:({'.js':'text/javascript','.css':'text/css','.html':'text/html'})[extname(path)]||'application/octet-stream',body:await readFile(path)});}catch{await route.fulfill({status:404,body:''});}
 });
 await page.addInitScript(({allowed,controller,manyPaid})=>{
  window.reads=[];window.writes=[];window.views=[];
  document.addEventListener('kora-tesoreria-vista',e=>window.views.push(e.detail));
  const payments=Array.from({length:37},(_,i)=>({id:'pay'+String(i).padStart(3,'0'),beneficiary_name:`Beneficiario ficticio ${i}`,payment_kind:'aliado',estado:'pagado',valor:1000,
   fecha_pagada:'2026-12-01T12:00:00.000Z',cutoff_snapshot:'2026-12-01',platform_snapshot:'krediya',concept:'Giro de prueba',payment_items:[],soporte_path:'fictional/proof.pdf',bank_snapshot:{holder:`Titular ficticio ${i}`,account_number:'000001',bank:'Banco ficticio'},business_snapshot:{name:`Comercio de prueba ${i}`}}));
  if(manyPaid){
   for(let i=0;i<1103;i++)payments.push({...payments[0],id:'empate-'+String(i).padStart(4,'0'),fecha_pagada:'2026-11-05T14:00:00.000Z'});
   payments.push({...payments[0],id:'sin-fecha-normal',fecha_pagada:null,cutoff_snapshot:'2026-11-05',historico_inicial:false});
  }
  const antiguo={payment_kind:'aliado',estado:'pagado',valor:100,historico_inicial:true,payment_items:[],business_snapshot:{name:'Comercio de prueba'}};
  payments.push(
   {...antiguo,id:'viejo-corte',cutoff_snapshot:'2026-09-10'},
   {...antiguo,id:'viejo-liquidacion',liquidations:{fecha_corte:'2026-09-10'}},
   {...antiguo,id:'pagado-fin-dia',fecha_pagada:'2026-09-11T04:59:59.000Z',cutoff_snapshot:'2026-09-10'},
   {...antiguo,id:'pagado-dia-siguiente',fecha_pagada:'2026-09-11T05:00:00.000Z',cutoff_snapshot:'2026-09-10'},
  );
  payments.push({id:'pending',beneficiary_name:'Pendiente antiguo ficticio',payment_kind:'aliado',estado:'pendiente',valor:2000,cutoff_snapshot:'2026-01-01',payment_items:[],bank_snapshot:{holder:'Pendiente antiguo ficticio'}});
  const dispatches=Array.from({length:1507},(_,i)=>({id:'dispatch'+i,consecutive:i+1,created_at:i===1506?'2026-12-02T04:59:59Z':'2026-11-01T17:00:00Z',payment_dispatch_items:[{position:1,report_ref:'PO-pay000',snapshot:{id:'pay000',beneficiary_name:'Comercio Árbol ficticio',concept:'Pago de prueba',valor:1000,report_ref:'PO-pay000',bank_snapshot:{},payment_items:[]}}]}));
  for (const id of ['issued','new']) payments.push({id,payment_kind:'aliado',estado:'programado',valor:1000,beneficiary_id:'same',payment_items:[],platform_snapshot:'krediya',cutoff_snapshot:'2026-11-01',concept:'Giro ficticio pendiente',authorized_by:'manager-fixture',authorized_at:'2026-11-01T17:00:00Z',liquidations:{frozen_at:'2026-11-01T17:00:00Z',approved_at:'2026-11-01T17:00:00Z'},bank_snapshot:{holder:'Titular autorizado ficticio',holder_identification:'10000000',bank:'Banco ficticio',account_number:'000000001',account_type:'ahorros'}});
  dispatches[0].payment_dispatch_items.push({position:2,reported_paid:true,report_ref:'PO-issued',snapshot:{id:'issued',beneficiary_name:'Titular autorizado ficticio',concept:'Prueba',valor:1000,report_ref:'PO-issued',bank_snapshot:{}}});
  dispatches[1490].payment_dispatch_items=[];
  const movements=[{id:'expense1',aliados_gasto_id:'g1',movement_date:'2026-12-01',beneficiary:'Gasto ficticio',concept:'Prueba',amount:400,status:'conciliado'},{id:'expense2',aliados_gasto_id:'g2',movement_date:'2026-12-01',beneficiary:'Rechazado ficticio',concept:'Prueba',amount:700,status:'rechazado'}];
  window.creditekSidebar={perfil:{id:'manager-fictional',rol:controller?'gerencia':allowed?'operaciones':'admin_tienda',activo:true,es_operador_aliados:allowed},sb:{
   auth:{getSession:async()=>({data:{session:{user:{id:'manager-fictional'}}}})},
   from(table){
    let range,limit,columns,single=false;const orders=[],predicates=[],comparison=(row,key)=>key.split('.').reduce((obj,k)=>obj?.[k],row);
    const q={select(fields){columns=fields;return this},limit(n){limit=n;return this},maybeSingle(){single=true;return this},single:async()=>({data:window.creditekSidebar.perfil,error:null}),order(key,{ascending=true}={}){orders.push({key,ascending});return this},eq(k,v){predicates.push(r=>comparison(r,k)===v);return this},gt(){return this},
     in(k,values){predicates.push(r=>values.includes(comparison(r,k)));return this},is(k,v){predicates.push(r=>(comparison(r,k)??null)===v);return this},
     not(k,op,v){predicates.push(r=>(comparison(r,k)??null)!==v);return this},gte(k,v){predicates.push(r=>comparison(r,k)>=v);return this},
     lt(k,v){predicates.push(r=>comparison(r,k)<v);return this},lte(k,v){predicates.push(r=>comparison(r,k)<=v);return this},
     or(value){if(value!=='estado.in.(pagado,conciliado),historico_inicial.eq.true')throw Error('Filtro desconocido');
      predicates.push(r=>['pagado','conciliado'].includes(r.estado)||r.historico_inicial);return this;},
     range(a,b){range=[a,b];return this},then(ok,bad){
      window.reads.push({table,range,orders,columns,limit});const rows=(table==='payment_orders'?payments:table==='payment_dispatches'?dispatches:table==='treasury_movements'?movements:[]).filter(row=>predicates.every(check=>check(row)));
      // SQL does not guarantee the order of tied rows between independent ranges.
      if(range?.[0] % 1000 === 500)rows.reverse();
      rows.sort((a,b)=>{
       for(const {key,ascending} of orders){
        const left=comparison(a,key),right=comparison(b,key);
        if(left!==right)return (left>right?1:-1)*(ascending?1:-1);
       }
       return 0;
      });
      const result=window.failTable===table?{data:null,error:{message:'Error ficticio'}}:{data:single?(rows[0]||null):range?rows.slice(range[0],range[1]+1):rows.slice(0,limit??rows.length),error:null,count:rows.length};
      return (window.holdRead?.table===table?window.holdRead.promise:Promise.resolve()).then(()=>result).then(ok,bad);
     }
    };return q
   },
   rpc:async(name)=>{if(name==='addi_tesoreria_listar')return {data:[],error:null};if(['es_controlador_financiero','tiene_capacidad_aliados'].includes(name))return {data:controller&&name==='es_controlador_financiero',error:null};window.writes.push(name);throw Error('Unexpected write: '+name)},
  }};
  window.__KORA_ENV__={};window.supabase={createClient:()=>window.creditekSidebar.sb};
 },{allowed,controller,manyPaid});
 await page.goto('https://kora.test/creditek/erp/aliados-tesoreria.html'+view);
 if(allowed && !/historial|pagos-realizados/.test(view))await page.waitForFunction(()=>document.querySelector('#dispatchIndicators').textContent.includes('1507'));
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
  assert.equal(await page.locator('#historyFreshness').textContent(),'');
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

test('historial directo solo lee el informe consultado y descarta respuestas anteriores',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  for (const vista of ['historial','pagos-realizados']) {
   const {page,errors}=await boot(browser,{view:'?vista='+vista,controller:vista==='historial'});
   await page.locator('#historyTools').waitFor();
   const reads=()=>page.evaluate(()=>window.reads.map(q=>q.table));
   assert.deepEqual(await reads(),[]);
   await page.locator('#historyKind').selectOption('expenses');
   await page.locator('#historyFrom').fill('2026-12-01');await page.locator('#historyTo').fill('2026-12-01');
   assert.deepEqual(await reads(),[]);assert.equal(await page.locator('#exportPaymentHistory').isDisabled(),true);
   await page.locator('#consultPaymentHistory').click();await page.locator('#paymentHistoryResults article').first().waitFor();
   assert.deepEqual(await reads(),['treasury_movements']);
   await page.locator('#historyKind').selectOption('dispatches');
   await page.evaluate(()=>window.holdRead={table:'payment_dispatches',promise:new Promise(resolve=>window.releaseHistory=resolve)});
   await page.locator('#consultPaymentHistory').click();await page.waitForFunction(()=>window.reads.some(q=>q.table==='payment_dispatches'));
   await page.locator('#historyTo').fill('2026-12-02');await page.evaluate(async()=>{window.releaseHistory();window.holdRead=null;await new Promise(requestAnimationFrame);});
   assert.ok(!(await reads()).includes('payment_orders'),'Una consulta caducada no pide soportes adicionales');
   assert.equal(await page.locator('#paymentDispatchHistory article').count(),0);
   await page.evaluate(()=>window.failTable='payment_dispatches');await page.locator('#consultPaymentHistory').click();
   await page.getByText('No se pudo completar la consulta. Pulsa Consultar para reintentar.').waitFor();
   assert.equal(await page.locator('#paymentDispatchHistory article').count(),0);
   await page.evaluate(()=>{window.failTable=null;window.reads=[];});
   await page.locator('#historyKind').selectOption('payments');await page.locator('#consultPaymentHistory').click();
   await page.locator('#paymentHistoryResults article').first().waitFor();
   assert.deepEqual([...new Set(await reads())],['payment_orders']);assert.equal(await page.locator('#exportPaymentHistory').isEnabled(),true);
   await page.locator('#historyTo').fill('2026-12-03');
   assert.equal(await page.locator('#paymentHistoryResults article').count(),0);assert.equal(await page.locator('#exportPaymentHistory').isDisabled(),true);
   await page.locator('#historyFrom').fill('2026-09-10');await page.locator('#historyTo').fill('2026-09-10');
   await page.locator('#consultPaymentHistory').click();
   await page.waitForFunction(()=>document.querySelectorAll('#paymentHistoryResults article').length===3);
   assert.deepEqual((await page.locator('#paymentHistoryResults [data-payment-detail]').evaluateAll(nodes=>nodes.map(n=>n.dataset.paymentDetail))).sort(),
    ['pagado-fin-dia','viejo-corte','viejo-liquidacion']);
   assert.deepEqual(errors,[]);await page.close();
  }
 } finally { await browser.close(); }
});

test('giros empatados en tres páginas: IDs completos en CSV y cambio de informe lo invalida',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  const {page,errors}=await boot(browser,{view:'?vista=historial',manyPaid:true});
  await page.locator('#historyKind').selectOption('payments');
  await page.locator('#historyFrom').fill('2026-11-05');await page.locator('#historyTo').fill('2026-11-05');
  assert.deepEqual(await page.evaluate(()=>window.reads),[]);
  await page.locator('#consultPaymentHistory').click();await page.getByText(/1103 resultados/).waitFor();
  const ranges=await page.evaluate(()=>window.reads.filter(q=>q.orders[0]?.key==='fecha_pagada'));
  assert.deepEqual(ranges.map(q=>q.range),[[0,499],[500,999],[1000,1499]]);
  for(const query of ranges)assert.deepEqual(query.orders,[{key:'fecha_pagada',ascending:false},{key:'id',ascending:false}]);
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator('#exportPaymentHistory').click()]);
  const lines=(await readFile(await file.path(),'utf8')).trim().split('\r\n');
  const ids=lines.slice(1).map(row=>row.split(';')[11].replaceAll('"',''));
  assert.deepEqual(ids,Array.from({length:1103},(_,i)=>'empate-'+String(i).padStart(4,'0')));
  assert.ok(!ids.includes('sin-fecha-normal'));
  const reads=await page.evaluate(()=>window.reads.length);
  await page.locator('#historyKind').selectOption('dispatches');
  assert.equal(await page.locator('#paymentHistoryResults article').count(),0);
  assert.equal(await page.locator('#historyFreshness').textContent(),'');
  assert.equal(await page.locator('#exportPaymentHistory').isDisabled(),true);
  assert.equal(await page.locator('#historyExportActions').isVisible(),false);
  assert.equal(await page.evaluate(()=>window.reads.length),reads);
  assert.deepEqual(await page.evaluate(()=>window.writes),[]);assert.deepEqual(errors,[]);
 } finally {await browser.close();}
});

test('al salir de historial, cada panel bancario recibe su vista y retoma sus propias lecturas',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  const {page,errors}=await boot(browser,{view:'?vista=historial',controller:true});
  await page.locator('#historyTools').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.reads),[]);
  await page.locator('#showSupplierPayments').click();
  await page.waitForFunction(()=>window.reads.some(q=>q.table==='banco_creditek_aplicaciones_proveedor' && q.limit===500));
  const approvalReads=()=>page.evaluate(()=>window.reads.filter(q=>q.table==='banco_creditek_pagos_proveedor' && q.limit===100).length);
  assert.equal(await approvalReads(),0);
  assert.equal(await page.locator('#supplierPaymentsSection').isVisible(),true);
  await page.locator('#showHistory').click();
  await page.locator('#showOperational').click();
  await page.getByText('No hay abonos a proveedores pendientes de autorización.').waitFor();
  assert.equal(await approvalReads(),1);
  assert.equal(await page.locator('#supplierBankApprovalSection').isVisible(),true);
  assert.deepEqual(await page.evaluate(()=>window.views),['history','suppliers','history','operational']);
  assert.deepEqual(await page.evaluate(()=>window.writes),[]);assert.deepEqual(errors,[]);
 } finally {await browser.close();}
});
