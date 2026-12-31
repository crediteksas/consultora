import test from 'node:test';
import assert from 'node:assert/strict';
import '../../creditek/erp/caja-domain.js';
import '../../creditek/erp/caja-libro-domain.js';

test('el datáfono no aumenta el efectivo ni cambia la financiación',()=>{
  const ventas=[
    {id:1,tipo:'contado',total:120,datafono_monto:120},
    {id:2,tipo:'contado',total:40},
    {id:3,tipo:'credito',total:200,datafono_monto:50,creditos:[{financiera:'test',cuota_inicial:50,medio_pago_complementario:'datafono'}]},
    {id:4,tipo:'credito',total:90,creditos:[{financiera:'test',cuota_inicial:30}]}
  ];
  const r=globalThis.CreditekCajaDomain.resumirVentas(ventas);
  assert.equal(r.totalContado,40);
  assert.equal(r.totalIniciales,30);
  assert.equal(r.totalDatafono,170);
  assert.equal(r.creditosDelDia[0].financiado,150);
  const l=globalThis.CreditekCajaLibro.construir({ventas,gastos:[],movimientos:[],cuadre:{ok:true,apertura:5,esperado:75,apertura_cierre_anterior:5,ajuste_arrastre_movimientos:0}});
  assert.equal(l.cuadra,true);
  assert.equal(l.filas.length,2);
});

import {readFileSync} from 'node:fs';
import vm from 'node:vm';
test('Banco enlaza dos ventas al neto real, sin enviar pagos ni modificar saldos',async()=>{
  const js=readFileSync(new URL('../../creditek/erp/banco-creditek.js',import.meta.url),'utf8');
  const window={};
  vm.runInNewContext(readFileSync(new URL('../../creditek/erp/ingresos-plataformas-informe.js',import.meta.url),'utf8'),{window});
  assert.match(window.KoraIngresosInforme.money(11723),/117,23/);
  const fecha='2025-01-12';
  const docs=[{id:'extracto',abonos:[{key:'uno',date:fecha,amount:'117.23'}]}];
  const ventas=[{id:'a',datafono_monto:100,fecha},{id:'b',datafono_monto:20,fecha}];
  const grupos=[];
  const data={ventas,datafono_conciliaciones:grupos,ingresos_plataformas_extractos:docs};
  const sb={from(table){
    return {select(){return this},gte(){return this},lte(){return this},eq(){return this},not(){return this},order(){return this},
      range(start){return {data:data[table].slice(start)}},
      insert(row){assert.equal(table,'datafono_conciliaciones');grupos.push(row);return {}}
    };
  }};
  const msg={},btn={},select={value:'0'};
  const salida={querySelector:s=>s==='select'?select:s==='button'?btn:msg,querySelectorAll:()=>[{value:'0'},{value:'1'}]};
  const els={cobrosDatafono:salida,diaDatafono:{},hastaDatafono:{},fechaAbonoDatafono:{},datafonoPanel:{},consultarDatafono:{}};
  vm.runInNewContext(js.slice(js.indexOf('function prepararDatafono'),js.indexOf('async function iniciar()'))+';prepararDatafono()',{
    window,perfil:{rol:"gerencia"},sb,$:id=>els[id],today:()=>fecha,esc:String,confirm:()=>true});
  await els.consultarDatafono.onclick();
  assert.match(salida.innerHTML,/Ingreso esperado/);
  salida.onchange();
  assert.equal(btn.disabled,false);
  const enviar=btn.onclick;
  await Promise.all([enviar(),enviar()]);
  assert.equal(grupos.length,1);
  assert.equal(grupos[0].neto,'117.23');
  assert.equal(grupos[0].bruto,120);
  assert.match(salida.innerHTML,/Confirmado/);
});
