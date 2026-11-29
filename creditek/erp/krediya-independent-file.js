(function(root){
'use strict';
// Build a reviewable request from the same bytes used for its hash. This
// browser-side check does not authenticate the source or validate the server.
const R=typeof module!=='undefined'&&module.exports?require('./krediya-independent-review.js'):root.KoraKrediyaIndependentReview;
const X=typeof module!=='undefined'&&module.exports?require('./vendor/cobra-krediya/xlsx-0.20.3.full.min.js'):root.XLSX;
const B=typeof module!=='undefined'&&module.exports?require('./krediya-xlsx-bound.js'):root.KoraKrediyaXlsxBound;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function prepare({bytes,name,cohort,cutoff,requestId,cryptoApi=globalThis.crypto}){
 if(!(bytes instanceof Uint8Array)||!bytes.byteLength||bytes.byteLength>5*1024*1024||typeof name!=='string'||!name.trim()||name.length>180||/[\x00-\x1f\x7f]/.test(name)||!/\.xlsx$/i.test(name)||!UUID.test(requestId||'')||!cryptoApi?.subtle)throw Error('Archivo o solicitud inválidos.');
 // Copy before hashing or parsing so callers cannot mutate an in-flight cut.
 const frozen=Uint8Array.from(bytes);B.inspect(frozen);const digest=await cryptoApi.subtle.digest('SHA-256',frozen);
 const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
 const book=X.read(frozen,{type:'array',sheetRows:10002,cellDates:false,cellFormula:true});
 if(book.SheetNames.length!==1)throw Error('El archivo debe contener una sola hoja.');
 const sheet=book.Sheets[book.SheetNames[0]],ref=sheet['!fullref']||sheet['!ref'];if(!ref)throw Error('La hoja está vacía.');
 const range=X.utils.decode_range(ref);
 if(range.s.r!==0||range.s.c!==0||range.e.r>10000||range.e.c>100||Object.entries(sheet).some(([k,v])=>!k.startsWith('!')&&v?.f))throw Error('Tabla inválida o con fórmulas.');
 const matrix=X.utils.sheet_to_json(sheet,{header:1,raw:true,defval:null,range:0,blankrows:true}),result=R.review(matrix,{cohort,cutoff});
 const rows=result.observations.map(r=>Object.freeze({credit:r.contract,store:r.store,created:r.created,customer:r.customer,document:r.document,financed_cents:r.financedCents,fee_cents:r.feeCents,total:r.totalInstallments,cycled:r.cycled,paid:r.paid,overdue:r.reportedOverdue,status:r.state==='cancelled'?'cancelled_approved':'signed_approved'}));
 return Object.freeze({p_request:requestId,p_hash:hash,p_cohort:cohort+'-01',p_cutoff:cutoff,p_source_name:name.trim(),p_rows:Object.freeze(rows),totals:Object.freeze({...result.totals}),warnings:Object.freeze([...result.warnings])});
}
const api={prepare};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.KoraKrediyaIndependentFile=api;
})(typeof window!=='undefined'?window:globalThis);
