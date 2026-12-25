// Tesorería local. Las dos importaciones comparten fecha, plataforma y un aliado.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium,webkit} from '@playwright/test';

const root=resolve('.');
const id=n=>String(n).padStart(8,'0')+'-0000-4000-8000-'+String(n).padStart(12,'0');
const transfers=[
  {file:id(10),ally:1,ids:[id(101),id(102)],values:[135000,217000],total:352000,credits:3},
  {file:id(10),ally:2,ids:[id(103),id(104)],values:[410000,125000],total:535000,credits:2},
  {file:id(11),ally:1,ids:[id(105),id(106)],values:[112000,205000],total:317000,credits:2}
];
const holder=ally=>'Titular ficticio '+ally;
const business=ally=>'Comercio de prueba '+ally;
const account=ally=>'00000000'+ally;
const pesos=value=>Number(value.replace(/\D/g,''));

function fixture() {
  const time='2026-12-23T18:00:00Z';
  const files=[...new Set(transfers.map(t=>t.file))]
    .map((file,i)=>({id:file,liquidation_id:id(20+i*2),detected_cutoff:'2026-12-20'}));
  const liquidations=files.flatMap((file,i)=>[0,1].map(j=>({
    id:id(20+i*2+j),estado:'aprobada',plataforma:'krediya',fecha_corte:file.detected_cutoff,
    approved_at:time,frozen_at:time,liquidation_operations:[]
  })));
  const source=[];
  const payments=transfers.flatMap(({ally,file,ids,values},i)=>ids.map((paymentId,j)=>{
    const l=liquidations[files.findIndex(f=>f.id===file)*2+j];
    // El primer pago abarca dos créditos. Las órdenes y los créditos tienen conteos distintos.
    const count=i===0 && j===0 ? 2 : 1;
    const items=Array.from({length:count},(_,k)=>{
      const op=id(300+i*10+j*2+k);
      source.push({id:id(400+i*10+j*2+k),liquidation_id:l.id,file_id:file,source_key:op});
      l.liquidation_operations.push({id:op,reconocida:true});
      return {operation_id:op,concepto:'pago_aliado',valor:values[j]/count};
    });
    return {
      id:paymentId,beneficiary_id:id(ally),bank_account_id:id(50+ally),payment_kind:'aliado',
      estado:'programado',liquidation_id:l.id,liquidations:l,authorized_at:time,authorized_by:id(90),
      created_at:time,platform_snapshot:l.plataforma,cutoff_snapshot:l.fecha_corte,historico_inicial:false,
      business_snapshot:{code:'PRUEBA-'+ally,name:business(ally)},origen_operacion:'PRUEBA-'+ally,
      operations_count:items.length,valor:values[j],payment_items:items,
      concept:'Pago de '+items.length+' créditos Krediya — corte '+l.fecha_corte,
      bank_snapshot:{holder:holder(ally),holder_identification:'000000'+ally,bank:'Banco ficticio',
        account_number:account(ally),account_type:'Ahorros'}
    };
  }));
  return {liquidations,payment_orders:payments,liquidation_imported_files:files,
    liquidation_source_rows:source,payment_dispatches:[]};
}

