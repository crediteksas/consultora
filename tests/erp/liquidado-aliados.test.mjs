import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {build,columns}=createRequire(import.meta.url)('../../creditek/erp/liquidado-aliados.js');
function fixture(){
 const r=Object.fromEntries(Object.keys(columns).map(k=>[k,[]]));
 r.payment_orders=[{id:'orden',payment_kind:'aliado',estado:'pagado',valor:12.34,liquidation_id:'l',fecha_pagada:'2025-09-01T18:00:00Z',cuenta:'123'}];
 r.payment_items=[{id:'linea',operation_id:'op',payment_order_id:'orden',valor:12.34}];
 r.liquidations=[{id:'l',fecha_corte:'2025-08-30',plataforma:'payjoy'}];
 r.liquidation_operations=[{id:'op',liquidation_id:'l',tipo_establecimiento:'aliado',external_id:'ABC',plataforma:'payjoy',establishment_name:'Prueba'}];
 r.banco_creditek_cuentas=[{id:'b',numero_cuenta:'321'}];
 const h={id:'h',historico_inicial:true,pagado_antes_inicio:true,tipo_establecimiento:'aliado',establecimiento:'Otra',plataforma:'payjoy',fecha_credito:'2025-07-30',codigo_credito:'abc',pago_neto_historico:90};
 r.creditos_historicos_plataforma=[h,{...h,id:'otro',codigo_credito:'DEF',rec:[{netos_en_fuentes:['4.10'],fuentes:[{archivo:'TER 28 AL 3 DE AGOSTO.xlsx'}]}]}];
 return r;
}
const run=r=>build(r,'2025-01-01','2025-12-31');
test('neto de fuente, sin duplicar por crédito y sin requerir beneficiario ni banco',()=>{
 const r=fixture(),copy=structuredClone(r),s=run(r);
 assert.deepEqual(r,copy);assert.equal(s[0][1].at(-1).Externo,16.44);
 assert.equal(s[2][1][0]['2025-08'],12.34);
 assert.equal(s[2][1].find(x=>x.Beneficiario==='Comercio · OTRA')['2025-08'],4.1);
 assert.equal(s[4][1].length,2);
 assert.equal(build(r,'2025-07-01','2025-07-31')[3][1].length,0);
});
test('un movimiento adicional no cambia los totales ni duplica giros internos',()=>{
 const r=fixture();r.payment_orders[0].cuenta='321';
 r.banco_creditek_movimientos=[1,2].map(id=>({id,fuente_tabla:'payment_orders',fuente_id:'orden',monto:10}));
 const s=run(r);assert.equal(s[0][1][0].Interno,12.34);
 assert.equal(s[0][1][0].Externo,4.1);assert.equal(s[4][1][0].Estado,'Varios movimientos');
});
test('rechaza duplicados o descuadres y separa históricos contradictorios',()=>{
 const r=fixture();r.creditos_historicos_plataforma[1].rec[0].netos_en_fuentes.push('8');
 assert.equal(run(r)[6][1].filter(x=>x.Motivo.includes('Neto ausente')).length,1);r.payment_items[0].valor=1;assert.throws(()=>run(r),/cuadran/);
 r.payment_items.push(r.payment_items[0]);assert.throws(()=>run(r),/duplicados/);
});
test('excluye proveedores, comisiones e históricos de tiendas propias',()=>{
 const r=fixture();r.payment_orders.push(...['proveedor','ejecutivo'].map(id=>({id,payment_kind:id,estado:'pagado'})));
 r.creditos_historicos_plataforma[1].tipo_establecimiento='propia';
 assert.equal(run(r)[0][1][0].Total,12.34);
});
test('un archivo de apoyo incompatible no altera la liquidación',()=>{
 const r=fixture();assert.throws(()=>build(r,'2025-01-01','2025-12-31',{}),/Excel original/);
 assert.equal(run(r)[0][1][0].Total,16.44);
});test('el apoyo solo completa nombres y se rechaza si cambia un valor',()=>{
 const r=fixture(),key='historico-01';
 r.creditos_historicos_plataforma[1].id=key;
 const sheet=(headers,row)=>[...Array(6),[null,...headers],[null,...row]];
 const aux={
  Detalle:sheet(['Comercio','Plataforma','','','Neto liquidado','Beneficiario','','','Partida'],['Otra','PayJoy','','',4.1,'Persona ficticia','','',key]),
  Banco:sheet(['Orden o crédito','Plataforma','','Neto KORA','','Referencia de extracto'],[key,'PayJoy','',4.1,'Sin cruce',''])
 };
 const read=()=>build(r,'2025-01-01','2025-12-31',aux);
 assert.equal(read()[2][1].find(x=>x.Beneficiario==='Persona ficticia').Total,4.1);
 aux.Detalle[7][5]=1;
 assert.throws(read,/difiere/);
 assert.equal(run(r)[0][1][0].Total,16.44);
});
test('destinatario de ficha único, conflicto y prioridad de la hoja original',()=>{
 const r=fixture();r.aliados.push({id:'a',nombre_comercial:'Otra',payment_beneficiary_id:'b'});
 r.liquidation_beneficiaries.push({id:'b',nombre:'Persona ficticia'});
 const row=()=>run(r)[3][1].at(-1);
 assert.equal(row().Beneficiario,'PERSONA FICTICIA');
 r.aliados.push({id:'z',nombre_comercial:'OTRA',payment_beneficiary_id:'c'});
 assert.equal(row().Beneficiario,'Comercio · OTRA');
 r.creditos_historicos_plataforma[1].rec[0].hojas_de_giro_originales=[{rows:[{a:'Tienda',b:'Nombre de a quien giramos',c:'Cedula'},{a:'Otra',b:'Original',c:'123456'}]}];
 assert.equal(row().Beneficiario,'ORIGINAL');
});
test('dos identificadores con el mismo inicio se cruzan completos',()=>{
 const r=fixture(),prefix='aaaaaaaa-aaa';
 r.payment_items[0].id=prefix+'1';
 r.creditos_historicos_plataforma[1].id=prefix+'2';
 const aux={Detalle:[...Array(6),[null,'Comercio','Plataforma','','','Neto liquidado','Beneficiario','','','Partida'],[null,'Otra','PayJoy','','',4.1,'Prueba','','',prefix+'2']],Banco:[...Array(6),[null,'Orden o crédito','Plataforma','','Neto KORA','','Referencia de extracto']]};
 const read=()=>build(r,'2025-01-01','2025-12-31',aux);
 assert.equal(read()[3][1].at(-1).Beneficiario,'Prueba');
 aux.Detalle[7][9]=prefix;assert.throws(read,/ambiguo/);
});
test('una orden sin ficha no hereda el titular actual',()=>{
 const r=fixture();r.payment_orders[0].beneficiary_id='ausente';
 r.aliados.push({id:'a',nombre_comercial:'Prueba',payment_beneficiary_id:'b'});
 r.liquidation_beneficiaries.push({id:'b',nombre:'Actual'});
 const s=run(r),x=s[3][1][0];
 assert.equal(x.Beneficiario,'Comercio · PRUEBA');
 assert.equal(x['Fuente beneficiario'],'Orden de pago');
 assert.equal(s[6][1].length,1);
 assert.equal(s[0][1][0].Total,16.44);
});
test('separa anulados, firmados pendientes y un histórico dudoso sin alterar los importes',()=>{
 const r=fixture(),base=run(r);
 r.liquidations.push({id:'k',plataforma:'krediya',fecha_corte:'2025-10-02'});
 for(let i=0;i<6;i++){
  const id='caso'+i;
  r.liquidation_operations.push({id,liquidation_id:'k',source_key:id,external_id:id,plataforma:'krediya',tipo_establecimiento:'aliado',establishment_name:'Local '+i});
  r.liquidation_source_rows.push({id,liquidation_id:'k',source_key:id,contrato:i<2?' ANULADO ':'FIRMADO',pago:'pendiente'});
 }
 r.creditos_historicos_plataforma.push({...r.creditos_historicos_plataforma[0],id:'duda',codigo_credito:'X1',tipo_establecimiento:null,pago_neto_historico:null,rec:[{netos_en_fuentes:['-2']}]});
 const copy=structuredClone(r),s=run(r),issues=s[6][1].filter(x=>x.Registro!=='orden');
 assert.deepEqual(r,copy);assert.deepEqual(s.slice(0,6),base.slice(0,6));
 assert.equal(issues.length,5);
 assert.deepEqual(issues.filter(x=>x.Motivo.startsWith('Pendiente de liquidar')).map(x=>x.Registro),['caso2','caso3','caso4','caso5']);
 assert.match(issues.find(x=>x.Registro==='duda').Motivo,/Pendiente de confirmar .*X1/);
});
test('una fila ajena o ambigua no oculta operaciones y las órdenes pagadas se conservan',()=>{
 const r=fixture(),o=r.liquidation_operations[0];
 Object.assign(o,{source_key:'key',plataforma:'krediya'});
 const row={id:'a',liquidation_id:'l',source_key:'key',contrato:'ANULADO'};
 r.liquidation_source_rows.push(row);
 r.liquidation_operations.push({...o,id:'sin',external_id:'nuevo',liquidation_id:'otro'});
 r.liquidations.push({...r.liquidations[0],id:'otro'});
 const check=()=>{
  const s=run(r);
  assert.ok(s[3][1].some(x=>x.Registro==='orden'));
  assert.ok(s[6][1].some(x=>x.Registro==='sin'));
 };
 check();
 r.liquidation_source_rows.push({...row,id:'b',liquidation_id:'otro'},{...row,id:'c',liquidation_id:'otro',contrato:'FIRMADO'});
 check();
});
