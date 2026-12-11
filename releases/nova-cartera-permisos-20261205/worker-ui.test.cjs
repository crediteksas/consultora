'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');const root=__dirname;
const form=fs.readFileSync(path.join(root,'workers/creditek-clientes/form.html'),'utf8');
const worker=fs.readFileSync(path.join(root,'workers/creditek-clientes/index.mjs'),'utf8').replace('import { WorkerEntrypoint } from "cloudflare:workers";','class WorkerEntrypoint {}')+'\nexport {recoveryPage,platformRenewalPage};\n';
const getWorker=()=>import('data:text/javascript;base64,'+Buffer.from(worker).toString('base64'));
for(const width of [390,1440])test(`eleccion de canales en registro y recuperacion se adapta en ${width}px sin enviar datos`,async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.NOVA_TEST_CHROME||undefined});
 const context=await browser.newContext({viewport:{width,height:844}});
 await context.route('**/*',route=>route.abort());
 try{
  const page=await context.newPage();await page.setContent(form,{waitUntil:'domcontentloaded'});
  assert.equal(await page.locator('#collectionControls').isHidden(),true);
  await page.evaluate(()=>{document.getElementById('formRegistro').classList.remove('form-hidden');document.getElementById('collectionControls').hidden=false;});
  // novaConfig is a lexical variable owned by the original form script, not window property.
  await page.evaluate(()=>{novaConfig={collection_consent_enabled:true};});
  assert.equal(await page.locator('#collectionWhatsapp').isChecked(),false);assert.equal(await page.locator('#collectionCall').isChecked(),false);
  await page.locator('#collectionBoth').click();assert.equal(await page.locator('#collectionWhatsapp').isChecked(),true);assert.equal(await page.locator('#collectionCall').isChecked(),true);
  assert.deepEqual(await page.evaluate(()=>collectionSelection().channels),['whatsapp','call']);
  await page.locator('#collectionControls summary').click();await page.locator('#collectionCall').uncheck();assert.deepEqual(await page.evaluate(()=>collectionSelection().channels),['whatsapp']);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const w=await getWorker(),recovery=await context.newPage();await recovery.setContent(w.recoveryPage,{waitUntil:'domcontentloaded'});
  assert.equal(await recovery.locator('#recoverCollectionControls').isHidden(),true);
  await recovery.evaluate(()=>{document.getElementById('authorization').hidden=false;document.getElementById('recoverCollectionControls').hidden=false;});
  assert.equal(await recovery.locator('#recoverCollectionWhatsapp').isChecked(),false);assert.equal(await recovery.locator('#recoverCollectionCall').isChecked(),false);
  await recovery.locator('#recoverCollectionBoth').click();assert.deepEqual(await recovery.evaluate(()=>recoverCollection().channels),['whatsapp','call']);
  await recovery.locator('#recoverCollectionControls summary').click();await recovery.locator('#recoverCollectionWhatsapp').uncheck();assert.deepEqual(await recovery.evaluate(()=>recoverCollection().channels),['call']);
  assert.equal(await recovery.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  // Network requests triggered by existing initialization are intercepted and aborted.
 }finally{await context.close();await browser.close();}
});
