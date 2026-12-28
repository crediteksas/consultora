import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const read=p=>readFileSync(p,'utf8');
const manifest=JSON.parse(read('tests/fixtures/supabase-compat/brilla-extemporanea/release.json'));
test('Brilla tardía · fuentes del ensayo aislado',()=>{
 for(const ref of [manifest.prior_combined,...manifest.refund_sources])assert.equal(createHash('sha256').update(read(ref.path)).digest('hex'),ref.sha256);
});
for(const scenario of ['upgrade','rebuild'])test('Brilla · permisos y aislamiento '+scenario,()=>{
 const snap=JSON.parse(read(manifest[scenario].after.path));
 const f=snap.functions.find(f=>f.name==='autorizar_brilla_extemporanea'&&f.schema==='public');
 assert.equal(f.security_definer,true);
 assert.deepEqual(f.grants.filter(g=>g.grantee!==f.owner).map(g=>[g.grantee,g.privilege,g.grantable]),[['authenticated','EXECUTE',false]]);
 const table=snap.relations.find(r=>r.schema==='brilla_priv'&&r.name==='operaciones');
 assert.equal(table.rls,true);
 assert.deepEqual(table.grants.filter(g=>g.grantee!==table.owner),[]);
});
const html=read('creditek/erp/ventas.html');
const code=html.slice(html.indexOf('function fechaVentaColombia'),html.indexOf('// ─── Wizard de nueva venta'));
async function render(rol,financiera,cierre){
 const panel={querySelectorAll:()=>[]};
 const r={id:'abc',tienda_codigo:'T',consecutivo_venta:42,tipo:'credito',estado:'pendiente',total:595000,detalle:[],creado_en:'2024-02-01T17:00Z',credito:{financiera,fecha_entrega:'2024-02-01',cuota_inicial:0,valor_esperado:595000}};
 const response=data=>({select(){return this},eq(){return this},order(){return this},in(){return this},gte(){return this},data});
 const ctx={autorizacionesVentasCargando:false,ultimaColaVentas:null,repetirColaVentas:false,currentPerfil:{rol},document:{getElementById:()=>panel,dispatchEvent(){}},CustomEvent:class{},escapeHtml:String,fmtCOP:String,sb:{rpc:async n=>({data:n==='brilla_tareas_registro'?{pendientes:[],excepciones:[]}:true}),from:n=>response(n==='ventas_autorizaciones'?[r]:n==='caja_cortes'?[{tienda_codigo:'T',fecha:cierre}]:[])}};
 await vm.runInNewContext(code+';cargarAutorizacionesVentas()',ctx);
 return panel.innerHTML;
}
test('Sólo Gerencia ve la opción Brilla tras un cierre y con hoy abierto',async()=>{
 assert.match(await render('gerencia','brilla','2024-02-02'),/data-extemporanea/);
 for(const row of [['auditoria','brilla','2024-02-02'],['gerencia','addi','2024-02-02'],['gerencia','brilla','2099-01-01']])assert.doesNotMatch(await render(...row),/data-extemporanea|data-aprobar="true"/);
 assert.match(await render('gerencia','brilla','2024-01-01'),/Dar visto bueno/);
});
