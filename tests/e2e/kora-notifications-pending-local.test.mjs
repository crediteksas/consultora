import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from '@playwright/test';
test('campana conserva trámites al leer avisos y actualiza estados sin mutar documentos',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1366,height:694}});
    await page.setContent('<button data-kora-notifications>Campana</button>');
    await page.addStyleTag({content:await readFile('design-system/components/kora-incident-center.css','utf8')});
    await page.evaluate(()=>{
      window.counts={ajustes_inventario:0,kora_incidents:2,traslados:6,gastos:4,aliados_gastos_operativos:1,financial_entries:2,ventas_autorizaciones:3};
      window.writes=[];window.fail=false;
      window.sb={rpc:async name=>({data:name==='listar_confirmaciones_deuda'?{diarias:[],diferencias:[]}:['conteos_pendientes_cantidad','inventario_fotos_pendientes_cantidad'].includes(name)?0:true}),from(table){let count=false,update=false;const q={select(fields,options){count=!!options?.head;return q;},eq(){return q;},in(){return q;},is(){return q;},order(){return q;},limit(){return q;},update(){window.writes.push(table);update=true;return q;},then(ok,bad){return Promise.resolve(update?{error:null}:count?{count:window.fail&&table==='traslados'?null:window.counts[table],error:window.fail&&table==='traslados'?{message:'Network error'}:null}:{data:[{id:'n1',type:'incident_assigned',title:'Incidencia asignada',message:'Prueba',incident_id:'00000000-0000-0000-0000-000000000001',read_at:null,created_at:'2026-09-21T12:00:00Z'}],error:null}).then(ok,bad);}};return q;}};
    });
    await page.addScriptTag({content:await readFile('creditek/erp/kora-notifications.js','utf8')});
    await page.evaluate(()=>KoraNotifications.mount({sb,profile:{id:'a',activo:true,rol:'gerencia'}}));
    await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').textContent==='20');
    assert.match(await page.locator('[data-kora-notifications-summary]').textContent(),/20 pendientes · 1 aviso sin leer/);
    await page.locator('[data-kora-notifications]').click();
    await page.locator('[data-kora-notifications-read-all]').click();
    assert.equal(await page.locator('[data-kora-notification-count]').textContent(),'20');
    assert.equal(await page.locator('[data-pending="transfers"]').count(),1);
    assert.equal(await page.locator('[data-pending="sales-approval"]').count(),1);
    assert.deepEqual(await page.evaluate(()=>writes),['kora_notifications']);
    await page.evaluate(()=>{counts.traslados=0;document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));});
    await page.waitForFunction(()=>!document.querySelector('[data-pending="transfers"]'));
    await page.evaluate(()=>{counts.ventas_autorizaciones=0;document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));});
    await page.waitForFunction(()=>!document.querySelector('[data-pending="sales-approval"]'));
    assert.equal(await page.locator('[data-pending="store-expenses"]').count(),1,'conserva los otros trámites');
    await page.evaluate(()=>{fail=true;document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));});
    await page.waitForFunction(()=>document.querySelector('[data-kora-notifications-status]').dataset.kind==='error');
    assert.match(await page.locator('[data-kora-notifications-summary]').textContent(),/incompleta/);
    for(const size of [{width:390,height:600},{width:1366,height:694}]){
      await page.setViewportSize(size);
      assert.ok(await page.locator('.kora-notifications-panel').evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;}));
      await page.locator('.kora-notifications-list button').last().scrollIntoViewIfNeeded();
    }
    assert.deepEqual(await page.evaluate(()=>writes),['kora_notifications']);
  }finally{await browser.close();}
});

