import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium,webkit} from '@playwright/test';

// Requires local Google Chrome and Playwright WebKit. Local UI only. No credentials, external traffic, mutation methods or payment RPCs.
for(const engine of [chromium,webkit]) test('Liquidaciones · tareas e historial sin escrituras · '+engine.name(),async()=>{
  const browser=await engine.launch(engine===chromium?{channel:'chrome',headless:true}:{headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:1080}});
    const errors=[];
    page.setDefaultTimeout(7000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.hostname!=='kora.test')return route.abort();
      if(/sidebar\.js|kora-access-control\.js|kora-environment/.test(u.pathname))return route.fulfill({contentType:'text/javascript',body:''});
      const path=resolve('.'+u.pathname);
      if(!path.startsWith(process.cwd()+'/'))return route.abort();
      try{await route.fulfill({contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css'})[extname(path)]||'application/octet-stream',body:await readFile(path)});}
      catch{return route.abort();}
    });
    await page.addInitScript(()=>{
      window.rpcLog=[];window.auditFilters=[];
      const dates={fecha_corte:'2026-10-12',imported_at:'2026-10-13T15:00:00Z'};
      const op=k=>({id:k,reconocida:true,tipo_establecimiento:'aliado',origen_codigo:'T',establishment_name:'Tienda ejemplo',ejecutivo_id:'e'});
      const lot=(id,estado,ops=1)=>({...dates,id,estado,plataforma:'krediya',liquidation_operations:Array.from({length:ops},(_,i)=>op(id+i))});
      const addi=(n,estado)=>({id:'a'+n,venta_id:'v'+n,fecha_venta:'2026-10-12',consecutivo:n,estado,tienda_codigo:'T',credito_bruto:100000,pago_tienda:76000,utilidad_creditek:10000,porcentaje_politica:0.76});
      const ec=(n,ok)=>({venta_id:'e'+n,fecha:'2026-09-01',consecutivo:n,tienda:'Local demo',confirmado_at:ok?'2026-09-03T15:00:00Z':null,desembolso:120000,pagamos:100000,utilidad:20000,referencia:'DEMO'});
      const sb={auth:{getSession:async()=>({data:{session:{user:{id:'demo'}}}})},
        from(table){
          let single=false;const filters={};
          const q={contains(){return q},select(){return q},eq(k,v){filters[k]=v;return q},gte(){return q},lt(){return q},order(){return q},range(){return q},in(k,v){filters[k]=v;return q},maybeSingle(){single=true;return q},
            then(ok,fail){
              if(table==='audit_log'&&filters.accion==='separar_comercio_pendiente')window.auditFilters.push(filters);
              const data=table==='aliados_operadores'?[{capacidad:'aprobador'}]
                :table==='origenes'?[{codigo:'T',nombre:'Tienda ejemplo'}]
                :table==='liquidations'?[
                  {...lot('base',window.approved?'aprobada':window.ready?'revisada':'importada',9),
                    operaciones_aliados:9,total_pago_aliados:450000,total_bonos:4500,total_pagar:454500},
                  {...lot('separado',window.splitApproved?'aprobada':window.ready?'revisada':'con_novedades'),
                    imported_at:'2026-10-14T11:00:00Z',idempotency_key:'separado0',operaciones_aliados:1,total_pago_aliados:50000,total_bonos:500,total_pagar:50500,
                    approved_at:window.splitApproved?'2026-10-13T16:30:00Z':null},
                  {...lot('ya','revisada'),approved_at:'2026-10-13T16:00:00Z',operaciones_aliados:1}
                ]
                :table==='audit_log'?[
                  {registro_id:'base',destino:'separado',operacion:window.badLink?'otra':'separado0'},
                  ...(window.missingSibling?[{registro_id:'base',destino:'ausente',operacion:'ausente0'}]:[])
                ].filter(link=>filters.tabla==='liquidations'&&filters.accion==='separar_comercio_pendiente'&&
                  (filters.registro_id?.includes(link.registro_id)||filters['detalle->>destino']?.includes(link.destino)))
                :table==='liquidation_incidents'?[{liquidation_id:'separado',tipo:'comercio_no_reconocido',estado:window.openIssue?'abierta':'resuelta',bloquea_aprobacion:true}]:[];
              return Promise.resolve((table==='liquidation_incidents'&&window.failIssues)||(table==='audit_log'&&(window.failLink||(window.failParent&&filters.registro_id)))?{error:{message:'simulado'}}:{data:single?data[0]:data}).then(ok,fail);
            }};
          return q;
        },
        async rpc(name,params){
          window.rpcLog.push(name);
          if(name==='tiene_capacidad_aliados'||name==='es_controlador_financiero')return {data:true};
          if(name==='ecredit_listar')return window.failEC?{error:{message:'simulado'}}:{data:[ec(9001,window.confirmed),ec(9002,true)]};
          if(name==='addi_liquidaciones_listar')return {data:[{...addi(7001,'pendiente_revision'),base_fuente:'credito_kora_sin_reporte_addi'},{...addi(7002,'pendiente_revision'),diferencia_base:2000},{...addi(7003,'revisada'),aprobada_at:window.approved?'2026-10-17T16:00:00Z':null},{...addi(7004,'aprobada'),aprobada_at:'2026-10-13T16:00:00Z'}]};
          if(name==='aliados_contextos_precios_krediya'){
            const id=params.p_liquidation_id;
            return {data:lot(id,'',id==='base'?9:1).liquidation_operations.map(o=>({operation_id:o.id,automatica:{disponible:true,giro:50000,bonos:500,utilidad_neta:3000}}))};
          }
          throw Error('RPC inesperada '+name);
        }};
      window.creditekSidebar={sb,perfil:{rol:'gerencia'}};
    });
    const el=s=>page.locator(s);
    const waitText=(s,t)=>el(s).filter({hasText:t}).first().waitFor();
    const buttons=()=>el('#batches button:not([data-group])').count();
    await page.goto('https://kora.test/creditek/erp/aliados-liquidaciones.html');
    await page.evaluate(()=>document.getElementById('app').classList.remove('hidden'));
    await waitText('#showPending','Pendientes (3)');
    assert.equal(await el('#ecreditLiquidaciones').isVisible(),false);
    await page.evaluate(()=>{
      const original=window.CreditekLiquidacionesResumen.deSemana;
      window.CreditekLiquidacionesResumen.deSemana=(b,p)=>b.ecredit||original(b,p);
    });
    await el('#showWeek').click();
    await el('[data-open-ecredit="e9002"]').waitFor();
    assert.equal(await el('[data-open-ecredit="e9001"]').count(),0);
    await el('#showPending').click();
    assert.equal(await el('#batches [data-group]').count(),2);
    assert.equal(await el('#batches tr').count(),3);
    for(const name of ['Krediya','Addi'])await el('#batches [data-group]').filter({hasText:name}).click();
    await waitText('#batches','Novedades resueltas');
    assert.equal(await buttons(),6);
    const rows=await el('#batches').innerText();
    for(const term of ['Confirmar desembolso','Revisar venta','Sin reporte Addi','Validar la diferencia','Aprobar en Gerencia','Liquidar lote'])assert(rows.includes(term),term);
    assert(!/9002|7004/.test(rows));
    assert.equal(await el('#batches [data-open="ya"]').count(),0);
    for(const width of [1440,1024,390]){
      await page.setViewportSize({width,height:1100});
      assert(await el('.pending-step').evaluateAll(items=>items.length===6&&items.every(e=>e.scrollWidth<=e.clientWidth+1)), 'Ancho '+width);
      if(width===390)assert((await el('#batches tr').first().boundingBox()).height<670);
      assert(await el('.cut-scope').evaluateAll(items=>items.length===2&&items.every(e=>e.scrollWidth<=e.clientWidth+1)));
      if(process.env.LIQ_PREVIEW_DIR && engine===chromium)await (width===390?el('#batches tr').filter({hasText:'Lote complementario'}):el('.batches-table')).screenshot({path:process.env.LIQ_PREVIEW_DIR+'/pendientes-'+width+'.png',animations:'disabled'});
    }
    const scopeFor=id=>el('[data-open="'+id+'"]').locator('xpath=ancestor::tr').locator('.cut-scope');
    assert.match(await scopeFor('base').innerText(),/Lote principal\s+9 de 10 ventas del corte/);
    assert.match(await scopeFor('separado').innerText(),/Lote complementario\s+1 de 10 ventas del corte/);
    const filters=await page.evaluate(()=>window.auditFilters);
    assert(filters.some(q=>q.tabla==='liquidations'&&q.accion==='separar_comercio_pendiente'&&q['detalle->>destino']?.includes('separado')));
    assert(filters.some(q=>q.tabla==='liquidations'&&q.accion==='separar_comercio_pendiente'&&q.registro_id?.includes('base')));
    await page.evaluate(()=>{window.ready=true;window.missingSibling=true});
    await el('#refreshBatches').click();
    await waitText('#batches','Revisión completada.');
    assert.match(await scopeFor('base').innerText(),/Lote principal\s+Total del corte por verificar/);
    assert.match(await scopeFor('separado').innerText(),/total del corte por verificar/);
    await page.evaluate(()=>{window.missingSibling=false;window.ready=false;window.failParent=true});
    await el('#refreshBatches').click();
    await waitText('#batches','Novedades resueltas');
    assert.match(await scopeFor('base').innerText(),/Total del corte por verificar/);
    assert(!/de 10 ventas/.test(await el('#batches').innerText()));
    await page.evaluate(()=>{window.failParent=false;window.ready=true});
    await el('#refreshBatches').click();
    await waitText('#batches','Revisión completada.');
    await el('#batches tr').filter({hasText:'Lote complementario'}).filter({hasText:'Aprobar en Gerencia'}).waitFor();
    for (const [id,description,amount,other] of [
      ['separado','Lote complementario · 1 de 10 ventas del corte','50.500','454.500'],
      ['base','Lote principal · 9 de 10 ventas del corte','454.500','50.500']
    ]) {
      await el('[data-open="'+id+'"]').click();
      assert.equal((await el('#batchScope strong, #batchScope span').allTextContents()).join(' · '),description);
      assert(await el('#batchScope').evaluate(e=>e.scrollWidth<=e.clientWidth+1&&e.querySelector('span').offsetTop>e.querySelector('strong').offsetTop));
      await waitText('#krediyaFlow','Lista para aprobación');
      if(process.env.LIQ_PREVIEW_DIR && engine===chromium)
        await el('.batch-workflow').screenshot({path:process.env.LIQ_PREVIEW_DIR+'/'+id+'.png',animations:'disabled'});
      const prompt=page.waitForEvent('dialog').then(async dialog=>{
        const message=dialog.message();
        await dialog.dismiss();
        return message;
      });
      await el('#approve').click();
      const message=await prompt;
      assert(message.split('\n').join(' · ').includes(description),message);
      assert(message.includes('solo a este lote'));
      const total=message.split('Total a girar:')[1].split('\n')[0];
      assert(total.includes(amount)&&!total.includes(other),total);
    }
    await page.evaluate(()=>{window.splitApproved=true});
    await el('#refreshBatches').click();
    await waitText('#showPending','Pendientes (3)');
    await el('[data-open="base"]').waitFor();
    assert.equal(await el('[data-open="separado"]').count(),0);
    assert.match(await scopeFor('base').innerText(),/9 de 10 ventas del corte/);
    await el('#showHistory').click();
    assert.match(await scopeFor('separado').innerText(),/1 de 10 ventas del corte/);
    assert.equal(await scopeFor('ya').count(),0);
    await el('[data-open="separado"]').click();
    await waitText('#batchScope','Lote complementario');
    await waitText('#workflowError','Liquidación aprobada');
    assert.equal(await el('#approve').isVisible(),false);
    await el('#showPending').click();
    await page.evaluate(()=>{window.ready=false;window.splitApproved=false;window.badLink=true});
    await el('#refreshBatches').click();
    await waitText('#batches','total del corte por verificar');
    assert.match(await scopeFor('base').innerText(),/Total del corte por verificar/);
    await page.evaluate(()=>{window.badLink=false;window.failLink=true});
    await el('#refreshBatches').click();
    await waitText('#batches','Novedades resueltas');
    assert(!/de 10 ventas/.test(await el('#batches').innerText()));
    await page.evaluate(()=>{window.failLink=false});
    await el('#refreshBatches').click();
    await waitText('#batches','1 de 10 ventas');
    await el('[data-open-ecredit="e9001"]').click();
    assert.equal(await el('#ecreditVentas details').count(),1);
    assert.equal(await el('#ecreditVentas form').count(),0);
    await el('#showHistory').click();
    assert.equal(await el('#ecreditLiquidaciones').isVisible(),false);
    await el('#filterSearch').fill('#9002');
    assert.equal(await buttons(),1);
    await el('[data-open-ecredit="e9002"]').click();
    await waitText('#ecreditVentas','DEMO');
    assert.equal(await el('#ecreditVentas form').count(),0);
    await el('#filterSearch').fill('');
    await el('#showPending').click();
    await page.evaluate(()=>{window.confirmed=true;window.openIssue=true;window.refreshOffset=window.rpcLog.length});
    await el('#refreshBatches').click();
    await waitText('#showPending','Pendientes (2)');
    await waitText('#batches','Vincular comercio');
    assert.equal(await el('[data-open-ecredit]').count(),0);
    assert.equal(await page.evaluate(()=>window.rpcLog.slice(window.refreshOffset).filter(n=>n==='ecredit_listar').length),1);
    await el('#showHistory').click();
    await el('[data-open-ecredit="e9001"]').waitFor();
    if(process.env.LIQ_PREVIEW_DIR && engine===chromium){
      await page.setViewportSize({width:1440,height:1100});
      await el('#filterPlatform').selectOption('ecredit');
      await waitText('#showHistory','Consultar historial (2)');
      await el('.batches-table').screenshot({path:process.env.LIQ_PREVIEW_DIR+'/historial.png'});
      await el('#filterPlatform').selectOption('');
    }
    await el('#showPending').click();
    await page.evaluate(()=>{window.approved=true});
    await el('#refreshBatches').click();
    await el('[data-open="base"]').waitFor({state:'detached'}); await waitText('#showPending','Pendientes (2)');
    assert.equal(await el('[data-open="base"]').count(),0);
    await el('#showHistory').click();
    await el('[data-open="base"]').waitFor();
    await el('#filterSearch').fill('#7003');
    assert.equal(await buttons(),1);
    await el('#batches button').click();
    assert.equal(await el('#addiFollowupRows [data-addi-action]:visible').count(),0);
    await el('#filterSearch').fill('');
    await el('#showPending').click();
    await page.evaluate(()=>{window.failIssues=true;window.failEC=true});
    await el('#refreshBatches').click();
    await waitText('#batches','Verificar novedades');
    await waitText('#ecreditEstado','No se pudieron consultar');
    assert(!/resueltas/i.test(await el('#batches').innerText()));
    assert.deepEqual(await page.evaluate(()=>window.rpcLog.filter(n=>!/^(tiene_capacidad_aliados|es_controlador_financiero|ecredit_listar|addi_liquidaciones_listar|aliados_contextos_precios_krediya)$/.test(n))),[]);
    assert.deepEqual(errors,[]);
  } finally {await browser.close()}
});
