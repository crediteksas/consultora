import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const read = path => readFile(path, 'utf8');
const source = await read('creditek/erp/kora-report-export.js');
const context=vm.createContext({window:{},document:{dispatchEvent(){}},CustomEvent:function(){}});
vm.runInContext(source,context);
const {summaryTables,pdfDocument,typedCell}=context.window.KoraReportExport;
const {completeTable,totalValue}=context.window.KoraReportExport;

test('adaptadores nativos conservan números con centavos sin volverlos texto',()=>{
  assert.equal(typedCell(100000.25,'Valor COP').value,100000.25);
  assert.equal(typedCell(100000.25,'Valor COP').kind,'currency');
  assert.equal(typedCell(2.5,'Cantidad').kind,'number');
  assert.equal(typedCell(123456789,'Identificación').kind,'text');
});

test('totales declarados suman importes exactos, no precios ni saldos corridos; margen ponderado',()=>{
  const table={heading:'Venta',kind:'detail',headers:['Ref','Cantidad','Precio unitario','Facturado','Costo','Margen','Margen %','Saldo acumulado'],rows:[['A','1','$ 100','$ 100','$ 50','$ 50','50 %','$ 1.000'],['B','9','$ 100','$ 900','$ 810','$ 90','10 %','$ 1.900']],sumColumns:[1,3,4,5],currencyColumns:[3,4,5],ratios:[[6,5,3]]};
  const report=completeTable(table),footer=report.totalRows[0];
  assert.equal(footer[1],'10');assert.equal(footer[2],'');assert.equal(footer[7],'');
  assert.equal(typedCell(footer[3],'Facturado').value,1000);
  assert.equal(footer[6],'14 %');
  assert.equal(typedCell(totalValue(['$ 0,10','$ 0,20','-$ 0,05'],true).text,'Valor').value,.25);
  assert.deepEqual(JSON.parse(JSON.stringify(summaryTables([report])[0].rows)),[footer.filter((_,column)=>[0,1,3,4,5,6].includes(column))]);
});

test('totales desconocidos no son cero y deudas no se compensan entre terceros',()=>{
  const missing=completeTable({headers:['Producto','Cantidad','Valor'],rows:[['A',2,'$ 10'],['B',3,'Sin costo registrado']],sumColumns:[1,2],currencyColumns:[2]});
  assert.match(missing.totalRows[0][2],/Pendiente: 1/);
  const debts=completeTable({headers:['Proveedor','Saldo'],rows:[['A','$ 100'],['B','-$ 30']],balanceColumns:[1]});
  assert.equal(typedCell(debts.totalRows[0][1],'Saldo').value,100);
  assert.equal(typedCell(debts.totalRows[1][1],'Saldo').value,30);
});

test('resumido de presupuestos omite días pero conserva el total mensual declarado',()=>{
  const table={heading:'Octubre · créditos',kind:'detail',headers:['Tienda','1','2','Total mes'],rows:[['A','10','0','10']],totalRows:[['Total','10','0','10']],summaryColumns:[0,3]};
  const summary=summaryTables([table])[0];assert.deepEqual(Array.from(summary.headers),['Tienda','Total mes']);assert.equal(JSON.stringify(summary.rows),'[["Total","10"]]');
});

test('liquidaciones PDF usa resultados de fórmulas y totaliza solo incluidas, sin tasas',()=>{
  const table={heading:'Lote',structured:true,headers:['Fecha','Comercio','IMEI','Referencia','Cliente','Incluida','Valor'],columns:Array.from({length:7},()=>['',20]),rows:[[null,'A','000001','','','Sí',{formula:'G6',result:100}],[null,'B','000002','','','No',{formula:'G7',result:50}]],totals:['G']};
  const full=completeTable(table);assert.equal(typedCell(full.totalRows[0][6],'Valor').value,100);
  const summary=summaryTables([full])[0];assert.equal(summary.structured,false);assert.equal(summary.headers.length,2);assert.deepEqual(Array.from(summary.rows[0]),['Total','$ 100,00']);
  const report={title:'Lote',id:'PRUEBA',mode:'detailed',filters:[],metrics:[],tables:[full]};
  const html=pdfDocument(report);assert.doesNotMatch(html,/\[object Object\]/);assert.match(html,/000001/);
});