test('la tienda ve las respuestas sin leer incluso fuera del historial reciente y solo el detalle puede leerlas', async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const script = await readFile('creditek/erp/kora-notifications.js', 'utf8');
    for (const type of ['incident_resolved', 'incident_comment', 'incident_information_requested']) {
      const page = await browser.newPage();
      const writes = [];
      await page.exposeFunction('recordWrite', ids => writes.push(ids));
      await page.route('**/*', route => route.fulfill({contentType:'text/html',body:'<button data-kora-notifications>Campana</button>'}));
      await page.goto('https://kora.test/creditek/erp/app.html');
      await page.addScriptTag({content:script});
      await page.evaluate(type => {
        const incident_id = '00000000-0000-0000-0000-000000000012';
        const rows = Array.from({length:55}, (_,index) => ({
          id:String(index), type:'incident_assigned', title:'Aviso '+index, message:'Historial', incident_id,
          created_at:new Date(2026, 8, 1, 12, 0, 55-index).toISOString(),
          read_at:new Date(2026, 8, 2, 12, 0, index).toISOString(),
        }));
        Object.assign(rows[54], {type, title:'Respuesta de soporte', read_at:null,
          metadata:{internal_path:'/creditek/erp/mis-reportes.html?id='+incident_id, resolution:'Solución de prueba'}});
        window.addNotice = () => { rows[0].read_at = null; };
        const sb = {rpc:async name => ({data:name==='brilla_tareas_registro' ? {pendientes:[]} : 0}), from(table) {
          let head, unreadOnly, ids, limit, patch;
          const q = {
            select(_, options){ head = options?.head; return q; },
            order(column, options){
              if (column !== 'created_at' || options.ascending) throw Error('El historial se ordena por fecha de creación descendente');
              return q;
            },
            limit(n){ limit = n; return q; },
            eq(){ return q; },
            in(key, values){ if (key==='id') ids = values; return q; },
            is(key, value){ unreadOnly = key==='read_at' && value===null; return q; },
            update(values){ patch = values; return q; },
            async then(resolve, reject){
              if (head) return resolve({count:0});
              if (table!=='kora_notifications') return reject(Error('Consulta inesperada'));
              const selected = rows.filter(row => (!unreadOnly || !row.read_at) && (!ids || ids.includes(row.id)));
              if (patch) {
                await recordWrite(ids || ['sin filtro']);
                selected.forEach(row => Object.assign(row, patch));
                return resolve({error:null});
              }
              resolve({data:structuredClone(selected.slice(0, limit))});
            }
          };
          return q;
        }};
        KoraNotifications.mount({sb, profile:{id:'tienda', rol:'admin_tienda', activo:true, tienda_codigo:'CK-TEST'}});
      }, type);
      const badge = page.locator('[data-kora-notification-count]');
      await badge.waitFor({state:'visible'});
      assert.equal(await badge.textContent(), '•');
      await page.locator('[data-kora-notifications]').click();
      const labels = page.locator('[data-kora-notifications-list] button strong');
      assert.equal(await labels.count(), 50);
      assert.deepEqual((await labels.allTextContents()).slice(0,3), ['Respuesta de soporte', 'Aviso 0', 'Aviso 1']);
      if (type==='incident_resolved') assert.match(await page.locator('[data-unread="true"]').textContent(), /Solución de prueba/);
      const all = page.locator('[data-kora-notifications-read-all]');
      await all.click();
      assert.deepEqual(writes, []);
      await page.evaluate(() => { addNotice(); document.dispatchEvent(new CustomEvent('kora-notifications-refresh')); });
      await page.waitForFunction(() => document.querySelectorAll('[data-unread="true"]').length===2);
      await all.click();
      await page.waitForFunction(() => document.querySelectorAll('[data-unread="true"]').length===1);
      assert.equal(await badge.textContent(), '•');
      await page.locator('[data-unread="true"]').click();
      await page.waitForURL('https://kora.test/creditek/erp/incidencias.html?id=00000000-0000-0000-0000-000000000012');
      assert.deepEqual(writes, [['0']], 'el clic no lee la respuesta antes de cargar el detalle');
      await page.close();
    }
  } finally { await browser.close(); }
});

