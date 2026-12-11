import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import XLSX from '../../creditek/erp/vendor/cobra-krediya/xlsx-0.20.3.full.min.js';
import '../../creditek/erp/proveedores-retenciones-anuales.js';

const {resumir,reteXml,tablas,csv,cargar} = globalThis.CreditekRetencionesAnuales;
const proveedores = [
  {id:'u',nombre:'Prueba Uno',nit:'1111111-0',proveedores_retencion_automatica:[{activo:true}]},
  {id:'d',nombre:'Prueba Dos',nit:'2222222',proveedores_retencion_automatica:[{activo:true}]},
];
const doc = extra => ({proveedor_id:'u',folio:'F-1',fecha:'2025-11-12',...extra});
const op = (valor,extra) => ({id:'r',fecha:'2025-11-12',valor,tipo:'ReteFuente',descontada_al_registrar:true,...extra});
const abe = n => n.repeat(96);
function ubl(nombre,children=[],textContent='',currencyID='COP') {
  const ns = ['ID','TaxAmount'].includes(nombre) ? 'CommonBasicComponents' : 'CommonAggregateComponents';
  return {localName:nombre,children,namespaceURI:'urn:oasis:names:specification:ubl:schema:xsd:'+ns+'-2',
    textContent,getAttribute:k => k === 'currencyID' ? currencyID : null};
}
const linea = (codigo,importe,moneda) => ubl('TaxSubtotal',[ubl('TaxAmount',[],importe,moneda),
  ubl('TaxCategory',[ubl('TaxScheme',[ubl('ID',[],codigo)])])]);
const grupo = (...lineas) => ubl('WithholdingTaxTotal',lineas);
const inv = (...grupos) => ubl('Invoice',grupos);

test('el CUFE integra alias del mismo proveedor; la prioridad operativa separa el histórico, el descuento y ReteICA',()=>{
  const datos = resumir(proveedores,[
    doc({operativa:true,folio:'INTERNO-91',cufe:abe('a'),retenciones:[op('8.50'),op('1.40',{id:'s',descontada_al_registrar:false}),op(90,{tipo:'ReteICA'})]}),
    doc({folio:'FACT-92',cufe:abe('a'),documental:990,pdf_path:'evidencia/prueba.pdf'}),
    doc({folio:'fact92',calculada:800,fuente:'Base ficticia verificada'}),doc({folio:'Doc2',documental:302}),
    doc({folio:'Calc3',calculada:100}),doc({folio:'Cero',cufe:abe('b'),documental:0}),doc({folio:'Pendiente'}),
    doc({proveedor_id:'d',folio:'fact92',documental:20}),
  ],'2025');
  const r=datos.resumen.find(p=>p.id==='u');
  assert.deepEqual([r.folios,r.descontada,r.historica,r.documental,r.calculada,r.acumulado,r.pendientes],[5,850,140,302,100,1392,1]);
  assert.equal(datos.resumen.find(p=>p.id==='d').acumulado,20);
  const unida=datos.detalle.find(f=>f.cufe===abe('a'));
  assert.ok(unida.folios.includes('INTERNO-91'));
  assert.equal(unida.documental,990);
  assert.match(unida.observacion,/cálculo difiere/);
  assert.equal(datos.detalle.find(f=>f.folio==='Cero').valor,0);
  assert.equal(datos.detalle.find(f=>f.folio==='Pendiente').valor,null);
  assert.equal(tablas(datos,'d')[1].rows.length,1);
});
test('un movimiento de otro año no duplica el folio; los dos años conservan sus fechas',()=>{
  const movimientos=[doc({operativa:true,cufe:abe('b'),retenciones:[op('7',{fecha:'2026-01-02'})]}),
    doc({cufe:abe('b'),documental:700})];
  assert.equal(resumir(proveedores,movimientos,'2025').detalle[0].origen,'Registrada en otro año');
  assert.equal(resumir(proveedores,movimientos,'2026').detalle[0].valor,700);
});