// Una OP pendiente anterior al cambio guarda el archivo en los bonos de cada lote.
// Las seis referencias de comercios carecen de marcas de agrupación.
function issuedFixture() {
  const tables=fixture();
  const marks=new Map();
  for(const {id:file_id} of tables.liquidation_imported_files){
    const lots=new Set(tables.liquidation_source_rows.filter(r=>r.file_id===file_id).map(r=>r.liquidation_id));
    const payments=tables.liquidations.filter(l=>lots.has(l.id)).map(l=>{
      const base=tables.payment_orders.find(p=>p.liquidation_id===l.id);
      const items=l.liquidation_operations.map(op=>({operation_id:op.id,concepto:'bono',valor:10000}));
      return {...base,id:id(500+tables.liquidations.indexOf(l)),beneficiary_id:id(3),bank_account_id:id(53),
        payment_kind:'ejecutivo',business_snapshot:null,origen_operacion:null,concept:'Bonos y comisiones',
        bank_snapshot:{...base.bank_snapshot,holder:holder(3),account_number:account(3),holder_identification:'0000003'},
        operations_count:items.length,payment_items:items,valor:10000*items.length};
    });
    tables.payment_orders.push(...payments);
    const refs=payments.map(p=>'PO-'+p.id).sort();
    for(const p of payments)marks.set(p.id,{file_id,refs});
  }
  tables.payment_dispatches.push({id:'orden-ficticia',consecutive:41,created_at:new Date().toISOString(),
    original_issued_at:null,legacy:false,issued_by_name:'Responsable ficticio',
    payment_dispatch_items:tables.payment_orders.map((p,i)=>({
      dispatch_id:'orden-ficticia',report_ref:'PO-'+p.id,position:i+1,reported_paid:false,
      snapshot:structuredClone({...p,report_ref:'PO-'+p.id,report_kind:'Liquidación',report_platform:'krediya',
        beneficiary_name:p.bank_snapshot.holder,beneficiary_identification:p.bank_snapshot.holder_identification,
        ...(marks.has(p.id)?{executive_transfer:marks.get(p.id)}:{})})
    }))});
  return tables;
}