test('ventas en campana: permiso del servidor, error visible y enlace directo sin autorizar',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    for(const rol of ['gerencia','auditoria']){
      const page=await browser.newPage({viewport:{width:390,height:700}});
      await page.route('https://kora.test/**',route=>route.fulfill({contentType:'text/html',body:'<button data-kora-notifications>Campana</button><h2 id="tituloAutorizaciones">Autorizaciones de ventas</h2>'}));
      await page.goto('https://kora.test/creditek/erp/ventas.html');
      await page.evaluate(()=>{
        window.allowed=false;window.failPermission=false;window.failCount=false;window.calls=[];
        window.sb={rpc:async name=>{
          calls.push(name);
          if(name==='puede_autorizar_venta_excepcional')return failPermission?{error:{message:'Error de permiso'}}:{data:allowed};
          if(name==='es_controlador_financiero')return {data:false};
          if(name==='listar_confirmaciones_deuda')return {data:{diarias:[],diferencias:[]}};
          if(['conteos_pendientes_cantidad','inventario_fotos_pendientes_cantidad'].includes(name))return {data:0};
          throw new Error('RPC de escritura no permitido');
        },from(table){calls.push(table);let count=false;const q={
          select(_fields,options){count=!!options?.head;return q;},eq(){return q;},in(){return q;},order(){return q;},limit(){return q;},
          then(ok,bad){return Promise.resolve(count?(table==='ventas_autorizaciones'&&failCount?{error:{message:'Sin conexión'}}:{count:table==='ventas_autorizaciones'?1:0}):{data:[]}).then(ok,bad);}
        };return q;}};
      });
      await page.addScriptTag({content:await readFile('creditek/erp/kora-notifications.js','utf8')});
      await page.evaluate(rol=>KoraNotifications.mount({sb,profile:{id:'usuario',activo:true,rol}}),rol);
      await page.waitForFunction(()=>document.querySelector('[data-kora-notifications-summary]').textContent==='Sin pendientes ni avisos nuevos');
      assert.equal(await page.evaluate(()=>calls.includes('ventas_autorizaciones')),false);
      await page.evaluate(()=>{failPermission=true;document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));});
      await page.waitForFunction(()=>document.querySelector('[data-kora-notifications-status]').dataset.kind==='error');
      assert.equal(await page.locator('[data-kora-notification-count]').textContent(),'!');
      await page.evaluate(()=>{failPermission=false;allowed=true;document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));});
      await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').textContent==='1');
      await page.locator('[data-kora-notifications]').click();
      const sale=page.locator('[data-pending="sales-approval"]');
      assert.match(await sale.textContent(),/1 · Ventas por autorizar · Brilla, bajo costo u obsequios/);
      await page.evaluate(()=>{failCount=true;document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));});
      await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').textContent==='!');
      assert.equal(await sale.count(),1,'un error conserva la categoría sin fingir un conteo vigente');
      assert.match(await sale.textContent(),/Por comprobar/);
      assert.match(await sale.textContent(),/Último conteo: 1/);
      await sale.click();
      await page.waitForURL('https://kora.test/creditek/erp/ventas.html#tituloAutorizaciones');
      assert.equal(await page.evaluate(()=>calls.some(n=>n==='resolver_autorizacion_venta')),false);
      await page.close();
    }
  }finally{await browser.close();}
});