test('uno o dos meses asignan cada descuento al mes de su registro y cada soporte a su emisión',()=>{
  const docs = [
    doc({folio:'VENTA-1', fecha:'2025-09-30', cufe:abe('a'), operativa:true, retenciones:[
      op('2.50',{fecha:'2025-10-01'}), op('3.75',{fecha:'2025-11-30',descontada_al_registrar:false}),
    ]}),
    doc({folio:'ALIAS-1', fecha:'2025-09-30', cufe:abe('a'), documental:625}),
    doc({folio:'OCT-2', cufe:abe('b'), fecha:'2025-10-01', documental:100}),
    doc({folio:'NOV-3', cufe:abe('c'), fecha:'2025-11-30', calculada:40}),
    doc({folio:'DIC-4', cufe:abe('d'), fecha:'2025-12-01', documental:99}),
    doc({folio:'SEP-5', cufe:abe('e'), fecha:'2025-09-30', documental:30}),
  ];
  function resumen(desde,hasta) {
    const p = resumir(proveedores,docs,'2025',desde,hasta).resumen.find(f=>f.id==='u');
    return [p.descontada,p.historica,p.documental,p.calculada,p.acumulado];
  }
  assert.deepEqual(resumen('11','11'),[0,375,0,40,415]);
  assert.deepEqual(resumen('10','11'),[250,375,100,40,765]);
  assert.deepEqual(resumen('09','09'),[0,0,30,0,30]);
  assert.deepEqual(resumen('01','12'),[250,375,229,40,894]);
  assert.deepEqual(resumen(),resumen('01','12'));
  const nov = resumir(proveedores,docs,'2025','11','11').detalle;
  assert.equal(nov.length,2);
  const compra = nov.find(f=>f.cufe===abe('a'));
  assert.match(compra.folios,/ALIAS-1/);
  assert.doesNotMatch(compra.observacion,/difiere/);
});

test('un rango invertido o con meses inexistentes se rechaza incluso antes de consultar datos',async()=>{
  for (const [desde,hasta] of [['11','10'],['00','11'],['10','13']]) {
    assert.throws(()=>resumir(proveedores,[],'2025',desde,hasta),/mes|per[ií]odo|rango/i);
    const db = fakeDb({proveedores},{});
    await assert.rejects(cargar({...db, anio:'2025',mesDesde:desde,mesHasta:hasta}),/mes|per[ií]odo|rango/i);
    assert.deepEqual(db.llamadas,[]);
  }
});

test('diciembre y enero muestran la fecha efectiva sin sumar al mes de emisión ni convertir un cero en pendiente',()=>{
  const docs = [
    doc({folio:'PDF-1',fecha:'2025-12-31',cufe:abe('a'),documental:300}),
    doc({folio:'REG-1',fecha:'2026-01-02',cufe:abe('a'),operativa:true,
      retenciones:[op('3.00',{fecha:'2026-01-04'})]}),
    doc({folio:'PDF-2',fecha:'2025-12-30',cufe:abe('b'),documental:1000}),
    doc({folio:'REG-2',fecha:'2026-01-03',cufe:abe('b'),operativa:true,snapshot:{valor:'0.00'}}),
  ];
  const diciembre = resumir(proveedores,docs,'2025','12','12');
  const enero = resumir(proveedores,docs,'2026','01','01');
  for (const [cufe,fechaEfectiva] of [[abe('a'),'2026-01-04'],[abe('b'),'2026-01-03']]) {
    const fila=diciembre.detalle.find(d=>d.cufe===cufe);
    assert.deepEqual([fila.origen,fila.operativa,fila.valor,fila.pendientes],['Registrada en otro período',null,null,0]);
    assert.equal(fila.fechasRetencion,fechaEfectiva);
  }
  assert.equal(diciembre.resumen.find(p=>p.id==='u').acumulado,0);
  const retenida = enero.detalle.find(d=>d.cufe===abe('a')), cero = enero.detalle.find(d=>d.cufe===abe('b'));
  assert.deepEqual([retenida.fechasRetencion,retenida.documental,retenida.valor],['2026-01-04',null,300]);
  assert.deepEqual([cero.origen,cero.documental,cero.valor,cero.pendientes],['KORA',null,0,0]);
});
test('un cero explícito de la regla operativa precede al importe del documento',()=>{
  const fila=resumir(proveedores,[doc({operativa:true,snapshot:{valor:0}}),doc({documental:200})],'2025').detalle[0];
  assert.equal(fila.origen,'KORA');assert.equal(fila.valor,0);assert.match(fila.observacion,/difiere/);
});
test('las fuentes con identidad ambigua o importes documentales contradictorios no inflan el total',()=>{
  const resultado=resumir(proveedores,[
    doc({folio:'F-1',cufe:abe('a'),documental:123}),doc({folio:'F1',cufe:abe('b'),documental:123}),
    doc({folio:'F2',documental:125}),doc({folio:'F2',documental:127}),
  ],'2025');
  assert.deepEqual(resultado.detalle.map(f=>f.valor),[null,null]);
  assert.equal(resultado.resumen.find(p=>p.id==='u').pendientes,2);
  assert.throws(()=>resumir(proveedores,[doc({cufe:abe('a')}),doc({cufe:abe('a'),proveedor_id:'d'})],'2025'),/dos proveedores/);
});
test('el lector anual usa exclusivamente 06 en la cabecera UBL y redondea centavos sin coma flotante',()=>{
  const raiz=inv(grupo(linea('06','101.99499'),linea('06','0.00500'),linea('07','70.00')),
    ubl('InvoiceLine',[grupo(linea('06','101.99499'))]));
  assert.equal(reteXml(raiz),10200);
  assert.equal(reteXml(inv(grupo(linea('06','0.00000')))),0);
  assert.equal(reteXml(inv(grupo(linea('07','2.22')))),null);
  assert.throws(()=>reteXml(inv(grupo(linea('06','7.130','USD')))),/revisión/);
});
test('el CSV respeta dos decimales, protege fórmulas y mantiene el campo desconocido vacío',()=>{
  const datos=resumir([{id:'u',nombre:'=EJEMPLO()'}],[doc({documental:122}),doc({folio:'PEND-2',fuente:'Prueba; "correo"'})],'2025');
  const archivo=csv(datos,'2025','u');
  assert.ok(archivo.startsWith('\uFEFF'));
  assert.ok(archivo.includes('"1,22"'));assert.ok(archivo.includes('"\'=EJEMPLO()"'));
  assert.ok(archivo.includes('"Prueba; ""correo"""'));
  assert.match(archivo,/"Pendiente";;/);
});

