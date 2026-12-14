import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve, extname} from 'node:path';
import {chromium, expect} from '@playwright/test';
import XLSX from 'xlsx';

async function abrirCompras(browser, rol) {
  const page = await browser.newPage();
  const errores = [];
  page.on('pageerror', error => errores.push(error.message));
  await page.route('**/*', async route => {
    const {hostname, pathname} = new URL(route.request().url());
    if (hostname === 'cdn.jsdelivr.net' && pathname.endsWith('/tailwind.min.css')) {
      return route.fulfill({contentType:'text/css', body:'.hidden{display:none}'});
    }
    if (hostname !== 'kora.test') return route.abort();
    if (/sidebar\.js|supabase-js-|kora-environment\.generated\.js/.test(pathname)) {
      return route.fulfill({contentType:'text/javascript',body:''});
    }
    const contentType = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png'}[extname(pathname)];
    if (!contentType) return route.abort();
    await route.fulfill({contentType, body:await readFile(resolve('.' + pathname))});
  });
  await page.addInitScript(rol => {
    window.lecturas = [];
    window.SB = {
      auth:{getSession:async () => ({data:{session:{user:{email:'prueba@example.invalid'}}}})},
      rpc:async nombre => {
        if (nombre === 'rol_actual') return {data:rol};
        if (nombre === 'vigencias_retefuente_compras') return {data:[]};
        if (nombre === 'kora_registrar_exportacion') return {error:null};
        throw Error('RPC imprevista ' + nombre);
      },
      from(tabla) {
        window.lecturas.push(tabla);
        const filas = tabla === 'facturas_proveedor' ? [
          {id:1, proveedor_id:1, proveedores:{nombre:'Proveedor ficticio A'}, total:'1200', saldo:'20'},
          {id:2, proveedor_id:2, proveedores:{nombre:'Proveedor ficticio B'}, total:'300', saldo:'5'},
        ] : [];
        const query = {
          select(){return this;}, eq(){return this;}, order(){return this;},
          gte(){return this;}, lte(){return this;},
          range(inicio, fin){
            if (tabla !== 'facturas_proveedor') return this;
            if (window.fallaSegundaPagina) {
              if (inicio > 0) return {data:null,error:{message:'Falló la segunda página ficticia'}};
              return {data:Array.from({length:fin-inicio+1}, (_, i) => ({...filas[0],id:i+1})),error:null};
            }
            return this;
          },
          then(ok, fallo){return Promise.resolve({data:filas,error:null}).then(ok, fallo);},
        };
        return query;
      },
    };
  }, rol);
  await page.goto('https://kora.test/creditek/erp/compra-proveedor.html#informe-compras');
  return {page, errores};
}

test('Compras B2B consulta al pedirlo y conserva la compra en curso al alternar vistas', async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const {page, errores} = await abrirCompras(browser, 'gerencia');
    const periodo = page.locator('#compras-informe-periodo');
    await expect(periodo).toBeVisible();
    assert.deepEqual(await page.evaluate(() => window.lecturas), []);
    await periodo.selectOption('anio');
    await page.getByRole('button', {name:'Consultar',exact:true}).click();
    await expect(page.locator('#compras-informe-filas tr')).toHaveCount(2);
    await expect(page.locator('#compras-informe-total')).toContainText('1.500');
    assert.deepEqual(await page.evaluate(() => window.lecturas), ['facturas_proveedor']);
    await expect(page.locator('#num-factura')).toBeHidden();
    const tabla = await page.evaluate(async () => {
      const informe = await window.KoraReportExport.prepareReport({rol:'gerencia',nombre:'Responsable ficticio'});
      return {tablas:informe.tables.length, ultima:informe.tables[0].totalRows[0]};
    });
    assert.deepEqual(tabla, {tablas:1, ultima:['Total general',2,1500,25]});
    if (process.env.KORA_TEST_EXCELJS) {
      await page.addScriptTag({path:process.env.KORA_TEST_EXCELJS});
      const [descarga] = await Promise.all([
        page.waitForEvent('download', {timeout:10000}),
        page.getByRole('button', {name:'Descargar Excel'}).click(),
      ]);
      const libro = XLSX.read(await readFile(await descarga.path()));
      const detalle = libro.Sheets['01 Compras por proveedor'];
      assert.equal(detalle.A11.v, 'Total general');
      assert.equal(detalle.C11.v, 1500);
      assert.equal(detalle.C11.t, 'n');
      assert.equal(detalle.D11.v, 25);
    }
    await periodo.selectOption('mes');
    await expect(page.locator('#compras-informe-resultado')).toBeHidden();
    await page.getByRole('button', {name:'Registrar compra',exact:true}).click();
    await page.locator('#num-factura').fill('BORRADOR-FICTICIO');
    await page.getByRole('button', {name:'Compras por proveedor',exact:true}).click();
    await expect(periodo).toBeVisible();
    await page.getByRole('button', {name:'Registrar compra',exact:true}).click();
    await expect(page.locator('#num-factura')).toHaveValue('BORRADOR-FICTICIO');
    assert.equal(await page.evaluate(() => window.lecturas.filter(t => t === 'facturas_proveedor').length), 1);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test('un usuario de tienda no abre el informe mediante enlace directo', async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const {page, errores} = await abrirCompras(browser, 'asesor');
    await expect(page.locator('#auth-guard')).toBeVisible();
    await expect(page.locator('#ver-informe-compras')).toBeHidden();
    await expect(page.locator('#compras-informe-periodo')).toBeHidden();
    assert.deepEqual(await page.evaluate(() => window.lecturas), []);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test('Auditoría consulta, bloquea totales parciales y puede reintentar el mismo período', async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const {page, errores} = await abrirCompras(browser, 'auditoria');
    const consultar = page.getByRole('button', {name:'Consultar',exact:true});
    await expect(page.locator('#ver-informe-compras')).toBeVisible();
    await expect(page.locator('#compras-informe-resultado')).toBeHidden();
    await consultar.press('Enter');
    await expect(page.locator('#compras-informe-total')).toContainText('1.500');
    await page.evaluate(() => { window.fallaSegundaPagina = true; });
    await consultar.press('Enter');
    await expect(page.getByRole('status')).toContainText('segunda página ficticia');
    await expect(page.locator('#compras-informe-filas tr')).toHaveCount(0);
    await expect(page.locator('#compras-informe-total')).toBeEmpty();
    await expect(page.locator('#compras-informe-resultado')).toBeHidden();
    for (const id of ['excel', 'pdf']) await expect(page.locator('#compras-informe-' + id)).toBeDisabled();
    const bloqueado = await page.evaluate(async () => {
      try {
        await window.KoraReportExport.prepareReport({rol:'auditoria',nombre:'Auditor ficticio'});
      } catch (error) {
        return error.message;
      }
    });
    assert.match(bloqueado, /Consulta un período/);
    await page.evaluate(() => { window.fallaSegundaPagina = false; });
    await consultar.press('Enter');
    await expect(page.locator('#compras-informe-filas tr')).toHaveCount(2);
    const pdf = await page.evaluate(async () => {
      const reporte = await window.KoraReportExport.prepareReport({rol:'auditoria',nombre:'Auditor ficticio'});
      return window.KoraReportExport.pdfDocument(reporte);
    });
    assert.match(pdf, /Total general/);
    assert.match(pdf, /Proveedor ficticio B/);
    await page.locator('#ver-registro-compra').press('Enter');
    await page.goBack();
    await expect(page.locator('#compras-informe-periodo')).toBeVisible();
    await expect(page.locator('#compras-informe-resultado')).toBeHidden();
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});
