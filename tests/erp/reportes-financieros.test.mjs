import {createRequire} from 'node:module';import test from 'node:test';import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);const {build,date}=require('../../creditek/erp/reportes-financieros-domain.js');
const range=['2026-01-01','2026-12-31'];
test('movement direction follows recorded delta including reversals and adjustments',()=>{const r=build({banco_creditek_movimientos:[{id:'1',fecha:'2026-10-01',created_at:'1',tipo:'ajuste_conciliacion',monto:50,saldo_antes:100,saldo_despues:50},{id:'2',fecha:'2026-10-02',created_at:'2',tipo:'ingreso_plataforma',monto:25,saldo_antes:50,saldo_despues:75}]},...range);assert.equal(r.ledger[0].Salida,50);assert.equal(r.bankSummary[0]['Variación neta'],-25)});
test('identifica al aliado en el reverso y en el pago real posterior',()=>{const r=build({payment_orders:[{id:'p',concept:'Pago aliado',bank_snapshot:{holder:'Aliado ejemplo',holder_identification:'123'}}],banco_creditek_movimientos:[{id:'m1',fecha:'2026-10-01',created_at:'1',tipo:'pago_aliado',monto:10,saldo_antes:100,saldo_despues:90,fuente_tabla:'payment_orders',fuente_id:'p'},{id:'m2',fecha:'2026-10-02',created_at:'2',tipo:'reverso_pago_aliado',monto:10,saldo_antes:90,saldo_despues:100,fuente_tabla:'banco_creditek_movimientos',fuente_id:'m1',referencia:'Reverso de pago errado'},{id:'m3',fecha:'2026-10-03',created_at:'3',tipo:'pago_aliado',monto:10,saldo_antes:100,saldo_despues:90,fuente_tabla:'payment_orders_reintento',fuente_id:'p'}]},...range);assert.deepEqual(r.ledger.map(x=>x.Tercero),['Aliado ejemplo','Aliado ejemplo','Aliado ejemplo']);assert.equal(r.ledger[1].Concepto,'Reverso de pago errado');assert.equal(r.ledger[1].Entrada,10);assert.equal(r.ledger[2].Salida,10)});
test('partial allocations count once and canceled deposits never count',()=>{const r=build({cobros_expected:[{id:'e',corte:'2026-02-01',importe:100,estado:'activo',fuente_tipo:'neto_confirmado'}],cobros_deposits:[{id:'d',estado:'activo',importe:80},{id:'z',estado:'anulado',importe:90}],cobros_allocations:[{expected_id:'e',deposit_id:'d',importe:60,estado:'activo'},{expected_id:'e',deposit_id:'z',importe:90,estado:'activo'}]},...range);assert.equal(r.reconc[0]['Confirmado aplicado'],60);assert.equal(r.reconc[0]['Diferencia esperado menos aplicado'],40);assert.equal(r.deposits[0]['Sin aplicar'],20)});
test('historical credit is excluded when covered by paid order even outside date window',()=>{const r=build({payment_orders:[{id:'p',estado:'pagado',fecha_pagada:'2025-12-31',valor:30,payment_kind:'aliado'}],payment_items:[{payment_order_id:'p',operation_id:'o'}],liquidation_operations:[{id:'o',plataforma:'alo',external_id:'C1'}],creditos_historicos_plataforma:[{id:'h',plataforma:'alo',codigo_credito:'C1',fecha_credito:'2026-01-01',pago_neto_historico:30,pagado_antes_inicio:true}]},...range);assert.equal(r.pending.length,0);assert.match(r.excluded[0].Motivo,/no duplicar/)});
test('historical payee uses establishment and never credit customer; keeps missing dates pending',()=>{const r=build({origenes:[{codigo:'T1',nombre:'Tienda A',tipo:'aliado'}],liquidation_beneficiaries:[{id:'b',origen_codigo:'T1',activo:true,nombre:'Titular',identificacion:'B1'}],creditos_historicos_plataforma:[{id:'h',fecha_credito:'2026-01-03',establecimiento:'Tienda A',cliente_nombre:'Comprador',cliente_documento:'C1',pago_neto_historico:20,pagado_antes_inicio:true,estado:'activo'}]},...range);assert.equal(r.pending[0].Tercero,'Titular');assert.equal(r.summary.length,0);assert.equal(r.historical[0]['Histórico reconstruido'],20);assert.equal(r.pending[0]['Fecha real pago'],'No informada')});
test('own stores, ambiguous beneficiary and canceled source are not confirmed external payments',()=>{const r=build({creditos_historicos_plataforma:[{id:'a',fecha_credito:'2026-01-01',tipo_establecimiento:'propia',pagado_antes_inicio:true,pago_neto_historico:30},{id:'b',fecha_credito:'2026-01-01',estado:'anulado',pagado_antes_inicio:true,pago_neto_historico:40}]},...range);assert.equal(r.details.length,0);assert.equal(r.pending.length,0);assert.equal(r.excluded.length,2)});
test('snapshot identity and account retained; treasury mirror not double counted',()=>{const r=build({payment_orders:[{id:'p',estado:'pagado',fecha_pagada:'2026-07-01',valor:12.34,soporte_path:'support.pdf',bank_snapshot:{holder:'Snapshot',holder_identification:'X',account_number:'123',bank:'Bank'}}],treasury_movements:[{id:'t',status:'pagado',payment_order_id:'p',direction:'debit',type:'pago_ejecutivo',amount:12.34,movement_date:'2026-07-01'}]},...range);assert.equal(r.summary[0]['Pagos registrados'],12.34);assert.equal(r.details.length,1);assert.equal(r.details[0].Cuenta,'123')});
test('unknown date and null historic value are not turned into confirmed zero payments',()=>{const r=build({creditos_historicos_plataforma:[{id:'h',fecha_credito:'2026-03-01',pago_neto_historico:null,pagado_antes_inicio:true}]},...range);assert.equal(r.pending[0].Valor,null);assert.equal(r.details.length,0)});
test('Colombia midnight boundary and invalid range',()=>{assert.equal(date('2026-01-01T03:00:00Z'),'2025-12-31');assert.throws(()=>build({},'2026-02-01','2026-01-01'))});

