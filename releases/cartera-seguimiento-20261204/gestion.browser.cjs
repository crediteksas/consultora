const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 const page=await browser.newPage();await page.setContent('<main></main>');
 await page.addScriptTag({path:'creditek/erp/krediya-independent-management.js'});
 await page.evaluate(()=>{
  const types=['holder_unreachable','ref1_unreachable','ref2_unreachable'];
  const events=types.map((event_type,i)=>({event_type,id:i+1,note:'Prueba',channel:'internal'}));
  const connection={payjoyAvailable:true,withIndependent:handler=>handler({rpc:async(name,args)=>{
   if(name==='cobra_krediya_independent_event_history')return {data:{items:events,has_more:false,next_after:null}};
   if(name==='cartera_krediya_verificar_pago'){events.push({event_type:'payment_verified',id:4,note:JSON.stringify({referencia:args.p_reference,fecha:args.p_date,pesos:args.p_amount}),channel:'platform'});return {data:{id:4,payment_created:false,duplicate:false}};}
   throw Error('Unexpected route');
  }})};
  window.KoraIndependentManagement.open({host:document.querySelector('main'),connection,customer:{cutId:'00000000-0000-4000-a000-000000000001',credit:'testcredit',sourceKind:'independent',reportedStore:'Tienda ficticia'}});
 });
 await page.getByText('No contactable · titular y dos referencias sin contacto').waitFor();
 await page.getByText('Verificar pago registrado en KrediYA').click();
 await page.getByLabel('Referencia de la financiera').fill('TEST-01');await page.getByLabel('Fecha de pago').fill('2026-12-01');await page.getByLabel('Valor comprobado').fill('12000');
 await page.getByRole('button',{name:'Guardar verificación'}).click();
 await page.getByText('Verificación guardada en el historial.').waitFor();
 assert.match(await page.locator('dialog').innerText(),/TEST-01/);
 console.log('Interfaz verificada con datos ficticios: contacto, comprobante e historial.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