function fakeDb(filas,objetos) {
  const llamadas=[];
  const sb = {from(tabla) {
    const builder = {table:tabla, filtros:[]};
    for(const metodo of ['select','gte','lte','order','eq','gt','or','in']) {
      builder[metodo]=(...args)=>{
        llamadas.push([tabla,metodo,...args]);
        if (metodo === 'select') builder.columnas=args[0];
        if (['gte','lte','gt','eq','in'].includes(metodo)) builder.filtros.push([metodo,...args]);
        return builder;
      };
    }
    return builder;
  },storage:{from:()=>({download:async path=> {
    llamadas.push(['storage','download',path]);
    return objetos[path] ? {data:{text:async()=>objetos[path]}} : {error:'no disponible'};
  }})}};
  return {sb, llamadas, leerTodas:async query=> {
    const q = query();
    let resultado = filas[q.table] || [];
    if (q.columnas.includes('proveedores_retencion_automatica!inner'))
      resultado = resultado.filter(f => f.proveedores_retencion_automatica?.length);
    return structuredClone(resultado.filter(f => q.filtros.every(([metodo,campo,v]) => {
      if (metodo === 'gt') return f[campo] > v;
      if (metodo === 'gte') return f[campo] >= v;
      if (metodo === 'lte') return f[campo] <= v;
      if (metodo === 'in') return v.includes(f[campo]);
      if (campo === 'proveedores_retencion_automatica.activo')
        return !q.columnas.includes('proveedores_retencion_automatica!inner') || !!f.proveedores_retencion_automatica?.some(regla=>regla.activo===v);
      return f[campo] === v;
    })));
  }};
}