test("estimated receivables are not reported as confirmed net expected",()=>{const r=build({cobros_expected:[{id:"e",corte:"2026-02-01",importe:100,estado:"activo",fuente_tipo:"estimacion_venta"}]},...range);assert.equal(r.reconc[0].Esperado,null);assert.equal(r.reconc[0]["Base estimada o anulada"],100);assert.equal(r.reconc[0]["Diferencia esperado menos aplicado"],null)});
test('unknown treasury debit remains visible and internal accounts are excluded dynamically',()=>{const r=build({banco_creditek_cuentas:[{numero_cuenta:'ABC123'}],payment_orders:[{id:'p',estado:'pagado',fecha_pagada:'2026-03-01',valor:15,bank_snapshot:{account_number:'ABC123'}}],treasury_movements:[{id:'t',status:'pagado',direction:'debit',type:'legacy',movement_date:'2026-03-01',amount:25}]},...range);assert.equal(r.details.length,0);assert.equal(r.excluded.length,2)});
test('missing expected amount does not become a negative difference',()=>{const r=build({cobros_expected:[{id:'e',corte:'2026-03-01',estado:'activo',importe:null}]},...range);assert.equal(r.reconc[0]['Diferencia esperado menos aplicado'],null)});
test('XLSX strings remain text including formula-like names and account leading zeros',()=>{const XLSX=require('xlsx');const ws=XLSX.utils.json_to_sheet([{Nombre:'=1+1',Cuenta:'00123',Valor:-15.25}]);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'Test');const read=XLSX.read(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}),{type:'buffer'}).Sheets.Test;assert.equal(read.A2.t,'s');assert.equal(read.A2.f,undefined);assert.equal(read.B2.v,'00123');assert.equal(read.C2.v,-15.25)});

