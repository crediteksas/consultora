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
      window.completedPrices={};window.completionRequests=[];window.reviewRequests=[];window.approvalRequests=[];
      if(new URL(location.href).searchParams.has('lote')){
        window.sixChildren=true;window.fileReady=true;
        window.completedPrices={separado0:601000,extra20:510000};
      }
      const reports={separado0:750000,extra20:689900};
      const storeName=id=>window.sixChildren&&id==='extra10'?'Tienda del lote elegido':'Tienda ejemplo';
      const priceContext=(id)=>{
        const pending=Object.hasOwn(reports,id);
        const pvp=reports[id]??900000,pagamos=pending?window.completedPrices[id]??null:630000;
        const beforeProvision=pvp-pagamos-20000-5000;
        const provision=Math.round(beforeProvision*0.28);
        return {operation_id:id,referencia:'MODELO-'+id,tienda:storeName(id),imei:'IMEI-'+id,fecha:'2026-10-12',
          inicial:100000,pvp_guardado:pending?null:pvp,pvp_recibido:pvp,pvp_aplicado:pvp,pagamos_guardado:pending?null:pagamos,pagamos_aplicado:pagamos,bonos:20000,
          correccion_venta:pending&&pagamos?{ambito:'venta_v1',precio_venta:pvp,pagamos,motivo:'Prueba local',fecha:'2026-10-14'}:null,
          automatica:pagamos?{disponible:true,pvp,pagamos,giro:pagamos-100000,bonos:20000,gasto_financiero:5000,provision,utilidad_neta:beforeProvision-provision}:{disponible:false,motivo:'Falta PAGAMOS'}};
      };
      const dates={fecha_corte:'2026-10-12',imported_at:'2026-10-13T15:00:00Z'};
      const op=k=>({id:k,reconocida:true,tipo_establecimiento:'aliado',origen_codigo:window.sixChildren&&k==='extra10'?'T2':'T',establishment_name:storeName(k),ejecutivo_id:'e',referencia:'MODELO-'+k,imei:'IMEI-'+k,
        ...(window.sixChildren?{inicial:100000,monto_credito:(reports[k]??900000)-100000,cliente_nombre:'Cliente de prueba '+k,external_id:'DEMO-'+k,operation_at:'2026-10-12T15:00:00Z'}:{})});
      const lot=(id,estado,ops=1)=>({...dates,id,estado,plataforma:'krediya',liquidation_operations:Array.from({length:ops},(_,i)=>({...op(id+i),liquidation_id:id}))});
      const operations=id=>lot(id,'',id==='base'?(window.sixChildren?10:14):1).liquidation_operations;
      const hasOrder=id=>window.sixChildren&&(['extra0','extra1','extra3'].includes(id)||Boolean(window.completedPrices[id+'0'])||id==='base'&&(window.baseCalculated||window.fileReady));
      const isPaid=id=>window.paidSibling&&id==='extra1';
      const storedTotals=id=>{
        const ops=operations(id);
        const totals=hasOrder(id)?ops.map(o=>priceContext(o.id).automatica):[];
        const sum=key=>totals.reduce((amount,row)=>amount+row[key],0);
        return {operaciones_aliados:ops.length,operaciones_tiendas:0,total_operaciones:sum('pvp'),
          total_pago_aliados:sum('giro'),total_pago_tiendas:0,total_bonos:sum('bonos'),
          total_utilidad_creditek:sum('utilidad_neta'),total_utilidad_tiendas:0,total_pagar:sum('giro')+sum('bonos'),
          approved_at:isPaid(id)?'2026-10-15T12:00:00Z':null};
      };
      const ordersFor=id=>{
        const {total_pago_aliados,total_bonos}=storedTotals(id);
        return [total_pago_aliados,total_bonos].map((valor,i)=>({id:'order-'+id+'-'+i,liquidation_id:id,
          beneficiary_id:i?'executive':'store-'+id,valor,estado:isPaid(id)?'pagado':'pendiente',
          fecha_pagada:isPaid(id)?'2026-10-16T12:00:00Z':null}));
      };
      const detailRows=id=>operations(id).map(o=>{
        if(id==='payjoyDemo')return {...o,monto_credito:window.payjoyMonto??123456};
        if(!hasOrder(id))return o;
        const c=priceContext(o.id),a=c.automatica;
        return {...o,valor_comercial:a.pvp,pagamos:a.pagamos,pago_neto_beneficiario:a.giro,utilidad_creditek:a.utilidad_neta,
          liquidation_calculations:[{pvp_liquidado:a.pvp,pagamos:a.pagamos,pago_aliado:a.giro,total_bonos:a.bonos,utilidad_creditek:a.utilidad_neta,ejecutivo_id:o.ejecutivo_id,
            explanation:{valor_comercial:a.pvp},policy_snapshot:{...c,...a,motor:'krediya_v2'}}]};
      });
      const addi=(n,estado)=>({id:'a'+n,venta_id:'v'+n,fecha_venta:'2026-10-12',consecutivo:n,estado,tienda_codigo:'T',credito_bruto:100000,pago_tienda:76000,utilidad_creditek:10000,porcentaje_politica:0.76});
      const ec=(n,ok)=>({venta_id:'e'+n,fecha:'2026-09-01',consecutivo:n,tienda:'Local demo',confirmado_at:ok?'2026-09-03T15:00:00Z':null,desembolso:120000,pagamos:100000,utilidad:20000,referencia:'DEMO'});
      const sb={auth:{getSession:async()=>({data:{session:{user:{id:'demo'}}}})},
        from(table){
          let single=false;const filters={};
          const q={contains(){return q},select(){return q},eq(k,v){filters[k]=v;return q},gte(){return q},lt(){return q},order(){return q},range(){return q},in(k,v){filters[k]=v;return q},maybeSingle(){single=true;return q},
            then(ok,fail){
              if(table==='audit_log'&&filters.accion==='separar_comercio_pendiente')window.auditFilters.push(filters);
              const data=table==='aliados_operadores'?[{capacidad:'aprobador'}]
                :table==='origenes'?[{codigo:'T',nombre:'Tienda ejemplo'},...(window.sixChildren?[{codigo:'T2',nombre:storeName('extra10')}]:[])]
                :table==='liquidations'?[
                  {...lot('base',window.approved?'aprobada':window.ready?'revisada':window.baseCalculated?'calculada':'importada',window.sixChildren?10:14),
                    ...(window.sixChildren?storedTotals('base'):{operaciones_aliados:14,total_pago_aliados:450000,total_bonos:4500,total_pagar:454500})},
                  {...lot('separado',window.completedPrices.separado0?'calculada':window.splitApproved?'aprobada':window.saved?'importada':window.ready?'revisada':'con_novedades'),
                    imported_at:'2026-10-14T11:00:00Z',idempotency_key:'separado0',
                    ...(window.sixChildren?storedTotals('separado'):{operaciones_aliados:1,total_pago_aliados:50000,total_bonos:500,total_pagar:50500,
                      approved_at:window.splitApproved?'2026-10-13T16:30:00Z':null})},
                  ...(window.sixChildren?Array.from({length:4},(_,i)=>{
                    const id='extra'+i;
                    const state=i===2?(window.completedPrices.extra20?'calculada':'con_novedades'):isPaid(id)?'pagada':'revisada';
                    return {...lot(id,state),idempotency_key:id+'0',...storedTotals(id)};
                  }):[]),
                  ...(window.extraPayjoy?[{...lot('payjoyDemo','importada'),plataforma:'payjoy',operaciones_aliados:1}]:[]),
                  ...(window.extraPayjoy?[{...lot('aloDemo','importada'),plataforma:'alo',operaciones_aliados:1}]:[]),
                  {...lot('ya','revisada'),approved_at:'2026-10-13T16:00:00Z',operaciones_aliados:1}
                ].map(batch=>{
                  if(window.fileReady&&hasOrder(batch.id)&&!isPaid(batch.id))batch.estado=window.fileApproved?'aprobada':'revisada';
                  if(batch.estado==='aprobada')batch.approved_at='2026-10-17T14:00:00Z';
                  if(batch.approved_at){batch.approved_by='gerencia';batch.frozen_at=batch.approved_at;}
                  return batch;
                }).filter(batch=>!filters.id||[filters.id].flat().includes(batch.id))
                :table==='audit_log'?[
                  {registro_id:'base',destino:'separado',operacion:window.badLink?'otra':'separado0',action:'separar_comercio_pendiente'},
                  ...(window.missingSibling?[{registro_id:'base',destino:'ausente',operacion:'ausente0',action:'separar_comercio_pendiente'}]:[]),
                  ...(window.sixChildren?Array.from({length:4},(_,i)=>({registro_id:'base',destino:'extra'+i,operacion:'extra'+i+'0',action:i<2?'separar_comercio_pendiente':'krediya_separacion_automatica'})):[])
                ].filter(link=>filters.tabla==='liquidations'&&filters.accion===link.action&&
                  (filters.registro_id?.includes(link.registro_id)||filters['detalle->>destino']?.includes(link.destino)))
                :table==='payment_orders'&&window.sixChildren?[filters.liquidation_id].flat().filter(hasOrder).flatMap(ordersFor)
                :table==='liquidation_incidents'&&window.sixChildren?Object.keys(reports).map(id=>({liquidation_id:id.slice(0,-1),operation_id:id,tipo:'krediya_regla_precio_ausente',estado:window.completedPrices[id]?'resuelta':'abierta',bloquea_aprobacion:true})).filter(i=>[filters.liquidation_id].flat().includes(i.liquidation_id)&&(!filters.estado||filters.estado===i.estado))
                :table==='liquidation_incidents'?[{liquidation_id:'separado',operation_id:'separado0',tipo:'comercio_no_reconocido',estado:window.openIssue?'abierta':'resuelta',bloquea_aprobacion:true}]
                :table==='liquidation_operations'&&filters.liquidation_id?[filters.liquidation_id].flat().flatMap(detailRows):[];
              const result=(table==='liquidation_incidents'&&window.failIssues)||(table==='audit_log'&&(window.failLink||(window.failParent&&filters.registro_id)))||(table==='liquidations'&&(window.failOrdinaryRead||(window.failBatchReadAfterSave&&window.saved)))?{error:{message:'simulado'}}:{data:single?data[0]:data};
              if(table==='liquidations'&&window.deferLoad)return new Promise(resolve=>{window.finishRefresh=()=>resolve(result)}).then(ok,fail);
              if(table==='payment_orders'&&window.holdOrder===filters.liquidation_id)return new Promise(resolve=>{window.finishOrder=()=>resolve(result)}).then(ok,fail);
              return Promise.resolve(result).then(ok,fail);
            }};
          return q;
        },
        async rpc(name,params){
          window.rpcLog.push(name);
          if(name==='cobra_cobertura_mensual'){
            const months=[...new Set(['2026-10-01',window.CreditekLiquidacionesResumen.periodos().mesDesde])];
            return {data:{version:1,invalid_dates:0,items:[],months:[
              {month:'2024-01-01',provision_pesos:456789},
              ...months.map(month=>({month,operations:62,missing:0,reversals:0,duplicates:0,provision_pesos:1234567,installments_pesos:40000}))
            ]}};
          }
          if(window.sixChildren&&name==='aliados_cambiar_estado'&&params.p_estado==='aprobada'){
            window.approvalRequests.push(params);
            if(!window.fileReady||window.fileApproved||params.p_id!=='base'||!params.p_comentario?.startsWith('krediya_archivo_v1:'))
              throw Error('Aprobación parcial, prematura o repetida');
            window.fileApproved=true;
            return {data:{id:'base',estado:'aprobada',approved_at:'2026-10-17T14:00:00Z',frozen_at:'2026-10-17T14:00:00Z'}};
          }
          if(window.sixChildren&&name==='aliados_cambiar_estado'){
            window.reviewRequests.push(params);
            if(params.p_estado!=='revisada'||params.p_id!=='base'||!params.p_comentario?.startsWith('krediya_archivo_v1:')||
              !window.completedPrices.extra20||!window.completedPrices.separado0||!window.baseCalculated||window.fileReady)
              throw Error('Revisión inesperada o repetida');
            window.fileReady=true;
            return {data:{id:params.p_id,estado:params.p_estado}};
          }
          if(window.sixChildren && name==='aliados_contexto_precio_krediya')return {data:priceContext(params.p_operation_id)};
          if(window.sixChildren && name==='krediya_completar_pagamos'){
            window.completionRequests.push(params);
            const {p_operation_id:operation_id,p_liquidation_id:liquidation_id,p_pvp:pvp,p_pagamos:pagamos}=params;
            if(operation_id!==liquidation_id+'0'||pvp!==reports[operation_id]||window.completedPrices[operation_id])throw Error('Venta o lote incorrecto');
            window.completedPrices[operation_id]=pagamos;
            if(window.dropCompletionReply===operation_id)throw Error('Se perdió la respuesta después de guardar');
            return {data:{operation_id,liquidation_id,pvp,pagamos,estado:'calculada'}};
          }
          if(name==='tiene_capacidad_aliados'||name==='es_controlador_financiero')return {data:true};
          if(name==='ecredit_listar')return window.failEC?{error:{message:'simulado'}}:{data:[ec(9001,window.confirmed),ec(9002,true),...(window.otherCredit?[ec(9003,false)]:[])]};
          if(name==='addi_liquidaciones_listar')return {data:[{...addi(7001,'pendiente_revision'),base_fuente:'credito_kora_sin_reporte_addi'},{...addi(7002,'pendiente_revision'),diferencia_base:2000},{...addi(7003,'revisada'),aprobada_at:window.approved?'2026-10-17T16:00:00Z':null},{...addi(7004,'aprobada'),aprobada_at:'2026-10-13T16:00:00Z'}]};
          if(name==='aliados_contexto_precio_krediya' && window.testSave){if(window.failContextAfterSave&&window.saved)return {error:{message:'simulado'}};if(window.failBRefreshAfterContext)window.failOrdinaryRead=true;return {data:{operation_id:params.p_operation_id,referencia:'MODELO-separado0',tienda:'Tienda ejemplo',imei:'IMEI-separado0',fecha:'2026-10-12',inicial:100000,pvp_guardado:750000,pvp_recibido:750000,pvp_aplicado:750000,pagamos_guardado:580000,pagamos_aplicado:window.saved?(window.savedValues?.pagamos??600000):580000,bonos:20000,correccion_venta:window.saved?{ambito:'venta_v1',precio_venta:750000,pagamos:window.savedValues?.pagamos??600000,motivo:'Nota ficticia'}:null}};}
          if(name==='aliados_resolver_precio_krediya' && window.testSave){window.saved=true;window.savedValues={pvp:params.p_precio_venta,pagamos:params.p_pagamos};window.saveCalls=(window.saveCalls||0)+1;return {data:{}};}
          if(name==='aliados_contextos_precios_krediya'){
            const id=params.p_liquidation_id;
            if(window.sixChildren)return {data:operations(id).map(o=>priceContext(o.id))};
            return {data:operations(id).map(o=>{
              if(o.id!=='separado0')return {operation_id:o.id,pvp_guardado:60000,pvp_aplicado:60000,pagamos_aplicado:50000,pagamos_guardado:50000,
                automatica:{disponible:true,pvp:60000,pagamos:50000,giro:50000,bonos:500,utilidad_neta:3000}};
              const pagamos=window.saved?(window.savedValues?.pagamos??600000):580000;
              return {operation_id:o.id,pvp_guardado:750000,pvp_aplicado:750000,pagamos_aplicado:pagamos,pagamos_guardado:580000,
                correccion_venta:window.saved?{ambito:'venta_v1',precio_venta:750000,pagamos,motivo:'Corrección individual de PVP y PAGAMOS',fecha:'2026-10-14'}:null,
                automatica:{disponible:true,pvp:750000,pagamos,giro:pagamos-100000,bonos:20000,utilidad_neta:80000}};
            })};
          }
          throw Error('RPC inesperada '+name);
        }};
      window.creditekSidebar={sb,perfil:{rol:'gerencia'}};
    });
    const el=s=>page.locator(s);
    const waitText=(s,t)=>el(s).filter({hasText:t}).first().waitFor();
    const buttons=()=>el('#batches button').count();
    const checkSaleRows=async(selector,count)=>{
      const rows=el('#batches tr').filter({has:el(selector)});
      assert.equal(await rows.count(),count);
      assert(await rows.evaluateAll((items,selector)=>items.every(row=>
        row.cells.length===10&&row.cells[9].querySelector(selector)?.innerText.trim()==='Ver detalle'
      ),selector));
      assert.equal(await el('#batches [data-group]').count(),0);
    };
    const fileCards=el('#groupDetailRows tr .krediya-operation');
    const fileActions=el('#groupDetailRows button[data-file-batch][data-file-operation]');
    const enabledCommands=el('#fileActions [data-file-action]:enabled:visible');
    const fileApproval=el('#fileActions [data-file-action="approve"]');
    const noIndividualApproval=async()=>{
      assert.equal(await el('#approve').isVisible(),false);
      assert.equal(await el('#approve').isDisabled(),true);
      await el('#approve').evaluate(b=>b.onclick?.());
      assert.equal(await page.evaluate(()=>window.approvalRequests.length),0);
    };
    const checkCommands=async expected=>{
      const actual=await enabledCommands.evaluateAll(buttons=>buttons.map(b=>b.dataset.fileAction+'-'+b.dataset.fileId).sort());
      assert.deepEqual(actual,[...expected].sort(),'Solo se habilita la acción vigente del archivo completo');
      const all=await el('#fileActions [data-file-action]').evaluateAll(nodes=>nodes.map(n=>[n.dataset.fileAction,n.dataset.fileId]));
      assert.equal(new Set(all.map(([action])=>action)).size,all.length,'Máximo un botón por etapa');
      assert(all.every(([,id])=>id==='base'),'Las acciones solo corresponden a la raíz del archivo');
    };
    const checkFileTransition=async(requests,state)=>{
      assert.equal(requests.length,1,'Solo una solicitud por transición');
      const [{p_id,p_estado,p_comentario}]=requests;
      assert.deepEqual([p_id,p_estado],['base',state]);
      const prefix='krediya_archivo_v1:';
      assert(p_comentario.startsWith(prefix));
      const parts=JSON.parse(p_comentario.slice(prefix.length));
      assert.deepEqual(parts.map(row=>row.id).sort(),['base','extra0','extra1','extra2','extra3','separado']);
      const reviewed=state==='aprobada';
      const amounts={
        base:[10,5300000,200000,1764000],separado:[1,501000,20000,89280],
        extra0:[1,530000,20000,176400],extra1:[1,530000,20000,176400],
        extra2:[1,410000,20000,111528],extra3:[1,530000,20000,176400]
      };
      for(const row of parts){
        const [count,stores,bonuses,utility]=amounts[row.id];
        const next=row.id==='extra1'?'pagada':reviewed||['extra0','extra3'].includes(row.id)?'revisada':'calculada';
        assert.equal(row.estado,next);
        assert.deepEqual([...row.operaciones].sort(),Array.from({length:count},(_,i)=>row.id+i).sort());
        assert.deepEqual([row.total_pago_aliados,row.total_pago_tiendas,row.total_bonos,row.total_utilidad_creditek,row.total_pagar],
          [stores,0,bonuses,utility,stores+bonuses]);
      }
    };
    const checkFileSummary=async(utility,total,paid,provision,partial)=>{
      await waitText('#fileMetrics',/Resumen general/i);
      await waitText('#fileMetrics .metric',/1\.234\.567/);
      const summary=await el('#fileMetrics').innerText();
      if(partial)assert.match(summary,/parcial/i);
      else assert.doesNotMatch(summary,/parcial|por verificar/i);
      for(const [label,amount] of [[/Utilidad estimada/i,utility],[/Total a pagar estimado/i,total],[/Pagado en Tesorería/i,paid],
        [/Provisión del lote/i,provision],[/Provisión acumulada del mes/i,1234567]]){
        const value=el('#fileMetrics .metric').filter({hasText:label}).locator('strong');
        await value.waitFor();
        assert.equal((await value.innerText()).replace(/[^0-9-]/g,''),String(amount),summary);
      }
    };
    const actionFor=id=>el('#groupDetailRows button[data-file-batch][data-file-operation="'+id+'"]');
    const cardFor=id=>actionFor(id).locator('xpath=ancestor::tr[1]').locator('.krediya-operation');
    const listControls=['#monthlySummary','#showWeek','#showPending','#showHistory','#listPeriod','#filterPlatform','#filterState','#filterSearch','.batches-table','#batches'];
    const checkExclusive=async(...panels)=>{
      for(const id of panels)await el(id).waitFor();
      assert.equal(await el('#lastUpdated').isVisible(),panels.includes('#detail')||panels.includes('#groupDetail'));
      const hidden=[...listControls,'#historyTools','#newImport','#openKrediyaTariff',
        ...['#groupDetail','#detail','#addiFollowup','#ecreditLiquidaciones'].filter(id=>!panels.includes(id))];
      assert.deepEqual(await page.evaluate(ids=>ids.filter(id=>document.querySelector(id)?.getClientRects().length),hidden),[],
        'El detalle solo debe mostrar la liquidación o el archivo elegido: '+panels.join(' '));
    };
    const readList=()=>page.evaluate(()=>({
      tab:document.querySelector('#showPending.active,#showWeek.active,#showHistory.active')?.id,
      filters:['filterPlatform','filterState','filterSearch','historyFrom','historyUntil'].map(id=>document.getElementById(id).value),
      top:window.scrollY
    }));
    const closeToList=async(selector,previous)=>{
      await el(selector).click();
      await el('.batches-table').waitFor();
      assert.deepEqual(await page.evaluate(ids=>ids.filter(id=>!document.querySelector(id)?.getClientRects().length),listControls),[]);
      assert.equal(await el('#groupDetail:visible,#detail:visible,#addiFollowup:visible,#ecreditLiquidaciones:visible').count(),0);
      if(previous){
        await page.waitForFunction(y=>Math.abs(window.scrollY-y)<=3,previous.top);
        const current=await readList();
        assert.equal(current.tab,previous.tab);
        assert.deepEqual(current.filters,previous.filters);
      }
    };
    const waitCards=async()=>{
      await waitText('#groupDetailStatus','15 ventas del archivo');
      await fileCards.nth(14).waitFor();
      await el('#groupDetailRows button[data-file-batch][data-file-operation]:enabled').nth(14).waitFor();
      assert.equal(await fileCards.count(),15);
      assert.equal(await fileActions.count(),15);
      assert.equal(await fileActions.evaluateAll(nodes=>new Set(nodes.map(n=>n.dataset.fileOperation)).size),15);
    };
    const openFile=async()=>{
      await el('[data-open-file]').click();
      await waitCards();
      await checkExclusive('#groupDetail');
    };
    const field=(card,label)=>card.locator('dl.operation-values').first().locator('div').filter({has:el('dt').filter({hasText:label})}).locator('dd');
    const checkAmount=async(card,label,expected)=>{
      const value=field(card,label);
      await value.waitFor();
      const text=(await value.innerText()).trim();
      if(expected==null)assert.doesNotMatch(text,/[0-9$]/,'Una cifra pendiente no debe aparecer como $0 ni tomar otro importe');
      else assert.equal(text.replace(/[^0-9-]/g,''),String(expected),String(label)+': '+text);
    };
    await page.goto('https://kora.test/creditek/erp/aliados-liquidaciones.html');
    await page.evaluate(()=>document.getElementById('app').classList.remove('hidden'));
    await waitText('#showPending','Pendientes (5)');
    assert.equal(await el('#ecreditLiquidaciones').isVisible(),false);
    await page.evaluate(()=>{
      const original=window.CreditekLiquidacionesResumen.deSemana;
      window.CreditekLiquidacionesResumen.deSemana=(b,p)=>b.ecredit||original(b,p);
    });
    await el('#showWeek').click();
    await el('[data-open-ecredit="e9002"]').waitFor();
    assert.equal(await el('[data-open-ecredit="e9001"]').count(),0);
    await el('#showPending').click();
    await checkSaleRows('[data-open-addi]',3);
    await checkSaleRows('[data-open-ecredit]',1);
    assert.equal(await el('#batches [data-open-file]').count(),1);
    assert.equal(await el('#batches tr').count(),5);
    const groupedRow=el('[data-open-file]').locator('xpath=ancestor::tr');
    assert.equal(await groupedRow.locator('td').count(),10);
    assert.equal((await groupedRow.locator('td').nth(4).innerText()).trim(),'15');
    assert.match(await groupedRow.locator('td').nth(3).innerText(),/14 importadas\s+1 con novedades/);
    assert.doesNotMatch(await groupedRow.locator('td').nth(3).innerText(),/Liquidar lote|Aprobar en Gerencia/);
    // La novedad de comercio está resuelta y las 15 ventas tienen cálculo automático completo.
    for(const [i,amount] of [[5,1180000],[6,27000],[7,122000],[8,1207000]]){
      const cell=await groupedRow.locator('td').nth(i).innerText();
      assert.match(cell,/Automático · sin aprobar/);
      assert.equal(cell.replace(/\D/g,''),String(amount));
    }
    assert.equal(await buttons(),5);
    const rows=await el('#batches').innerText();
    for(const term of ['Confirmar desembolso','Revisar venta','Sin reporte Addi','Validar la diferencia','Aprobar en Gerencia'])assert(rows.includes(term),term);
    assert(!/9002|7004/.test(rows));
    assert.equal(await el('#batches [data-open="ya"]').count(),0);
    await page.evaluate(()=>{window.otherCredit=true});
    await el('#refreshBatches').click();
    await waitText('#showPending','Pendientes (6)');
    await checkSaleRows('[data-open-ecredit]',2);
    await page.evaluate(()=>{window.otherCredit=false});
    await el('#refreshBatches').click();
    await waitText('#showPending','Pendientes (5)');
    for(const width of [1440,1024,390]){
      await page.setViewportSize({width,height:1100});
      assert(await el('.pending-step').evaluateAll(items=>items.every(e=>e.scrollWidth<=e.clientWidth+1)), 'Ancho '+width);
      if(width===390)assert((await el('#batches tr').first().boundingBox()).height<670);
      assert(await el('.cut-scope').evaluateAll(items=>items.every(e=>e.scrollWidth<=e.clientWidth+1)));
      if(process.env.LIQ_PREVIEW_DIR && engine===chromium)await (width===390?el('#batches tr').filter({has:el('[data-open-file]')}):el('.batches-table')).screenshot({path:process.env.LIQ_PREVIEW_DIR+'/pendientes-'+width+'.png',animations:'disabled'});
    }
    const scopeFor=id=>el('[data-open="'+id+'"]').locator('xpath=ancestor::tr').locator('.cut-scope');
    await page.setViewportSize({width:390,height:690});
    assert.equal(await el('#filterPlatform').inputValue(),'');
    assert(await el('[data-open-ecredit="e9001"]').isVisible());
    assert(await el('#batches [data-open-addi]').first().isVisible());
    await el('[data-open-file]').evaluate(b=>b.scrollIntoView({behavior:'instant',block:'center'}));
    const everyPlatform=await readList();
    assert(everyPlatform.top>10,'Debe comprobarse el regreso a un punto distinto del inicio');
    await openFile();
    assert.equal(await el('#groupDetailRows .krediya-operation:visible').count(),15);
    if(process.env.LIQ_PREVIEW_DIR&&engine===chromium)
      await page.screenshot({path:process.env.LIQ_PREVIEW_DIR+'/archivo-sin-lista.png',animations:'disabled'});
    await actionFor('base4').click();
    await waitText('#detailBody','MODELO-base4');
    await checkExclusive('#groupDetail','#detail');
    await el('#closeDetail').click();
    await checkExclusive('#groupDetail');
    assert.equal(await el('#groupDetailRows .krediya-operation:visible').count(),15);
    await closeToList('#closeGroupDetail',everyPlatform);
    await page.setViewportSize({width:390,height:1100});
    await openFile();
    assert.equal(await el('#groupDetailRows tr').count(),15);
    assert.equal(await el('#groupDetailRows button[data-file-operation][data-file-batch="base"]').count(),14);
    assert.equal(await el('#groupDetailRows button[data-file-operation][data-file-batch="separado"]').count(),1);
    assert(await el('#groupDetail .table-wrap').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'El detalle móvil no debe ocultar estados ni acciones horizontalmente');
    for (const id of [...Array.from({length:14},(_,i)=>'base'+i),'separado0']) {
      await el('#groupDetailRows button[data-file-batch][data-file-operation="'+id+'"]').click();
      await waitText('#detailBody','MODELO-'+id);
      assert.equal(await el('#detailBody .krediya-operation').count(),1);
    }
    await el('#allOperations').click();
    assert.equal(await el('#detail').isVisible(),false);
    assert.equal(await el('#groupDetailRows tr').count(),15);
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.fileOperation),'separado0');
    await el('#groupDetailRows button[data-file-batch][data-file-operation="separado0"]').click();
    await waitText('#detailBody','MODELO-separado0');
    await el('#operationSearch').fill('MODELO-separado0');
    await el('#refreshBatches').click();
    await page.waitForFunction(()=>!document.getElementById('detail').hasAttribute('data-unverified') && !document.getElementById('detail').classList.contains('hidden'));
    await waitCards();
    await waitText('#detailBody','MODELO-separado0');
    assert.equal(await el('#operationSearch').inputValue(),'MODELO-separado0');
    await page.evaluate(()=>{window.testSave=true;window.saved=false;window.failBatchReadAfterSave=true;window.saveCalls=0});
    await el('#detailBody [data-edit-operation-price="separado0"]').click();
    await el('#decisionPagamos').fill('600000');
    await el('#priceReason').fill('Nota ficticia');
    const scrollBeforeSave=await page.evaluate(()=>window.scrollY);
    const anchorBeforeSave=await el('#detailBody .krediya-operation').evaluate(e=>e.getBoundingClientRect().top);
    await el('#savePriceDecision').click();
    await waitText('#priceSaveError','La corrección se guardó');
    assert.equal(await el('#priceReason').inputValue(),'Nota ficticia');
    assert.equal(await el('#decisionPagamos').inputValue(),'600000');
    assert.equal(await el('#savePriceDecision').isDisabled(),true);
    assert.equal(await el('#detail').getAttribute('data-unverified'),'true');
    assert(await el('#detail').evaluate(e=>[...e.children].filter(c=>c.id!=='detailVerification').every(c=>c.inert)));
    assert.equal(await page.evaluate(()=>window.saveCalls),1);
    await page.evaluate(()=>{window.failBatchReadAfterSave=false});
    await el('#retryPriceVerification').click();
    assert.equal(await el('#priceEditor').evaluate(e=>e.classList.contains('show')),false);
    assert.equal(await el('#detail').getAttribute('data-unverified'),null);
    assert.equal(await page.evaluate(()=>window.saveCalls),1);
    await waitCards();
    await waitText('#detailBody','Corrección guardada');
    assert.match(await el('#groupDetailRows button[data-file-operation][data-file-batch="separado"]').first().locator('xpath=ancestor::tr').innerText(),/Importada/);
    assert.deepEqual(await page.evaluate(()=>window.savedValues),{pvp:750000,pagamos:600000});
    const scrollAfterSave=await page.evaluate(()=>window.scrollY);
    const anchorAfterSave=await el('#detailBody .krediya-operation').evaluate(e=>e.getBoundingClientRect().top);
    assert(Math.abs(anchorAfterSave-anchorBeforeSave)<=80 && Math.abs(scrollAfterSave-scrollBeforeSave)<=100,
      `Guardar conserva la posición de trabajo: desplazamiento ${scrollBeforeSave}/${scrollAfterSave}, venta ${anchorBeforeSave}/${anchorAfterSave}`);
    await el('#detailBody [data-edit-operation-price="separado0"]').click();
    await el('#decisionPagamos').fill('610000');await el('#priceReason').fill('Segunda nota ficticia');
    await page.evaluate(()=>{window.failBatchReadAfterSave=true});await el('#savePriceDecision').click();
    await waitText('#priceSaveError','La corrección se guardó');
    await el('#closePriceEditor').click();
    await waitText('#detailVerificationMessage','La corrección se guardó');
    assert.equal(await el('#priceReason').inputValue(),'Segunda nota ficticia');
    assert.equal(await page.evaluate(()=>window.saveCalls),2);
    await page.evaluate(()=>{window.failBatchReadAfterSave=false;window.failContextAfterSave=true});
    await el('#retryDetailVerification').click();
    assert.equal(await el('#detail').getAttribute('data-unverified'),'true');
    assert.equal(await page.evaluate(()=>window.saveCalls),2);
    await el('#groupDetailRows button[data-file-batch][data-file-operation="base0"]').click();
    await page.waitForFunction(()=>document.getElementById('detailBody').textContent.includes('MODELO-base0'));
    assert.equal(await el('#detail').getAttribute('data-unverified'),'true');
    await page.evaluate(()=>{window.failContextAfterSave=false});
    await el('#retryDetailVerification').click();
    await waitText('#lastUpdated','La corrección se guardó y se verificó');
    assert.equal(await el('#detail').getAttribute('data-unverified'),'true');
    assert(await el('#detail').evaluate(e=>[...e.children].every(c=>c.inert)));
    await el('#retryDetailVerification').click();
    assert.equal(await el('#detail').getAttribute('data-unverified'),null);
    await waitText('#detailBody','MODELO-base0');
    await el('#detailBody [data-edit-operation-price="base0"]').click();
    await el('#decisionPagamos').fill('620000');
    await page.evaluate(()=>{window.failBatchReadAfterSave=true});await el('#savePriceDecision').click();
    await waitText('#priceSaveError','La corrección se guardó');await el('#closePriceEditor').click();
    await page.evaluate(()=>{window.failBatchReadAfterSave=false;window.failContextAfterSave=true});
    await el('#retryDetailVerification').click();
    await el('#groupDetailRows button[data-file-batch][data-file-operation="base1"]').click();
    await page.waitForFunction(()=>document.getElementById('detailBody').textContent.includes('MODELO-base1'));
    await page.evaluate(()=>{window.failContextAfterSave=false});await el('#retryDetailVerification').click();
    await waitText('#lastUpdated','La corrección se guardó y se verificó');
    assert.equal(await el('#detail').getAttribute('data-unverified'),'true');
    await el('#retryDetailVerification').click();
    assert.equal(await el('#detail').getAttribute('data-unverified'),null);
    await waitText('#detailBody','MODELO-base1');
    await el('#detailBody [data-edit-operation-price="base1"]').click();
    await el('#decisionPagamos').fill('630000');
    await page.evaluate(()=>{window.extraPayjoy=true;window.failBatchReadAfterSave=true});await el('#savePriceDecision').click();
    await waitText('#priceSaveError','La corrección se guardó');await el('#closePriceEditor').click();
    await page.evaluate(()=>{window.failBatchReadAfterSave=false;window.failContextAfterSave=true});await el('#retryDetailVerification').click();
    await closeToList('#closeGroupDetail');
    await el('[data-open="payjoyDemo"]').click();await waitText('#detailBody','MODELO-payjoyDemo0');
    await checkExclusive('#detail');
    if(process.env.LIQ_PREVIEW_DIR&&engine===chromium)
      await page.screenshot({path:process.env.LIQ_PREVIEW_DIR+'/payjoy-sin-lista.png',animations:'disabled'});
    await waitText('#detailBody','123.456');
    assert.equal(await el('#detail').getAttribute('data-unverified'),null);
    assert(await el('#detail').evaluate(e=>[...e.children].every(c=>!c.inert)));
    await waitText('#detailVerificationMessage','KrediYA pendiente de verificar');
    await page.evaluate(()=>{window.payjoyMonto=175000});await el('#refreshBatches').click();
    await waitText('#detailBody','175.000');
    assert.equal(await el('#detail').getAttribute('data-unverified'),null);
    await waitText('#detailVerificationMessage','KrediYA pendiente de verificar');
    await closeToList('#closeDetail');
    await el('[data-open="aloDemo"]').click();await waitText('#detailBody','MODELO-aloDemo0');
    await checkExclusive('#detail');
    if(process.env.LIQ_PREVIEW_DIR&&engine===chromium)
      await page.screenshot({path:process.env.LIQ_PREVIEW_DIR+'/alo-sin-lista.png',animations:'disabled'});
    assert.equal(await el('#detail').getAttribute('data-unverified'),null);
    assert(await el('#detail').evaluate(e=>[...e.children].every(c=>!c.inert)));
    await closeToList('#closeDetail');
    await openFile();await el('#groupDetailRows button[data-file-batch][data-file-operation="base1"]').click();
    assert.equal(await el('#detail').getAttribute('data-unverified'),'true');
    await closeToList('#closeGroupDetail');
    await el('[data-open="payjoyDemo"]').click();await waitText('#detailBody','MODELO-payjoyDemo0');
    await page.evaluate(()=>{window.failContextAfterSave=false;window.payjoyMonto=234567;window.failBRefreshAfterContext=true});await el('#refreshBatches').click();
    await waitText('#detailVerificationMessage','No se pudo actualizar este detalle');
    assert.equal(await el('#detail').getAttribute('data-unverified'),'true');
    await page.evaluate(()=>{window.failBRefreshAfterContext=false;window.failOrdinaryRead=false});await el('#retryDetailVerification').click();
    await waitText('#detailBody','234.567');
    assert.equal(await el('#detail').getAttribute('data-unverified'),null);
    await waitText('#detailBody','MODELO-payjoyDemo0');
    assert(await el('#detail').evaluate(e=>[...e.children].every(c=>!c.inert)));
    await closeToList('#closeDetail');
    await openFile();await el('#groupDetailRows button[data-file-batch][data-file-operation="base1"]').click();
    await waitText('#detailBody','MODELO-base1');
    assert.equal(await el('#detailBody [data-edit-operation-price="base1"]').isEnabled(),true);
    await page.evaluate(()=>{window.extraPayjoy=false});
    await closeToList('#closeGroupDetail');
    await el('#showHistory').click();
    assert.equal(await el('#detail').isVisible(),false);
    assert.equal(await page.evaluate(()=>window.saveCalls),4);
    await el('#showPending').click();await openFile();
    await el('#groupDetailRows button[data-file-operation][data-file-batch="separado"]').first().click();
    await waitText('#detailBody','MODELO-separado0');
    await page.evaluate(()=>{window.failOrdinaryRead=true});await el('#refreshBatches').click();
    await page.waitForFunction(()=>document.getElementById('detail')?.dataset.unverified==='true');
    const visibilityDiagnostic=await page.evaluate(()=>{const d=document.getElementById('detail'),n=document.getElementById('detailVerification'),s=document.getElementById('detailVerificationMessage');return {detailClass:d.className,noticeClass:n.className,noticeInert:n.inert,visibility:getComputedStyle(s).visibility,display:getComputedStyle(n).display,detailInert:d.inert}});
    assert.equal(await el('#detailVerificationMessage').isVisible(),true,JSON.stringify(visibilityDiagnostic));
    assert.equal(await el('#detail').getAttribute('data-unverified'),'true');
    await page.evaluate(()=>{window.failOrdinaryRead=false});await el('#retryDetailVerification').click();
    assert.equal(await el('#detail').getAttribute('data-unverified'),null);
    assert.equal(await page.evaluate(()=>window.saveCalls),4);
    await page.evaluate(()=>{window.failLink=true});await el('#refreshBatches').click();
    await waitText('#groupDetailStatus','No se pudo verificar el archivo');
    assert.equal(await el('#groupDetailRows [data-file-price]:enabled').count(),0);
    await checkCommands([]);
    assert(await el('#groupDetailRows button[data-file-operation][data-file-batch]').evaluateAll(buttons=>buttons.every(b=>b.disabled)));
    await page.evaluate(()=>{window.failLink=false;window.testSave=false;window.saved=false});await el('#refreshBatches').click();
    await waitCards();
    await page.evaluate(()=>{window.deferLoad=true});await el('#refreshBatches').click();
    await waitText('#groupDetailStatus','Actualizando las ventas');
    assert.equal(await el('#groupDetailRows [data-file-price]:enabled').count(),0);
    await checkCommands([]);
    assert(await el('#groupDetailRows [data-file-status]').evaluateAll(cells=>cells.every(c=>c.textContent==='Actualizando…')));
    assert(await el('#groupDetailRows button[data-file-operation][data-file-batch]').evaluateAll(buttons=>buttons.every(b=>b.disabled)));
    await page.evaluate(()=>{window.deferLoad=false;window.finishRefresh()});
    await waitCards();
    if(process.env.LIQ_PREVIEW_DIR && engine===chromium){
      await el('#groupDetail').screenshot({path:process.env.LIQ_PREVIEW_DIR+'/detalle-movil.png',animations:'disabled'});
      await page.setViewportSize({width:1440,height:1100});
      await el('#groupDetail').screenshot({path:process.env.LIQ_PREVIEW_DIR+'/detalle-escritorio.png',animations:'disabled'});
    }
    await closeToList('#closeGroupDetail');
    await el('#filterSearch').fill('IMEI-separado0');
    assert.equal(await el('#batches [data-open-file]').count(),1);
    await el('[data-open-file]').scrollIntoViewIfNeeded();
    const filteredPending=await readList();
    await openFile();
    assert.equal(await el('#groupDetailRows tr').count(),15);
    const exported = await page.evaluate(async()=>{
      const original=window.CreditekLiquidacionesExcel.loadMany;let got=[];
      window.CreditekLiquidacionesExcel.loadMany=async(_sb,bs)=>{got=bs.map(b=>({id:b.id,count:b.liquidation_operations.length}));return [];};
      try{await window.KoraReportData.prepareExcel({tables:[],filters:[]});return got;}finally{window.CreditekLiquidacionesExcel.loadMany=original;}
    });
    assert.deepEqual(exported.map(b=>b.id),['separado']);
    assert.equal(exported.reduce((sum,b)=>sum+b.count,0),1);
    await closeToList('#closeGroupDetail',filteredPending);
    await el('#filterSearch').fill('IMEI-base13');
    await el('#filterState').selectOption('importada');
    await el('#filterPlatform').selectOption('krediya');
    await waitText('#showPending','Pendientes (1)');
    assert.equal(await el('#batches [data-open-file]').count(),1);
    await el('[data-open-file]').scrollIntoViewIfNeeded();
    const filteredKrediya=await readList();
    await openFile();
    assert.equal(await el('#groupDetailRows tr').count(),15);
    await closeToList('#closeGroupDetail',filteredKrediya);
    await el('#filterState').selectOption('');
    await el('#filterPlatform').selectOption('');
    await waitText('#showPending','Pendientes (5)');
    await el('#filterSearch').fill('');
    const filters=await page.evaluate(()=>window.auditFilters);
    assert(filters.some(q=>q.tabla==='liquidations'&&q.accion==='separar_comercio_pendiente'&&q['detalle->>destino']?.includes('separado')));
    assert(filters.some(q=>q.tabla==='liquidations'&&q.accion==='separar_comercio_pendiente'&&q.registro_id?.includes('base')));
    await page.evaluate(()=>{window.ready=true;window.missingSibling=true});
    await el('#refreshBatches').click();
    await el('[data-open="separado"]').waitFor();
    assert.match(await scopeFor('base').innerText(),/Lote principal\s+Total del corte por verificar/);
    assert.match(await scopeFor('separado').innerText(),/total del corte por verificar/);
    const separateButton=el('[data-open="separado"]');
    await separateButton.scrollIntoViewIfNeeded();
    const selectedLot=await readList();
    await separateButton.click();
    await waitText('#detailBody','MODELO-separado0');
    await checkExclusive('#detail');
    await noIndividualApproval();
    if(process.env.LIQ_PREVIEW_DIR&&engine===chromium)
      await page.screenshot({path:process.env.LIQ_PREVIEW_DIR+'/liquidacion-sin-lista.png',animations:'disabled'});
    await closeToList('#closeDetail',selectedLot);
    await page.evaluate(()=>{window.missingSibling=false;window.ready=false;window.failParent=true});
    await el('#refreshBatches').click();
    await waitText('#batches','Novedades resueltas');
    assert.match(await scopeFor('base').innerText(),/Total del corte por verificar/);
    assert(!/de 15 ventas/.test(await el('#batches').innerText()));
    await page.evaluate(()=>{window.failParent=false;window.ready=true});
    await el('#refreshBatches').click();
    await el('[data-open-file]').waitFor();
    await openFile();
    for (const [id,description] of [
      ['separado','Lote complementario · 1 de 15 ventas del corte'],
      ['base','Lote principal · 14 de 15 ventas del corte']
    ]) {
      await el('#groupDetailRows button[data-file-operation][data-file-batch="'+id+'"]').first().click();
      assert.equal((await el('#batchScope strong, #batchScope span').allTextContents()).join(' · '),description);
      await waitText('#detailBody','MODELO-'+id+'0');
      assert.equal(await el('#detailBody .krediya-operation').count(),1);
      assert(await el('#batchScope').evaluate(e=>e.scrollWidth<=e.clientWidth+1&&e.querySelector('span').offsetTop>e.querySelector('strong').offsetTop));
      await noIndividualApproval();
      if(process.env.LIQ_PREVIEW_DIR && engine===chromium)
        await el('.batch-workflow').screenshot({path:process.env.LIQ_PREVIEW_DIR+'/'+id+'.png',animations:'disabled'});
    }
    await page.evaluate(()=>{window.approved=true;window.splitApproved=true;window.previousWeek=window.CreditekLiquidacionesResumen.deSemana;window.CreditekLiquidacionesResumen.deSemana=b=>b.estado==='aprobada'||!!b.approved_at});
    await closeToList('#closeGroupDetail');
    await el('#filterPlatform').selectOption('krediya');
    await waitText('#showHistory','Consultar historial (2)');
    await el('#showWeek').click();
    await waitText('#showWeek','Liquidado esta semana (2)');
    await waitText('#listPeriod','2 liquidaciones · 16 operaciones');
    assert.equal(await el('#batches [data-open-file]').count(),1);
    await el('#showHistory').click();
    await el('#historyFrom').fill('2026-10-01');
    await el('#historyUntil').fill('2026-10-31');
    await el('[data-open-file]').scrollIntoViewIfNeeded();
    const historySelection=await readList();
    await openFile();
    assert.equal(await el('#groupDetailRows tr').count(),15);
    assert.match(await el('#groupDetailRows button[data-file-operation][data-file-batch="separado"]').first().locator('xpath=ancestor::tr').innerText(),/Aprobada/);
    await el('#groupDetailRows button[data-file-operation][data-file-batch="separado"]').first().click();
    await waitText('#batchScope','Lote complementario');
    await waitText('#workflowError','Liquidación aprobada');
    await noIndividualApproval();
    await checkCommands([]);
    await closeToList('#closeGroupDetail',historySelection);
    await el('#historyFrom').fill('');
    await el('#historyUntil').fill('');
    await page.evaluate(()=>{window.approved=false});
    await el('#refreshBatches').click();
    await waitText('#showHistory','Consultar historial (1)');
    assert.equal(await el('#batches [data-open-file],[data-open="separado"]').count(),0);
    await el('#showWeek').click();
    await waitText('#showWeek','Liquidado esta semana (1)');
    assert.equal(await el('#batches [data-open-file],[data-open="separado"]').count(),0);
    await page.evaluate(()=>{window.CreditekLiquidacionesResumen.deSemana=window.previousWeek});
    await el('#filterPlatform').selectOption('');await el('#showPending').click();
    await waitText('#showPending','Pendientes (5)');
    await el('[data-open-file]').waitFor();
    assert.equal((await groupedRow.locator('td').nth(4).innerText()).trim(),'15');
    await openFile();
    assert.equal(await el('#groupDetailRows tr').count(),15);
    assert.match(await cardFor('separado0').innerText(),/Aprobada/);
    const exportedWithHistory = await page.evaluate(async()=>{
      const original=window.CreditekLiquidacionesExcel.loadMany;let got=[];
      window.CreditekLiquidacionesExcel.loadMany=async(_sb,bs)=>{got=bs.map(b=>({id:b.id,count:b.liquidation_operations.length}));return [];};
      try{await window.KoraReportData.prepareExcel({tables:[],filters:[]});return got;}finally{window.CreditekLiquidacionesExcel.loadMany=original;}
    });
    assert.deepEqual(exportedWithHistory.filter(b=>['base','separado'].includes(b.id)).map(b=>[b.id,b.count]).sort(),[['base',14],['separado',1]]);
    await closeToList('#closeGroupDetail');
    await page.evaluate(()=>{window.ready=false;window.splitApproved=false;window.badLink=true});
    await el('#refreshBatches').click();
    await waitText('#batches','total del corte por verificar');
    assert.match(await scopeFor('base').innerText(),/Total del corte por verificar/);
    await page.evaluate(()=>{window.badLink=false;window.failLink=true});
    await el('#refreshBatches').click();
    await waitText('#batches','Novedades resueltas');
    assert(!/de 15 ventas/.test(await el('#batches').innerText()));
    await page.evaluate(()=>{window.failLink=false});
    await el('#refreshBatches').click();
    await el('[data-open-file]').waitFor();
    await el('[data-open-ecredit="e9001"]').click();
    await checkExclusive('#ecreditLiquidaciones');
    if(process.env.LIQ_PREVIEW_DIR&&engine===chromium)
      await page.screenshot({path:process.env.LIQ_PREVIEW_DIR+'/ecredit-sin-lista.png',animations:'disabled'});
    assert.equal(await el('#ecreditVentas details').count(),1);
    assert.equal(await el('#ecreditVentas form').count(),0);
    await closeToList('#ecreditClose');
    await el('#showHistory').click();
    assert.equal(await el('#ecreditLiquidaciones').isVisible(),false);
    await el('#filterSearch').fill('#9002');
    assert.equal(await buttons(),1);
    await el('[data-open-ecredit="e9002"]').scrollIntoViewIfNeeded();
    const creditSelection=await readList();
    await el('[data-open-ecredit="e9002"]').click();
    await checkExclusive('#ecreditLiquidaciones');
    await waitText('#ecreditVentas','DEMO');
    assert.equal(await el('#ecreditVentas form').count(),0);
    await closeToList('#ecreditClose',creditSelection);
    await el('#filterSearch').fill('');
    await el('#showPending').click();
    await page.evaluate(()=>{window.confirmed=true;window.openIssue=true;window.refreshOffset=window.rpcLog.length});
    await el('#refreshBatches').click();
    await waitText('#showPending','Pendientes (4)');
    await waitText('#batches','con novedades');
    await openFile();
    assert.match(await el('#groupDetailRows button[data-file-operation][data-file-batch="separado"]').first().locator('xpath=ancestor::tr').innerText(),/comercio no reconocido/);
    assert.equal(await el('[data-open-ecredit]').count(),0);
    assert.equal(await page.evaluate(()=>window.rpcLog.slice(window.refreshOffset).filter(n=>n==='ecredit_listar').length),1);
    await closeToList('#closeGroupDetail');
    await el('#showHistory').click();
    await el('[data-open-ecredit="e9001"]').waitFor();
    await checkSaleRows('[data-open-ecredit]',2);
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
    await waitText('#showPending','Pendientes (3)');
    assert.equal(await el('[data-open="base"]').count(),0);
    assert.equal(await el('[data-open-file]').count(),1);
    await el('#showHistory').click();
    assert.equal(await el('[data-open-file]').count(),0);
    await checkSaleRows('[data-open-addi]',2);
    await el('#filterSearch').fill('#7003');
    assert.equal(await buttons(),1);
    await el('#batches button').scrollIntoViewIfNeeded();
    const addiSelection=await readList();
    await el('#batches button').click();
    await checkExclusive('#addiFollowup');
    if(process.env.LIQ_PREVIEW_DIR&&engine===chromium)
      await page.screenshot({path:process.env.LIQ_PREVIEW_DIR+'/addi-sin-lista.png',animations:'disabled'});
    assert.equal(await el('#addiFollowupRows [data-addi-action]:visible').count(),0);
    await closeToList('#closeAddiDetail',addiSelection);
    await el('#filterSearch').fill('');
    await el('#showPending').click();
    await page.evaluate(()=>{window.failIssues=true;window.failEC=true});
    await el('#refreshBatches').click();
    await waitText('#batches','Novedades por verificar');
    await waitText('#ecreditEstado','No se pudieron consultar');
    assert(!/resueltas/i.test(await el('#batches').innerText()));
    await page.evaluate(()=>{window.failIssues=false;window.failEC=false;window.approved=false;window.ready=false;window.openIssue=false;window.saved=false;window.splitApproved=false;window.sixChildren=true});
    await el('#refreshBatches').click();
    await waitText('#batches','2 sin PAGAMOS');
    const sixStatus=await el('[data-open-file]').locator('xpath=ancestor::tr').locator('td').nth(3).innerText();
    assert.match(sixStatus,/10 importadas\s+2 con novedades\s+3 revisadas/);
    assert.doesNotMatch(sixStatus,/Liquidar lote|Aprobar en Gerencia/);
    for(const i of [5,6,7,8])assert.equal((await groupedRow.locator('td').nth(i).innerText()).trim(),'Por calcular');
    if(process.env.LIQ_PREVIEW_DIR && engine===chromium){
      await page.setViewportSize({width:1440,height:1100});
      await el('.batches-table').screenshot({path:process.env.LIQ_PREVIEW_DIR+'/seis-lista-escritorio.png',animations:'disabled'});
      await page.setViewportSize({width:390,height:1100});
      await el('#batches tr').filter({has:el('[data-open-file]')}).screenshot({path:process.env.LIQ_PREVIEW_DIR+'/seis-lista-movil.png',animations:'disabled'});
    }
    await openFile();
    assert.equal(await el('#groupDetailRows tr').count(),15);
    assert.equal(await el('#detail').isVisible(),false,'El primer clic muestra las ventas del archivo sin abrir un registro individual');
    const visibleFileCards = el('#groupDetailRows article:visible');
    assert.equal(await visibleFileCards.count(),15);
    // 13 ventas calculables, con 3 pares de órdenes pendientes que ya forman parte de los importes.
    await checkFileSummary(2293200,7150000,0,891800,true);
    await checkCommands([]);
    await el('#filePriceFilter').selectOption('missing');
    assert.equal(await visibleFileCards.count(),2);
    await el('#fileSearch').fill('MODELO-extra20');
    assert.equal(await visibleFileCards.count(),1);
    assert.match(await visibleFileCards.innerText(),/MODELO-extra20/);
    await checkFileSummary(2293200,7150000,0,891800,true);
    await el('#fileShowAll').click();
    assert.equal(await visibleFileCards.count(),15);
    for(const id of ['base4','extra00','extra10','extra30']){
      const card=cardFor(id);
      assert.match(await card.innerText(),new RegExp('MODELO-'+id));
      await checkAmount(card,/^PVP (?!KORA)/i,900000);
      await checkAmount(card,/^PAGAMOS/i,630000);
      await checkAmount(card,/^Giro/i,530000);
      await checkAmount(card,/^Utilidad/i,176400);
      if(id!=='base4')assert.equal(await card.locator('[data-file-price]').count(),0,'Las ventas con órdenes no se pueden editar');
    }
    const breakdown=cardFor('base4').locator('details').filter({hasText:'Ver cliente y desglose'});
    await breakdown.locator('summary').click();
    assert.match(await breakdown.innerText(),/Inicial\s+\$\s*100\.000/i);
    assert.match(await breakdown.innerText(),/Gasto financiero\s*:?\s*\$\s*5\.000/i);
    assert.match(await breakdown.innerText(),/Provisión\s*:?\s*\$\s*68\.600/i);
    await breakdown.locator('summary').click();
    for(const [id,report] of [['separado0',750000],['extra20',689900]]) {
      const card=cardFor(id);
      await checkAmount(card,/^PVP (?!KORA)/i,report);
      await checkAmount(card,/^PAGAMOS/i,null);
      await checkAmount(card,/^Giro/i,null);
      await checkAmount(card,/^Utilidad/i,null);
      assert.match(await card.innerText(),/Falta PAGAMOS/i);
      assert(await card.locator('[data-file-price="'+id+'"]').isEnabled());
    }
    if(process.env.LIQ_PREVIEW_DIR && engine===chromium){
      await el('#groupDetail').screenshot({path:process.env.LIQ_PREVIEW_DIR+'/seis-detalle-movil.png',animations:'disabled'});
      await cardFor('separado0').screenshot({path:process.env.LIQ_PREVIEW_DIR+'/pendiente-movil.png',animations:'disabled'});
      await page.setViewportSize({width:1440,height:1100});
      await el('#groupDetail').screenshot({path:process.env.LIQ_PREVIEW_DIR+'/seis-detalle-escritorio.png',animations:'disabled'});
      await cardFor('base4').screenshot({path:process.env.LIQ_PREVIEW_DIR+'/calculable-escritorio.png',animations:'disabled'});
      await cardFor('separado0').screenshot({path:process.env.LIQ_PREVIEW_DIR+'/pendiente-escritorio.png',animations:'disabled'});
    }
    const represented = await el('#groupDetailRows button[data-file-operation][data-file-batch]').evaluateAll(buttons=>[...new Set(buttons.map(b=>b.dataset.fileBatch))].sort());
    assert.deepEqual(represented,['base','extra0','extra1','extra2','extra3','separado']);
    for(const batch of represented){
      const button=el('#groupDetailRows button[data-file-operation][data-file-batch="'+batch+'"]').first();
      const operation=await button.getAttribute('data-file-operation');
      await button.click();await waitText('#detailBody','MODELO-'+operation);
      assert.equal(await el('#detailBody .krediya-operation').count(),1);
      await noIndividualApproval();
      if(['extra0','extra1','extra3'].includes(batch)) {
        assert.equal(await el('#calculate').isVisible(),false);
        assert.equal(await el('#reject').isDisabled(),true);
        assert.equal(await el('#reject').isVisible(),false);
        await el('#reject').evaluate(b=>b.onclick());
        assert.equal(await el('#detailBody [data-edit-operation-price]').count(),0);
      }
    }
    await el('[data-model="propia"]').click();
    await el('#detailBody .krediya-operation').waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>window.rpcLog.filter(n=>!/^(tiene_capacidad_aliados|es_controlador_financiero|cobra_cobertura_mensual|ecredit_listar|addi_liquidaciones_listar|aliados_contextos_precios_krediya|aliados_contexto_precio_krediya|aliados_resolver_precio_krediya)$/.test(n))),[]);
    // Una lectura tardía no puede volver a enfocar o habilitar el registro anterior.
    await page.evaluate(()=>{window.holdOrder='extra0'});
    await actionFor('extra00').click();
    await page.waitForFunction(()=>Boolean(window.finishOrder));
    assert(await el('#detail').evaluate(node=>node.inert));
    assert.equal(await el('#detailBody .krediya-operation').count(),0);
    await actionFor('base4').click();
    await waitText('#detailBody','MODELO-base4');
    assert.equal(await el('[data-model="all"]').evaluate(e=>e.classList.contains('active')),true);
    await page.evaluate(()=>{window.holdOrder=null;window.finishOrder()});
    await el('#allOperations').click();
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.fileOperation),'base4');
    const writes=await page.evaluate(()=>window.rpcLog.length);
    await page.evaluate(()=>{window.dropCompletionReply='separado0'});
    for (const [id,pvp,paid,remaining] of [['separado0',750000,601000,1],['extra20',689900,510000,0]]) {
      const button=actionFor(id);
      const fromCard=id==='extra20';
      assert.match(await button.locator('xpath=ancestor::tr').innerText(),/Falta PAGAMOS/);
      if(fromCard) {
        assert.equal(await el('#detail').isVisible(),false);
        await cardFor(id).locator('[data-file-price="'+id+'"]').click();
      } else {
        await button.click();
        await waitText('#detailBody','MODELO-'+id);
        await waitText('#krediyaFlow','Completa PAGAMOS');
        assert(await el('#calculate').isDisabled());
        await el('#detailBody [data-edit-operation-price="'+id+'"]').click();
      }
      await el('#decisionPagamos').waitFor();
      await waitText('#priceEditorContent','MODELO-'+id);
      assert.equal(await el('#savePriceDecision').innerText(),'Confirmar PVP y guardar PAGAMOS');
      assert(await el('#savePriceDecision').isDisabled());
      assert.equal(await page.evaluate(()=>document.activeElement.id),'decisionPagamos');
      assert.equal(await el('#decisionPvp').inputValue(),String(pvp));
      assert(await el('#decisionPvp').evaluate(e=>e.readOnly || e.disabled));
      assert.equal(await el('#decisionPagamos').inputValue(),'');
      const cardTop=fromCard?await cardFor(id).evaluate(e=>e.getBoundingClientRect().top):null;
      if(fromCard&&process.env.LIQ_PREVIEW_DIR&&engine===chromium)
        await el('#priceEditor .modal-box').screenshot({path:process.env.LIQ_PREVIEW_DIR+'/editor-desde-tarjeta.png',animations:'disabled'});
      await el('#decisionPagamos').fill(String(paid));
      await el('#savePriceDecision').evaluate(button=>{button.click();button.click()});
      if(id==='separado0') {
        await waitText('#priceSaveError','No se pudo confirmar el resultado');
        assert(await el('#savePriceDecision').isDisabled());
        assert.equal(await el('#detail').getAttribute('data-unverified'),'true');
        await page.evaluate(()=>{window.failOrdinaryRead=true});
        await el('#retryPriceVerification').click();
        await waitText('#priceSaveError','No se pudo verificar el resultado');
        assert(await el('#savePriceDecision').isDisabled());
        await page.evaluate(()=>{window.failOrdinaryRead=false});
        await el('#retryPriceVerification').click();
        await waitText('#priceSaveError','Valores consultados');
        assert.match(await el('#priceSaveError').innerText(),/750\.000.*601\.000/);
        assert.equal(await el('#detail').getAttribute('data-unverified'),null);
        assert.equal(await page.evaluate(()=>window.completionRequests.length),1);
        await el('#closePriceEditor').click();
      }
      await el('#priceEditor').waitFor({state:'hidden'});
      await waitCards();
      const updated=cardFor(id);
      await checkAmount(updated,/^PVP (?!KORA)/i,pvp);
      await checkAmount(updated,/^PAGAMOS/i,paid);
      await checkAmount(updated,/^Giro/i,paid-100000);
      await checkAmount(updated,/^Utilidad/i,fromCard?111528:89280);
      assert.equal(await updated.locator('[data-file-price]').count(),0);
      if (fromCard) {
        assert(await el('#groupDetail').isVisible());
        assert.equal(await el('#detail').isVisible(),false,'Al guardar desde la tarjeta se conserva la vista de todas las ventas');
        const newTop=await updated.evaluate(e=>e.getBoundingClientRect().top);
        assert(Math.abs(newTop-cardTop)<=80,`La misma tarjeta debe quedar a la vista al guardar: ${cardTop}/${newTop}`);
        await button.click();
        await waitText('#detailBody','MODELO-'+id);
      }
      assert.equal(await el('#detailBody [data-edit-operation-price]').count(),0);
      assert.equal(await el('#calculate').isVisible(),false);
      assert.equal(await el('#reject').isDisabled(),true);
      await noIndividualApproval();
      assert.match(await button.locator('xpath=ancestor::tr').innerText(),/Calculada/);
      assert.equal(await el('#batches [data-open-file]').count(),1);
      assert.equal(await el('#groupDetailRows tr').count(),15);
      assert.equal(await el('#groupDetailRows tr').filter({hasText:'Falta PAGAMOS'}).count(),remaining);
      assert.equal(await el('#batches tr').filter({hasText:'sin PAGAMOS'}).count(),remaining);
      await el('#allOperations').click();
      assert.equal(await page.evaluate(()=>document.activeElement.dataset.fileOperation),id);
      await checkFileSummary(remaining?2382480:2494008,remaining?7671000:8101000,0,remaining?926520:969892,remaining>0);
      await checkCommands(remaining?[]:['calculate-base']);
    }
    assert.deepEqual(await page.evaluate(()=>window.completionRequests.map(p=>[p.p_operation_id,p.p_liquidation_id,p.p_pvp,p.p_pagamos])),[['separado0','separado',750000,601000],['extra20','extra2',689900,510000]]);
    const writeCallsSince=index=>page.evaluate(i=>window.rpcLog.slice(i).filter(n=>!['aliados_contextos_precios_krediya','aliados_contexto_precio_krediya','es_controlador_financiero','cobra_cobertura_mensual'].includes(n)),index);
    assert.deepEqual(await writeCallsSince(writes),['krediya_completar_pagamos','krediya_completar_pagamos']);
    // Una confirmación de Tesorería ya guardada no crea otro pago ni elimina la venta del total del archivo.
    await page.evaluate(()=>{window.paidSibling=true});
    await el('#refreshBatches').click();
    await waitText('#groupDetailRows tr','Pagada');
    await waitCards();
    await checkFileSummary(2494008,8101000,550000,969892,false);
    await checkCommands(['calculate-base']);
    assert.match(await cardFor('extra10').innerText(),/Pagada/);
    assert.equal(await cardFor('extra10').locator('[data-file-price]').count(),0);
    await page.evaluate(()=>{window.baseCalculated=true});
    await el('#refreshBatches').click();
    const review=el('#fileActions [data-file-action="review"][data-file-id="base"]');
    await el('#fileActions [data-file-action="review"]:enabled').waitFor();
    await waitCards();
    await checkCommands(['review-base']);
    assert.match(await review.innerText(),/Marcar como revisada/);
    const startReview=await page.evaluate(()=>window.rpcLog.length);
    await review.evaluate(b=>{b.click();b.click()});
    await el('#fileActions [data-file-action="approve"]:enabled').waitFor();
    await waitCards();
    await checkFileSummary(2494008,8101000,550000,969892,false);
    await checkCommands(['approve-base']);
    assert.match(await cardFor('extra20').innerText(),/Revisada/);
    assert.equal(await el('#groupDetailRows tr').filter({hasText:'Revisada'}).count(),14);
    assert.deepEqual(await writeCallsSince(startReview),['aliados_cambiar_estado']);
    await checkFileTransition(await page.evaluate(()=>window.reviewRequests),'revisada');
    // Con 14 ventas revisadas y una ya pagada se aprueba una sola vez por el ID del archivo.
    assert.equal(await fileApproval.count(),1);
    await actionFor('extra20').click();
    await waitText('#detailBody','MODELO-extra20');
    await noIndividualApproval();
    await el('#closeDetail').click();
    await waitCards();
    await checkCommands(['approve-base']);
    const confirmFile=async accept=>{
      const prompt=page.waitForEvent('dialog').then(async dialog=>{
        const message=dialog.message();
        if(accept)await dialog.accept();else await dialog.dismiss();
        assert.equal(dialog.type(),'confirm');
        return message;
      });
      const [message]=await Promise.all([prompt,fileApproval.click()]);
      assert.match(message,/15 ventas/i);
      assert.match(message,/\$\s*8\.101\.000/);
      assert.doesNotMatch(message,/1 de 15|solo a este lote|lote complementario/i);
    };
    const startApproval=await page.evaluate(()=>window.rpcLog.length);
    await confirmFile(false);
    assert.deepEqual(await page.evaluate(i=>window.rpcLog.slice(i),startApproval),[]);
    await checkCommands(['approve-base']);
    await confirmFile(true);
    await page.waitForFunction(()=>window.fileApproved&&document.querySelector('#batches [data-open-file]')===null);
    await waitCards();
    await checkCommands([]);
    await closeToList('#closeGroupDetail');
    await el('#showPending').click();
    assert.equal(await el('#batches [data-open-file]').count(),0);
    await el('#showHistory').click();
    await el('#batches [data-open-file]').waitFor();
    assert.equal(await el('#batches [data-open-file]').count(),1);
    await openFile();
    await checkCommands([]);
    assert.match(await cardFor('extra10').innerText(),/Pagada/);
    assert.equal(await el('#groupDetailRows tr').filter({hasText:'Aprobada'}).count(),14);
    assert.match(await el('#fileMetrics .metric').filter({hasText:'Pagado en Tesorería'}).innerText(),/\$\s*550\.000/);
    await checkFileTransition(await page.evaluate(()=>window.approvalRequests),'aprobada');
    assert.deepEqual(await writeCallsSince(startApproval),['aliados_cambiar_estado']);
    // Los enlaces de Tesorería y los informes tampoco permiten aprobar una venta aislada.
    for(const query of ['lote=base','lote=extra1&vista=historial','lote=separado&tab=incidents']){
      await page.goto('https://kora.test/creditek/erp/aliados-liquidaciones.html?'+query);
      await page.evaluate(()=>document.getElementById('app').classList.remove('hidden'));
      await el('#groupDetail:visible,#detail:visible').first().waitFor();
      if(await el('#detail').isVisible()){
        await page.waitForFunction(()=>!document.getElementById('detail').inert);
        await noIndividualApproval();
      }else{
        await waitCards();
        await checkCommands(['approve-base']);
      }
      assert.equal(await page.evaluate(()=>window.rpcLog.includes('aliados_cambiar_estado')),false);
    }
    await page.addInitScript(()=>{window.failLink=true});
    for(const id of ['base','extra1']){
      await page.goto('https://kora.test/creditek/erp/aliados-liquidaciones.html?lote='+id);
      await page.evaluate(()=>document.getElementById('app').classList.remove('hidden'));
      await el('#detail:visible').waitFor();
      await page.waitForFunction(()=>!document.getElementById('detail').inert);
      await noIndividualApproval();
      await checkCommands([]);
      assert.equal(await page.evaluate(()=>window.rpcLog.includes('aliados_cambiar_estado')),false);
    }
    assert.deepEqual(errors,[]);
  } finally {await browser.close()}
});
