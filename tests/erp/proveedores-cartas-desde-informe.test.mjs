import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {chromium} from 'playwright';

const base = new URL('../../creditek/erp/', import.meta.url);

function datosDePrueba() {
  const proveedores = [
    {id:'a',nombre:'Proveedor de prueba A',nit:'111111111',proveedores_retencion_automatica:[{}]},
    {id:'b',nombre:'Proveedor de prueba B',nit:'222222222',proveedores_retencion_automatica:[{}]},
  ];
  const movimiento = (id, proveedor, fecha, valor, descontada=true) => ({
    id, fecha, tipo:'ReteFuente', descontada_al_registrar:descontada, base:10000, valor, tarifa_porcentaje:2.5,
    factura:{numero:'FICT-'+id,proveedor_id:proveedor}
  });
  const filas = {
    proveedores,
    retenciones_factura_proveedor:[
      movimiento('ENERO','a','2026-01-15',250),
      movimiento('HISTORICO','a','2026-01-16',225,false),
      movimiento('OTRO','b','2026-02-05',280),
      movimiento('MARZO-B','b','2026-03-10',125),
      movimiento('ANTERIOR','a','2025-01-15',150),
    ],
    proveedor_folios_documentales:[
      {proveedor_id:'a',folio:'DOCUMENTAL',fecha_emision:'2026-11-08',total:1000,retefuente_documental:'25.00'},
      {proveedor_id:'b',folio:'CALCULADA',fecha_emision:'2026-02-10',total:1000,retefuente_calculada:'25.00'},
    ],
    facturas_proveedor:[], facturas_recibidas_documentales:[],
  };
  window.lecturas = [];
  const sb = {from(table) {
    const filtros = [];
    return {
      table, filtros, select(campos){this.campos=campos;return this;}, order(){return this;}, or(){return this;},
      eq(campo,valor){filtros.push([campo,'=',valor]);return this;},
      in(campo,valor){filtros.push([campo,'in',valor]);return this;},
      gt(campo,valor){filtros.push([campo,'>',valor]);return this;},
      gte(campo,valor){filtros.push([campo,'>=',valor]);return this;},
      lte(campo,valor){filtros.push([campo,'<=',valor]);return this;},
    };
  }};
  async function leerTodas(crearConsulta) {
    const {table,filtros,campos} = crearConsulta();
    window.lecturas.push(table);
    if (table === 'retenciones_factura_proveedor' && window.pausarLectura) {
      await new Promise(resolve=>{window.reanudarLectura=resolve;});
      window.pausarLectura=false;
    }
    if (table === 'retenciones_factura_proveedor' && window.respuestaAnomala) {
      const retencionA = filas[table][0];
      return [{...retencionA,factura:window.respuestaAnomala==='sin factura' ? null : retencionA.factura}];
    }
    function coincide(row,[ruta,op,v]) {
      const campo = ruta.split('.').reduce((obj,nombre)=>obj?.[nombre],row);
      switch (op) {
        case 'in': return v.includes(campo);
        case '>': return campo > v;
        case '>=': return campo >= v;
        case '<=': return campo <= v;
        default: return campo === v;
      }
    }
    const propios = filtros.filter(([ruta])=>!ruta.startsWith('factura.'));
    const deFactura = filtros.filter(([ruta])=>ruta.startsWith('factura.'));
    const unionInterna = campos.includes('factura:facturas_proveedor!inner(');
    return filas[table].filter(row=>propios.every(f=>coincide(row,f))).flatMap(row=>{
      if (deFactura.every(f=>coincide(row,f))) return [row];
      // PostgREST conserva el registro padre con la relación en null en un LEFT embed.
      return unionInterna ? [] : [{...row,factura:null}];
    });
  }
  return {sb,leerTodas};
}