test('comisión del ejecutivo no sustituye giro histórico del aliado',()=>{const d={payment_orders:[{id:'p',estado:'pagado',payment_kind:'ejecutivo',fecha_pagada:'2026-08-01',valor:10}],payment_items:[{payment_order_id:'p',operation_id:'o'}],liquidation_operations:[{id:'o',plataforma:'payjoy',external_id:'C1'}],creditos_historicos_plataforma:[{id:'h',plataforma:'payjoy',codigo_credito:'C1',fecha_credito:'2026-08-01',pagado_antes_inicio:true,tipo_establecimiento:'aliado',pago_neto_historico:100}]};assert.equal(build(d,...range).historicalDetails[0].Valor,100);d.payment_orders[0].payment_kind='aliado';assert.equal(build(d,...range).historicalDetails.length,0);d.payment_orders[0].estado='pendiente';assert.equal(build(d,...range).historicalDetails.length,1);});
test('aliases existentes resuelven identidad única y tiendas propias; ambigüedad no se asigna',()=>{const d={origenes:[{codigo:'own',nombre:'Tienda interna',tipo:'propia',aliases:['COMERCIO. DOS']},{codigo:'ally',nombre:'Punto Aliado',tipo:'aliado',aliases:['Punto Anterior']}],liquidation_beneficiaries:[{id:'b',origen_codigo:'ally',activo:true,nombre:'Titular prueba',identificacion:'001'}],creditos_historicos_plataforma:[{id:'h1',establecimiento:'COMERCIO . DOS',fecha_credito:'2026-01-01',pagado_antes_inicio:true,pago_neto_historico:30},{id:'h2',establecimiento:'PUNTO ANTERIOR',fecha_credito:'2026-01-01',pagado_antes_inicio:true,pago_neto_historico:40}]};const r=build(d,...range);assert.match(r.excluded[0].Motivo,/Tienda propia/);assert.equal(r.historicalDetails[0].Identificación,'001');d.origenes.push({codigo:'other',nombre:'Otra',aliases:['Punto Anterior']});assert.equal(build(d,...range).historicalDetails[0].Identificación,'');});
test('orden sin tipo no presume giro aliado ni elimina el histórico',()=>{const r=build({payment_orders:[{id:'p',estado:'pagado',fecha_pagada:'2026-01-01',valor:1}],payment_items:[{payment_order_id:'p',operation_id:'o'}],liquidation_operations:[{id:'o',plataforma:'payjoy',external_id:'C1'}],creditos_historicos_plataforma:[{id:'h',plataforma:'payjoy',codigo_credito:'C1',fecha_credito:'2026-01-01',pagado_antes_inicio:true,pago_neto_historico:5}]},...range);assert.equal(r.historicalDetails.length,1);});

test('identidad histórica desde hoja original conserva importe y no crea pagos',()=>{
 const sheet={file:'historico-ejemplo.xlsx',mail:'mail-ejemplo',rows:[{a:'Tienda',b:'NOMBRE DE A QUIEN GIRAMOS',c:'CEDULA',d:'BANCO',e:'CTA AHORROS'},{a:'Comercio Ejemplo',b:'Persona Ejemplo',c:'123456789',d:'Banco ejemplo',e:'0012345'}]};
 const h={id:'h',plataforma:'alo',establecimiento:'COMERCIO EJEMPLO',fecha_credito:'2026-04-01',pagado_antes_inicio:true,pago_neto_historico:0,datos_origen:{reconstrucciones_correo_2026:[{hojas_de_giro_originales:[sheet]}]}};
 const d={creditos_historicos_plataforma:[h]};const before=JSON.stringify(d);const r=build(d,...range);
 assert.equal(r.historicalDetails[0].Identificación,'123456789');assert.equal(r.historicalDetails[0].Cuenta,'0012345');assert.equal(r.historicalDetails[0].Valor,0);assert.equal(r.details.length,0);assert.equal(JSON.stringify(d),before);
 sheet.rows.push({a:'Comercio Ejemplo',b:'Otro titular',c:'987654321'});assert.equal(build(d,...range).historicalDetails[0].Identificación,'');
 sheet.rows.pop();sheet.rows[0].b='VENDEDOR';assert.equal(build(d,...range).historicalDetails[0].Identificación,'');
});
test('asociación exacta de operaciones exige plataforma y origen unívocos',()=>{
 const d={origenes:[{codigo:'ally',nombre:'Comercio actual',tipo:'aliado'}],liquidation_beneficiaries:[{id:'b',origen_codigo:'ally',activo:true,nombre:'Titular ejemplo',identificacion:'123456789'}],liquidation_operations:[{id:'o',plataforma:'payjoy',establishment_name:'Etiqueta original',origen_codigo:'ally'}],creditos_historicos_plataforma:[{id:'h',plataforma:'payjoy',establecimiento:'Etiqueta original',fecha_credito:'2026-01-01',pagado_antes_inicio:true,pago_neto_historico:40}]};
 assert.equal(build(d,...range).historicalDetails[0].Identificación,'123456789');d.liquidation_operations.push({id:'o2',plataforma:'payjoy',establishment_name:'Etiqueta original',origen_codigo:'other'});assert.equal(build(d,...range).historicalDetails[0].Identificación,'');d.liquidation_operations.pop();d.liquidation_operations[0].plataforma='alo';assert.equal(build(d,...range).historicalDetails[0].Identificación,'');
});

