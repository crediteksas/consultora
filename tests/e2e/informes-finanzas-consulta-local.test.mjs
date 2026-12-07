import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {extname, resolve} from 'node:path';
import {chromium} from '@playwright/test';

async function syntheticPage(browser, routeName, fixture={}) {
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route('**/*', async route=>{
    const url=new URL(route.request().url());
    if(url.hostname!=='kora.test')return route.abort();
    if(/sidebar\.js|supabase-js-|kora-access-control|kora-environment/.test(url.pathname)){
      return route.fulfill({contentType:'text/javascript',body:''});
    }
    const file=resolve('.'+url.pathname);
    try {
      const type={'.js':'text/javascript','.html':'text/html','.css':'text/css'}[extname(file)];
      return await route.fulfill({contentType:type||'application/octet-stream',body:await readFile(file)});
    }catch{return route.fulfill({status:404,body:''});}
  });
  await page.addInitScript(fixture=>{
    window.reads=[];
    const perfil={id:'ficticio',rol:'gerencia',nombre:'Ficticio',activo:true,...fixture.profile};
    function query(table){
      const filters=[], read={table,filters}; window.reads.push(read);
      const q=new Proxy({}, {get(_,key){
        if(key==='then')return (success,failure)=>{
          const allowed=(row,[op,column,value])=>op==='eq'?row[column]===value:op==='gte'?row[column]>=value:op==='lte'?row[column]<=value:true;
          const data=fixture.tables?.[table]?fixture.tables[table].filter(row=>filters.every(filter=>allowed(row,filter))):table==='perfiles'?perfil:table==='financial_entries'&&filters.some(([op,col])=>op==='gte'&&col==='due_date')?
            [{id:'test',entry_type:'gasto',scope:'business_general',due_date:'2026-01-10',status:'pagado',amount:100,concept:'Compra de prueba',business_unit:'b2b'}]:[];
          const wait=window.slowTable===table?new Promise(resolve=>window.release=resolve):Promise.resolve();
          return wait.then(()=>success({data}),failure);
        };
        return (...args)=>{filters.push([key,...args]);return q;};
      }});
      return q;
    }
    const sb={from:query,rpc(name){
      window.reads.push({rpc:name});
      if(name==='gastos_inventario_no_monetarios')return query(name);
      if(name==='es_controlador_financiero')return (window.holdPermission?new Promise(resolve=>window.releasePermission=resolve):Promise.resolve()).then(()=>({data:fixture.finance!==false}));
      return Promise.resolve({data:[]});
    },auth:{getSession:async()=>({data:{session:{user:{id:perfil.id}}}})}};
    window.supabase={createClient:()=>sb};window.__KORA_ENV__={};window.creditekSidebar={sb,perfil};
  },fixture);
  await page.goto('https://kora.test/creditek/erp/'+routeName);
  return page;
}

test('PYG consulta solo el negocio elegido y descarta una respuesta que llega después de cambiar de informe',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await syntheticPage(browser,'pyg.html');
    await page.locator('#app').waitFor();
    assert.deepEqual(await page.evaluate(()=>reads.filter(read=>read.table).map(read=>read.table)),['perfiles']);
    await page.locator('#pygKind').selectOption('aliados');
    await page.locator('#from').fill('2026-01-01');
    await page.locator('#to').fill('2026-01-31');
    assert.equal(await page.locator('#pygResult').isVisible(),false);
    await page.evaluate(()=>window.slowTable='liquidation_operations');
    await page.locator('#load').click();await page.waitForFunction(()=>!!window.release);
    await page.locator('#pygKind').selectOption('retail');
    await page.evaluate(()=>{window.slowTable=null;window.release();});
    await page.waitForFunction(()=>!document.querySelector('#load').disabled);
    assert.equal(await page.locator('#pygResult').isVisible(),false);
    assert.equal(await page.locator('#exportAllies').isDisabled(),true);
    assert.equal(await page.evaluate(()=>reads.some(read=>read.table==='ventas')),false);
    await page.evaluate(()=>reads.length=0);
    await page.locator('#load').click();await page.locator('#storesPanel').waitFor();
    assert.match(await page.locator('#stores').textContent(),/Gastos generales Retail/);
    assert.equal(await page.evaluate(()=>reads.some(read=>read.table==='liquidation_operations')),false);
    assert.equal(await page.locator('#alliesPanel').isVisible(),false);
  }finally{await browser.close();}
});

