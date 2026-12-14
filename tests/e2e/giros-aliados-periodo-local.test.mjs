import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {createRequire} from 'node:module';import {chromium,webkit} from '@playwright/test';
const require=createRequire(import.meta.url),excel=process.env.KORA_EXCELJS_TEST;
const sample={banco_creditek_cuentas:[{id:'bank',numero_cuenta:'111'}],payment_orders:[{id:'p',liquidation_id:'l',payment_kind:'aliado',estado:'pagado',fecha_pagada:'2026-12-03T12:00:00Z',valor:400.25,bank_snapshot:{holder:'Persona ficticia',holder_identification:'900001',account_number:'222'},business_snapshot:{name:'Cuenta del grupo',code:'A'}}],payment_items:[{id:'i1',payment_order_id:'p',operation_id:'o1',concepto:'pago_aliado',valor:100.25},{id:'i2',payment_order_id:'p',operation_id:'o2',concepto:'pago_aliado',valor:300}],liquidation_operations:[{id:'o1',liquidation_id:'l',origen_codigo:'A',establishment_name:'Tienda A',tipo_establecimiento:'aliado',reconocida:true},{id:'o2',liquidation_id:'l',origen_codigo:'B',establishment_name:'Tienda B',tipo_establecimiento:'aliado',reconocida:true}]};
async function setup(page,authorized=true,data=sample){await page.route('**/*',r=>r.abort());let html=await readFile('creditek/erp/exogena.html','utf8');html=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'');await page.setContent(html);await page.evaluate(({data,authorized})=>{window.__KORA_ENV__={KORA_ERP_SUPABASE_URL:'https://fake.invalid',KORA_ERP_SUPABASE_ANON_KEY:'fake'};window.__reads=[];window.__writes=[];window.__fail=false;window.KoraBankReview={reset(){}};const id='6de0ad26-64af-4966-8cd9-d468880af627';window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:authorized?{user:{id}}:null}})},from(table){window.__reads.push(table);const q={select(){return q},order(){return q},eq(){return q},single:async()=>({data:{id,rol:'gerencia',activo:true}}),range:async(a,b)=>window.__fail?{error:{message:'Fallo ficticio'}}:{data:(data[table]||[]).slice(a,b+1),count:(data[table]||[]).length}};return q},rpc(){window.__writes.push('rpc');throw Error('No autorizado')}})};const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO3ZkZcAAAAASUVORK5CYII='),c=>c.charCodeAt(0));window.fetch=async()=>({ok:true,blob:async()=>new Blob([bytes],{type:'image/png'})});},{data,authorized});for(const f of ['creditek/erp/reportes-financieros-domain.js','creditek/erp/giros-aliados-periodo.js','creditek/erp/giros-ejecutivo.js','creditek/erp/comision-aliados-informe.js',excel,'creditek/erp/exogena-workbook.js','creditek/erp/reportes-financieros.js'])await page.addScriptTag({content:await readFile(f,'utf8')});}
for(const [name,engine] of [['Chrome',chromium],['WebKit',webkit]])test(name+': resumen, filtros, reintento, Excel y vista móvil sin escrituras',{skip:!excel},async()=>{const browser=await engine.launch(name==='Chrome'?{channel:'chrome',headless:true}:{headless:true});try{const page=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true});const errors=[];page.on('pageerror',e=>errors.push(e.message));await setup(page);await page.waitForSelector('#app.show');await page.selectOption('#kind','giros');await page.fill('#from','2026-12-01');await page.fill('#to','2026-12-10');await page.click('#load');await page.waitForFunction(()=>!document.querySelector('[data-export="giros"]').disabled);assert.equal((await page.locator('.cards article strong').first().innerText()).replace(/\s/g,''),'$400');assert.match(await page.locator('.cards').innerText(),/1 giros externos incluidos/);assert.equal(await page.locator('#preview details[open]').count(),2);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);const [download]=await Promise.all([page.waitForEvent('download'),page.click('[data-export="giros"]')]);const ExcelJS=require(excel),wb=new ExcelJS.Workbook();await wb.xlsx.load(await readFile(await download.path()));assert.equal(wb.worksheets[0].name,'Giros por tienda');assert.equal(wb.worksheets[1].name,'Giros por tercero');const stores=wb.worksheets[0],sh=stores.getRow(6).values,scol=sh.indexOf('Total girado');assert.deepEqual([stores.getRow(7).getCell(scol).value,stores.getRow(8).getCell(scol).value],[300,100.25]);assert.match(stores.getRow(7).getCell(scol).numFmt,/\.00/);const third=wb.worksheets[1],h=third.getRow(6).values;assert.equal(third.getRow(7).getCell(h.indexOf('Total girado')).value,400.25);assert.equal(third.getRow(7).getCell(h.indexOf('Número de giros')).value,1);await page.fill('#to','2026-12-02');assert.equal(await page.locator('#results').isHidden(),true);await page.click('#load');await page.locator('#results').waitFor();assert.match(await page.locator('.cards').textContent(),/0 giros/);await page.evaluate(()=>window.__fail=true);await page.click('#load');await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('No se generó'));assert.equal(await page.locator('#results').isHidden(),true);await page.evaluate(()=>window.__fail=false);await page.click('#load');await page.locator('#results').waitFor();assert.deepEqual(await page.evaluate(()=>window.__writes),[]);assert.deepEqual(errors,[]);}finally{await browser.close()}});
test('sin sesión no consulta datos financieros',{skip:!excel},async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{const p=await browser.newPage();await setup(p,false);await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('Inicia sesión'));assert.deepEqual(await p.evaluate(()=>window.__reads),[]);assert.equal(await p.locator('#app').isHidden(),true);}finally{await browser.close()}});