test('sin plataforma no se resuelve identidad por operaciones; importe decimal intacto',()=>{
 const d={origenes:[{codigo:'ally',nombre:'Actual'}],liquidation_beneficiaries:[{id:'b',activo:true,origen_codigo:'ally',nombre:'Persona',identificacion:'123456789'}],liquidation_operations:[{id:'o',establishment_name:'Original',origen_codigo:'ally'}],creditos_historicos_plataforma:[{id:'h',establecimiento:'Original',fecha_credito:'2026-01-01',pagado_antes_inicio:true,pago_neto_historico:123.45}]};
 const r=build(d,...range);assert.equal(r.historicalDetails[0].Identificación,'');assert.equal(r.historicalDetails[0].Valor,123.45);
});

test('las fuentes por informe conservan tercero, facturas aplicadas, conciliación y comisión completos', () => {
  const {readFileSync} = require('node:fs');
  const vm = require('node:vm');
  const source = readFileSync('creditek/erp/reportes-financieros.js','utf8');
  const config = source.slice(source.indexOf('const tables='),source.indexOf('function disable('));
  const sources = vm.runInNewContext(config+'; fuentes');
  const data = {
    proveedores: [{id:'pv',nombre:'Proveedor de prueba',nit:'NIT ficticio'}],
    facturas_proveedor: [{id:'f',numero:'FACTURA-PRUEBA'}],
    banco_creditek_cuentas: [{id:'cu',numero_cuenta:'Cuenta ficticia'}],
    banco_creditek_pagos_proveedor: [{id:'sol',proveedor_id:'pv',concepto:'Material de prueba'}],
    banco_creditek_aplicaciones_proveedor: [{solicitud_id:'sol',factura_id:'f',monto:22.25}],
    banco_creditek_movimientos: [{id:'mov',cuenta_id:'cu',solicitud_id:'sol',fecha:'2026-05-02',saldo_antes:100,saldo_despues:77.75}],
    liquidations:[{id:'l',plataforma:'prueba',fecha_corte:'2026-05-10',estado:'aprobada',operaciones_aliados:1}],
    liquidation_operations:[{id:'op',liquidation_id:'l',tipo_establecimiento:'aliado',reconocida:true,utilidad_creditek:25}],
    payment_orders:[{id:'p',liquidation_id:'l',estado:'pagado',payment_kind:'aliado',valor:50,fecha_pagada:'2026-05-02'}],
    payment_items:[{id:'item',operation_id:'op',payment_order_id:'p',concepto:'pago_aliado',valor:50}],
    cobros_expected: [{id:'esp',liquidation_id:'l',corte:'2026-05-10',importe:80,estado:'activo',fuente_tipo:'liquidacion'}],
    cobros_deposits: [{id:'dep',importe:80,fecha:'2026-06-04',estado:'activo',referencia:'Prueba'}],
    cobros_allocations: [{id:'a',deposit_id:'dep',expected_id:'esp',importe:60,estado:'activo'}],
    creditos_historicos_plataforma: [{id:'h',fecha_credito:'2026-05-05',estado:'activo'}],
    origenes: [{codigo:'FIC',nombre:'Tienda ficticia'}],
  };
  const dates=['2026-05-01','2026-05-31'];
  const scoped = kind => Object.fromEntries(Array.from(sources[kind],name=>[name,data[name]||[]]));
  const full = build(data,...dates), bank = build(scoped('bank'),...dates);
  assert.equal(bank.ledger[0].Tercero,'Proveedor de prueba');
  assert.match(bank.ledger[0]['Facturas aplicadas'],/FACTURA-PRUEBA/);
  assert.deepEqual(bank.ledger,full.ledger);
  assert.deepEqual(bank.bankSummary,full.bankSummary);
  const recon = build(scoped('reconciliation'),...dates);
  assert.deepEqual(recon.reconc,full.reconc);
  assert.deepEqual(recon.deposits,full.deposits);
  assert.deepEqual(recon.reconciliationSummary,full.reconciliationSummary);
  assert.deepEqual(recon.sources.map(row=>row.Fuente).sort(),Object.keys(scoped('reconciliation')).sort());
  assert.equal(recon.deposits[0].ID,'dep');
  const commission = require('../../creditek/erp/comision-aliados-informe.js');
  assert.deepEqual(commission.build(scoped('commission'),...dates),commission.build(data,...dates));
  assert.deepEqual(Object.keys(scoped('annual')).sort(),Object.keys(scoped('review')).sort());
});
