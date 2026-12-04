(function(root){
'use strict';
function evaluate(cohort,cutoff,arrears,cycled){
 let limit=null,strict=false;
 if(cohort==='2026-10' && cutoff==='2026-12-01'){limit=215;strict=true;}
 else if(typeof cutoff==='string' && /^\d{4}-\d{2}-\d{2}$/.test(cutoff) && cutoff>='2026-12-04')limit=225;
 const comparable=limit!==null && Number.isSafeInteger(arrears) && arrears>=0 && Number.isSafeInteger(cycled) && cycled>0;
 let meets=null;
 if(comparable){
  const left=BigInt(arrears)*1000n,right=BigInt(cycled)*BigInt(limit);
  meets=strict?left<right:left<=right;
 }
 return {limit,strict,meets,label:limit===null?'Meta del corte sin confirmar':strict?'Menos de 21,5 %':'Máximo 22,5 %'};
}
const api={evaluate};if(typeof module==='object'&&module.exports)module.exports=api;else root.KoraKrediyaMetas=api;
})(globalThis);
