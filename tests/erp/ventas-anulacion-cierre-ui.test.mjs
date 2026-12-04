import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const html=await readFile(new URL('../../creditek/erp/ventas.html',import.meta.url),'utf8');
const domain=await readFile(new URL('../../creditek/erp/caja-libro-domain.js',import.meta.url),'utf8');
const source=html.slice(html.indexOf('function abrirAjusteVenta()'),html.indexOf('// La base de datos controla'));
function fixture(rpc){
 const elements=new Map();
 const get=id=>{if(!elements.has(id)){const classes=new Set();elements.set(id,{value:'',checked:false,disabled:false,hidden:false,textContent:'',style:{},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x)}});}return elements.get(id);};
 let refresh=0;const banners=[],calls=[];
 const c=vm.createContext({document:{getElementById:get},detalleVentaActiva:{id:'sale-A',nota:'Nota original',tipo:'contado'},detalleCreditoActivo:null,currentUser:{id:'actor'},puedeAjustarVentas:()=>true,confirm:()=>true,fmtCOP:n=>String(n),mostrarBanner:t=>banners.push(t),cargarVentas:async()=>{refresh++;},sb:{auth:{getSession:async()=>({data:{session:{user:{id:"actor"}}}})},rpc:async(...a)=>{calls.push(a);return rpc(...a);}}});
 vm.runInContext(source,c);c.abrirAjusteVenta();get('ajusteTipo').value='anulacion';get('ajusteMotivo').value='Producto ficticio devuelto en buen estado';get('ajusteDevolucionConfirmada').checked=true;get('ajusteReembolsoAutorizado').checked=true;c.actualizarCamposAjuste();
 return {c,get,calls,banners,refresh:()=>refresh};
}
const success={data:{ok:true,ajuste_id:'fake-receipt',preserva_arqueo:true,ajuste_caja:-20000,fecha_efecto:'2026-12-04'}};
test('exige devolución física y motivo; cancelar no invoca la operación',async()=>{
 const f=fixture(async()=>success);f.get('ajusteDevolucionConfirmada').checked=false;
 await f.c.aplicarAjusteVenta();assert.equal(f.calls.length,0);assert.match(f.get('ajusteVentaErr').textContent,/regresaron/);
 f.get('ajusteDevolucionConfirmada').checked=true;f.get('ajusteMotivo').value='corto';await f.c.aplicarAjusteVenta();assert.equal(f.calls.length,0);
 f.get('ajusteMotivo').value='Devolución ficticia confirmada';f.c.confirm=()=>false;await f.c.aplicarAjusteVenta();assert.equal(f.calls.length,0);
});
test('doble clic y cambio de selección no duplican ni cambian la venta enviada',async()=>{
 let finish;const f=fixture(()=>new Promise(r=>{finish=r;}));const pending=f.c.aplicarAjusteVenta();await new Promise(r=>setImmediate(r));
 assert.equal(f.get('btnAplicarAjuste').disabled,true);assert.equal(f.get('btnCancelarAjuste').disabled,true);
 await f.c.aplicarAjusteVenta();f.c.detalleVentaActiva={id:'sale-B'};
 assert.equal(f.calls.length,1);assert.equal(f.calls[0][1].p_venta_id,'sale-A');finish(success);await pending;
 assert.equal(f.refresh(),1);assert.match(f.banners[0],/Arqueo original conservado/);assert.equal(f.get('btnAplicarAjuste').disabled,false);
});
test('respuesta perdida libera controles y permite reintentar con la misma venta sin duplicar el efecto',async()=>{
 const applied=new Set();let attempt=0;
 const f=fixture(async(_name,args)=>{applied.add(args.p_venta_id);if(!attempt++)throw new Error('Respuesta perdida ficticia');return {...success,data:{...success.data,ya_aplicado:true}};});
 await f.c.aplicarAjusteVenta();assert.equal(f.get('btnAplicarAjuste').disabled,false);assert.match(f.get('ajusteVentaErr').textContent,/Respuesta perdida/);
 await f.c.aplicarAjusteVenta();assert.equal(applied.size,1);assert.equal(f.calls.length,2);assert.equal(f.refresh(),1);
});
test('sesión vencida y respuesta incompleta no presentan éxito',async()=>{
 for(const result of [{error:{message:'Sesión vencida'}},{data:null},{data:{ok:true}}]){
  const f=fixture(async()=>result);await f.c.aplicarAjusteVenta();assert.equal(f.banners.length,0);assert.equal(f.refresh(),0);assert.equal(f.get('ajusteVentaErr').classList.contains('show'),true);assert.equal(f.get('btnAplicarAjuste').disabled,false);
 }
 const f=fixture(async()=>success);f.c.puedeAjustarVentas=()=>false;await f.c.aplicarAjusteVenta();assert.equal(f.calls.length,0);
});
test('libro conserva el cobro original, muestra anulación actual y cuadra ambos días',()=>{
 const c=vm.createContext({});vm.runInContext(domain,c);const build=c.CreditekCajaLibro.construir;
 const q=(fecha,apertura,esperado,detalle)=>({ok:true,fecha,apertura,esperado,apertura_cierre_anterior:apertura,ajuste_arrastre_movimientos:0,anulaciones_libro:detalle});
 const a={venta_id:'v1',ajuste_id:'a1',consecutivo:7,fecha:'2026-12-02',registro:'2026-12-02T10:00Z',usuario:'vendedor',autorizado_por:'gerencia',importe:20000,clase:'cobro_original'};
 const old=build({cuadre:q(a.fecha,0,20000,[a])});assert.equal(old.cuadra,true);assert.equal(old.filas[0].importe,20000);
 const current={...a,fecha:'2026-12-04',registro:'2026-12-04T10:00Z',importe:-20000,clase:'anulacion'};
 const today=build({cuadre:q(current.fecha,20000,0,[current])});assert.equal(today.cuadra,true);assert.equal(today.salidas,20000);assert.equal(today.filas[0].tipo,'Anulación de venta');
 assert.throws(()=>build({cuadre:q(a.fecha,0,20000,[a,a])}),/duplicados/);
 assert.throws(()=>build({cuadre:q(a.fecha,0,0,[{...a,fecha:'2026-11-01'}])}),/incompleta/);
 assert.throws(()=>build({cuadre:q(a.fecha,0,0,[{...a,clase:'anulacion'}])}),/incompleta/);
 assert.throws(()=>build({cuadre:q(a.fecha,0,40000,[a]),ventas:[{id:'v1',fecha:a.fecha,tipo:'contado',total:20000}]}),/duplicados/);
});