test('aprobación, pago y cierre sincronizan dos ventanas; avisos históricos no inflan pendientes',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const rows={gastos:Array.from({length:3},()=>({estado:'registrado'})),
    financial_entries:[{status:'pendiente_aprobacion'},{status:'pendiente_aprobacion'},{status:'aprobado'}],
    kora_incidents:[{status:'nuevo'},{status:'pendiente_validacion'}]};
  const writes=[];
  try{
    const context=await browser.newContext();
    await context.route('https://kora.test/**',route=>route.fulfill({contentType:'text/html',body:'<button data-kora-notifications>Campana</button>'}));
    const pages=[];
    for(let i=0;i<2;i++){
      const page=await context.newPage();pages.push(page);
      await page.exposeFunction('readPendingRows',(table,filters)=>({count:(rows[table]||[]).filter(r=>filters.every(([method,k,v])=>method==='in'?v.includes(r[k]):r[k]===v)).length}));
      await page.exposeFunction('unexpectedWrite',table=>writes.push(table));
      await page.goto('https://kora.test/creditek/erp/app.html');
      await page.evaluate(()=>{
        window.sb={rpc:async name=>({data:name==='listar_confirmaciones_deuda'?{diarias:[],diferencias:[]}:['conteos_pendientes_cantidad','inventario_fotos_pendientes_cantidad'].includes(name)?0:true}),from(table){let count=false;const filters=[];const q={
          select(_fields,options){count=!!options?.head;return q;},eq(k,v){filters.push(['eq',k,v]);return q;},in(k,v){filters.push(['in',k,v]);return q;},order(){return q;},limit(){return q;},
          update(){unexpectedWrite(table);return q;},
          then(ok,bad){return (count?readPendingRows(table,filters):Promise.resolve({data:[{id:'aviso-viejo',type:'incident_assigned',title:'Incidencia ya cerrada',message:'Historial',incident_id:'00000000-0000-0000-0000-000000000001',created_at:'2026-09-21T12:00:00Z',read_at:null}]})).then(ok,bad);}
        };return q;}};
      });
      await page.addScriptTag({content:await readFile('creditek/erp/kora-notifications.js','utf8')});
      await page.evaluate(()=>KoraNotifications.mount({sb,profile:{id:'gerente',activo:true,rol:'gerencia'}}));
      await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').textContent==='8');
    }
    const refresh=async()=>{
      await pages[0].evaluate(()=>document.dispatchEvent(new CustomEvent('kora-notifications-refresh')));
    };
    rows.financial_entries.forEach(r=>r.status='aprobado');await refresh();
    for(const page of pages){
      await page.waitForFunction(()=>!document.querySelector('[data-pending="financial-approval"]')&&document.querySelector('[data-pending="financial-payment"]')?.textContent.startsWith('3 ·'));
      assert.equal(await page.locator('[data-kora-notification-count]').textContent(),'8','aprobar pasa a pago pendiente, no crea ni duplica trámites');
      assert.match(await page.locator('[data-pending="financial-payment"]').textContent(),/no necesitan otra aprobación/);
    }
    rows.financial_entries.forEach(r=>r.status='pagado');await refresh();
    for(const page of pages)await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').textContent==='5');
    rows.gastos.forEach(r=>r.estado='aprobado');await refresh();
    for(const page of pages)await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').textContent==='2');
    rows.kora_incidents.forEach(r=>r.status='corregido');await refresh();
    for(const page of pages){
      await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').hidden);
      assert.match(await page.locator('[data-kora-notifications-summary]').textContent(),/0 pendientes · 1 aviso sin leer/);
      assert.match(await page.locator('[data-kora-notifications-list]').textContent(),/Historial de avisos/);
      assert.equal(await page.locator('[data-pending]').count(),0);
    }
    assert.deepEqual(writes,[],'sin aprobar, pagar, cerrar ni marcar leído ningún registro');
  }finally{await browser.close();}
});

test('no pierde actualizaciones durante una consulta en vuelo y vuelve a consultar al regresar',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage();
    await page.setContent('<button data-kora-notifications>Campana</button>');
    await page.evaluate(()=>{
      window.expenses=2;window.rounds=0;window.release=null;window.hold=true;
      window.sb={rpc:async name=>({data:name==='listar_confirmaciones_deuda'?{diarias:[],diferencias:[]}:['conteos_pendientes_cantidad','inventario_fotos_pendientes_cantidad'].includes(name)?0:false}),from(table){let count=false;const q={
        select(_fields,options){count=!!options?.head;return q;},eq(){return q;},in(){return q;},order(){return q;},limit(){return q;},
        then(ok,bad){const result=count?{count:table==='gastos'?expenses:0}:{data:[]};
          if(table==='gastos'){rounds++;if(hold){hold=false;return new Promise(resolve=>{release=()=>resolve(result);}).then(ok,bad);}}
          return Promise.resolve(result).then(ok,bad);
        }
      };return q;}};
    });
    await page.addScriptTag({content:await readFile('creditek/erp/kora-notifications.js','utf8')});
    await page.evaluate(()=>KoraNotifications.mount({sb,profile:{id:'gerente',activo:true,rol:'gerencia'}}));
    await page.waitForFunction(()=>!!release);
    await page.evaluate(()=>{expenses=0;document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));release();});
    await page.waitForFunction(()=>rounds>=2&&document.querySelector('[data-kora-notifications-summary]').textContent==='Sin pendientes ni avisos nuevos');
    await page.evaluate(()=>{expenses=1;window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
    await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').textContent==='1');
    await page.evaluate(()=>{expenses=0;window.dispatchEvent(new Event('online'));});
    await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').hidden);
  }finally{await browser.close();}
});