test('Finanzas abre las tareas operativas y consulta el histórico por fecha solo tras Consultar',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await syntheticPage(browser,'finanzas-programadas.html');
    await page.locator('#pendingContent .empty').waitFor();
    const queries=()=>page.evaluate(()=>reads.filter(read=>read.table==='financial_entries'));
    assert.ok((await queries()).every(read=>read.filters.some(([op,col,val])=>op==='eq'&&col==='status'&&val==='pendiente_aprobacion')));
    await page.locator('#movementReport summary').click();
    await page.locator('#from').fill('2026-01-01');await page.locator('#to').fill('2026-01-31');
    assert.equal(await page.locator('#exportCsv').isDisabled(),true);
    await page.addScriptTag({url:'https://kora.test/creditek/erp/kora-report-export.js'});
    await page.evaluate(()=>{
      const profile=window.creditekSidebar.perfil;
      try { window.KoraReportExport.snapshot(profile); } catch(error) {
        if(/Consulta los datos/.test(error.message))return;
        throw error;
      }
      throw Error('La exportación global incluyó filas operativas en un informe pendiente.');
    });
    await page.locator('#consultMovements').click();
    await page.getByText('Compra de prueba',{exact:true}).waitFor();
    const range=(await queries()).at(-1).filters;
    assert.ok(range.some(([op,col,val])=>op==='gte'&&col==='due_date'&&val==='2026-01-01'));
    assert.ok(range.some(([op,col,val])=>op==='lte'&&col==='due_date'&&val==='2026-01-31'));
    assert.equal(await page.locator('#exportCsv').isEnabled(),true);
    const count=(await queries()).length;
    await page.locator('#query').fill('otra');
    assert.equal(await page.locator('#historyContent').textContent(),'');
    assert.equal(await page.locator('#exportCsv').isDisabled(),true);
    assert.equal((await queries()).length,count);
  }finally{await browser.close();}
});

test('Plataformas y Bonificaciones no consultan al entrar ni al cambiar de período', async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    for(const [url,prefix] of [['aliados-plataformas.html','platform'],['aliados-bonificaciones.html','bonus']]) {
      const page=await syntheticPage(browser,url);
      await page.locator('#consultAliados').waitFor();
      assert.deepEqual(await page.evaluate(()=>reads),[]);
      await page.locator('#'+prefix+'From').fill('2026-01-01');await page.locator('#'+prefix+'To').fill('2026-01-31');
      assert.deepEqual(await page.evaluate(()=>reads),[]);
      await page.locator('#consultAliados').click();
      await page.waitForFunction(()=>document.querySelector('#metrics').children.length>0);
      const count=await page.evaluate(()=>reads.length);
      await page.locator('#'+prefix+'CurrentMonth').click();
      assert.equal(await page.locator('#metrics').textContent(),'');
      assert.equal(await page.evaluate(()=>reads.length),count);
      await page.close();
    }
  }finally{await browser.close();}
});