test('el informe conserva las retenciones históricas del grupo aunque se desactive una regla y excluye proveedores nunca configurados',async()=>{
  const filas = {
    proveedores:[...proveedores,
      {id:'i',nombre:'Prueba histórica',proveedores_retencion_automatica:[{activo:true}]},
      {id:'n',nombre:'Prueba sin regla',proveedores_retencion_automatica:null}],
    facturas_proveedor:[{proveedor_id:'i',numero:'HIST-1',total:100,fecha:'2025-11-01',retenciones_factura_proveedor:[op(2,{descontada_al_registrar:false})]},
      {proveedor_id:'n',numero:'AJENO-5',total:100,fecha:'2025-11-01',retenciones_factura_proveedor:[op(90)]}],
    facturas_recibidas_documentales:[{proveedor_id:'n',folio:'AJENO-2',total:10,fecha_emision:'2025-11-01',xml_path:'ajeno.xml'}],
    proveedor_folios_documentales:[{proveedor_id:'u',folio:'ADMITIDA-3',total:100,fecha_emision:'2025-11-01',retefuente_documental:'4.25'},
      {proveedor_id:'n',folio:'AJENO-4',total:90,fecha_emision:'2025-11-01'}],
  };
  const db = fakeDb(filas,{});
  const consultar = () => cargar({...db,anio:'2025',mesDesde:'11',mesHasta:'11'});
  const antes = await consultar();
  filas.proveedores.find(p=>p.id==='i').proveedores_retencion_automatica[0].activo=false;
  const r = await consultar();
  assert.deepEqual(antes, r);
  assert.deepEqual(r.resumen.map(p=>p.id).sort(),['d','i','u']);
  assert.deepEqual(r.detalle.map(d=>d.folio).sort(),['ADMITIDA-3','HIST-1']);
  assert.deepEqual(tablas(r,'')[0].totalRows[0],['Total',2,0,2,4.25,0,6.25,0]);
  assert.equal(db.llamadas.some(a=>a[1]==='download'),false);
  for(const tabla of ['facturas_proveedor','facturas_recibidas_documentales','proveedor_folios_documentales']) {
    const filtro = db.llamadas.find(a=>a[0]===tabla && a[1]==='in');
    assert.deepEqual(filtro.slice(2),['proveedor_id',['u','d','i']]);
  }
  const archivo = csv(r,'2025','','11','11');
  assert.match(archivo,/regla de ReteFuente.*desactivó.*ajenos al grupo/i);
  assert.match(archivo,/ADMITIDA-3/);
  assert.match(archivo,/HIST-1/);
  assert.doesNotMatch(archivo,/Prueba sin regla|AJENO-/);

  const vacio = fakeDb({...filas,proveedores:filas.proveedores.filter(p=>p.id==='n')},{});
  assert.deepEqual(await cargar({...vacio,anio:'2025'}),{resumen:[],detalle:[]});
  assert.ok(vacio.llamadas.every(a=>a[0]==='proveedores'));
});
test('la consulta combina las cuatro fuentes con proveedor, confirma identidad del XML y permite reintentar un archivo privado fallido',async()=>{
  const datosBase = {
    proveedores,
    facturas_proveedor:[{id:'or',proveedor_id:'u',numero:'INT-9',fecha:'2025-11-12',total:900,retenciones_factura_proveedor:[op('8.50')],
      factura_proveedor_evidencia:{cufe:abe('a'),xml_path:'operativo.xml'}}],
    retenciones_factura_proveedor:[{...op('8.50'),factura:{id:'or'}}],
    facturas_recibidas_documentales:[
      {proveedor_id:'u',cufe:abe('b'),folio:'XML-73',fecha_emision:'2025-11-12',total:200,xml_path:'a.xml'},
      {proveedor_id:'u',cufe:abe('c'),folio:'XML-74',fecha_emision:'2025-11-12',total:200,xml_path:'b.xml'},
      {proveedor_id:'u',cufe:abe('d'),folio:'XML-75',fecha_emision:'2025-11-12',total:200,xml_path:'equivocado.xml'},
    ],
    proveedor_folios_documentales:[{proveedor_id:'u',cufe:abe('b'),folio:'XML-73',fecha_emision:'2025-11-12',retefuente_calculada:'1.20',fuente:'Cálculo ficticio'}],
  };
  const objetos={'a.xml':'original','equivocado.xml':'otro'};
  const db=fakeDb(datosBase,objetos);
  const opciones={...db,origenCompras:'filtros',anio:'2025',leerIdentidad:t=>({cufe:t==='faltaba' ? abe('c') : abe('b'),
    nit_emisor:'1111111',folio:t==='faltaba'?'XML-74':'XML-73',fecha_emision:'2025-11-12',total:200,raiz:inv(grupo(linea('06','1.23500')))})};
  const r=await cargar(opciones), p=r.resumen.find(f=>f.id==='u');
  assert.deepEqual([p.descontada,p.documental,p.calculada,p.pendientes],[850,124,0,2]);
  assert.ok(r.detalle.find(f=>f.folio==='XML-75').observacion.includes('no coincide'));
  objetos['b.xml']='faltaba';assert.equal((await cargar(opciones)).resumen.find(f=>f.id==='u').pendientes,1);
  assert.equal(db.llamadas.filter(a=>a[1]==='order').length,8);
});

