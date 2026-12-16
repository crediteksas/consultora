import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {chromium,webkit} from '@playwright/test';
const require=createRequire(import.meta.url),XLSX=require('xlsx');
const account={id:'fixture-month',cuenta_referencia:'Banco ficticio 0001',mes:'2026-01-01',archivo:'ficticio.pdf',archivo_sha256:'a'.repeat(64),contenido_sha256:'b'.repeat(64),cantidad:3,abonos:[{key:'01-3',amount:'47.25',date:'2026-01-03',description:'PAGO DE PROV MEICO S.A.',source:'ficticio.pdf',page:1},{key:'01-1',amount:'100.25',date:'2026-01-02',description:'PAGO DE PROV PAYJOY COLOMBIA',source:'ficticio.pdf',page:1},{key:'01-2',amount:'20.50',date:'2026-01-03',description:'PAGO DE PROV ALO CREDIT SAS',source:'ficticio.pdf',page:1}]};
async function setup(page,{session=true,active=true,large=false,integrated=false,fixture=account}={}){
 await page.route('**/*',route=>route.abort());
 let html=await readFile('creditek/erp/banco-creditek.html','utf8');html=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'');await page.setContent(html);
 await page.evaluate(({account,session,active,large})=>{
  const id='6de0ad26-64af-4966-8cd9-d468880af627';
  if(large){account.abonos=Array.from({length:1501},(_,i)=>({...account.abonos[1],key:'fiction-'+i,amount:'0.01'}));account.cantidad=1501;}
  window.__reads=[];window.__writes=[];window.__fail=false;window.__delay=0;
  window.__KORA_ENV__={KORA_ERP_SUPABASE_URL:'https://fiction.invalid',KORA_ERP_SUPABASE_ANON_KEY:'fiction'};
  window.KoraBankReview={reset(){}};
  window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:session?{user:{id}}:null}}),onAuthStateChange(cb){window.__auth=cb;}},from(table){
   window.__reads.push(table);const q={select(){return q},order(){return q},eq(){return q},maybeSingle:async()=>({data:null}),single:async()=>({data:{id,rol:'gerencia',activo:active}}),range:async(a,b)=>{
    if(window.__delay)await new Promise(r=>setTimeout(r,window.__delay));
    if(window.__fail)return {error:{message:'Fallo ficticio'}};
    const data=table==='ingresos_plataformas_extractos'?[account]:table==='cobros_deposits'?[{id:'manual',plataforma:'payjoy',importe:'100.25',fecha:null,estado:'activo'}]:[];
    return {data:data.slice(a,b+1),count:data.length};
   }};for(const method of ['insert','update','delete','upsert'])q[method]=()=>{window.__writes.push(method);throw Error('Escritura prohibida');};return q;},rpc(){window.__writes.push('rpc');throw Error('RPC prohibida');}})};
 },{account:fixture,session,active,large});
 for(const f of ['node_modules/xlsx/dist/xlsx.full.min.js','creditek/erp/reportes-financieros-domain.js','creditek/erp/ingresos-plataformas-domain.js','creditek/erp/ingresos-plataformas-informe.js','creditek/erp/reportes-financieros.js'])await page.addScriptTag({content:await readFile(f,'utf8')});
 if(integrated)await page.addScriptTag({content:await readFile("creditek/erp/banco-creditek.js","utf8")});
 else await page.evaluate(()=>window.KoraBankIncome(window.supabase.createClient()));
}
async function query(page){
 await page.waitForSelector('#app.show');
 assert.equal(await page.locator('#bankIncome').evaluate(panel=>panel.open),true);
 assert.equal(await page.locator('#incomePlatform').inputValue(),'');
 assert.equal(await page.locator('#load').isVisible(),true);
 await page.fill('#from','2026-01-01');await page.fill('#to','2026-02-28');
 assert.equal(await page.evaluate(()=>window.__reads.includes('ingresos_plataformas_extractos')),false);
 await page.click('#load');await page.waitForFunction(()=>!document.querySelector('[data-export="ingresos"]').disabled);
 assert.equal(await page.locator('#preview h2').first().textContent(),'Abonos según extractos');
}
function importe(text){
 const value=text.replace(/(?:COP|\$|\s)/g,'');
 assert.match(value,/^\d{1,3}(?:\.\d{3})*,\d{2}$/);
 return Number(value.replaceAll('.','').replace(',','.'));
}
async function bruto(page){
 const first=page.locator('#preview .cards article').first();
 assert.match(await first.textContent(),/^Abonos del extracto/);
 return importe(await first.locator('strong').textContent());
}
async function abrirLibro(page,count){
 const summary=page.locator('#preview summary').filter({hasText:'Libro completo'});
 assert.equal(await summary.textContent(),'Libro completo · '+count+' registros');
 const panel=summary.locator('..');
 if(!await panel.evaluate(element=>element.open))await summary.click();
 return panel;
}
async function leerPagina(panel){
 const records=await panel.locator('table').evaluate(table=>{
  const headers=[...table.tHead.rows[0].cells].map(c=>c.textContent.trim());
  return [...table.tBodies[0].rows].map(row=>[row.cells[headers.indexOf('Línea')].textContent,row.cells[headers.indexOf('Importe COP')].textContent]);
 });
 return records.map(([id,value])=>[id,importe(value)]);
}
for(const [name,engine] of [['Chrome',chromium],['WebKit',webkit]])test(name+': período, plataforma, centavos, Excel, reintento y móvil sin escrituras',async()=>{
 const browser=await engine.launch(name==='Chrome'?{channel:'chrome',headless:true}:{headless:true});try{
  const p=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true}),errors=[];p.on('pageerror',e=>errors.push(e.message));await setup(p);await query(p);
  assert.equal(await bruto(p),168);
  assert.equal(importe(await p.locator('#preview .cards article').filter({hasText:'Recibido de plataformas'}).locator('strong').textContent()),120.75);
  assert.match(await p.locator('#preview').textContent(),/Faltan extractos: 2026-02/);
  assert.deepEqual(await p.evaluate(()=>[...new Set(window.__reads)].sort()),['ingresos_plataformas_extractos','perfiles']);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const [download]=await Promise.all([p.waitForEvent('download'),p.click('[data-export="ingresos"]')]);
  const wb=XLSX.read(await readFile(await download.path()),{type:'buffer'}),summary=XLSX.utils.sheet_to_json(wb.Sheets['Por plataforma']);
  assert.equal(await bruto(p),XLSX.utils.sheet_to_json(wb.Sheets['Leer primero'])[0]['Total bruto COP']);
  const ledger=await abrirLibro(p,3);
  assert.deepEqual(await leerPagina(ledger),XLSX.utils.sheet_to_json(wb.Sheets['Libro completo']).map(r=>[r['Línea'],r['Importe COP']]));
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(summary[0]['Total recibido COP'],100.25);assert.equal(summary[1]['Total recibido COP'],20.5);
  assert.equal(XLSX.utils.sheet_to_json(wb.Sheets['Abonos del extracto']).length,2);
  assert.equal(XLSX.utils.sheet_to_json(wb.Sheets['Abonos Meico']).length,1);
  assert.equal(XLSX.utils.sheet_to_json(wb.Sheets['Meico por mes']).at(-1)['Meico COP'],47.25);
  await p.selectOption('#incomePlatform','meico');await p.click('#load');await p.locator('#results').waitFor();
  assert.equal(importe(await p.locator('#preview .cards article strong').textContent()),47.25);
  assert.doesNotMatch(await p.locator('#preview').textContent(),/PayJoy/);
  await p.selectOption('#incomePlatform','alo');assert.equal(await p.locator('#results').isHidden(),true);await p.click('#load');await p.locator('#results').waitFor();
  assert.equal(importe(await p.locator('#preview .cards article strong').textContent()),20.50);
  await p.evaluate(()=>window.__fail=true);await p.click('#load');await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('No se generó'));assert.equal(await p.locator('#results').isHidden(),true);
  await p.evaluate(()=>window.__fail=false);await p.click('#load');await p.locator('#results').waitFor();
  await p.setViewportSize({width:1365,height:900});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.KORA_TEST_SCREENSHOTS==='1')await p.screenshot({path:`releases/ingresos-plataformas-20261211/${name.toLowerCase()}-ficticio.png`,fullPage:true});
  assert.deepEqual(await p.evaluate(()=>window.__writes),[]);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('sin sesión o perfil inactivo no consulta extractos',async()=>{const b=await chromium.launch({channel:'chrome',headless:true});try{for(const option of [{session:false},{active:false}]){const p=await b.newPage();await setup(p,option);await p.waitForFunction(()=>document.querySelector('#status').className==='error');assert.equal(await p.locator('#app').isHidden(),true);assert.equal((await p.evaluate(()=>window.__reads)).includes('ingresos_plataformas_extractos'),false);await p.close();}}finally{await b.close();}});
