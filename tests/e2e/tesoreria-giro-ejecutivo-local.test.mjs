// Tesorería local. Todos los datos son sintéticos y solo se sirven archivos locales.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve, extname} from 'node:path';
import {chromium, webkit} from '@playwright/test';

const root = resolve('.');
const id = n => String(n).padStart(8,'0')+'-0000-4000-8000-'+String(n).padStart(12,'0');
const fileId = id(10);
const executives = [30000,15000,5000].map((rate,i)=>({
  id:id(i+1), name:'Ejecutivo ficticio '+(i+1), rate, account:'00000000'+(i+1),
  ids:Array.from({length:6},(_,j)=>id(100+i*10+j))
}));

function fixture() {
  const time = '2026-12-23T18:00:00Z';
  const liquidations = [10,1,1,1,1,1].map((size,j)=>({
    id:id(20+j), estado:'aprobada', plataforma:'krediya', fecha_corte:'2026-12-20', approved_at:time,
    frozen_at:time, idempotency_key:j ? id(300+j*10) : id(30),
    liquidation_operations:Array.from({length:size},(_,k)=>({id:id(300+j*10+k),reconocida:true}))
  }));
  const source = liquidations.flatMap((l,j)=>l.liquidation_operations.map((op,k)=>({
    id:id(400+j*10+k),liquidation_id:l.id,file_id:fileId,source_key:op.id
  })));
  const payments = liquidations.flatMap((l,j)=>executives.map((e,i)=>({
    id:e.ids[j], beneficiary_id:e.id, bank_account_id:id(50+i), payment_kind:'ejecutivo', estado:'programado',
    liquidation_id:l.id,liquidations:l, authorized_at:time,authorized_by:id(90), created_at:time,
    platform_snapshot:l.plataforma,cutoff_snapshot:l.fecha_corte, historico_inicial:false,
    operations_count:l.liquidation_operations.length, valor:e.rate*l.liquidation_operations.length,
    concept:'Bonos y comisiones — KrediYA — corte 2026-12-20',
    bank_snapshot:{holder:e.name,holder_identification:'000000'+(i+1),bank:'Banco de prueba',
      account_number:e.account,account_type:'Ahorros'},
    payment_items:l.liquidation_operations.map(op=>({operation_id:op.id,concepto:'bono',valor:e.rate}))
  })));
  return {payment_orders:payments,liquidations,liquidation_source_rows:source,
    liquidation_imported_files:[{id:fileId,liquidation_id:liquidations[0].id}],payment_dispatches:[]};
}

async function loadPage(browser) {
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
          gt(){return this;},gte(){return this;},lt(){return this;},lte(){return this;},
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
              report_ref:row.report_ref,position:i+1,reported_paid:false,
              snapshot:structuredClone({...tables.payment_orders.find(p=>p.id===row.id),
                report_ref:row.report_ref,beneficiary_name:row.beneficiary_name,
                beneficiary_identification:row.beneficiary_identification,
                report_kind:'Liquidación',report_platform:'krediya',executive_transfer:row.executive_transfer})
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
  },fixture());
  await page.goto('https://kora.test/creditek/erp/aliados-tesoreria.html');
  await page.locator('#authorizedExecutivePayments .payment-card').first().waitFor({state:'attached'});
  return {page,errors};
}

const pesos = text => Number(text.replace(/\D/g,''));
async function verifySheet(page) {
  const dialog=page.locator('#treasuryPaymentReportDialog');
  const frame=page.frameLocator('#treasuryPaymentReportDialog iframe');
  await frame.getByRole('heading',{name:'Orden de pagos OP-000041'}).waitFor();
  const lines=frame.locator('tbody tr:not(.total)');
  assert.equal(await lines.count(),3);
  for(const e of executives){
    const line=lines.filter({hasText:e.name});
    assert.equal(await line.count(),1);
    assert.equal(await line.locator('.account').innerText(),e.account);
    assert.equal(pesos(await line.locator('td.money').innerText()),15*e.rate);
  }
  assert.equal(pesos(await frame.locator('tr.total td.money').innerText()),750000);
  await dialog.locator('[data-close-report]').click();
  await dialog.waitFor({state:'detached'});
}

for(const [name,engine] of Object.entries({chromium,webkit}))test('KrediYA · 18 órdenes, tres giros y un soporte por ejecutivo · '+name,async()=>{
  const browser=await engine.launch({headless:true,...(name==='chromium'?{channel:'chrome'}:{})});
  try {
    const {page,errors}=await loadPage(browser);
    await page.locator('#paymentReport').click();
    const boxes=page.locator('[data-report-ref]');
    await boxes.first().waitFor();
    assert.equal(await boxes.count(),3);
    await boxes.first().check();
    assert.equal(await page.locator('[data-report-ref]:checked').count(),1);
    await page.locator('[data-select-visible]').click();
    assert.equal(await page.locator('[data-report-ref]:checked').count(),3);
    assert.match(await page.locator('[data-selection-summary]').innerText(),/750\.000/);
    await page.locator('[data-generate-selected]').click();
    await verifySheet(page);
    const requests=await page.evaluate(()=>window.fixture.requests);
    assert.equal(requests.length,1);
    assert.ok(requests[0].p_request);
    const selected=requests[0].p_rows;
    assert.equal(selected.length,18);
    for(const e of executives){
      const refs=e.ids.map(id=>'PO-'+id).sort();
      const rows=selected.filter(p=>p.beneficiary_id===e.id);
      assert.deepEqual(rows.map(p=>p.report_ref).sort(),refs);
      assert.equal(rows.reduce((n,p)=>n+Number(p.valor),0),e.rate*15);
      for(const row of rows){
        assert.equal(row.executive_transfer.file_id,fileId);
        assert.deepEqual([...row.executive_transfer.refs].sort(),refs);
        assert.equal(row.valor,row.id===e.ids[0]?10*e.rate:e.rate);
      }
    }
    // Sin pagos nuevos se vuelve a abrir la misma OP, sin otra emisión.
    await page.locator('#paymentReport').click();
    await verifySheet(page);
    assert.equal(await page.evaluate(()=>window.fixture.requests.length),1);
    await page.locator('#showPaymentSupports').click();
    const cards=page.locator('#authorizedExecutivePayments .payment-card');
    await cards.first().waitFor();
    assert.equal(await cards.count(),3);
    for(const [index,e] of executives.entries()){
      const card=cards.filter({hasText:e.name});
      await card.locator('[data-payment-group]').click();
      const summary=await page.locator('#paymentSupportSummary').innerText();
      assert.ok(summary.includes(e.name));
      assert.ok(summary.includes((e.rate*15).toLocaleString('es-CO')));
      await page.locator('#paymentSupportFile').setInputFiles({
        name:'soporte-ficticio.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')
      });
      await page.locator('#savePaymentSupport').click();
      await card.waitFor({state:'detached'});
      const {supports,uploads}=await page.evaluate(()=>window.fixture);
      assert.equal(uploads.length,index+1);
      assert.equal(supports.length,index+1);
      assert.equal(uploads[index].bucket,'soportes');
      assert.equal(uploads[index].upsert,false);
      assert.equal(supports[index].p_soporte_path,uploads[index].path);
      assert.deepEqual([...supports[index].p_ids].sort(),e.ids);
    }
    const state=await page.evaluate(()=>window.fixture);
    assert.equal(state.requests.length,1);
    assert.equal(new Set(state.uploads.map(u=>u.path)).size,3);
    assert.equal(state.tables.payment_orders.filter(p=>p.estado==='conciliado').length,18);
    assert.deepEqual(state.unexpected,[]);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