test('la carga real cruza diciembre y enero antes del corte incluso con evidencia embebida como array',async()=>{
  const filas={proveedores,facturas_recibidas_documentales:[],proveedor_folios_documentales:[
    {proveedor_id:'u',folio:'FE-789',cufe:abe('a'),fecha_emision:'2025-12-31',total:120,retefuente_documental:'3.00'},
  ],facturas_proveedor:[
    {id:'ci',proveedor_id:'u',numero:'INTERNA-42',fecha:'2026-01-03',total:120,
      factura_proveedor_evidencia:[{cufe:abe('a')}],retenciones_factura_proveedor:[op(3,{fecha:'2026-01-04'})]},
  ]};
  async function consultar(anio) {return cargar({...fakeDb(filas,{}),origenCompras:'filtros',anio});}
  const dic=(await consultar('2025')).detalle[0],ene=(await consultar('2026')).detalle[0];
  assert.deepEqual([dic.origen,dic.valor,ene.origen,ene.valor],['Registrada en otro año',null,'KORA',300]);
  assert.equal(ene.cufe,abe('a'));assert.equal(ene.fecha,'2025-12-31');
  assert.equal(ene.fechasRetencion,'2026-01-04');
  filas.facturas_proveedor[0].retenciones_factura_proveedor=[];
  assert.deepEqual([(await consultar('2025')).detalle[0].valor,(await consultar('2026')).detalle[0].valor],[300,null]);
});
test('un alias por sufijo o un número interno con el mismo total en siete días deja en revisión solo el soporte',()=>{
  const compras=[doc({operativa:true,folio:'INTERNO-009',total:500,retenciones:[op(15)]})];
  const casos=[
    doc({folio:'FE-9',cufe:abe('a'),total:500,documental:1500}),
    doc({folio:'FE-751',cufe:abe('b'),total:500,fecha:'2025-11-17',calculada:1500}),
  ];
  for(const candidato of casos){
    const r=resumir(proveedores,[...compras,candidato],'2025');
    assert.deepEqual(r.detalle.map(f=>f.origen).sort(),['KORA','Revisar identidad']);
    assert.equal(r.resumen.find(p=>p.id==='u').acumulado,1500);
    assert.match(r.detalle.find(f=>f.origen==='Revisar identidad').observacion,/INTERNO-009/);
  }
  const r=resumir(proveedores,[...compras,doc({folio:'FE-751',cufe:abe('b'),total:700,documental:1500})],'2025');
  assert.equal(r.resumen.find(p=>p.id==='u').acumulado,3000);
});
test('dos facturas con CUFE distintos y distintos folios cuentan aunque coincidan proveedor, día y total',()=>{
  const docs=[doc({operativa:true,cufe:abe('a'),folio:'F-100',retenciones:[op(2)],total:400}),
    doc({cufe:abe('b'),folio:'F-101',total:400,calculada:200})];
  const p=resumir(proveedores,docs,'2025').resumen.find(p=>p.id==='u');
  assert.deepEqual([p.descontada,p.calculada,p.pendientes],[200,200,0]);
});
test('compra sin CUFE y soporte con el mismo bruto separados por 16 días entre años nunca se suman dos veces',async()=>{
  const filas={proveedores,facturas_proveedor:[
    {id:'compra',proveedor_id:'u',numero:'INT-500',total:1000,fecha:'2026-01-15',factura_proveedor_evidencia:[],
      retenciones_factura_proveedor:[op(25,{fecha:'2026-01-15'})]},
  ],proveedor_folios_documentales:[
    {proveedor_id:'u',cufe:abe('d'),folio:'FE-9',fecha_emision:'2025-12-30',total:1000,retefuente_documental:'25.00'},
  ]};
  const consultar = anio => cargar({...fakeDb(filas,{}),origenCompras:'filtros',anio});
  const dic = await consultar('2025'), ene = await consultar('2026');
  assert.equal(dic.detalle[0].origen,'Revisar identidad');
  assert.equal(dic.detalle[0].valor,null);
  assert.match(dic.detalle[0].observacion,/INT-500/);
  assert.equal(dic.resumen.find(p=>p.id==='u').acumulado,0);
  assert.equal(ene.detalle[0].origen,'KORA');
  assert.equal(ene.resumen.find(p=>p.id==='u').descontada,2500);
});
test('dos folios fiscales distintos con CUFE confirmados, igual bruto y fechas vecinas se incluyen de forma independiente',async()=>{
  const filas={proveedores,facturas_proveedor:[
    {id:'compra',proveedor_id:'u',numero:'FPBQ-600',total:1000,fecha:'2026-01-15',factura_proveedor_evidencia:[{cufe:abe('a')}],
      retenciones_factura_proveedor:[op(25,{fecha:'2026-01-15'})]},
  ],proveedor_folios_documentales:[
    {proveedor_id:'u',cufe:abe('b'),folio:'FPBQ-601',fecha_emision:'2026-01-16',total:1000,retefuente_calculada:'25.00'},
  ]};
  const r=await cargar({...fakeDb(filas,{}),origenCompras:'filtros',anio:'2026'});
  const p=r.resumen.find(p=>p.id==='u');
  assert.deepEqual([p.folios,p.descontada,p.calculada,p.acumulado,p.pendientes],[2,2500,2500,5000,0]);
  assert.equal(new Set(r.detalle.map(f=>f.cufe)).size,2);
});
test('una identidad ambigua nunca oculta la retención registrada',()=>{
  const datos=resumir(proveedores,[doc({operativa:true,cufe:abe('a'),retenciones:[op(2)]}),
    doc({cufe:abe('b'),documental:200})],'2025');
  assert.equal(datos.resumen.find(p=>p.id==='u').descontada,200);
  assert.deepEqual(datos.detalle.map(f=>f.origen).sort(),['KORA','Revisar identidad']);
});
test('la pantalla ofrece el informe desde Proveedores y conserva la opción de consultar todos los proveedores',async()=>{
  const html=await readFile(new URL('../../creditek/erp/proveedores.html',import.meta.url),'utf8');
  assert.match(html,/id="btn-retenciones-anuales"[^>]*>Retenciones por año y meses/);
  assert.match(html,/proveedores-retenciones-anuales\.js/);
  assert.match(html,/name="proveedor"[^>]*><option value="">Todos los proveedores del grupo/);
  assert.match(html,/leerIdentidad:leerFacturaHistorica/);
  assert.equal((html.match(/money:\s*ivaCOP\.format/g) || []).length, 2);
});

