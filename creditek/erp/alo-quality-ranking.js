(function(root){
'use strict';
const headers=['NOM TIENDA','Meta FPD7.','FPD7 Corte','Venta FPD7 Corte','% FPD7 Corte','% Calidad'];
function fromRows(rows){
 if(!Array.isArray(rows)||rows.length<2||rows.length>10001||!headers.every((label,i)=>rows[0][i]===label))
  throw Error('Se requiere el informe de Aló con tienda, meta FPD7, casos y ventas evaluadas.');
 const seen=new Set(),ranking=[];
 for(const row of rows.slice(1)){
  if(!row.length||row.every(cell=>cell===null||cell===''))continue;
  const [store,goal,cases,sales,reported]=row;
  if(typeof store!=='string'||!store.trim()||seen.has(store.trim())||
     !Number.isFinite(goal)||goal<0||goal>1||!Number.isSafeInteger(cases)||!Number.isSafeInteger(sales)||
     cases<0||sales<cases||!Number.isFinite(reported)||reported<0||reported>1||
     (sales&&Math.abs(cases/sales-reported)>0.0001))throw Error('Revisa los conteos, porcentajes o tiendas repetidas del informe de Aló.');
  seen.add(store.trim());const rate=sales?cases/sales:null;
  ranking.push({store:store.trim(),goal,cases,sales,rate,meets:rate===null?null:rate<=goal});
 }
 if(!ranking.length)throw Error('El informe de Aló está vacío.');
 return ranking.sort((a,b)=>(b.rate??-1)-(a.rate??-1)||a.store.localeCompare(b.store,'es'));
}
const api={fromRows};
if(typeof module==='object'&&module.exports)module.exports=api;else root.AloQualityRanking=api;
})(globalThis);