test('consulta de campana colgada muestra total no verificado y Actualizar recupera un cero real',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const page=await browser.newPage();await page.clock.install();
  await page.setContent('<button data-kora-notifications>Campana</button>');
  await page.evaluate(()=>{
   window.expenses=1;window.hang=false;window.waiting=false;
   window.sb={rpc:async name=>({data:name==='listar_confirmaciones_deuda'?{diarias:[],diferencias:[]}:['conteos_pendientes_cantidad','inventario_fotos_pendientes_cantidad'].includes(name)?0:false}),from(table){let head=false;const q={select(_fields,options){head=!!options?.head;return q;},eq(){return q;},in(){return q;},order(){return q;},limit(){return q;},then(ok,bad){if(head&&table==='gastos'&&hang){waiting=true;return new Promise(()=>{});}return Promise.resolve(head?{count:table==='gastos'?expenses:0}:{data:[]}).then(ok,bad);}};return q;}};
  });
  await page.addScriptTag({content:await readFile('creditek/erp/kora-notifications.js','utf8')});
  await page.evaluate(()=>KoraNotifications.mount({sb,profile:{id:'ficticio',rol:'gerencia',activo:true}}));
  await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').textContent==='1');
  await page.locator('[data-kora-notifications]').click();
  await page.waitForFunction(()=>!document.querySelector('[data-kora-notifications-refresh]').disabled);
  await page.evaluate(()=>{hang=true;});await page.locator('[data-kora-notifications-refresh]').click();
  await page.waitForFunction(()=>waiting);await page.clock.fastForward(16000);
  await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').textContent==='!');
  assert.match(await page.locator('[data-pending="store-expenses"]').textContent(),/Por comprobar/);
  assert.match(await page.locator('[data-kora-notifications-updated]').textContent(),/Última verificación completa/);
  await page.evaluate(()=>{hang=false;expenses=0;});await page.locator('[data-kora-notifications-refresh]').click();
  await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').hidden);
  assert.equal(await page.locator('[data-pending]').count(),0);
 }finally{await browser.close();}
});


