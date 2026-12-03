'use strict';
importScripts('vendor/fflate/fflate-0.8.2.min.js','krediya-xlsx-bound.js?v=1.1.0','vendor/cobra-krediya/xlsx-0.20.3.full.min.js','payjoy-cut-domain.js?v=1');
self.onmessage = async ({data}) => {
  try {
    const bytes = new Uint8Array(data.bytes);
    self.KoraKrediyaXlsxBound.inspectPayjoy(bytes);
    const book = self.XLSX.read(bytes, {type:'array',cellDates:false,cellStyles:false,bookVBA:false});
    if (book.SheetNames.length !== 1 || book.Workbook?.WBProps?.date1904)
      throw Error('Se requiere el formato de cartera PayJoy de una hoja.');
    const sheet = book.Sheets[book.SheetNames[0]];
    const snapshot = self.PayjoyReview.inspect(self.PayjoyReview.rowsFromWorksheet(sheet,self.XLSX),data.cutoff);
    const rows = snapshot.items.map(({device,financeOrder,origin,saleDate,dueDates,installmentPesos,reportedScheduled,reportedMissing,sourceRow}) =>
      ({device,financeOrder,store:origin,saleDate,dueDates,installmentPesos,reportedScheduled,reportedMissing,sourceRow}));
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
    self.postMessage({rows,hash});
  } catch(error) {
    self.postMessage({error:error.message});
  }
};