test('Finanzas filtra las tareas y obligaciones al elegir negocio o tienda; el histórico usa el mismo vencimiento y ámbito',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    for(const [view,scope,selector,values] of [['general','business_general','business',['b2b','aliados']],['retail','retail_store','store',['QA-A','QA-B']]]){
      const common=(i)=>({scope,business_unit:view==='general'?values[i]:'retail',store_code:view==='retail'?values[i]:null});
      const pending=values.map((v,i)=>({...common(i),id:'p'+i,concept:'Pendiente '+v,due_date:'2026-01-31',status:'pendiente_aprobacion'}));
      const paid=[
        {...common(0),id:'vence',concept:'Vence enero',entry_type:'gasto',due_date:'2026-01-01',paid_at:'2026-02-02',amount:80,status:'pagado'},
        {...common(0),id:'pago',concept:'Pagado en enero',entry_type:'gasto',due_date:'2026-02-01',paid_at:'2026-01-31',amount:90,status:'pagado'},
        {...common(0),scope:'otro',id:'otro',concept:'Otro ámbito',due_date:'2026-01-15',amount:18,status:'pagado'}
      ];
      const page=await syntheticPage(browser,'finanzas-programadas.html?vista='+view,{tables:{
        financial_entries:[...pending,...paid],
        financial_recurring_templates:values.map((v,i)=>({...common(i),id:'t'+i,concept:'Obligación '+v,active:true})),
        origenes:values.map(v=>({codigo:v,nombre:v,tipo:'propia',activo:true}))
      }});
      const tasks=page.locator('#pendingContent'),templates=page.locator('#templatesContent'),history=page.locator('#historyContent');
      await tasks.getByText(pending[1].concept,{exact:true}).waitFor();
      const ledgerReads=()=>page.evaluate(()=>reads.filter(read=>read.table==='financial_entries').length);
      assert.equal(await ledgerReads(),1);
      await page.locator('#'+selector).selectOption(values[0]);
      assert.match(await tasks.innerText(),new RegExp('Pendiente '+values[0]));
      assert.doesNotMatch(await tasks.innerText(),new RegExp(values[1]));
      assert.match(await templates.innerText(),new RegExp('Obligación '+values[0]));
      assert.doesNotMatch(await templates.innerText(),new RegExp(values[1]));
      assert.equal(await ledgerReads(),1);
      await page.locator('#movementReport summary').click();
      await page.locator('#from').fill('2026-01-01');await page.locator('#to').fill('2026-01-31');
      await page.locator('#consultMovements').click();
      await history.getByText('Vence enero',{exact:true}).waitFor();
      assert.doesNotMatch(await history.innerText(),/Pagado en enero|Otro ámbito/);
      const reads=await page.evaluate(()=>window.reads.filter(read=>read.table==='financial_entries'));
      assert.ok(reads.at(-1).filters.some(([op,col,val])=>op==='eq'&&col==='scope'&&val===scope));
      assert.equal(await ledgerReads(),2);
      await page.locator('#'+selector).selectOption(values[1]);
      assert.equal(await history.textContent(),'');
      assert.equal(await page.locator('#exportCsv').isDisabled(),true);
      assert.equal(await ledgerReads(),2);
      assert.doesNotMatch(await tasks.innerText(),new RegExp(values[0]));
      await page.close();
    }
  }finally{await browser.close();}
});

test('Ejecutivos espera Consultar, descarta costos tardíos y conserva el filtro elegido al reconsultar',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await syntheticPage(browser,'aliados-ejecutivos.html',{tables:{ejecutivos:[{id:'ej-ficticio',nombre:'Ejecutivo ficticio',activo:true}]}});
    const consult=page.locator('#consultAliados'), result=page.locator('#executiveProfit');
    await consult.waitFor();
    assert.deepEqual(await page.evaluate(()=>reads),[]);
    await page.locator('#executiveFrom').fill('2026-10-01');await page.locator('#executiveTo').fill('2026-10-31');
    assert.deepEqual(await page.evaluate(()=>reads),[]);
    await page.evaluate(()=>window.holdPermission=true);
    await consult.click();
    await page.waitForFunction(()=>typeof window.releasePermission==='function');
    await page.locator('#executiveTo').fill('2026-10-30');
    await page.evaluate(()=>{window.holdPermission=false;window.releasePermission();});
    await page.evaluate(()=>new Promise(r=>setTimeout(r,0)));
    assert.equal(await result.count(),0);
    assert.equal(await page.evaluate(()=>reads.some(r=>r.table==='financial_entries')),false);

    await page.evaluate(()=>window.slowTable='financial_entries');
    await consult.click();await page.waitForFunction(()=>typeof window.release==='function');
    await page.locator('#executiveTo').fill('2026-10-29');
    await page.evaluate(()=>{window.slowTable=null;window.release();});
    await page.evaluate(()=>new Promise(r=>setTimeout(r,0)));
    assert.equal(await result.count(),0);
    await consult.click();await result.getByRole('heading',{name:'Rentabilidad por ejecutivo'}).waitFor();
    const count=await page.evaluate(()=>reads.length);
    await page.locator('#profitExecutive').selectOption('ej-ficticio');
    assert.equal(await result.count(),0);
    assert.equal(await page.locator('[data-profit-export]').count(),0);
    assert.equal(await page.evaluate(()=>reads.length),count);
    await consult.click();await result.getByRole('heading',{name:'Rentabilidad por ejecutivo'}).waitFor();
    assert.equal(await page.locator('#profitExecutive').inputValue(),'ej-ficticio');
  }finally{await browser.close();}
});

