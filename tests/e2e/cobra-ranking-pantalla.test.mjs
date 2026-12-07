import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { resolve } from 'node:path';

const erp = file => resolve('creditek/erp', file);
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
async function fixture(t, width = 1440) {
  const browser = await chromium.launch({
    headless: true, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(6000);
  await page.setContent('<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main id="evolution-root"></main></body></html>');
  for (const file of ['cobra-evolution.css','cartera-ranking-ejecutivo.css'])
    await page.addStyleTag({ path: erp(file) });
  for (const file of ['krediya-metas.js','krediya-independent-ranking.js','krediya-ranking-source.js','cartera-ranking-ejecutivo.js','cobra-evolution-domain.js','cobra-evolution-ui.js'])
    await page.addScriptTag({ path: erp(file) });
  await page.evaluate(async ([previousId, currentId, operationId]) => {
    const coverage = { version: 1, invalid_dates: 0, items: [], months: [] };
    const state = window.rankingTest = { ranking: 0, requests: [], weekly: [], fail: false, hold: false, release: null };
    const meta = { id: currentId, cohort:'2025-10-01',cutoff:'2025-11-20',row_count:3,file_sha256:'a'.repeat(64),retired:false };
    const base = {store:'Tienda ficticia', status:'signed_approved', cycled:2, fee_cents:100000, financed_cents:1000000};
    const observations = [
      {...base, credit:'sim-001', customer:'Cliente de prueba', reported_overdue:1},
      {...base, credit:'sim-002', customer:'Cliente al día', reported_overdue:0},
      {...base, credit:'sim-003', customer:'Cliente anulado', status:'cancelled_approved', reported_overdue:0}
    ];
    const gateway = {
      listLegacy:async () => [],
      historicalCoverage:async () => coverage,
      rpc:async (name,args) => {
        if (name !== 'cobra_krediya_independent_read') throw Error('RPC inesperada: '+name);
        state.requests.push(args.p_dataset);
        if (args.p_dataset === 'krediya_cuts') {
          if (state.fail) return {data:{__cartera_error:true}};
          return {data:{items:[meta],has_more:false,next_after:null}};
        }
        if (args.p_dataset !== 'krediya_cut' || args.p_id !== meta.id) throw Error('Detalle inesperado');
        if (state.hold) await new Promise(resolve => {state.release=resolve;});
        return {data:{...meta,observations,has_more:false,next_after:null}};
      }
    };
    const weeklyMeta = [{id:currentId,cutoff:'2025-11-20'}, {id:previousId,cutoff:'2025-11-13'}]
      .map(cut => ({ ...cut,cohort_month:meta.cohort,row_count:1 }));
    await window.CobraEvolutionUI.start({
      coverageBook:async () => coverage,
      fundCapabilities:async () => ({authorizer:false}),
      fundBook:async () => ({fundings:[],actions:[],coverage}),
      withIndependent: async fn => { state.ranking++;return fn(gateway); },
      listCuts:async month => { state.weekly.push('list:'+month);return weeklyMeta; },
      loadCut:async key => {
        state.weekly.push(key);
        const overdue=key===currentId ? 1 : 0;
        return {...weeklyMeta.find(c=>c.id===key),observations:[{
          operation_id:operationId,contract:'sim-001',document:'123',customer:'Cliente de prueba',store:'Tienda ficticia',
          created:'2025-10-02',paid:0,cycled:overdue,overdue,total_installments:12,
          frequency:15,fee_cents:100000,financed_cents:1000000,cycled_cents:100000*overdue,arrears_cents:100000*overdue
        }]};
      }
    });
  }, [id(1),id(2),id(3)]);
  return page;
}

for (const width of [1440,390]) test('ranking al consultar, totales y detalle a ' + width + 'px', async t => {
  const page = await fixture(t,width);
  await page.getByRole('button',{name:'Ranking de tiendas',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>[window.rankingTest.ranking,window.rankingTest.requests]), [0,[]]);
  const result = page.locator('#ce-ranking-result');
  assert.match(await result.innerText(), /Pulsa Consultar/);
  await page.getByRole('button',{name:'Consultar',exact:true}).click();
  const row = result.locator('.exec-table tbody tr').filter({hasText:'Tienda ficticia'});
  await row.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.rankingTest.requests), ['krediya_cuts','krediya_cut']);
  const cells=await row.locator('td').allTextContents();
  assert.deepEqual(cells.slice(2,4), ['2','1']);
  assert.match(cells[4], /20[.]000/);
  assert.equal(cells[5],'1 / 2');
  assert.match(cells[6], /1[.]000/);
  await row.getByRole('button',{name:'Ver clientes'}).click();
  const detail = result.getByRole('dialog');
  await detail.waitFor();
  assert.match(await detail.innerText(),/Cliente de prueba/);
  assert.match(await detail.innerText(),/sim-001/);
  assert.match(await detail.innerText(),/1 cuota atrasada/);
  assert.equal(await detail.locator('.exec-client').count(),1);
  await detail.getByRole('button',{name:'Cerrar'}).click();
  const dimensions=await page.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.clientWidth]);
  assert.ok(dimensions[0]<=dimensions[1]+1,JSON.stringify(dimensions));
});

