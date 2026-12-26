import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium, webkit} from '@playwright/test';

const incidentId = '00000000-0000-4000-8000-000000000001';
const resolution = 'Se corrigió el registro de prueba.';
const comment = 'La unidad quedó separada.';

function setupStore({incidentId, resolution, comment, scenario}) {
  document.querySelector('#app').classList.remove('hidden');
  document.body.classList.add('kora-product-page');
  const manager = scenario === 'gerencia';
  const perfil = manager ? {id:'manager', rol:'gerencia'} : {id:'store', rol:'admin_tienda'};
  const closed = '2026-12-26T17:17:00.000Z';
  const replied = '2026-12-26T17:16:00.000Z';
  const incident = {
    id:incidentId, user_id:'store', user_name_snapshot:'Tienda', title:'Prueba de audio',
    incident_code:'KORA-PRUEBA', status:'cerrado', priority:'media', module:'MI TIENDA',
    description:'Falla de audio', attempted_action:'Venta', page_name:'Prueba',
    created_at:'2026-12-24T14:00:00.000Z', updated_at:closed, closed_at:closed,
    resolved_at:closed, resolution_summary:resolution, assigned_to:'manager', fixed_version:'3.4.0'
  };
  // Un historial largo mantiene el comentario fuera de pantalla al abrir el detalle.
  const history = Array.from({length:24}, (_, i) => ({
    id:90+i, incident_id:incidentId, event_type:'evidence_added',
    created_at:new Date(Date.UTC(2026,11,24,15,i)).toISOString()
  }));
  history.push({id:123, incident_id:incidentId, event_type:'status_changed', created_at:closed,
    new_value:{status:'cerrado', resolution_summary:resolution}});
  const reply = {id:'00000000-0000-4000-8000-000000000111', incident_id:incidentId, author_user_id:'manager',
    author_name_snapshot:'Gerencia', body:comment, is_internal:false, created_at:replied};
  const notice = {user_id:perfil.id, incident_id:incidentId, read_at:null};
  const rows = {
    kora_incidents:[incident], kora_incident_history:history, kora_incident_comments:[reply], perfiles:[],
    kora_notifications:[
      {...notice, id:'closure', type:'incident_resolved', metadata:{resolution, closure_event:'123', closed_at:closed},
        deduplication_key:'status:'+incidentId+':cerrado:123', created_at:closed},
      {...notice, id:'reply', type:'incident_comment', metadata:{}, deduplication_key:'comment:'+reply.id, created_at:replied},
      {...notice, id:'later', type:'incident_resolved', metadata:{resolution, closure_event:'124'},
        deduplication_key:'status:'+incidentId+':cerrado:124', created_at:'2026-12-26T17:18:00.000Z'},
      {...notice, id:'unseen', type:'incident_comment', metadata:{}, deduplication_key:'comment:missing', created_at:replied}
    ]
  };
  window.writes = [];
  const sb = {
    async rpc(name) {
      if (name === 'kora_incident_metrics') return {data:{}};
      if (name === 'kora_incident_has_permission') return {data:manager};
      throw Error('RPC inesperada: '+name);
    },
    from(table) {
      let patch;
      const filters = [];
      const query = {
        select(){return query;}, order(){return query;}, limit(){return query;},
        eq(k,v){filters.push(row => row[k]===v); return query;},
        is(k,v){return query.eq(k,v);},
        in(k,values){filters.push(row => values.includes(row[k])); return query;},
        update(values){patch=values; return query;},
        async then(resolve) {
          if (table === 'kora_incident_comments' && scenario === 'error') {
            return resolve({error:{message:'No se pudieron cargar los comentarios'}});
          }
          const selected = rows[table].filter(row => filters.every(predicate => predicate(row)));
          if (patch) {
            window.writes.push({table, patch, ids:selected.map(row => row.id)});
            selected.forEach(row => Object.assign(row, patch));
          }
          return resolve({data:structuredClone(selected), error:null});
        }
      };
      return query;
    }
  };
  window.creditekSidebar = {sb, perfil};
}

test('incidencias: solo el reportante marca como leída cada respuesta que ve', async t => {
  const browser = process.env.KORA_TEST_BROWSER === 'webkit'
    ? await webkit.launch({headless:true}) : await chromium.launch({channel:'chrome', headless:true});
  t.after(() => browser.close());
  const html = (await readFile('creditek/erp/incidencias.html','utf8'))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>|<link\b[^>]*>/gi,'');
  const url = 'https://kora.test/creditek/erp/incidencias.html?id='+incidentId;
  for (const scenario of ['tienda','gerencia','error','regreso','oculta']) {
    await t.test(scenario, async t => {
      const page = await browser.newPage({viewport:{width:1366,height:702}, reducedMotion:'reduce'});
      t.after(() => page.close());
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => {
        if (route.request().url()===url) return route.fulfill({contentType:'text/html',body:html});
        errors.push(route.request().url());
        return route.abort();
      });
      await page.goto(url);
      await page.addStyleTag({path:'design-system/components/kora-incident-center.css'});
      await page.evaluate(setupStore,{incidentId, resolution, comment, scenario});
      if (scenario === 'oculta') await page.evaluate(()=>Object.defineProperty(document,'hidden',{value:true,configurable:true}));
      await page.addScriptTag({path:'creditek/erp/kora-incident-management.js'});
      await page.addScriptTag({path:'creditek/erp/incidencias-app.js'});
      const writes = () => page.evaluate(() => window.writes);
      const render = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      const inView = node => node.getBoundingClientRect().top < innerHeight && node.getBoundingClientRect().bottom > 0;
      if (scenario==='error') {
        await page.getByText('No se pudieron cargar los comentarios').waitFor();
      } else if (scenario==='regreso' || scenario==='oculta') {
        await page.locator('[data-detail-content]').getByText(resolution).waitFor();
        await render();
        if (scenario==='regreso') await page.locator('[data-incident-back]').click();
      } else {
        const reply = page.locator('[data-incident-comments] p').filter({hasText:comment});
        await reply.waitFor();
        assert.equal(await reply.evaluate(inView),false);
        if (scenario==='tienda') {
          const answer = page.locator('[data-detail-content]').getByText(resolution);
          await answer.waitFor();
          assert.equal(await answer.evaluate(inView),true);
          assert.equal(await page.locator('[data-detail-content] p').first().textContent(),resolution);
          await page.waitForFunction(() => window.writes.length>0);
          await render();
          assert.deepEqual((await writes()).map(write => write.ids), [['closure']]);
        }
        await reply.scrollIntoViewIfNeeded();
        assert.equal(await reply.evaluate(inView),true);
        if (scenario==='tienda') await page.waitForFunction(() => window.writes.length>1);
      }
      if (scenario!=='tienda') await page.evaluate(() => new Promise(done => setTimeout(done,850)));
      await render();
      const recorded = await writes();
      assert.deepEqual(recorded.map(write => write.ids), scenario==='tienda' ? [['closure'],['reply']] : []);
      for (const {table,patch} of recorded) {
        assert.equal(table,'kora_notifications');
        assert.deepEqual(Object.keys(patch),['read_at']);
        assert.ok(Number.isFinite(Date.parse(patch.read_at)));
      }
      assert.deepEqual(errors,[]);
    });
  }
});