test('todos los selectores de Aliados invalidan el resultado sin lecturas, y las notas respetan la autorización financiera',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const tables={
      ejecutivos:[{id:'qa-ej',nombre:'Ejecutiva ficticia',activo:true}],
      origenes:[{codigo:'QA-T',nombre:'Tienda de prueba',tipo:'aliado',ciudad:'Ciudad ficticia'}],
      liquidations:[{id:'qa-l',plataforma:'krediya'}],
      liquidation_operations:[{id:'op-qa',external_id:'op-qa',operation_at:'2026-10-12T17:00:00Z',ejecutivo_id:'qa-ej',origen_codigo:'QA-T',tipo_establecimiento:'aliado',plataforma:'krediya',liquidation_id:'qa-l',monto_base:2000,bonos_aplicados:30,utilidad_creditek:120,policy_snapshot:{krediya_v2:{gasto_financiero:10,provision:2}}}],
      aliados_gastos_operativos:[{id:'gasto',estado:'aprobado',general:true,valor:300,aprobado_at:'2026-10-07T17:00:00Z'}]
    };
    const fixtures=[
      ['aliados-reportes.html','dashboard',[['Business','aliado'],['Platform','krediya'],['Executive','qa-ej'],['Establishment','QA-T'],['City','Ciudad ficticia']]],
      ['aliados-bonificaciones.html','bonus',[['Platform','krediya'],['Executive','qa-ej'],['State','aprobado']]],
      ['aliados-plataformas.html','platform',[['Business','aliado']]]
    ];
    for(const [route,prefix,filters] of fixtures){
      const page=await syntheticPage(browser,route,{tables});
      const consult=page.locator('#consultAliados'),metrics=page.locator('#metrics');
      await consult.waitFor();
      assert.deepEqual(await page.evaluate(()=>reads),[]);
      if(prefix==='dashboard'){
        await page.locator('#dashboardFrom-display').fill('01/10/2026');await page.locator('#dashboardTo-display').fill('31/10/2026');
        await page.locator('#dashboardTo-display').press('Enter');
      }else{
        await page.locator('#'+prefix+'From').fill('2026-10-01');await page.locator('#'+prefix+'To').fill('2026-10-31');
      }
      for(const [suffix,value] of filters){
        await consult.click();await metrics.locator(':scope > *').first().waitFor();
        const readCount=await page.evaluate(()=>reads.length);
        await page.locator('#'+prefix+suffix).selectOption(value);
        assert.equal(await metrics.textContent(),'');
        assert.equal(await page.locator('#content').textContent(),'');
        assert.equal(await page.evaluate(()=>reads.length),readCount);
      }
      if(prefix==='dashboard'){
        await consult.click();await metrics.locator(':scope > *').first().waitFor();
        assert.match(await page.locator('#content').textContent(),/300 de gastos generales de Aliados no se distribuyen/);
        assert.doesNotMatch(await page.locator('#content').textContent(),/Los gastos generales requieren permiso financiero/);
      }
      await page.close();
    }
    const restricted=await syntheticPage(browser,'aliados-dashboard.html',{tables,finance:false,profile:{rol:'auditoria',es_operador_aliados:true}});
    await restricted.locator('#dashboardFrom-display').fill('01/10/2026');await restricted.locator('#dashboardTo-display').fill('31/10/2026');await restricted.locator('#dashboardTo-display').press('Enter');
    await restricted.locator('#dashboardBusiness').selectOption('aliado');
    await restricted.locator('#consultAliados').click();await restricted.locator('#metrics > *').first().waitFor();
    const notes=await restricted.locator('#content [data-kora-report-note]').allTextContents();
    assert.ok(notes.some(note=>note.includes('Los gastos generales requieren permiso financiero')));
    assert.ok(notes.some(note=>note.includes('Utilidad de liquidaciones: antes de gastos operativos')));
    assert.ok(notes.some(note=>note.includes('El resultado por establecimiento es anterior a gastos operativos')));
    assert.ok(!notes.some(note=>note.includes('de gastos generales de Aliados no se distribuyen')));
    assert.equal(await restricted.evaluate(()=>reads.some(x=>x.table==='financial_entries')),false);
  }finally{await browser.close();}
});