test('cambio de usuario antes del envío no ejecuta; cambio durante la respuesta no revela el resultado',async()=>{
 const f=fixture(async()=>success);f.c.sb.auth.getSession=async()=>({data:{session:{user:{id:'other'}}}});
 await f.c.aplicarAjusteVenta();assert.equal(f.calls.length,0);assert.match(f.get('ajusteVentaErr').textContent,/sesión cambió/);
 let count=0;const g=fixture(async()=>success);g.c.sb.auth.getSession=async()=>({data:{session:{user:{id:++count===1?'actor':'other'}}}});
 await g.c.aplicarAjusteVenta();assert.equal(g.calls.length,1);assert.equal(g.banners.length,0);assert.match(g.get('ajusteVentaErr').textContent,/confirmar su estado/);
});

test('si la consulta posterior falla, comunica que el ajuste ya se aplicó fuera del modal',async()=>{
 const f=fixture(async()=>success);f.c.cargarVentas=async()=>{throw Error('Fallo ficticio de lectura')};
 await f.c.aplicarAjusteVenta();assert.equal(f.calls.length,1);assert.match(f.banners.at(-1),/quedó aplicado.*no se pudo actualizar/);
});

test('R3 no envía la anulación sin autorización de reembolso; captura ambas confirmaciones antes de esperar',async()=>{
 const f=fixture(async()=>success);f.get('ajusteReembolsoAutorizado').checked=false;
 await f.c.aplicarAjusteVenta();assert.equal(f.calls.length,0);assert.match(f.get('ajusteVentaErr').textContent,/importe total/);
 f.get('ajusteReembolsoAutorizado').checked=true;await f.c.aplicarAjusteVenta();assert.equal(f.calls[0][1].p_confirmar_devolucion_total,true);
});