test('descarga anual empieza con resúmenes y una sola hoja Notas; cobertura solo de fuentes consultadas',{skip:!excel},async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{const p=await browser.newPage({acceptDownloads:true});await setup(p);await p.waitForSelector('#app.show');await p.selectOption('#kind','giros');await p.fill('#from','2026-12-01');await p.fill('#to','2026-12-10');await p.click('#load');await p.locator('#results').waitFor();assert.equal(await p.locator('#coverage tbody tr').count(),4);await p.selectOption('#kind','annual');await p.click('#load');await p.waitForFunction(()=>!document.querySelector('[data-export="annual"]').disabled);const [file]=await Promise.all([p.waitForEvent('download'),p.click('[data-export="annual"]')]);const ExcelJS=require(excel),wb=new ExcelJS.Workbook();await wb.xlsx.load(await readFile(await file.path()));assert.deepEqual(wb.worksheets.slice(0,2).map(w=>w.name),['Giros por tienda','Giros por tercero']);assert.equal(wb.worksheets.filter(w=>w.name==='Notas').length,1);assert.match(await p.locator('#coverage').textContent(),/no equivale a ese subtotal/);assert.deepEqual(await p.evaluate(()=>window.__writes),[]);}finally{await browser.close()}});


test('histórico y dos ajustes Aló aparecen en Excel; siete programados separados sin escrituras',{skip:!excel},async()=>{
 const data=structuredClone(sample);data.payment_orders=[];data.payment_items=[];data.liquidation_operations=[];
 for(let n=0;n<10;n++){const p={...sample.payment_orders[0],id:'fiction-payment-'+n,valor:n<3?[300.25,20.5,10.25][n]:50,platform_snapshot:'alo',estado:n===0?'pagado':n<3?'conciliado':'programado',historico_inicial:n===0,soporte_path:n===0?null:'fiction-support',cutoff_snapshot:'2026-12-03',fecha_pagada:n<3?'2026-12-03T12:00:00Z':null};data.payment_orders.push(p);data.payment_items.push({id:'fiction-item-'+n,payment_order_id:p.id,operation_id:'fiction-op-'+n,concepto:n===1||n===2?'ajuste_accesorios_alo':'pago_aliado',valor:p.valor});data.liquidation_operations.push({...sample.liquidation_operations[0],id:'fiction-op-'+n,plataforma:'alo'});}
 const before=JSON.stringify(data),browser=await chromium.launch({channel:'chrome',headless:true});try{
 const p=await browser.newPage({acceptDownloads:true});await setup(p,true,data);await p.waitForSelector('#app.show');await p.selectOption('#kind','giros');await p.fill('#from','2026-12-01');await p.fill('#to','2026-12-10');await p.click('#load');await p.waitForFunction(()=>!document.querySelector('[data-export="giros"]').disabled);
 assert.match(await p.locator('.cards').textContent(),/3 giros externos incluidos/);
 const [file]=await Promise.all([p.waitForEvent('download'),p.click('[data-export="giros"]')]);const ExcelJS=require(excel),wb=new ExcelJS.Workbook();await wb.xlsx.load(await readFile(await file.path()));
 for(const name of ['Giros por tienda','Giros por tercero']){const ws=wb.getWorksheet(name),col=ws.getRow(6).values.indexOf('Total girado');assert.equal(ws.getRow(7).getCell(col).value,331);assert.equal(ws.getRow(8).getCell(col).value,331);}
 const detail=wb.getWorksheet('Detalle giros del período'),pending=wb.getWorksheet('Giros por validar');assert.equal(detail.rowCount-6,3);assert.equal(pending.rowCount-6,7);const obs=detail.getRow(6).values.indexOf('Observaciones');assert.match(detail.getRow(7).getCell(obs).value,/histórico.*Sin soporte/);assert.match(detail.getRow(8).getCell(obs).value,/ajuste de accesorios/);assert.deepEqual(await p.evaluate(()=>window.__writes),[]);assert.equal(JSON.stringify(data),before);
 }finally{await browser.close()}
});