test('ranking permite reintentar e invalida la respuesta en vuelo al guardar un corte',async t=>{
  const page=await fixture(t);
  await page.getByRole('button',{name:'Ranking de tiendas',exact:true}).click();
  const consult=page.getByRole('button',{name:'Consultar',exact:true});
  const result=page.locator('#ce-ranking-result');
  await page.evaluate(()=>{window.rankingTest.fail=true;});
  await consult.click();
  await result.getByText('No se pudo consultar el ranking completo.').waitFor();
  await page.evaluate(()=>{window.rankingTest.fail=false;window.rankingTest.hold=true;});
  await consult.click();
  await page.waitForFunction(()=>typeof window.rankingTest.release==='function');
  await page.evaluate(()=>{window.CobraEvolutionUI.onCutSaved();window.rankingTest.hold=false;window.rankingTest.release();});
  await page.waitForFunction(()=>!document.querySelector('#ce-ranking-refresh').disabled);
  assert.match(await result.innerText(), /Pulsa Consultar/);
  assert.equal(await result.locator('table').count(),0);
  assert.equal(await page.evaluate(()=>window.rankingTest.ranking),2);
  await consult.click();
  await result.getByRole('button',{name:'Ver clientes'}).waitFor();
  assert.equal(await page.evaluate(()=>window.rankingTest.ranking),3);
  await page.evaluate(()=>window.CobraEvolutionUI.onCutSaved());
  assert.equal(await result.locator('table').count(),0);
  assert.equal(await page.evaluate(()=>window.rankingTest.ranking),3);
});

test('comparación semanal consulta mes, corte y comparación solo con cada botón',async t=>{
  const page=await fixture(t);
  const reads=()=>page.evaluate(()=>window.rankingTest.weekly);
  assert.deepEqual(await reads(),[]);
  await page.getByRole('button',{name:'Comparación semanal'}).click();
  const month=page.locator('#ce-month'),current=page.locator('#ce-current'),previous=page.locator('#ce-previous');
  await month.fill('2025-10');
  assert.deepEqual(await reads(),[]);
  await page.getByRole('button',{name:'Consultar cortes',exact:true}).click();
  await current.selectOption(id(2));
  assert.deepEqual(await reads(),['list:2025-10']);
  await page.getByRole('button',{name:'Consultar corte',exact:true}).click();
  await previous.selectOption(id(1));
  const expected=['list:2025-10',id(2)];
  assert.deepEqual(await reads(),expected);
  await page.getByRole('button',{name:'Consultar comparación'}).click();
  const row=page.locator('#ce-changes tr');
  await row.waitFor();
  assert.match(await row.innerText(),/Aumentaron las cuotas atrasadas/);
  expected.push(id(1));
  assert.deepEqual(await reads(),expected);
  await current.selectOption(id(1));
  assert.equal(await row.count(),0);
  assert.equal(await previous.locator('option').count(),0);
  await month.fill('2025-09');
  assert.equal(await current.locator('option').count(),0);
  assert.deepEqual(await reads(),expected);
});
