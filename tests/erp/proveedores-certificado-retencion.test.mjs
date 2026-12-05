import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const window = {};
const root = new URL('../../',import.meta.url);
vm.runInNewContext(readFileSync(new URL('creditek/erp/proveedores-certificado-retencion.js',root),'utf8'),{window});
const {datos,documento} = window.KoraCertificadoRetencion;
const registrada = {tipo:'ReteFuente',fecha:'2026-11-08',base:800000,valor:20000,tarifa_porcentaje:2.5,descontada_al_registrar:true};
const incluir = {numero:'<FICTICIA-001>',retenciones_factura_proveedor:[registrada,
  {...registrada,descontada_al_registrar:false}, {...registrada,fecha:'2025-11-08'}, {...registrada,tipo:'ReteIVA'}]};
test('borrador certifica únicamente ReteFuente descontada del año indicado',()=>{
  const resultado=datos([incluir],'2026');
  assert.equal(resultado.filas.length,1);
  assert.equal(resultado.base,80000000);
  assert.equal(resultado.valor,2000000);
  assert.throws(()=>datos([{...incluir,retenciones_factura_proveedor:[{...registrada,descontada_al_registrar:false}]}],'2026'),/no tiene ReteFuente descontada/);
  const html=documento({proveedor:{nombre:'Proveedor ficticio',nit:'123456789'},anio:'2026',
    ciudad:'Ciudad ficticia',direccion:'Dirección ficticia',logo:'/creditek/logo.png',facturas:[incluir]});
  assert.match(html,/BORRADOR/);
  assert.match(html,/&lt;FICTICIA-001&gt;/);
  assert.doesNotMatch(html,/<FICTICIA-001>/);
});
test('la consulta anual usa el período de la retención y no las facturas filtradas de la pantalla',()=>{
  const html=readFileSync(new URL('creditek/erp/proveedores.html',root),'utf8');
  const inicio=html.indexOf("formularioCertificado.addEventListener('submit'");
  const fuente=html.slice(inicio, html.indexOf("for (const id of ['impuestos-desde'",inicio));
  assert.match(fuente,/tieneAccesoFiscal/);
  assert.match(fuente,/retenciones_factura_proveedor/);
  assert.match(fuente,/descontada_al_registrar',true/);
  assert.match(fuente,/\.gte\('fecha',anio\+'-01-01'\)\.lte\('fecha',anio\+'-12-31'\)/);
  assert.doesNotMatch(fuente,/facturasInformeImpuestos/);
});