test('la carta anual se consulta en Proveedores sin cargar el directorio y conserva el informe al volver', async () => {
  const browser = await chromium.launch({headless:true,channel:'chrome'});
  try {
    const [html,informeJs,certificadoJs] = await Promise.all(
      ['proveedores.html','proveedores-retenciones-anuales.js','proveedores-certificado-retencion.js']
        .map(nombre=>readFile(new URL(nombre,base),'utf8')));
    const principal = html.match(/<dialog id="retenciones-anuales"[\s\S]*?<\/dialog>/)[0];
    const carta = html.match(/<dialog id="certificado-retencion-dialogo"[\s\S]*?<\/dialog>/)[0];
    const inicio = html.indexOf('const dialogoCertificado =');
    const controlador = html.slice(inicio,html.indexOf("for (const id of ['impuestos-desde'",inicio));
    const pagina = await browser.newPage();
    pagina.setDefaultTimeout(4000);
    await pagina.route('https://kora.test/**',route=>{
      if (route.request().url() === 'https://kora.test/proveedores') {
        return route.fulfill({contentType:'text/html;charset=utf-8',body:
          '<button id="btn-retenciones-anuales">Retenciones</button><button id="certificado-retencion-abrir">Carta</button>'+principal+carta});
      }
      return route.fulfill({status:204,body:''});
    });
    await pagina.goto('https://kora.test/proveedores');
    await pagina.addScriptTag({content:informeJs});
    await pagina.addScriptTag({content:certificadoJs});
    await pagina.addScriptTag({content:datosDePrueba.toString()+`
      const {sb:SB,leerTodas} = datosDePrueba();
      const proveedoresDomain = {leerTodas}, proveedores=[], proveedorSeleccionado=null;
      const origenFiscalCompras='filtros', tieneAccesoFiscal=()=>window.permitirFiscal;
      window.permitirFiscal=true;
    `+controlador+`
      window.CreditekRetencionesAnuales.iniciar({sb:SB,leerTodas,origenCompras:origenFiscalCompras,
        tieneAcceso:tieneAccesoFiscal,money:String,abrirCartas:abrirCartasRetencion});
    `});
    const informe = pagina.locator('#retenciones-anuales');
    const cartas = informe.locator('[data-accion="cartas"]');
    const formulario = pagina.locator('#certificado-retencion-form');
    const elegir = formulario.locator('[name=proveedor]');
    const cancelar = pagina.locator('#certificado-retencion-cancelar');
    const imprimir = pagina.locator('#certificado-retencion-imprimir');
    const vista = pagina.locator('#certificado-retencion-vista');
    const textoCarta = pagina.frameLocator('#certificado-retencion-vista').locator('body');
    await pagina.locator('#btn-retenciones-anuales').click();
    await informe.locator('[name=anio]').fill('2026');
    assert.deepEqual(await pagina.evaluate(()=>window.lecturas),[]);
    await cartas.click();
    await elegir.selectOption('a');
    assert.deepEqual(await pagina.evaluate(()=>window.lecturas),['proveedores']);
    assert.equal(await formulario.locator('[name=anio]').inputValue(),'2026');
    await formulario.locator('[name=ciudad]').fill('Ciudad ficticia');
    await formulario.locator('[name=direccion]').fill('Dirección ficticia');
    await formulario.locator('[type=submit]').click();
    await textoCarta.getByText('FICT-ENERO',{exact:true}).waitFor();
    const borrador = await textoCarta.innerText();
    assert.match(borrador,/BORRADOR/);
    assert.match(borrador,/250,00/);
    assert.doesNotMatch(borrador,/FICT-HISTORICO|FICT-OTRO|FICT-MARZO-B|FICT-ANTERIOR|DOCUMENTAL|CALCULADA/);
    assert.equal(pagina.context().pages().length,1);
    await imprimir.waitFor({state:'visible'});
    await pagina.evaluate(()=>{
      const ventanaCarta = document.getElementById('certificado-retencion-vista').contentWindow;
      ventanaCarta.print = () => { window.vistaImprimible = ventanaCarta.document.title; };
    });
    await imprimir.click();
    assert.match(await pagina.evaluate(()=>window.vistaImprimible),/Certificado de retención/i);
    await elegir.selectOption('b');
    assert.ok(!(await vista.isVisible()) || !(await vista.getAttribute('srcdoc') || '').includes('FICT-ENERO'));
    await pagina.evaluate(()=>{window.pausarLectura=true;});
    await formulario.locator('[type=submit]').click();
    await pagina.waitForFunction(()=>typeof window.reanudarLectura==='function');
    await cancelar.click();
    await pagina.evaluate(()=>window.reanudarLectura());
    assert.equal(await informe.isVisible(),true);
    assert.ok(!(await vista.getAttribute('srcdoc') || '').includes('FICT-OTRO'));
    assert.equal(await informe.locator('[data-resumen] table').count(),0);

    await informe.locator('[name=mesDesde]').selectOption('11');
    await informe.locator('[name=mesHasta]').selectOption('11');
    await informe.getByRole('button',{name:'Consultar',exact:true}).click();
    const filaB = informe.locator('[data-resumen] tbody tr').filter({hasText:'Proveedor de prueba B'});
    assert.equal(await filaB.locator('td').nth(1).textContent(),'0');
    await informe.locator('[name=proveedor]').selectOption('a');
    const lecturasAntes = await pagina.evaluate(()=>window.lecturas.length);
    await cartas.click();
    assert.equal(await elegir.inputValue(),'a');
    assert.equal(await formulario.locator('[name=anio]').inputValue(),'2026');
    assert.equal(await pagina.evaluate(()=>window.lecturas.length),lecturasAntes);
    await formulario.locator('[name=ciudad]').fill('Ciudad ficticia');
    await formulario.locator('[name=direccion]').fill('Dirección ficticia');
    await formulario.locator('[type=submit]').click();
    await textoCarta.getByText('FICT-ENERO',{exact:true}).waitFor();
    assert.equal(await textoCarta.getByText('111111111',{exact:true}).count(),1);
    await elegir.selectOption('b');
    await formulario.locator('[type=submit]').click();
    await textoCarta.getByText('FICT-OTRO',{exact:true}).waitFor();
    assert.equal(await textoCarta.getByText('222222222',{exact:true}).count(),1);
    assert.equal(await textoCarta.getByText('FICT-MARZO-B',{exact:true}).count(),1);
    assert.match(await textoCarta.locator('.total').innerText(),/405,00/);
    assert.doesNotMatch(await textoCarta.innerText(),/111111111|FICT-ENERO|FICT-HISTORICO|FICT-ANTERIOR|CALCULADA/);
    for (const anomalia of ['sin factura','factura de A']) {
      await pagina.evaluate(tipo=>{window.respuestaAnomala=tipo;},anomalia);
      await formulario.locator('[type=submit]').click();
      await formulario.getByText('No se pudo confirmar el proveedor de todas las retenciones de la carta.').waitFor();
      assert.equal(await vista.isVisible(),false);
      assert.equal(await imprimir.isVisible(),false);
    }
    await cancelar.click();
    assert.equal(await informe.locator('[name=mesDesde]').inputValue(),'11');
    assert.equal(await informe.locator('[name=proveedor]').inputValue(),'a');
    assert.match(await informe.locator('[data-resumen]').innerText(),/Proveedor de prueba A/);
    await pagina.evaluate(()=>{window.permitirFiscal=false;});
    await cartas.click();
    assert.equal(await formulario.isVisible(),false);
  } finally { await browser.close(); }
});
