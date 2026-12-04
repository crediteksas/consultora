'use strict';
importScripts('vendor/fflate/fflate-0.8.2.min.js','krediya-xlsx-bound.js?v=1.1.0','vendor/cobra-krediya/xlsx-0.20.3.full.min.js','alo-quality-ranking.js');
self.onmessage=({data})=>{
 try{
  const bytes=new Uint8Array(data);
  self.KoraKrediyaXlsxBound.inspect(bytes);
  const book=self.XLSX.read(bytes,{type:'array',sheetRows:10002});
  if(book.SheetNames.length!==1)throw Error('Selecciona el informe de calidad de Aló de una hoja.');
  const sheet=book.Sheets[book.SheetNames[0]],range=self.XLSX.utils.decode_range(sheet['!fullref']||sheet['!ref']);
  if(range.s.r!==0||range.s.c!==0||range.e.r>10000||range.e.c!==5)throw Error('El informe de Aló no coincide con el formato esperado.');
  self.postMessage({ranking:self.AloQualityRanking.fromRows(self.XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:null}))});
 }catch(error){self.postMessage({error:error.message});}
};