test('Chrome abre el informe y exporta el XML UBL envuelto con centavos, evidencia y cero escrituras', async () => {
  const {chromium} = await import('playwright');
  const browser = await chromium.launch({headless:true,channel:'chrome'});
  try {
    const html = await readFile(new URL('../../creditek/erp/proveedores.html',import.meta.url),'utf8');
    const script = await readFile(new URL('../../creditek/erp/proveedores-retenciones-anuales.js',import.meta.url),'utf8');
    const dialogo = html.match(/<dialog id="retenciones-anuales"[\s\S]*?<\/dialog>/)[0];
    const parser = html.slice(html.indexOf('function leerFacturaHistorica('),html.indexOf("historicoLista.addEventListener('click'"));
    const page = await browser.newPage({acceptDownloads:true});
    const paginaPrueba = 'https://kora.test/proveedores';
    await page.route(paginaPrueba,route=>route.fulfill({contentType:'text/html;charset=utf-8',
      body:'<button id="btn-retenciones-anuales">Retenciones por año y meses</button>'+dialogo}));
    await page.route('https://kora.test/creditek/shared/branding/creditek-logo.png',route=>
      route.fulfill({path:new URL('../../creditek/shared/branding/creditek-logo.png',import.meta.url).pathname,contentType:'image/png'}));
    await page.goto(paginaPrueba);
    for (const recurso of ['vendor/fflate-0.8.3.js','proveedores-retenciones-excel.js']) {
      await page.addScriptTag({content:await readFile(new URL('../../creditek/erp/'+recurso,import.meta.url),'utf8')});
    }
    const formatoFiscal = html.match(/^const ivaCOP = .*;$/m)[0];
    await page.addScriptTag({content:script+'\n'+parser+'\n'+formatoFiscal+'\n'+fakeDb.toString()});
    const anio = new Intl.DateTimeFormat('es-CO',{year:'numeric',timeZone:'America/Bogota'}).format(new Date());
    const cufe = abe('a');
    const xml = `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
      xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
      xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
      <cbc:ID>DOC-X</cbc:ID><cbc:UUID>${cufe}</cbc:UUID><cbc:IssueDate>${anio}-01-01</cbc:IssueDate><cbc:DocumentCurrencyCode>COP</cbc:DocumentCurrencyCode>
      <cac:AccountingSupplierParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID>1111111</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingSupplierParty>
      <cac:AccountingCustomerParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID>901259859</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingCustomerParty>
      <cac:LegalMonetaryTotal><cbc:PayableAmount currencyID="COP">100.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
      <cac:WithholdingTaxTotal><cac:TaxSubtotal><cbc:TaxAmount currencyID="COP">3.14501</cbc:TaxAmount><cac:TaxCategory>
      <cac:TaxScheme><cbc:ID>06</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:WithholdingTaxTotal></Invoice>`;
    const attached = '<AttachedDocument><Attachment><ExternalReference><Description><![CDATA['+xml+']]></Description></ExternalReference></Attachment></AttachedDocument>';
    await page.evaluate(({proveedores,anio,cufe,attached}) => {
      const filas={proveedores:[...proveedores,{id:'v',nombre:'Prueba sin folios',nit:'3333333',proveedores_retencion_automatica:[{activo:false}]},
          {id:'x',nombre:'Proveedor sin retención',proveedores_retencion_automatica:[]}],
        facturas_recibidas_documentales:[{proveedor_id:'u',cufe,folio:'DOC-X',fecha_emision:anio+'-01-01',total:100,xml_path:'prueba.xml'}],
        proveedor_folios_documentales:[
          {proveedor_id:'u',folio:'OCT-10',fecha_emision:anio+'-10-01',total:100,retefuente_documental:'10.90'},
          {proveedor_id:'u',folio:'NOV-11',fecha_emision:anio+'-11-30',total:90,retefuente_calculada:'2.87'},
          {proveedor_id:'d',folio:'SEGUNDO-11',fecha_emision:anio+'-11-01',total:210,retefuente_documental:'4.00'},
          {proveedor_id:'x',folio:'FUERA-11',fecha_emision:anio+'-11-01',total:500,retefuente_documental:'100'},
        ]};
      const db = window.fakeDb(filas,{'prueba.xml':attached});
      window.lecturas = db.llamadas;
      window.accesoFiscal = false;
      window.abrirInforme = window.CreditekRetencionesAnuales.iniciar({...db,origenCompras:'filtros',
        leerIdentidad:window.leerFacturaHistorica,tieneAcceso:()=>window.accesoFiscal,money:ivaCOP.format});
    }, {proveedores,anio,cufe,attached});
    await page.evaluate(() => window.abrirInforme());
    assert.equal(await page.locator('dialog[open]').count(),0);
    await page.evaluate(() => { window.accesoFiscal = true; });
    await page.click('#btn-retenciones-anuales');
    const desde=page.locator('select[name=mesDesde]'),hasta=page.locator('select[name=mesHasta]');
    const proveedor=page.locator('select[name=proveedor]'),exportar=page.locator('[data-accion=exportar]');
    const excel=page.getByRole('button',{name:'Descargar Excel',exact:true});
    const consultar=page.getByRole('button',{name:'Consultar',exact:true});
    const estado=page.getByRole('status');
    assert.equal(await page.locator('dialog[open]').count(),1);
    assert.equal(await proveedor.isDisabled(),true);
    assert.equal(await exportar.isDisabled(),true);
    assert.equal(await excel.isDisabled(),true);
    assert.equal(await page.locator('[data-resumen] table').count(),0);
    await desde.selectOption('10');
    await page.evaluate(() => window.abrirInforme());
    assert.equal(await desde.inputValue(),'10');
    assert.deepEqual(await page.evaluate(() => window.lecturas),[]);
    await desde.selectOption('01');
    await consultar.click();
    await page.waitForFunction(()=>!document.querySelector('[data-accion=exportar]').disabled);
    assert.equal(await desde.inputValue(),'01');
    assert.equal(await hasta.inputValue(),'12');
    assert.equal(await proveedor.locator('option[value=x]').count(),0);
    assert.match(await proveedor.locator('option[value=""]').textContent(),/Todos los proveedores del grupo/);
    assert.match(await estado.textContent(),/4 folios · 0 pendientes/);
    assert.match(await page.locator('[data-resumen]').textContent(),/regla de ReteFuente.*desactivó.*ajenos al grupo/i);
    assert.match(await page.locator('[data-resumen] tfoot').textContent(),/20,92/);
    await page.click('#retenciones-anuales summary');
    assert.match(await page.locator('[data-detalle]').textContent(),/DOC-X/);
    assert.doesNotMatch(await page.locator('[data-detalle]').textContent(),/FUERA-11/);
    async function descargar(nombre) {
      const download = page.waitForEvent('download');
      await exportar.click();
      const fichero = await download;
      assert.equal(fichero.suggestedFilename(),nombre);
      return readFile(await fichero.path(),'utf8');
    }
    const anual=await descargar('KORA-retenciones-'+anio+'.csv');
    assert.match(anual,/"Según documento";"3,15"/);
    assert.match(anual,/OCT-10/);
    assert.doesNotMatch(anual,/Proveedor sin retención|FUERA-11/);
    await proveedor.selectOption('v');
    assert.equal(await exportar.isDisabled(),true);
    assert.equal(await excel.isDisabled(),true);
    await proveedor.selectOption('');
    await desde.selectOption('10'); await hasta.selectOption('11');
    assert.equal(await exportar.isDisabled(),true);
    await consultar.click();
    await page.waitForFunction(()=>!document.querySelector('[data-accion=exportar]').disabled);
    assert.match(await estado.textContent(),/octubre.*noviembre/i);
    const bimestre=await descargar('KORA-retenciones-'+anio+'-10_a_11.csv');
    assert.match(bimestre,/octubre.*noviembre/i);
    assert.match(bimestre,/OCT-10/); assert.match(bimestre,/NOV-11/); assert.match(bimestre,/SEGUNDO-11/);
    assert.doesNotMatch(bimestre,/DOC-X/);
    await desde.selectOption('11');
    assert.equal(await exportar.isDisabled(),true);
    await consultar.click();
    await page.waitForFunction(()=>!document.querySelector('[data-accion=exportar]').disabled);
    await proveedor.selectOption('u');
    const descargaExcel=page.waitForEvent('download');
    await excel.click();
    const archivoExcel=await descargaExcel;
    assert.equal(archivoExcel.suggestedFilename(),'KORA-retenciones-'+anio+'-11.xlsx');
    const libro=XLSX.read(await readFile(await archivoExcel.path()),{type:'buffer'});
    assert.deepEqual(libro.SheetNames,['Resumen','Detalle por folio']);
    assert.match(libro.Sheets.Resumen.B2.v,/Noviembre de .*Prueba Uno/);
    assert.equal(libro.Sheets.Resumen.A5.v,2.87);
    assert.equal(libro.Sheets['Detalle por folio'].B7.v,'NOV-11');
    assert.equal(libro.Sheets['Detalle por folio'].B8,undefined);
    const noviembre=await descargar('KORA-retenciones-'+anio+'-11.csv');
    assert.match(noviembre,/noviembre/i);
    assert.match(noviembre,/"Calculada";"2,87"/); assert.doesNotMatch(noviembre,/DOC-X|OCT-10|SEGUNDO-11/);
    await hasta.selectOption('10');
    await consultar.click();
    await page.waitForFunction(()=>/mes inicial/i.test(document.querySelector('#retenciones-anuales [role=status]').textContent));
    assert.equal(await exportar.isDisabled(),true);
    assert.equal(await page.locator('[data-resumen] table').count(),0);
    await hasta.selectOption('11');
    await consultar.click();
    await page.waitForFunction(()=>!document.querySelector('[data-accion=exportar]').disabled);
    assert.equal(await proveedor.inputValue(),'u');
    assert.match(await estado.textContent(),/noviembre/i);
    await page.getByRole('button',{name:'Cerrar',exact:true}).click();
    const lecturas = await page.evaluate(() => window.lecturas.length);
    await page.evaluate(() => window.abrirInforme());
    assert.equal(await proveedor.locator('option').count(),1);
    assert.equal(await proveedor.isDisabled(),true);
    assert.equal(await exportar.isDisabled(),true);
    assert.equal(await page.locator('[data-resumen] table').count(),0);
    assert.equal(await page.evaluate(() => window.lecturas.length),lecturas);
  } finally { await browser.close(); }
});