test('1501 abonos accesibles por páginas coinciden con el Excel sin nuevas consultas',async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true});
 try{
  const p=await b.newPage({viewport:{width:360,height:800},acceptDownloads:true});
  await setup(p,{large:true});await query(p);
  const reads=await p.evaluate(()=>window.__reads);
  assert.equal(await bruto(p),15.01);
  const ledger=await abrirLibro(p,1501);
  const page=ledger.getByLabel('Página de Libro completo',{exact:true});
  const prev=ledger.getByRole('button',{name:'Anterior',exact:true});
  const next=ledger.getByRole('button',{name:'Siguiente',exact:true});
  assert.equal(await page.inputValue(),'1');
  assert.equal(await page.locator('option').count(),51);
  assert.equal(await prev.isDisabled(),true);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await next.click();assert.equal(await page.inputValue(),'2');
  await prev.click();assert.equal(await page.inputValue(),'1');
  const visible=[];
  for(let n=1;n<=51;n++){
   if(n>1)await page.selectOption(String(n));
   const rows=await leerPagina(ledger);
   assert.equal(rows.length,n===51?1:30);
   visible.push(...rows);
  }
  assert.equal(await next.isDisabled(),true);
  assert.equal(await prev.isEnabled(),true);
  assert.equal(new Set(visible.map(([id])=>id)).size,1501);
  assert.equal(await bruto(p),15.01);
  const [file]=await Promise.all([p.waitForEvent('download'),p.click('[data-export="ingresos"]')]);
  const wb=XLSX.read(await readFile(await file.path()),{type:'buffer'});
  assert.equal(XLSX.utils.sheet_to_json(wb.Sheets['Abonos del extracto']).length,1501);
  assert.equal(await bruto(p),XLSX.utils.sheet_to_json(wb.Sheets['Leer primero'])[0]['Total bruto COP']);
  assert.deepEqual(visible,XLSX.utils.sheet_to_json(wb.Sheets['Libro completo']).map(r=>[r['Línea'],r['Importe COP']]));
  await p.selectOption('#incomePlatform','meico');
  assert.equal(await p.locator('#preview').textContent(),'');
  assert.equal(await p.locator('#results').isHidden(),true);
  assert.deepEqual(await p.evaluate(()=>window.__reads),reads);
  assert.deepEqual(await p.evaluate(()=>window.__writes),[]);
 }finally{await b.close();}
});
test('cerrar sesión durante la consulta descarta la respuesta y deshabilita exportación',async()=>{const b=await chromium.launch({channel:'chrome',headless:true});try{const p=await b.newPage();await setup(p);await query(p);await p.evaluate(()=>window.__delay=200);await p.click('#load');await p.evaluate(()=>window.__auth('SIGNED_OUT',null));await p.waitForFunction(()=>!document.querySelector('#load').disabled);assert.equal(await p.locator('#app').isHidden(),true);assert.equal(await p.locator('#results').isHidden(),true);assert.equal(await p.locator('[data-export="ingresos"]').isDisabled(),true);assert.equal(await p.locator('#preview').textContent(),'');}finally{await b.close();}});