test('Exógena consulta los datos del comercio bajo demanda y los separa de la cuenta de pago',{skip:!excel},async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const data=executiveSample();
  Object.assign(data.aliados[0],{identificacion:'00012345-6',email:'comercio@example.invalid',telefono:'3100000012'});
  data.aliados_sedes[0].direccion='Local ficticio';
  data.aliados_sedes.push(...['b1','b2'].map(id=>({id,origen_codigo:'B',aliado_id:'client-a',direccion:'Conflicto'})));
  const p=await browser.newPage({acceptDownloads:true});
  await setup(p,true,data);
  await p.waitForSelector('#app.show');
  await p.selectOption('#kind','annual');
  await p.fill('#from','2026-12-01');
  await p.fill('#to','2026-12-10');
  assert.deepEqual(await p.evaluate(()=>window.__reads),['perfiles']);
  await p.click('#load');
  await p.locator('#results').waitFor();
  assert.match(await p.locator('#preview').textContent(),/Datos de aliados/);
  const expected=['perfiles','banco_creditek_movimientos','banco_creditek_cuentas','banco_creditek_pagos_proveedor',
    'banco_creditek_aplicaciones_proveedor','proveedores','facturas_proveedor','payment_orders','payment_items',
    'liquidation_beneficiaries','payment_dispatch_items','payment_dispatches','liquidation_operations','liquidations',
    'aliados_reversiones','financial_entries','treasury_movements','abonos_clientes_b2b_destino','cobros_expected',
    'cobros_deposits','cobros_allocations','origenes','creditos_historicos_plataforma','aliados','aliados_sedes'];
  assert.deepEqual((await p.evaluate(()=>window.__reads)).sort(),expected.sort());
  const [file]=await Promise.all([p.waitForEvent('download'),p.click('[data-export="annual"]')]);
  const ExcelJS=require(excel),wb=new ExcelJS.Workbook();
  await wb.xlsx.load(await readFile(await file.path()));
  const ws=wb.getWorksheet('Datos de aliados');
  assert.equal(ws.rowCount,8);
  assert.equal(ws.getCell('D7').value,'00012345-6');
  assert.equal(ws.getCell('E7').value,'Local ficticio');
  assert.equal(ws.getCell('G7').value,'comercio@example.invalid');
  assert.equal(ws.getCell('H7').value,'3100000012');
  assert.equal(ws.getCell('G8').value??'','');
  assert.equal(ws.getCell('K8').value,'Sede duplicada · verificar');
  assert.equal(ws.getCell('E8').value??'','');
  assert.equal(wb.getWorksheet('Giros por tienda').rowCount,9);
  assert.deepEqual(await p.evaluate(()=>window.__writes),[]);
 }finally{await browser.close()}
});