async function loadPage(browser,tables=fixture()) {
  const page = await browser.newPage({locale:'es-CO',viewport:{width:1400,height:1000},serviceWorkers:'block'});
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const url = new URL(route.request().url());
    if (url.hostname!=='kora.test' || route.request().method()!=='GET') return route.abort();
    if (/sidebar\.js|kora-access-control\.js|kora-environment|supabase-js|banco-creditek\.js/.test(url.pathname))
      return route.fulfill({contentType:'text/javascript',body:''});
    const path=resolve(root,'.'+url.pathname);
    if(!path.startsWith(root+'/')) return route.abort();
    try {
      const contentType = ({'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png'})[extname(path)];
      await route.fulfill({contentType:contentType||'application/octet-stream',body:await readFile(path)});
    } catch {await route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(tables=>{
    const profile={id:'gerencia-prueba',rol:'gerencia',activo:true};
    const state=window.fixture={tables,requests:[],uploads:[],supports:[],unexpected:[]};
    const ok=data=>({data:structuredClone(data),error:null});
    const sb = {
      auth:{getSession:async()=>ok({session:{user:{id:profile.id}}})},
      storage:{from:bucket=>({async upload(path,file,options){
        state.uploads.push({bucket,path,type:file.type,upsert:options.upsert});
        return ok({path});
      }})},
      from(table) {
        let start=0,end=Infinity,single=false;
        const filters=[];
        return {
          select(){return this;},order(){return this;},limit(n){end=n;return this;},
          range(a,b){start=a;end=b+1;return this;},single:async()=>ok(profile),
          maybeSingle(){single=true;return this;},
          in(k,values){filters.push(row=>values.includes(row[k]));return this;},
          eq(k,v){filters.push(row=>row[k]===v);return this;},
          gt(){return this;},lte(){return this;},
          gte(k,v){filters.push(row=>row[k]>=v);return this;},
          lt(k,v){filters.push(row=>row[k]<v);return this;},
          is(){return this;},not(){return this;},or(){return this;},
          then(resolve,reject) {
            const rows=(tables[table]||[]).filter(row=>filters.every(check=>check(row)));
            return Promise.resolve({...ok(single ? rows[0]||null : rows.slice(start,end)),count:rows.length}).then(resolve,reject);
          }
        };
      },
      async rpc(name,args) {
        if(['es_controlador_financiero','tiene_capacidad_aliados'].includes(name))return ok(false);
        if(name==='addi_tesoreria_listar')return ok([]);
        if(name==='payment_dispatch_create') {
          state.requests.push(structuredClone(args));
          const dispatch={id:'orden-ficticia',consecutive:41,created_at:new Date().toISOString(),
            request_id:args.p_request,legacy:false,issued_by_name:'Responsable ficticio',
            payment_dispatch_items:args.p_rows.map((row,i)=>({
              dispatch_id:'orden-ficticia',report_ref:row.report_ref,position:i+1,reported_paid:false,
              snapshot:structuredClone({...tables.payment_orders.find(p=>p.id===row.id),
                report_ref:row.report_ref,beneficiary_name:row.beneficiary_name,
                beneficiary_identification:row.beneficiary_identification,
                report_kind:'Liquidación',report_platform:'krediya',ally_transfer:row.ally_transfer})
            }))};
          tables.payment_dispatches.push(dispatch);
          return ok(dispatch);
        }
        if(name==='tesoreria_cerrar_pagos_con_soporte') {
          state.supports.push(structuredClone(args));
          const members=tables.payment_orders.filter(p=>args.p_ids.includes(p.id));
          if(members.length!==args.p_ids.length || members.some(p=>p.estado!=='programado' ||
            p.beneficiary_id!==members[0].beneficiary_id || JSON.stringify(p.bank_snapshot)!==JSON.stringify(members[0].bank_snapshot)))
            throw Error('Solicitud de soporte inválida');
          for(const p of members)Object.assign(p,{estado:'conciliado',soporte_path:args.p_soporte_path,fecha_pagada:new Date().toISOString()});
          return ok(members.length);
        }
        state.unexpected.push(name);
        throw Error('RPC no prevista en esta prueba local '+name);
      }
    };
    window.creditekSidebar={perfil:profile,sb};
    window.__KORA_ENV__={}; window.supabase={createClient:()=>sb};
  },tables);
  await page.goto('https://kora.test/creditek/erp/aliados-tesoreria.html');
  await page.locator('#authorizedAllyPayments .payment-card').first().waitFor({state:'attached'});
  return {page,errors};
}

async function verifySheet(page,withExecutive=false) {
  const dialog=page.locator('#treasuryPaymentReportDialog');
  const frame=page.frameLocator('#treasuryPaymentReportDialog iframe');
  await frame.getByRole('heading',{name:'Orden de pagos OP-000041'}).waitFor();
  const summary=await frame.locator('.summary > span').allInnerTexts();
  const count=withExecutive?5:3;
  assert.deepEqual(summary.slice(0,2),[count+' giros','2 lotes']);
  const lines=frame.locator('tbody tr:not(.total)');
  assert.equal(await lines.count(),count);
  if(withExecutive){
    const bonuses=lines.filter({hasText:holder(3)}).locator('td.money');
    assert.deepEqual((await bonuses.allInnerTexts()).map(pesos).sort(),[20000,50000]);
  }
  for(const t of transfers){
    const line=lines.filter({hasText:t.total.toLocaleString('es-CO')});
    assert.equal(await line.count(),1);
    const text=await line.innerText();
    assert.ok(text.includes(business(t.ally)) && text.includes(holder(t.ally)));
    assert.ok(text.includes(t.credits+' créditos'));
    assert.equal(await line.locator('.account').innerText(),account(t.ally));
    assert.equal(pesos(await line.locator('td.money').innerText()),t.total);
    const refs=await line.locator('.internal-ref').getAttribute('title');
    assert.deepEqual(refs.split(/,\s*/).sort(),t.ids.map(key=>'PO-'+key));
  }
  assert.equal(pesos(await frame.locator('tr.total td.money').innerText()),withExecutive?1274000:1204000);
  await dialog.locator('[data-close-report]').click();
  await dialog.waitFor({state:'detached'});
}

for(const [name,engine] of Object.entries({chromium,webkit}))test('KrediYA · un giro y un soporte por aliado y archivo, incluso con la misma cuenta y fecha · '+name,async()=>{
  const browser=await engine.launch({headless:true,...(name==='chromium'?{channel:'chrome'}:{})});
  try {
    const {page,errors}=await loadPage(browser);
    await page.locator('#paymentReport').click();
    const boxes=page.locator('[data-report-ref]');
    await boxes.first().waitFor();
    assert.equal(await boxes.count(),3);
    const summary=page.locator('[data-selection-summary]');
    const selection=page.locator('[data-selection-rows] article');
    for(const t of transfers.slice(0,2)){
      const row=selection.filter({hasText:t.total.toLocaleString('es-CO')});
      assert.ok((await row.innerText()).includes(holder(t.ally)));
      await row.locator('[data-report-ref]').check();
    }
    assert.equal(await page.locator('[data-report-ref]:checked').count(),2);
    assert.match(await summary.innerText(),/887\.000/);
    await page.locator('[data-select-visible]').click();
    assert.equal(await page.locator('[data-report-ref]:checked').count(),3);
    assert.match(await summary.innerText(),/1\.204\.000/);
    await page.locator('[data-generate-selected]').click();
    await verifySheet(page);
    const requests=await page.evaluate(()=>window.fixture.requests);
    assert.equal(requests.length,1);
    const selected=requests[0].p_rows;
    assert.equal(selected.length,6);
    for(const t of transfers){
      const refs=t.ids.map(key=>'PO-'+key);
      for(const [i,key] of t.ids.entries()){
        const row=selected.find(p=>p.id===key);
        assert.equal(row.beneficiary_id,id(t.ally));
        assert.equal(row.valor,t.values[i]);
        assert.equal(row.ally_transfer.file_id,t.file);
        assert.deepEqual([...row.ally_transfer.refs].sort(),refs);
      }
    }
    await page.locator('#paymentReport').click();
    await verifySheet(page);
    await page.locator('#showPaymentSupports').click();
    const cards=page.locator('#authorizedAllyPayments .payment-card');
    await cards.first().waitFor();
    assert.equal(await cards.count(),3);
    for(const [index,t] of transfers.entries()){
      const amount=t.total.toLocaleString('es-CO');
      const card=cards.filter({hasText:amount});
      await card.locator('[data-payment-group]').click();
      const text=await page.locator('#paymentSupportSummary').innerText();
      assert.ok(text.includes(holder(t.ally)) && text.includes(amount));
      await page.locator('#paymentSupportFile').setInputFiles({
        name:'soporte-ficticio-'+index+'.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')
      });
      await page.locator('#savePaymentSupport').click();
      await card.waitFor({state:'detached'});
      const {supports,uploads}=await page.evaluate(()=>window.fixture);
      assert.equal(uploads.length,index+1);
      assert.equal(supports.length,index+1);
      assert.equal(supports[index].p_soporte_path,uploads[index].path);
      assert.deepEqual([...supports[index].p_ids].sort(),t.ids);
    }
    const state=await page.evaluate(()=>window.fixture);
    assert.equal(state.requests.length,1);
    assert.equal(new Set(state.uploads.map(u=>u.path)).size,3);
    assert.equal(state.tables.payment_orders.filter(p=>p.estado==='conciliado').length,6);
    assert.deepEqual(state.unexpected,[]);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

for(const [name,engine] of Object.entries({chromium,webkit}))test('KrediYA · reimpresión de OP pendiente anterior desde Tesorería e historial sin reemitir · '+name,async()=>{
  const browser=await engine.launch({headless:true,...(name==='chromium'?{channel:'chrome'}:{})});
  try {
    const tables=issuedFixture();
    const {page,errors}=await loadPage(browser,tables);
    await page.locator('#paymentReport').click();
    await verifySheet(page,true);
    await page.locator('#findPaymentDispatches').click();
    const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota'}).format(new Date(tables.payment_dispatches[0].created_at));
    await page.locator('#historyFrom').fill(date);
    await page.locator('#historyTo').fill(date);
    await page.locator('#historySearch').fill('OP-000041');
    await page.locator('#consultPaymentHistory').click();
    const result=page.locator('#paymentDispatchHistory article');
    assert.match(await result.innerText(),/5 giros/);
    await result.locator('[data-open-dispatch]').click();
    await verifySheet(page,true);
    await page.locator('#showPaymentSupports').click();
    const cards=page.locator('#authorizedAllyPayments .payment-card');
    await cards.first().waitFor();
    assert.equal(await cards.count(),3);
    for(const t of transfers){
      const button=cards.filter({hasText:t.total.toLocaleString('es-CO')}).locator('[data-payment-group]');
      assert.deepEqual((await button.getAttribute('data-payment-group')).split(',').sort(),t.ids);
    }
    const state=await page.evaluate(()=>window.fixture);
    assert.deepEqual(state.tables.payment_dispatches,tables.payment_dispatches);
    assert.deepEqual(state.requests,[]);
    assert.deepEqual(state.supports,[]);
    assert.deepEqual(state.uploads,[]);
    assert.deepEqual(state.unexpected,[]);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
