const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  for(const width of [390,1440]){
   const page=await browser.newPage({viewport:{width,height:850}});
   page.setDefaultTimeout(3500);
   const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',route=>route.abort());
   await page.setContent(fs.readFileSync('creditek/erp/creditos-cartera.html','utf8').replace(/<script[\s\S]*?<\/script>/g,''));
   await page.evaluate(()=>{
    const rows=['alo','payjoy','krediya','otra'].map((plataforma,i)=>({id:String(i),plataforma,external_credit_id:'00'+i,cliente_nombre:'Ejemplo',status:'active',outstanding_amount:1000,original_amount:1000,origen_codigo:'uno',tienda:'Ejemplo'}));
    const query={select(){return this},eq(){return this},order(){return this},maybeSingle(){return {data:{}}},range(){return {data:rows}}};
    window.creditekSidebar={perfil:{rol:'admin_tienda'},sb:{from(name){return name==='credit_collection_events'?{...query,range(){return {data:[]}}}:query},async rpc(name,args){
     if(name==='cobra_quality_operator')return {data:true};
     if(name!=='cartera_consultar_canales_credito')throw Error(name);
     const channels={alo:['call'],payjoy:['whatsapp'],krediya:['call','whatsapp'],otra:[]}[args.p_financiera];
     if(!rows.some(x=>x.plataforma===args.p_financiera&&x.external_credit_id===args.p_contrato))throw Error('crossed contract');
     return {data:{channels,status:channels.length?'verified':'needs_review'}};
    }}};
   });
   for(const file of ['creditos-cartera-domain.js','creditos-cartera-app.js'])await page.addScriptTag({path:'creditek/erp/'+file});
   await page.locator('[data-permiso]').first().waitFor();
   for(const [i,text] of ['WhatsApp sin permiso · Llamada autorizada','WhatsApp autorizado · Llamada sin permiso','WhatsApp autorizado · Llamada autorizada','Por verificar'].entries()){
    await page.locator('[data-permiso="00'+i+'"]').first().click();
    await page.locator('#canalesResultado').filter({hasText:text}).waitFor();
   }
   assert.equal(await page.locator('[data-action=payment]').count(),0);
   assert.deepEqual(errors,[]);
   console.log('OK',width);
   await page.close();
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