function executiveSample(){
  const data=structuredClone(sample);
  data.ejecutivos=[
    {id:'exec-a',nombre:'Ejecutiva Uno',activo:true},
    {id:'exec-b',nombre:'Ejecutivo Dos',activo:true}
  ];
  data.origenes=[
    {codigo:'A',nombre:'Tienda A',tipo:'aliado',activo:true},
    {codigo:'B',nombre:'Tienda B',tipo:'aliado',ejecutivo_id:'exec-b',activo:true}
  ];
  data.aliados=[{id:'client-a',nombre_comercial:'Cliente ficticio A',ejecutivo_id:'exec-a'}];
  data.aliados_sedes=[{id:'site-a',origen_codigo:'A',aliado_id:'client-a',nombre:'Tienda A'}];
  data.payment_orders[0].platform_snapshot='krediya';
  for(const op of data.liquidation_operations){
    op.plataforma='krediya';
    op.external_id='credit-'+op.origen_codigo;
  }
  const credit={plataforma:'krediya',establecimiento:'Tienda A',tipo_establecimiento:'aliado',
    fecha_credito:'2026-11-29',estado:'activo',pagado_antes_inicio:true};
  data.creditos_historicos_plataforma=[
    {...credit,id:'hist-1',codigo_credito:'credit-A',pago_neto_historico:100.25},
    {...credit,id:'hist-2',codigo_credito:'credit-extra',pago_neto_historico:19.5}
  ];
  return data;
}

for(const [name,engine] of [['Chrome',chromium],['WebKit',webkit]]){
  test(name+': Excel por ejecutivo atribuye una orden compartida y suma solo el histórico sin orden',{skip:!excel},async()=>{
    const browser=await engine.launch(name==='Chrome'?{channel:'chrome',headless:true}:{headless:true});
    try{
      const page=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true});
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await setup(page,true,executiveSample());
      await page.waitForSelector('#app.show');
      await page.selectOption('#kind','executive');
      await page.selectOption('#executive','exec-a');
      await page.fill('#from','2026-12-01');
      await page.fill('#to','2026-12-10');
      assert.deepEqual(await page.evaluate(()=>[...new Set(window.__reads)]),['perfiles','ejecutivos']);
      const download=page.locator('[data-export="executive"]');
      async function consult(){
        await page.click('#load');
        await page.locator('#results').waitFor();
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        const [file]=await Promise.all([page.waitForEvent('download'),download.click()]);
        const ExcelJS=require(excel),wb=new ExcelJS.Workbook();
        await wb.xlsx.load(await readFile(await file.path()));
        assert.deepEqual(wb.worksheets.map(ws=>ws.name),['Por tienda','Por cliente','Detalle','Histórico declarado']);
        return wb;
      }
      const first=await consult();
      assert.match(await page.locator('#preview').textContent(),/Tienda A/);
      assert.doesNotMatch(await page.locator('#preview').textContent(),/Tienda B/);
      assert.equal(first.getWorksheet('Por tienda').getCell('A7').result,119.75);
      assert.equal(first.getWorksheet('Por cliente').getCell('A11').value,'Cliente ficticio A');
      assert.equal(first.getWorksheet('Por cliente').getCell('C11').value,119.75);
      assert.equal(first.getWorksheet('Detalle').getCell('A7').result,100.25);
      const history=first.getWorksheet('Histórico declarado');
      assert.equal(history.getCell('A7').result,19.5);
      assert.equal(history.getCell('A11').value,'2026-12-03');
      assert.equal(history.rowCount,11);
      await page.selectOption('#executive','exec-b');
      assert.equal(await page.locator('#results').isHidden(),true);
      assert.equal(await download.isDisabled(),true);
      const second=await consult();
      assert.equal(second.getWorksheet('Por tienda').getCell('A7').result,300);
      assert.equal(second.getWorksheet('Por tienda').getCell('B11').value,'Tienda B');
      assert.equal(second.getWorksheet('Histórico declarado').getCell('A7').value,0);
      assert.doesNotMatch(await page.locator('#preview').textContent(),/Tienda A/);
      assert.deepEqual(await page.evaluate(()=>window.__writes),[]);
      assert.deepEqual(errors,[]);
    }finally{await browser.close()}
  });
}