test('Banco abre el informe y exógena queda dentro de Informes contables',async()=>{
 const read=name=>readFile('creditek/erp/'+name,'utf8');
 const bank=await read('banco-creditek.html'),accounting=await read('exogena.html');
 assert.match(bank,/id="bankIncome"/);
 assert.doesNotMatch(bank,/exogena.html/);
 assert.match(await read('banco-creditek.js'),/KoraBankIncome/);
 assert.match(accounting,/<h1>Informes contables<.h1>/);
 assert.match(accounting,/value="annual">Información exógena/);
 assert.doesNotMatch(accounting,/value="ingresos"/);
 for(const file of ['sidebar.js','kora-access-control.js'])assert.match(await read(file),/label: 'Informes contables', href: 'exogena.html'/);
});

test('el inicio real de Banco permite consultar sin navegar ni registrar movimientos',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  const p=await browser.newPage({viewport:{width:360,height:800}});
  await setup(p,{integrated:true});
  await p.waitForSelector('#bankIncome');
  assert.equal((await p.evaluate(()=>window.__reads)).includes('ingresos_plataformas_extractos'),false);
  const url=p.url();
  await query(p);
  assert.equal(p.url(),url);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(await p.evaluate(()=>window.__writes),[]);
 }finally{await browser.close();}
});

test('libro completo muestra abonos adicionales sin duplicar plataformas y oculta exportación sin cobertura',async()=>{
 const fixture=structuredClone(account);
 fixture.abonos.push({...fixture.abonos[1],key:'01-4',description:'TRANSFERENCIA DESDE NEQUI',amount:'1.20'},
  {...fixture.abonos[1],key:'01-5',description:'REV TRANSFERENCIA',amount:'2.40'});
 fixture.cantidad=fixture.abonos.length;
 const b=await chromium.launch({channel:'chrome',headless:true});
 try{
  const p=await b.newPage({acceptDownloads:true});
  await setup(p,{fixture});await query(p);
  const [file]=await Promise.all([p.waitForEvent('download'),p.click('[data-export="ingresos"]')]);
  const wb=XLSX.read(await readFile(await file.path()),{type:'buffer'}),rows=k=>XLSX.utils.sheet_to_json(wb.Sheets[k]);
  assert.equal(rows('Libro completo').length,5);
  assert.equal(rows('Libro por mes')[0]['Total COP'],171.60);
  assert.equal(rows('Libro por mes')[1].Cobertura,'Sin extracto');
  assert.equal(rows('Por identificar')[0]['Importe COP'],1.20);
  assert.equal(rows('Leer primero')[0]['Reversos y devoluciones COP'],2.40);
  assert.equal(rows('Leer primero')[0]['Total bruto COP'],171.60);
  assert.equal(await bruto(p),rows('Leer primero')[0]['Total bruto COP']);
  await p.fill('#from','2026-02-01');await p.click('#load');
  await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('Sin extractos'));
  assert(await p.locator('#results').isHidden());
  assert(await p.locator('[data-export="ingresos"]').isDisabled());
  assert.deepEqual(await p.evaluate(()=>window.__writes),[]);
 }finally{await b.close();}
});