test('ajustes de inventario: alerta persistente, error visible y enlace a revisión sin aplicar cambios',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    for(const rol of ['gerencia','auditoria']){
      const page=await browser.newPage({viewport:{width:390,height:720}});
      await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<button data-kora-notifications>Campana</button><div id="seccionCola">Cola ficticia</div>'}));
      await page.goto('https://kora.test/creditek/erp/app.html');
      await page.evaluate(()=>{
        window.rows=['pendiente','rechazado','autorizado','pendiente'];window.fail=false;window.calls=[];window.writes=[];window.readAt=null;
        window.sb={rpc:async name=>{
          calls.push(name);
          if(name==='listar_confirmaciones_deuda')return {data:{diarias:[],diferencias:[]}};
          if(['inventario_fotos_pendientes_cantidad','conteos_pendientes_cantidad'].includes(name))return {data:0};
          if(['es_controlador_financiero','puede_autorizar_venta_excepcional'].includes(name))return {data:false};
          throw new Error('RPC no prevista en prueba');
        },from(table){let head=false,update=false;const filters=[];calls.push(table);const q={
          select(fields,options){head=!!options?.head;if(table==='ajustes_inventario'&&(fields!=='id'||!head||options?.count!=='exact'))throw new Error('La alerta debe consultar únicamente el conteo');return q;},
          eq(column,value){filters.push([column,value]);return q;},in(){return q;},is(){return q;},order(){return q;},limit(){return q;},
          update(value){if(table!=='kora_notifications')throw new Error('Mutación de negocio prohibida en la prueba');writes.push(table);update=true;readAt=value.read_at;return q;},
          then(ok,bad){return Promise.resolve(update?{error:null}:head?(table==='ajustes_inventario'?(fail?{error:{message:'Error ficticio'}}:{count:rows.filter(estado=>filters.every(([column,value])=>column==='estado'&&estado===value)).length}):{count:table==='kora_incidents'?1:0}):{data:[{id:'aviso-ficticio',type:'incident_assigned',title:'Aviso ficticio',message:'Prueba',incident_id:'00000000-0000-0000-0000-000000000001',created_at:'2026-01-01T12:00:00Z',read_at:readAt}]}).then(ok,bad);}
        };return q;}};
      });
      await page.addScriptTag({content:await readFile('creditek/erp/kora-notifications.js','utf8')});
      await page.evaluate(rol=>KoraNotifications.mount({sb,profile:{id:'usuario-ficticio',activo:true,rol}}),rol);
      await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').textContent==='3');
      await page.locator('[data-kora-notifications]').click();
      const adjustment=page.locator('[data-pending="inventory-adjustments"]');
      assert.match(await adjustment.textContent(),/2 · Ajustes de inventario por revisar/);
      assert.match(await adjustment.textContent(),/no aplica ajustes/);
      await page.locator('[data-kora-notifications-read-all]').click();
      await page.waitForFunction(()=>document.querySelector('[data-kora-notifications-summary]').textContent.includes('0 avisos sin leer'));
      assert.equal(await page.locator('[data-kora-notification-count]').textContent(),'3');
      await page.evaluate(()=>{fail=true;document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));});
      await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').textContent==='!');
      assert.match(await adjustment.textContent(),/Por comprobar/);
      assert.match(await adjustment.textContent(),/Último conteo: 2/);
      await page.evaluate(()=>{fail=false;rows=['rechazado','rechazado','autorizado','pendiente'];document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));});
      await page.waitForFunction(()=>document.querySelector('[data-kora-notification-count]').textContent==='2');
      assert.match(await adjustment.textContent(),/1 · Ajustes de inventario por revisar/);
      await page.evaluate(()=>{rows=['rechazado','rechazado','autorizado','rechazado'];document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));});
      await page.waitForFunction(()=>!document.querySelector('[data-pending="inventory-adjustments"]'));
      assert.equal(await page.locator('[data-kora-notification-count]').textContent(),'1','conserva las otras colas');
      await page.evaluate(()=>{rows=['pendiente'];document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));});
      await page.waitForFunction(()=>!!document.querySelector('[data-pending="inventory-adjustments"]'));
      assert.deepEqual(await page.evaluate(()=>writes),['kora_notifications']);
      assert.equal(await page.evaluate(()=>calls.some(name=>name==='autorizar_ajuste')),false);
      await adjustment.click();
      await page.waitForURL('https://kora.test/creditek/erp/ajustes.html#seccionCola');
      await page.close();
    }
  }finally{await browser.close();}
});

test('la rectificación de Corozal aparece primero y abre la sección de autorización', async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:700}});
    await page.route('https://kora.test/**', route => route.fulfill({
      contentType:'text/html',
      body:'<button data-kora-notifications>Campana</button><h2 id="rectificarCorozal">Rectificación de Corozal</h2>',
    }));
    await page.goto('https://kora.test/creditek/erp/dashboard.html');
    await page.addScriptTag({content:await readFile('creditek/erp/kora-notifications.js','utf8')});
    await page.evaluate(() => {
      const sb = {
        rpc: async name => ({data: {
          es_controlador_financiero:false,
          puede_autorizar_venta_excepcional:false,
          listar_confirmaciones_deuda:{diarias:[],diferencias:[]},
          conteos_pendientes_cantidad:0,
          inventario_fotos_pendientes_cantidad:0,
          listar_rectificaciones_corozal:[{estado:'pendiente'}],
        }[name]}),
        from() {
          let count=false;
          const query={
            select(_fields,options){count=!!options?.head;return query;},
            eq(){return query;},in(){return query;},order(){return query;},limit(){return query;},
            then(ok,bad){return Promise.resolve(count?{count:1}:{data:[]}).then(ok,bad);},
          };
          return query;
        },
      };
      KoraNotifications.mount({sb,profile:{id:'6de0ad26-64af-4966-8cd9-d468880af627',rol:'gerencia',activo:true}});
    });
    await page.locator('[data-kora-notifications]').click();
    const first=page.locator('[data-pending]').first();
    assert.equal(await first.getAttribute('data-pending'),'corozal-cash-correction');
    assert.match(await first.textContent(),/1 · Rectificación del cierre de Corozal por autorizar/);
    await first.click();
    await page.waitForURL('https://kora.test/creditek/erp/ajustes-gerencia.html#rectificarCorozal');
  } finally {
    await browser.close();
  }
});