test('el shell instala informes Excel y PDF en todas las pantallas KORA', async () => {
  const [shell, exporter] = await Promise.all([
    read('creditek/erp/sidebar.js'),
    read('creditek/erp/kora-report-export.js'),
  ]);
  assert.match(shell, /kora-report-export\.js\?v=1\.5\.2/);
  assert.match(shell, /KoraReportExport\?\.mount/);
  assert.match(exporter, /data-format="xlsx"/);
  assert.match(exporter, /data-format="pdf"/);
  assert.match(exporter, /ExcelJS/);
  assert.match(exporter, /Descargar Excel/);
  assert.match(exporter, /Resumido · solo totales/);
  assert.match(exporter, /Detallado · datos y movimientos/);
  assert.match(exporter, /window\.print\(\)/);
});

test('los informes de tienda identifican y restringen su alcance visible', async () => {
  const exporter = await read('creditek/erp/kora-report-export.js');
  assert.match(exporter, /\['admin_tienda','asesor'\]\.includes\(role\)/);
  assert.match(exporter, /Alcance del informe/);
  assert.match(exporter, /profile\?\.tienda_codigo/);
  assert.doesNotMatch(exporter, /querySelector\('#koraStoreSelector/);
  assert.match(exporter, /selector=filterInputs\(\)/);
  assert.match(exporter, /summary\.getCell\('A9'\)\.value='Alcance'/);
  assert.match(exporter, /reportScope/);
  assert.match(exporter, /includeStoreNames\(report,sb\)/);
  assert.match(exporter, /from\('origenes'\)\.select\('codigo,nombre'\)/);
  assert.match(exporter, /\$\{name\} · \$\{code\}/);
});

test('el Excel común usa datos tipados, fórmulas, tablas y no exporta botones de acciones', async () => {
  const exporter = await read('creditek/erp/kora-report-export.js');
  assert.match(exporter, /function typedCell/);
  assert.doesNotMatch(exporter, /SUBTOTAL\(109|SUBTOTAL\(101|sumHeader/);
  assert.match(exporter, /SUBTOTAL\(103/);
  assert.match(exporter, /const declaredTotals=table.explicitTotals/);
  assert.match(exporter, /Total de registros'[\s\S]*result:controls\.reduce/);
  assert.match(exporter, /addTable/);
  assert.match(exporter, /Control del archivo/);
  assert.match(exporter, /acciones\?\|acción\|seleccionar/);
  assert.doesNotMatch(exporter, /slice\(0,10000\)/);
});

test('cada informe conserva marca, parámetros y trazabilidad', async () => {
  const exporter = await read('creditek/erp/kora-report-export.js');
  assert.match(exporter, /creditek-logo\.png/);
  assert.match(exporter, /KORA-REP-/);
  assert.match(exporter, /Código de trazabilidad/);
  assert.match(exporter, /Trazabilidad KORA/);
  assert.match(exporter, /p_filtros:Object\.fromEntries\(report\.filters\)/);
  assert.match(exporter, /p_registros:records/);
});

test('la auditoría de exportación exige sesión activa y formatos permitidos', async () => {
  const sql = await read('supabase/migrations/20260903021134_kora_exportaciones_trazables.sql');
  assert.match(sql, /where id = auth\.uid\(\) and activo = true/);
  assert.match(sql, /p_formato not in \('xlsx', 'pdf'\)/);
  assert.match(sql, /insert into public\.audit_log/);
  assert.match(sql, /revoke all .* from public, anon;/s);
  assert.match(sql, /grant execute .* to authenticated;/s);
});

test('resumido usa únicamente agregados o totales explícitos y no suma saldos/precios',()=>{
  const items=[
    {heading:'Operaciones',kind:'detail',headers:['Nombre','Saldo'],rows:[['Ana','$ 100'],['Ana','$ 80']]},
    {heading:'Cómo se obtiene la utilidad',kind:'summary',headers:['Concepto','Valor'],rows:[['Bruta','$ 100'],['Neta','$ 80']]},
    {heading:'Ventas',kind:'detail',headers:['Tienda','Total'],rows:[['A','$ 20'],['B','$ 40']],totalRows:[['TOTAL','$ 60']]},
  ];
  const before=JSON.stringify(items),selected=summaryTables(items);
  assert.deepEqual(Array.from(selected,t=>t.heading),['Cómo se obtiene la utilidad','Totales · Ventas']);
  assert.equal(JSON.stringify(selected[1].rows),JSON.stringify([['TOTAL','$ 60']]));
  assert.equal(JSON.stringify(items),before);
  assert.doesNotMatch(JSON.stringify(selected),/Ana/);
});

test('PDF vertical conserva cuentas completas, notas y encabezados y compacta detalles anchos',()=>{
  const report={title:'Informe <prueba>',id:'KORA-REP-TEST',mode:'detailed',generated:'6/10/2026',user:'Óscar',role:'gerencia',route:'/creditek/erp/b2b-dashboard',filters:[['Periodo','Septiembre']],metrics:[['Total','$ 53.734.962']],notes:['Desglose parcial: hay créditos sin cálculo completo.'],tables:[{heading:'Pagos',headers:['Titular','Banco','Cuenta','Valor','Estado','Referencia'],rows:[['Mayte','Bancolombia','004490094309','$ 450.000','Aprobado','Venta <uno>']]}]};
  const html=pdfDocument(report);
  assert.match(html,/@page\{size:A4 portrait/);
  assert.doesNotMatch(html,/landscape/);
  assert.match(html,/class="compact-detail"/);
  assert.match(html,/<small>Cuenta<\/small><b>004490094309<\/b>/);
  assert.match(html,/hay créditos sin cálculo completo/);
  assert.match(html,/Informe &lt;prueba&gt;/);
  assert.match(html,/Venta &lt;uno&gt;/);
  assert.match(html,/Creditek S\.A\.S\./);
  assert.match(html,/>KORA<\/span>/);
});

test('las aclaraciones de gastos de Aliados se conservan en el informe',async()=>{
  const app=await read('creditek/erp/aliados-v1-1-app.js');
  const notes=app.match(/<p\b[^>]*data-kora-report-note[^>]*>[\s\S]*?<\/p>/g)||[];
  for(const text of ['Utilidad de liquidaciones: antes de gastos operativos','de gastos generales de Aliados no se distribuyen']){
    const note=notes.find(html=>html.includes(text));
    assert.ok(note,`mantener la aclaración en el software: ${text}`);
    assert.doesNotMatch(note,/data-kora-no-export/);
  }
  assert.doesNotMatch(notes.find(html=>html.includes('Desglose parcial:')),/data-kora-no-export/,'conservar las advertencias de datos incompletos');
  assert.match(source,/\[data-kora-no-export\]/);
});

test('Excel resumido no reintroduce detalle por hooks ni suma conciliaciones nuevamente',()=>{
  assert.match(source,/if\(window\.KoraReportData\?\.prepareExcel\)report=await window\.KoraReportData\.prepareExcel\(report\)/);
  assert.match(source,/if\(mode==='summary'\)report\.tables=summaryTables\(report\.tables\)/);
  assert.match(source,/table\.kind==='summary'&&!table\.sumColumns\?\.length/);
  assert.doesNotMatch(source,/orientation:'landscape'/);
});

test('Excel conserva descuentos negativos como números exactos, no texto',()=>{
  const cell=typedCell('-$ 1.800.000,00','Valor');
  assert.equal(cell.value,-1800000);assert.equal(cell.kind,'currency');
  assert.equal(typedCell('$ -214.939,85','Valor').value,-214939.85);
  assert.equal(typedCell('$ 7.650.360,09','Valor').value,7650360.09);
});

test('todos los informes son completos por defecto; casilla Resumido permite solo totales',()=>{
  const checkbox=source.match(/<input type="checkbox" data-kora-report-summary[^>]*>/)?.[0];
  assert.ok(checkbox);
  assert.doesNotMatch(checkbox,/\bchecked\b/);
  assert.match(source,/Sin marcar: informe completo/);
  assert.match(source,/querySelector\('\[data-kora-report-summary\]'\)\.checked\?'summary':'detailed'/);
});

test('PDF matricial opcional conserva un cuadro ancho, estados escapados y horizontal sin alterar el diseño por defecto',()=>{
 const report={title:'Cuadro ficticio',id:'FIXTURE',mode:'summary',generated:'Prueba',user:'Revisor ficticio',filters:[],metrics:[],orientation:'landscape',tables:[{heading:'Presupuesto y crecimiento',layout:'matrix',headers:['Categoría','Anterior','Presupuesto','Realizado','Diferencia','Cumplimiento','Variación','Crecimiento'],rows:[['Ventas','$ 100','$ 200','$ 150','-$ 50','75 %','$ 50','50 %']],rowNotes:[['','','','','','Meta <pendiente>','','Crecimiento']]}]};
 const html=pdfDocument(report);assert.match(html,/@page\{size:A4 landscape/);assert.match(html,/class="report-matrix"/);assert.doesNotMatch(html,/class="compact-detail"/);assert.equal((html.match(/<table/g)||[]).length,1);assert.match(html,/Meta &lt;pendiente&gt;/);assert.equal((html.match(/<th>/g)||[]).length,8);
});

test('colores opcionales del PDF: paleta finita, notas legibles e ignorar estilos inyectados',()=>{
 const tones=['positive','negative','steady','neutral','bad" onclick="alert(1)','__proto__'];
 const report={title:'Colores ficticios',id:'FIXTURE',mode:'summary',generated:'Prueba',user:'Revisor ficticio',filters:[],metrics:[],tables:[{heading:'Indicadores',headers:['Valor'],rows:tones.map(()=>['50 %']),rowTones:tones.map(t=>[t]),rowNotes:tones.map(()=>['Estado visible'])}]};
 const html=pdfDocument(report);
 for(const tone of tones.slice(0,4))assert.match(html,new RegExp(`<td data-report-tone="${tone}">50 %`));
 assert.equal((html.match(/<td data-report-tone=/g)||[]).length,4);assert.doesNotMatch(html,/onclick="alert|data-report-tone="__proto__/);
 assert.match(html,/td\[data-report-tone\] \.matrix-note\{color:inherit\}/);
 const plain=pdfDocument({...report,tables:[{...report.tables[0],rowTones:undefined}]});assert.equal((plain.match(/<td data-report-tone=/g)||[]).length,0);
 const palette=[['166534','DCFCE7'],['991B1B','FEE2E2'],['854D0E','FEF3C7'],['475569','F1F5F9']];
 const luminance=hex=>{const c=hex.match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2];};
 for(const [fg,bg]of palette){assert.ok((luminance(bg)+.05)/(luminance(fg)+.05)>=4.5,'Contraste de texto normal AA');assert.match(html,new RegExp('background:#'+bg+';color:#'+fg));}
});

test('matriz opt-in: números más grandes y centrados; otros PDF mantienen el formato anterior',()=>{
 const table={heading:'Prueba',layout:'matrix',headers:['Categoría','Resultado'],rows:[['Ventas','$ 100']],numericPresentation:'large-centered'};
 const report={title:'Prueba ficticia',id:'FIXTURE',mode:'summary',generated:'Prueba',user:'Revisor ficticio',filters:[],metrics:[],tables:[table]};
 const html=pdfDocument(report);assert.match(html,/class="report-matrix report-large-centered"/);assert.match(html,/report-large-centered td\{font-size:14px;font-weight:600;text-align:center/);
 const plain=pdfDocument({...report,tables:[{...table,numericPresentation:undefined}]});assert.doesNotMatch(plain,/class="report-matrix report-large-centered"/);
});
test('ZIP PDF: rol de tienda, inactivo y sin perfil se rechazan antes de generar o descargar',async()=>{
 for(const profile of [null,{activo:false,rol:'gerencia',nombre:'Ficticio'},{activo:true,rol:'admin_tienda',nombre:'Ficticio'}])await assert.rejects(()=>context.window.KoraReportExport.exportDataPdfZip([],{profile}),/Solo Gerencia o Auditoría/);
});

// Las fracciones se conservan en la fuente y en Excel; PDF solo cambia su presentación.
test('pesos sin centavos en PDF y formato Excel, con datos y tasas intactos',()=>{
 const E=context.window.KoraReportExport;
 const rows=[['Registro ficticio','$ 1.234,75','12,50 %','001234.75']];
 const report={id:'COP-FICTICIO',title:'Pesos',filters:[],metrics:[['Saldo','$ 1.234,75']],tables:[{heading:'Importes',headers:['Concepto','Valor COP','Margen %','Cuenta'],rows}]};
 const original=JSON.stringify(report),html=E.pdfDocument(report);
 assert.match(html,/\$ 1\.235/);assert.doesNotMatch(html,/1\.234,75/);assert.match(html,/12,50 %/);assert.match(html,/001234\.75/);assert.equal(JSON.stringify(report),original);
 const cell=E.typedCell('$ 1.234,75','Valor COP');assert.equal(cell.value,1234.75);assert.equal(cell.format,'"$"#,##0');
 const rate=E.typedCell('12,50 %','Margen %');assert.equal(rate.value,.125);assert.match(rate.format,/%/);
});

test('fábricas COP de pantallas operativas muestran pesos enteros; las fuentes exactas quedan separadas',async()=>{
 const {readdir}=await import('node:fs/promises');
 const raw={
  'proveedores.html':/const ivaCOP =/, // Informe fiscal con centavos y conciliación contra factura.
  'ventas.html':/const exact=/,'presupuestos.html':/const formatoReporte =/,'presupuestos-b2b.js':/headers:\['Indicador','Meta mensual'\]/,
  'cobros-plataformas.js':/exact=n=>/,'finanzas-programadas-domain.js':/function formatMoneyInput\(/,
  'resumen-saldos-b2b-app.js':/const reportMoney =/,'kora-report-export.js':/const money = value/,'banco-creditek.js':/const exact=/,
  'gastos.html':/data-kora-report-value=/,'aliados-v1-1-app.js':/const reportCop =/,
 };
 let visible=0,exact=0,extractos=0;
 for(const directory of ['creditek/erp','creditek/agentes'])for(const name of await readdir(directory)){
  if(!/\.(?:js|mjs|html)$/.test(name)||/\.min\./.test(name))continue;
  const code=await read(directory+'/'+name);
  for(const match of code.matchAll(/\{[^{}]*\bcurrency\s*:\s*['"]COP['"][^{}]*\}/g)){
   const prefix=code.slice(code.lastIndexOf('\n',match.index)+1,match.index);
   const editing=name==='finanzas-programadas-domain.js'&&code.slice(0,match.index).lastIndexOf('function formatMoneyInput(')>code.slice(0,match.index).lastIndexOf('function parseMoneyInput(');
   if((raw[name]?.test(prefix))||editing){exact++;continue;}
   const options=vm.runInNewContext('('+match[0]+')');
   if(directory==='creditek/erp'&&name==='ingresos-plataformas-informe.js'&&prefix.startsWith('const currency=')){
    assert.equal(options.minimumFractionDigits,2);
    assert.equal(options.maximumFractionDigits,2);
    assert.match(new Intl.NumberFormat('es-CO',options).format(1234.75),/1\.234,75/);
    extractos++;continue;
   }
   assert.equal(options.maximumFractionDigits,0,directory+'/'+name);
   for(const n of [1234.75,-1234.75,0,1234.25])assert.doesNotMatch(new Intl.NumberFormat('es-CO',options).format(n),/,\d/,directory+'/'+name);
   visible++;
  }
 }
 assert.equal(extractos,1,'El libro de abonos debe conservar los centavos del extracto');
 assert.ok(visible>=50,'Cubre las fábricas existentes de todos los negocios');assert.equal(exact,10,'Fuentes exactas autorizadas, incluido el informe fiscal de proveedores');
});

test('el menú carga el exportador nuevo y los módulos monetarios tienen versión explícita',async()=>{
 for(const page of ['cartera-b2b.html','presupuestos.html']){const html=await read('creditek/erp/'+page);assert.match(html,/<script id="koraReportExport" src="kora-report-export\.js\?v=1\.5\.[0-9]+"><\/script>/,page);assert.doesNotMatch(html,/kora-report-export\.js\?v=1\.4\.[0-9]+/,page);}
 const shell=await read('creditek/erp/sidebar.js');assert.match(shell,/kora-report-export\.js\?v=1\.5\.2/);assert.doesNotMatch(shell,/kora-report-export\.js\?v=1\.4\.2/);assert.match(shell,/confirmacion-deuda\.js\?v=1\.0\.1/);
 assert.match(await read('creditek/erp/caja.html'),/src="caja-ciclo-ui\.js\?v=1\.0\.2"/);assert.match(await read('creditek/erp/inventario.html'),/src="inventario-export\.js\?v=1\.0\.1"/);
});

test('las dependencias PDF y ZIP ya versionadas producen archivos reales con datos ficticios',async()=>{
 const {createRequire}=await import('node:module'),require=createRequire(import.meta.url),{jsPDF}=require('../../creditek/erp/vendor/jspdf-4.2.1.umd.min.js'),{zipSync,unzipSync}=require('../../creditek/erp/vendor/fflate-0.8.3.js');
 const doc=new jsPDF();doc.text('Informe ficticio',15,20);const pdf=new Uint8Array(doc.output('arraybuffer'));assert.equal(new TextDecoder().decode(pdf.slice(0,5)),'%PDF-');
 const zip=zipSync({'punto-ficticio.pdf':pdf});assert.deepEqual(unzipSync(zip)['punto-ficticio.pdf'],pdf);
});

 test('PDF resalta solo utilidad después de gastos aplicados',()=>{
 const html=pdfDocument({title:'Prueba',id:'TEST',mode:'detailed',filters:[],metrics:[['Utilidad bruta del negocio','$ 8.000'],['Utilidad final del periodo','$ 6.500']],tables:[{headers:['Concepto','Valor'],rows:[['Utilidad bruta del negocio','$ 8.000'],['Menos: gastos operativos aprobados','-$ 1.500'],['Utilidad final del periodo','$ 6.500']]}]});
 assert.equal((html.match(/class="profit-highlight"/g)||[]).length,2);
 assert.match(html,/<td>Utilidad bruta del negocio<\/td><td>/);
 assert.match(html,/<td>Utilidad final del periodo<\/td><td class="profit-highlight">/);
 });

 test('resumen omite desgloses redundantes declarados sin alterar el detalle',()=>{
 const platform={heading:'Plataformas',kind:'summary',summaryMode:'omit',headers:['Plataforma','Valor'],rows:[['Ejemplo',100]],totalRows:[['Total',100]]};
 const detail={...platform,heading:'Operaciones',kind:'detail'};
 const reconciliation={heading:'Cómo se obtiene la utilidad',kind:'summary',headers:['Concepto','Valor'],rows:[['Utilidad final del periodo',80]]};
 assert.deepEqual(Array.from(summaryTables([platform,detail,reconciliation]),t=>t.heading),['Cómo se obtiene la utilidad']);
 assert.equal(platform.rows.length,1);assert.equal(platform.totalRows.length,1);
 assert.equal(summaryTables([{...platform,summaryMode:undefined},reconciliation]).length,2);
 });

test('una plataforma conserva resumen sin total duplicado; varias conservan total',()=>{
 const one={heading:'Resumen por plataforma',kind:'summary',omitSingleTotal:true,headers:['Plataforma','Valor'],rows:[['Ejemplo',100]],sumColumns:[1]};
 const report=completeTable(completeTable(one));
 assert.equal(report.rows.length,1);assert.equal(report.totalRows.length,0);
 assert.equal(summaryTables([report]).length,1);
 assert.equal(summaryTables([report])[0].rows[0][0],'Ejemplo');
 const many=completeTable({...one,rows:[['Ejemplo',100],['Otra',50]]});
 assert.equal(many.totalRows.length,1);assert.equal(typedCell(many.totalRows[0][1],'Valor').value,150);
});
