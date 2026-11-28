export const ORIGIN='https://pagos.alocredit.co';
export const HOST='com.creditek.nova_alo';
export const NO_ACTIVE='El cliente no tiene obligaciones activas registradas.';
export function isPortal(url){try{return new URL(url).origin===ORIGIN;}catch{return false;}}
export function debtRequest(request,document){
 if(request?.url!==ORIGIN+'/api/debt'||request.method!=='POST')return null;
 if(typeof request.postData!=='string'||request.postData.length>8192)return false;
 try{
  // Inspect only the locator and type for correlation. Never copy postData,
  // headers, CAPTCHA tokens, cookies or authentication into application state.
  const b=JSON.parse(request.postData);return b?.dni===document&&b.doc_type==='CC';
 }catch{return false;}
}
export function safeDebt(status,body){
 if(!body||typeof body!=='object'||Array.isArray(body))return {};
 if(status===404)return body.error===NO_ACTIVE&&!Object.hasOwn(body,'products')?{error:NO_ACTIVE}:{};
 if(status!==200||body.error||!Array.isArray(body.products)||body.products.length>20)return {};
 if(body.products.some(p=>!p||!['string','number'].includes(typeof p.product_id)||!/^[A-Za-z0-9_-]{1,128}$/.test(String(p.product_id)))||new Set(body.products.map(p=>String(p.product_id))).size!==body.products.length)return {};
 return {products:body.products.map(p=>({product_id:p.product_id,payment_in_progress:p.payment_in_progress===true}))};
}
export function detailRequest(request,document){
 if(request?.url!==ORIGIN+'/api/debt/details'||request.method!=='POST')return null;
 if(typeof request.postData!=='string'||request.postData.length>8192)return false;
 try{const b=JSON.parse(request.postData);if(b.dni!==document||b.doc_type!=='CC'||!['string','number'].includes(typeof b.product_id)||!/^[A-Za-z0-9_-]{1,128}$/.test(String(b.product_id)))return false;return String(b.product_id);}catch{return false;}
}
export function safeDetailBody(status,body){
 if(status!==200||!body||typeof body!=='object'||Array.isArray(body))return {};
 const number=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e12?v:null;
 return {repayment_amount:number(body.repayment_amount),minimumPayment:number(body.minimumPayment),expiration_date:typeof body.expiration_date==='string'&&body.expiration_date.length<=40?body.expiration_date:null,daysOverdue:Number.isSafeInteger(body.daysOverdue)&&body.daysOverdue>=0&&body.daysOverdue<=36500?body.daysOverdue:null};
}
