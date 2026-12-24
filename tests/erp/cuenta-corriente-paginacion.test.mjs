import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html = readFileSync(new URL('../../creditek/erp/cuenta-corriente.html',import.meta.url),'utf8');
const fn = html.slice(html.indexOf('async function leerHistorialCompleto'),html.indexOf('async function cargarMovimientosCC'));
async function simular(total, cambiar = x=>x) {
  const filas = Array.from({length:total},(_,id)=>({id,monto:1}));
  const sb = {from(tabla){
    assert.equal(tabla,'cuenta_corriente');
    const orden=[];
    return {
      select(_,op){assert.equal(op.count,'exact');return this},
      order(k,op){assert.ok(op.ascending);orden.push(k);return this},
      range(a,b){
        assert.deepEqual(orden,['created_at','id']);
        assert.equal(b-a,499);
        const respuesta={data:filas.slice(a,b+1),count:total};
        return a ? cambiar(respuesta) : respuesta;
      }
    }
  }};
  return vm.runInNewContext(fn+';leerHistorialCompleto("cuenta_corriente","id,monto",true)', {sb,cuentaDomain:{columnasMovimientos:()=> 'id,monto'}});
}
for(const n of [0,1,500,1000,1521]) test('historial completo '+n,async()=>{
  const r=await simular(n);
  assert.equal(r.error,null);
  assert.equal(r.data.reduce((s,x)=>s+x.monto,0),n);
  assert.ok(r.data.every((x,i)=>x.id===i));
});
test('sin totales parciales al fallar una página',async()=>{
  for(const cambiar of [r=>({...r,count:null}),r=>({...r,count:r.count+1}),r=>({...r,data:[]}),r=>({...r,data:[{id:0}]}),()=>({error:{message:'error'}})]){
    const r=await simular(501,cambiar);
    assert.ok(r.error);
    assert.equal(r.data,null);
  }
});
for (const fallo of ['abonos','saldos_iniciales_cartera','cuenta_corriente']) test('bloquea ajustes si falla '+fallo,async()=>{
  const carga=html.slice(html.indexOf('async function cargarMovimientosCC'),html.indexOf('\n}',html.indexOf('async function cargarMovimientosCC'))+2);
  const boton={style:{display:'inline-block'}};
  let limpio=false;
  const ctx={
    document:{getElementById:id=>id==='btnInformeAjustes'?boton:{style:{},replaceChildren(){limpio=true}}},
    cuentaDomain:{columnasMovimientos(){},columnasAbonos(){},columnasSaldosIniciales(){}},
    esCentral:()=>true,
    leerHistorialCompleto:async tabla=>tabla===fallo?{error:{message:'incompleto'}}:{data:[]},
  };
  assert.equal(await vm.runInNewContext(carga+';cargarMovimientosCC()',ctx),false);
  assert.ok(limpio);
  assert.equal(boton.style.display,'none');
  assert.match(html,/if \(completo && puedeAutorizarAjusteSaldos\(\)\)/);
});
