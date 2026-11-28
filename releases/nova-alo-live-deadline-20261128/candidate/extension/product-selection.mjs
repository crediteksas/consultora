// Operates only the portal's public product select. It does not issue API
// requests or read framework/session state. The portal handles its own change.
export function chooseProductFromDOM(id){
 if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(id))return false;
 for(const s of document.querySelectorAll('select[data-testid^="payments-product-select-"]')){
  const r=s.getBoundingClientRect(),style=getComputedStyle(s);
  if(r.width<=0||r.height<=0||r.right<=0||r.bottom<=0||r.x>=innerWidth||r.y>=innerHeight||style.display==='none'||style.visibility==='hidden')continue;
  const x=Math.max(1,r.x)+Math.min(r.width,innerWidth-Math.max(1,r.x))/2,y=Math.max(1,r.y)+Math.min(r.height,innerHeight-Math.max(1,r.y))/2;
  if(document.elementFromPoint(x,y)!==s)continue;
  const values=[...s.options].filter(o=>!o.disabled&&o.value).map(o=>o.value);
  if(values.length>20||new Set(values).size!==values.length||!values.includes(id))return false;
  if(s.value!==id){s.value=id;s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}));}
  return s.value===id;
 }return false;
}
export async function selectProduct(command,id){
 const expression='('+chooseProductFromDOM.toString()+')('+JSON.stringify(id)+')';
 return (await command('Runtime.evaluate',{expression,returnByValue:true})).result?.value===true;
}
