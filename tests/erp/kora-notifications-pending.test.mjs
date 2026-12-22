import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const source=readFileSync('creditek/erp/kora-notifications.js','utf8');
const context=vm.createContext({window:{},document:{dispatchEvent(){}},CustomEvent:class{}});
vm.runInContext(source,context);
const {pendingSources,pendingCount,colombiaToday}=context.window.KoraNotifications;
test('las incidencias abiertas aparecen en las colas reales de Óscar y Mayte',async()=>{
  for(const profile of [{id:'6de0ad26-64af-4966-8cd9-d468880af627',rol:'gerencia'},{id:'d1782db6-bacc-4caf-af6f-ce1b8d1c0391',rol:'auditoria'}]){
    const incident=pendingSources(profile).find(s=>s.key==='incidents');
    assert.ok(incident);assert.equal(incident.owner,'compartido');assert.equal(incident.path,'/creditek/erp/incidencias.html');
    const sb={from(table){assert.equal(table,'kora_incidents');const q={select(){return q;},in(_column,values){assert.ok(values.includes('nuevo'));assert.ok(!values.includes('cerrado'));return Promise.resolve({count:5,error:null});}};return q;}};
    assert.equal((await pendingCount(sb,incident)).count,5);
  }
});
test('confirmaciones de hoy y reportes históricos son controles separados desde la misma consulta',async()=>{
  const sources=pendingSources({id:'a',rol:'gerencia'}),daily=sources.find(s=>s.key==='store-debt-confirmations'),differences=sources.find(s=>s.key==='store-debt-differences');
  assert.equal(daily.rpc,'listar_confirmaciones_deuda');assert.match(daily.path,/#confirmacionesDelDia$/);assert.match(differences.path,/#diferenciasPendientes$/);
  assert.match(differences.hint,/una tienda puede tener varios reportes/);
  let calls=0;const payload={diarias:[{confirmacion:null},{confirmacion:null},{confirmacion:{diferencia:0}}],diferencias:Array.from({length:4},()=>({tienda:'Tienda A'}))};
  const sb={rpc:async(name,args)=>{calls++;assert.equal(name,'listar_confirmaciones_deuda');assert.match(args.p_fecha,/^\d{4}-\d{2}-\d{2}$/);return {data:payload};}},cache=new Map();
  const result=await Promise.all([pendingCount(sb,daily,cache),pendingCount(sb,differences,cache)]);
  assert.deepEqual(result.map(r=>r.count),[2,4]);assert.equal(calls,1);
  for(const data of [null,false,{diarias:[]},{diarias:[{}],diferencias:[]},{diarias:[{confirmacion:false}],diferencias:[]},{diarias:[],diferencias:null}]){
    await assert.rejects(Promise.all([pendingCount({rpc:async()=>({data})},daily),pendingCount({rpc:async()=>({data})},differences)]),/pendientes/);
  }
  assert.equal(colombiaToday(new Date('2026-10-19T04:59:59Z')),'2026-10-18');assert.equal(colombiaToday(new Date('2026-10-19T05:00:00Z')),'2026-10-19');
});
test('rechaza conteos negativos, booleanos, vacíos o fuera de rango en lugar de inventar cero',async()=>{
  const spec=pendingSources({id:'a',rol:'gerencia'}).find(s=>s.key==='inventory-counts');
  for(const data of [false,true,'',null,-1,1.2,Infinity,Number.MAX_SAFE_INTEGER+1])await assert.rejects(pendingCount({rpc:async()=>({data})},spec),/pendientes/);
  for(const count of [-1,1.2,Number.MAX_SAFE_INTEGER+1])await assert.rejects(pendingCount({from(){const q={select(){return q;},in(){return q;},then(fn){return Promise.resolve({count}).then(fn);}};return q;}},pendingSources({id:'a'})[0]),/pendientes/);
});
test('fotos pendientes son tareas no bloqueantes para la tienda, Mayte y Gerencia',async()=>{
  for(const rol of ['admin_tienda','gerencia','auditoria']){
    const spec=pendingSources({id:'a',rol,tienda_codigo:'CK-01'}).find(s=>s.key==='inventory-photo-tasks');
    assert.equal(spec.rpc,'inventario_fotos_pendientes_cantidad');
    assert.match(spec.hint,/no bloquean la operación ni el cierre/);
    assert.equal(spec.path,'/creditek/erp/inventario.html#conteos');
    assert.equal((await pendingCount({rpc:async()=>({data:3})},spec)).count,3);
    assert.equal((await pendingCount({rpc:async()=>({data:0})},spec)).count,0);
  }
  assert.ok(!pendingSources({id:'a',rol:'asesor'}).some(s=>s.key==='inventory-photo-tasks'));
});
test('resueltas no cuentan como pendientes para gerencia, Maythe ni tiendas; reabiertas sí',async()=>{
  for(const rol of ['gerencia','auditoria','admin_tienda']){
    const spec=pendingSources({id:'a',rol,tienda_codigo:'CK-02'})[0];
    const statuses=spec.filters[0][2];
    for(const status of ['corregido','cerrado','rechazado','duplicado','no_reproducible'])assert.ok(!statuses.includes(status));
    for(const status of ['nuevo','en_revision','confirmado','en_desarrollo','pendiente_validacion','reabierto'])assert.ok(statuses.includes(status));
    const rows=Array(6).fill('corregido');
    const sb={from(){const q={select(){return q;},in(column,allowed){assert.equal(column,'status');return Promise.resolve({count:rows.filter(s=>allowed.includes(s)).length,error:null});}};return q;}};
    assert.equal((await pendingCount(sb,spec)).count,0);
    rows.push('reabierto');assert.equal((await pendingCount(sb,spec)).count,1);
  }
});
test('tienda solo recibe alertas de traslados destino y gastos propios devueltos',()=>{
  const sources=pendingSources({id:'a',rol:'admin_tienda',tienda_codigo:'CK-02'});
  const transfers=sources.find(s=>s.key==='transfers');
  assert.equal(JSON.stringify(transfers.filters),JSON.stringify([['eq','estado','despachado'],['eq','tienda_destino','CK-02']]));
  assert.equal(sources.find(s=>s.key==='expense-corrections').filters[1][2],'CK-02');
  assert.ok(!sources.some(s=>s.table==='financial_entries'));
  assert.equal(pendingSources({id:'a',rol:'admin_tienda'}).length,1);
  assert.equal(pendingSources({id:'a',rol:'asesor'}).length,1);
  assert.equal(pendingSources({id:'a',activo:false}).length,0);
});
test('Maythe y gerencia ven autorización después de recibir, no antes',()=>{
  for(const rol of ['gerencia','auditoria']){
    const sources=pendingSources({id:'a',rol},true);
    assert.equal(sources.find(s=>s.key==='transfers').filters[0][2],'recibido_pendiente_aprobacion');
    assert.ok(sources.some(s=>s.key==='store-expenses'));
    assert.equal(sources.find(s=>s.key==='store-expenses').path,'/creditek/erp/gastos.html?pendientes=1');
    assert.ok(sources.some(s=>s.key==='financial-payment'));
    assert.match(sources.find(s=>s.key==='financial-payment').hint, /hasta registrar y validar el pago/);
    assert.ok(!pendingSources({id:'a',rol},false).some(s=>s.table==='financial_entries'));
  }
});
test('conteos exactos sin descargar datos ni convertir errores en cero',async()=>{
  let result={count:2048,error:null};const calls=[];
  const sb={from(table){calls.push(table);const q={select(columns,options){assert.equal(columns,'id');assert.equal(options.count,'exact');assert.equal(options.head,true);return q;},in(){return q;},then(ok,bad){return Promise.resolve(result).then(ok,bad);}};return q;}};
  const spec=pendingSources({id:'a'})[0];
  assert.equal((await pendingCount(sb,spec)).count,2048);
  result={count:null,error:{message:'expired'}};
  await assert.rejects(pendingCount(sb,spec),/pendientes/);
  result={count:null,error:null};
  await assert.rejects(pendingCount(sb,spec),/pendientes/);
  assert.ok(calls.every(t=>t==='kora_incidents'));
});

test('ventas excepcionales solo alertan a quien el servidor permite autorizar',()=>{
  for(const rol of ['gerencia','auditoria']){
    assert.ok(!pendingSources({id:'a',rol},true).some(s=>s.key==='sales-approval'));
    const sources=pendingSources({id:'a',rol},false,true);
    const sales=sources.find(s=>s.key==='sales-approval');
    assert.equal(sales.table,'ventas_autorizaciones');
    assert.equal(JSON.stringify(sales.filters),JSON.stringify([['eq','estado','pendiente']]));
    assert.equal(sales.path,'/creditek/erp/ventas.html#tituloAutorizaciones');
    assert.match(readFileSync('creditek/erp/ventas.html','utf8'),/id="tituloAutorizaciones"/);
    assert.match(sales.hint,/Mayte y Óscar reciben este mismo pendiente/);
    assert.match(sales.hint,/aprobar o rechazar, no al leerlo/);
    assert.ok(!sources.some(s=>s.table==='financial_entries'),'no depende del acceso financiero');
  }
  for(const rol of ['admin_tienda','asesor'])assert.ok(!pendingSources({id:'a',rol,tienda_codigo:'CK-02'},true,true).some(s=>s.key==='sales-approval'));
  assert.equal(pendingSources({id:'a',rol:'gerencia',activo:false},true,true).length,0);
});

test('conteos cargados aparecen para Gerencia y Maite, no para tiendas',async()=>{
  for(const rol of ['gerencia','auditoria']){
    const spec=pendingSources({id:'a',rol}).find(s=>s.key==='inventory-counts');
    assert.equal(spec.rpc,'conteos_pendientes_cantidad');
    assert.equal(spec.path,'/creditek/erp/inventario.html#conteos');
    assert.match(spec.hint,/antes de autorizar diferencias/);
    const sb={rpc:async name=>{assert.equal(name,spec.rpc);return {data:2,error:null};}};
    assert.equal((await pendingCount(sb,spec)).count,2);
    await assert.rejects(pendingCount({rpc:async()=>({data:null,error:{message:'sin acceso'}})},spec),/pendientes/);
  }
  assert.ok(!pendingSources({id:'a',rol:'admin_tienda',tienda_codigo:'CK-01'}).some(s=>s.key==='inventory-counts'));
  const sql=readFileSync('supabase/migrations/20261005220944_avisar_conteos_inventario_pendientes.sql','utf8');
  assert.match(sql,/c\.estado = 'pendiente'/);
  assert.match(sql,/join inventario_control\.responsables/);
  assert.match(sql,/grant execute on function public\.conteos_pendientes_cantidad\(\) to authenticated/);
  assert.match(readFileSync('creditek/erp/conteos-ui.js','utf8'),/kora-notifications-refresh/);
});

test('RPC de la campana excluye comparativos históricos, conserva pendientes operativos y permisos',async()=>{
  const db=await PGlite.create();
  try {
    await db.exec(`create role anon; create role authenticated;
      create schema auth; create schema inventario_control;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('app.uid', true),'')::uuid
      $$;
      create table public.perfiles(id uuid primary key, activo boolean, rol text);
      create table inventario_control.responsables(perfil_id uuid primary key);
      create table inventario_control.cortes(id uuid primary key, estado text, revision_fuente jsonb);
    `);
    await db.exec(readFileSync('supabase/migrations/20261005220944_avisar_conteos_inventario_pendientes.sql','utf8'));
    const properties=()=>db.query(`select proowner,proacl::text,proconfig,prosecdef,provolatile from pg_proc
      where oid='inventario_control.conteos_pendientes_cantidad()'::regprocedure`);
    const beforeProperties=(await properties()).rows;
    const migration=readFileSync('supabase/migrations/20261019183725_excluir_comparativos_historicos_del_aviso_inventario.sql','utf8');
    await db.exec(migration);
    await db.exec(migration); // Reaplicar no cambia permisos ni registros.
    assert.deepEqual((await properties()).rows,beforeProperties);
    assert.equal((await db.query(`select has_function_privilege('anon','public.conteos_pendientes_cantidad()','execute') as allowed`)).rows[0].allowed,false);
    await db.exec(`insert into public.perfiles values
      ('00000000-0000-0000-0000-000000000001',true,'gerencia'),
      ('00000000-0000-0000-0000-000000000002',true,'auditoria'),
      ('00000000-0000-0000-0000-000000000003',true,'admin_tienda'),
      ('00000000-0000-0000-0000-000000000004',false,'auditoria'),
      ('00000000-0000-0000-0000-000000000005',true,'gerencia');
      insert into inventario_control.responsables values
      ('00000000-0000-0000-0000-000000000001'),
      ('00000000-0000-0000-0000-000000000002'),
      ('00000000-0000-0000-0000-000000000004');
      insert into inventario_control.cortes values
      ('10000000-0000-0000-0000-000000000001','abierto',null),
      ('10000000-0000-0000-0000-000000000002','pendiente',null),
      ('10000000-0000-0000-0000-000000000003','pendiente',null),
      ('10000000-0000-0000-0000-000000000004','aplicado',null),
      ('10000000-0000-0000-0000-000000000005','pendiente','{"solo_comparativo":true}'),
      ('10000000-0000-0000-0000-000000000006','pendiente','{"solo_comparativo":"true"}'),
      ('10000000-0000-0000-0000-000000000007','pendiente','{"solo_comparativo":false}'),
      ('10000000-0000-0000-0000-000000000008','pendiente','{}'),
      ('10000000-0000-0000-0000-000000000009','pendiente','{"solo_comparativo":null}'),
      ('10000000-0000-0000-0000-000000000010','rechazado',null),
      ('10000000-0000-0000-0000-000000000011','sin_diferencias',null),
      ('10000000-0000-0000-0000-000000000012','pendiente','{"solo_comparativo":"false"}');`);
    const snapshot=()=>db.query('select * from inventario_control.cortes order by id');
    const beforeRows=(await snapshot()).rows;
    for(const id of ['00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002']){
      await db.query("select set_config('app.uid',$1,false)",[id]);
      const result=await db.query('select public.conteos_pendientes_cantidad() as n');
      assert.equal(Number(result.rows[0].n),6);
    }
    for(const id of ['00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000005']){
      await db.query("select set_config('app.uid',$1,false)",[id]);
      const result=await db.query('select public.conteos_pendientes_cantidad() as n');
      assert.equal(Number(result.rows[0].n),0);
    }
    await db.query("select set_config('app.uid','',false)");
    assert.equal(Number((await db.query('select public.conteos_pendientes_cantidad() as n')).rows[0].n),0);
    assert.deepEqual((await snapshot()).rows,beforeRows,'Consultar no cambia ni descarta los cortes');
    // Escenario del aviso fantasma: quedan únicamente histórico, apertura y cierres.
    await db.exec(`delete from inventario_control.cortes where estado='pendiente'
      and not coalesce((revision_fuente->>'solo_comparativo')::boolean,false)`);
    await db.query("select set_config('app.uid','00000000-0000-0000-0000-000000000001',false)");
    assert.equal(Number((await db.query('select public.conteos_pendientes_cantidad() as n')).rows[0].n),0);
    assert.equal((await db.query("select count(*)::int as n from inventario_control.cortes where estado='pendiente'")).rows[0].n,2,'Los comparativos siguen en el historial');
  } finally { await db.close(); }
});

test('campana cuenta todas las ventas pendientes, no aprobadas/rechazadas ni solo el mes actual',async()=>{
  const rows=[{estado:'pendiente',fecha:'2026-08-01'},{estado:'pendiente',fecha:'2026-09-27'},{estado:'aprobada'},{estado:'rechazada'},{estado:'registrada'}];
  const calls=[];
  const sb={from(table){assert.equal(table,'ventas_autorizaciones');const q={
    select(columns,options){assert.equal(columns,'id');assert.equal(options.count,'exact');assert.equal(options.head,true);return q;},
    eq(column,value){calls.push([column,value]);return Promise.resolve({count:rows.filter(r=>r[column]===value).length,error:null});}
  };return q;}};
  const spec=pendingSources({id:'a',rol:'gerencia'},false,true).find(s=>s.key==='sales-approval');
  assert.equal((await pendingCount(sb,spec)).count,2);
  assert.deepEqual(calls,[['estado','pendiente']]);
});

test('gastos Retail avisa a la campana solo tras recibir estados vigentes',async()=>{
  const page=readFileSync('creditek/erp/gastos.html','utf8');
  const loader=page.slice(page.indexOf('async function cargarGastos()'),page.indexOf('function renderColaAprobacion()'));
  let result={data:[{id:'g1',estado:'aprobado'}]},renders=0;
  const events=[];
  const q={select(){return q;},order:async()=>result};
  const ctx=vm.createContext({sb:{from(table){assert.equal(table,'gastos');return q;}},
    document:{getElementById(){return {style:{}};},dispatchEvent(e){events.push(e.type);}},
    CustomEvent:class{constructor(type){this.type=type;}},
    renderColaAprobacion(){renders++;},renderTablaGastos(){renders++;}
  });
  vm.runInContext(`let gastosCache=[];${loader}`,ctx);
  await ctx.cargarGastos();
  assert.deepEqual(events,['kora-notifications-refresh']);assert.equal(renders,2);
  result={error:{message:'Sin conexión'}};await ctx.cargarGastos();
  assert.equal(events.length,1,'un error no confirma que haya cambiado el estado');
});

test('finanzas notifica inmediatamente después del guardado, incluso si la recarga falla',async()=>{
  const app=readFileSync('creditek/erp/finanzas-programadas-app.js','utf8');
  const submit=app.slice(app.indexOf('async function submit(event)'),app.indexOf('function download()'));
  const events=[],save={disabled:false},formError={};let failedSave=false;
  const ctx=vm.createContext({
    $:id=>id==='save'?save:formError,personPicker:null,modalAction:'decision',
    FormData:class{},CustomEvent:class{constructor(type){this.type=type;}},
    document:{dispatchEvent(e){events.push(e.type);}},
    saveDecision:async()=>failedSave?{error:{message:'No autorizado'}}:{data:true},
    closeModal(){},load:async()=>{throw new Error('Sin conexión al recargar');},errorText:e=>e.message,
  });
  vm.runInContext(submit,ctx);
  await ctx.submit({preventDefault(){},currentTarget:{}});
  assert.deepEqual(events,['kora-notifications-refresh']);
  assert.equal(save.disabled,false);
  failedSave=true;await ctx.submit({preventDefault(){},currentTarget:{}});
  assert.equal(events.length,1,'una decisión rechazada por el servidor no dispara éxito');
});

test('las fuentes de pendientes solicitan refresco después de leer o guardar',()=>{
  for(const file of ['aliados-tesoreria-app.js','tesoreria-gastos.js','aliados-v1-1-app.js','ventas.html','traslados.html']){
    assert.match(readFileSync(`creditek/erp/${file}`,'utf8'),/document\.dispatchEvent\(new CustomEvent\('kora-notifications-refresh'\)\)/,file);
  }
  const incident=readFileSync('creditek/erp/incidencias-app.js','utf8');
  assert.match(incident.slice(incident.indexOf('async function confirmFixed()'),incident.indexOf('function bind()')),/kora-notifications-refresh/);
});

test('Gerencia y Auditoría reciben los ajustes de inventario pendientes como cola separada',async()=>{
  for(const rol of ['gerencia','auditoria']){
    const source=pendingSources({id:'persona-ficticia',activo:true,rol}).find(s=>s.table==='ajustes_inventario');
    assert.ok(source,'Falta la cola de ajustes de inventario en la campanita');
    const states=['pendiente','rechazado','autorizado','pendiente'];
    const filters=[];
    const sb={from(table){assert.equal(table,'ajustes_inventario');const q={
      select(column,options){assert.equal(column,'id');assert.deepEqual(JSON.parse(JSON.stringify(options)),{count:'exact',head:true});return q;},
      eq(column,value){filters.push([column,value]);return q;},
      then(ok,bad){return Promise.resolve({count:states.filter(estado=>filters.every(([column,value])=>column==='estado'&&estado===value)).length}).then(ok,bad);}
    };return q;}};
    assert.equal((await pendingCount(sb,source)).count,2);
    assert.equal(source.path,'/creditek/erp/ajustes.html#seccionCola');
    assert.deepEqual(filters,[['estado','pendiente']]);
  }
});

test('La página refresca la campanita solo después de confirmar los estados consultados',async()=>{
  const page=readFileSync('creditek/erp/ajustes.html','utf8');
  const loader=page.slice(page.indexOf('async function cargarAjustes()'),page.indexOf('function renderColaAprobacion()'));
  const events=[];let result={data:[{id:'solicitud-ficticia',estado:'rechazado'}]};
  const query={select(){return query;},order:async()=>result};
  const context=vm.createContext({sb:{from(table){assert.equal(table,'ajustes_inventario');return query;}},
    document:{getElementById(){return {style:{}};},dispatchEvent(event){events.push(event.type);}},
    CustomEvent:class{constructor(type){this.type=type;}},renderColaAprobacion(){},renderTablaAjustes(){}
  });
  vm.runInContext('let ajustesCache=[];'+loader,context);
  await context.cargarAjustes();
  assert.deepEqual(events,['kora-notifications-refresh']);
  result={error:{message:'Fallo ficticio'}};
  await context.cargarAjustes();
  assert.equal(events.length,1);
});


test('ajustes de inventario no agrega colas centrales a tiendas, asesores o usuarios inactivos',()=>{
  for(const profile of [null,{id:'ficticio',rol:'gerencia',activo:false},{id:'ficticio',rol:'auditoria',activo:false},{id:'ficticio',rol:'admin_tienda',activo:true,tienda_codigo:'TIENDA-FICTICIA'},{id:'ficticio',rol:'asesor',activo:true},{rol:'gerencia',activo:true}]){
    assert.ok(!pendingSources(profile).some(s=>s.table==='ajustes_inventario'));
  }
});


test('cerrar un ajuste con éxito refresca la campana; una decisión denegada no dispara el evento',async()=>{
  const page=readFileSync('creditek/erp/ajustes.html','utf8');
  assert.match(page,/id="seccionCola"/);
  const loader=page.slice(page.indexOf('async function cargarAjustes()'),page.indexOf('function renderColaAprobacion()'));
  const close=page.slice(page.indexOf('async function confirmarRechazo()'),page.indexOf('function renderTablaAjustes()'));
  const events=[],calls=[];let fail=false;
  const node={value:'Cierre ficticio para prueba',style:{},classList:{remove(){},add(){}}};
  const query={select(){return query;},order:async()=>({data:[{id:'ajuste-ficticio',estado:'rechazado'}]})};
  const ctx=vm.createContext({sb:{from(table){assert.equal(table,'ajustes_inventario');return query;},rpc:async(name,args)=>{calls.push([name,args]);return fail?{error:{message:'Denegado ficticio'}}:{error:null};}},
    document:{getElementById(){return node;},dispatchEvent(e){events.push(e.type);}},CustomEvent:class{constructor(type){this.type=type;}},
    renderColaAprobacion(){},renderTablaAjustes(){},mostrarBanner(){}
  });
  vm.runInContext("let ajustesCache=[],ajusteIdParaRechazar='ajuste-ficticio';"+loader+close,ctx);
  await ctx.confirmarRechazo();await new Promise(setImmediate);
  assert.deepEqual(events,['kora-notifications-refresh']);
  assert.equal(calls[0][0],'autorizar_ajuste');assert.equal(calls[0][1].p_accion,'rechazar');
  fail=true;await ctx.confirmarRechazo();await new Promise(setImmediate);
  assert.equal(events.length,1,'no presenta una decisión denegada como éxito');
});

test('los ajustes y pagos de Gerencia solo cuentan solicitudes que Óscar puede decidir', async () => {
  const id = '6de0ad26-64af-4966-8cd9-d468880af627';
  const keys = ['management-adjustments', 'supplier-adjustments', 'bank-supplier-payments', 'corozal-cash-correction'];
  const sources = pendingSources({id, rol:'gerencia'}).filter(source => keys.includes(source.key));
  assert.equal(sources.length, 4);
  assert.ok(!pendingSources({id, rol:'auditoria'}).some(source => keys.includes(source.key)));
  assert.ok(!pendingSources({id:'otra-persona', rol:'gerencia'}).some(source => keys.includes(source.key)));
  const correction = sources.find(source => source.key === 'corozal-cash-correction');
  assert.match(correction.path, /#rectificarCorozal$/);
  const data = [{estado:'pendiente'}, {estado:'autorizada'}, {estado:'rechazada'}];
  const sb = {rpc: async () => ({data})};
  assert.equal((await pendingCount(sb, correction)).count, 1);
  data[0].estado = 'autorizada';
  assert.equal((await pendingCount(sb, correction)).count, 0);
  await assert.rejects(pendingCount({rpc:async()=>({data:[{}]})}, correction), /pendientes/);
});

test('Óscar y Mayte comparten gastos pendientes; los traslados siguen solo en Gestión', () => {
  const oscar = {id:'6de0ad26-64af-4966-8cd9-d468880af627',rol:'gerencia'};
  const mayte = {id:'d1782db6-bacc-4caf-af6f-ce1b8d1c0391',rol:'auditoria'};
  const approvals = pendingSources(oscar,true,true);
  const management = pendingSources(mayte,true,true);
  assert.match(approvals.find(source=>source.key==='financial-approval').path,/#pendientes$/);
  assert.ok(management.some(source=>source.key==='financial-payment'));
  assert.ok(approvals.every(source=>source.key!=='transfers'));
  assert.equal(management.find(source=>source.key==='transfers')?.owner,'gestion');
  for(const sources of [approvals,management]){
    const expense=sources.find(source=>source.key==='store-expenses');
    assert.equal(expense?.owner,'compartido');
    assert.deepEqual(JSON.parse(JSON.stringify(expense.filters)),[['eq','estado','registrado']]);
    assert.equal(expense.path,'/creditek/erp/gastos.html?pendientes=1');
  }
  assert.ok(approvals.every(source=>source.owner==='gerencia'||source.owner==='compartido'));
  assert.ok(management.every(source=>source.owner==='gestion'||source.owner==='compartido'));
  assert.ok(approvals.every(source=>source.key!=='store-debt-differences'));
  for(const sources of [approvals,management]){
    assert.ok(sources.some(source=>source.key==='sales-approval'));
  }
});

test('Gastos y retiros muestra las aprobaciones antes de los informes', () => {
  const html=readFileSync('creditek/erp/finanzas-programadas.html','utf8');
  const approvals=html.indexOf('id="pendientes"');
  assert.ok(approvals>=0);
  for(const report of ['metrics','exportCsv','socios-inventario','historyContent']){
    assert.ok(html.indexOf('id="'+report+'"')>approvals);
  }
});

test('Dos sesiones consultan decisiones compartidas sin replicar escrituras ni perder sustituciones',async()=>{
  let rows=[{id:'uno',revision:0}];
  function session(){
    const changes=[],snapshots=[];
    const global={addEventListener(){},clearInterval(){},setInterval(fn,ms){assert.equal(ms,10000);this.tick=fn;},setTimeout,clearTimeout};
    const document={hidden:true,addEventListener(){},dispatchEvent(e){snapshots.push(e.detail);}};
    const ctx=vm.createContext({window:global,document,AbortController,CustomEvent:class{constructor(type,{detail}){this.detail=detail;}}});
    const query=data=>({select(){return this},eq(){return this},order(){return this},abortSignal(){return Promise.resolve({data})}});
    ctx.client={from:name=>query(name==='gastos'?rows:[]),rpc:()=>query(0)};
    ctx.refresh=()=>changes.push(1);
    vm.runInContext(source.slice(source.indexOf('  function watchApprovals'),source.indexOf('  function mount('))+
      'watchApprovals(client,{},refresh)',Object.assign(ctx,{global,personalQueue:()=>true}));
    document.hidden=false;
    return {changes,snapshots,tick:global.tick,document};
  }
  const a=session(),b=session();
  for(const user of [a,b]){await user.tick();await user.tick();assert.equal(user.changes.length,1);}
  rows=[{id:'dos',revision:0}];
  await a.tick();await b.tick();
  assert.equal(a.changes.length,2);assert.equal(b.changes.length,2);
  rows=[];b.document.hidden=true;await b.tick();assert.equal(b.changes.length,2);
  b.document.hidden=false;await b.tick();await a.tick();
  for(const user of [a,b]){
    assert.equal(user.changes.length,3);
    assert.equal(user.snapshots.filter(s=>s.key==='gastos').at(-1).signature,'[]');
  }
});

test('Gastos · dos decisiones simultáneas, doble clic y corrección de importe',async()=>{
  const html=readFileSync('creditek/erp/gastos.html','utf8');
  const code=html.slice(html.indexOf('async function aprobarGasto('),html.indexOf('function abrirModalRechazo'))+
    html.slice(html.indexOf('async function confirmarRechazo()'),html.indexOf('\n}',html.indexOf('async function confirmarRechazo()'))+2);
  let row={id:'prueba',revision:0,estado:'registrado'},writes=0,attempts=0;
  function session(){
    const modal={classList:{remove(){},add(){}},value:'motivo'},btn={};
    const ctx=vm.createContext({gastosCache:[{...row}],currentUser:{id:'operador'},decisionesGasto:new Set(),
      revisionRechazo:0,gastoIdParaRechazar:row.id,devolverParaCorreccion:false,CustomEvent:class{},
      document:{dispatchEvent(){},getElementById:id=>id==='btnConfirmarRechazo'?btn:modal},
      mostrarBanner:text=>ctx.banner=text,cargarGastos:async()=>{ctx.gastosCache=[{...row}]},
      sb:{from(){let values,filters={};return {update(v){values=v;return this},eq(k,v){filters[k]=v;return this},async select(){
        attempts++;await Promise.resolve();
        if(!Object.entries(filters).every(([k,v])=>row[k]===v))return {data:[]};
        writes++;Object.assign(row,values);return {data:[{id:row.id}]};
      }}}}});
    vm.runInContext(code,ctx);return ctx;
  }
  const a=session(),b=session();
  await Promise.all([a.aprobarGasto(row.id),a.aprobarGasto(row.id),b.confirmarRechazo()]);
  assert.equal(attempts,2);assert.equal(writes,1);assert.equal(row.estado,'aprobado');
  assert.match(b.banner,/ya fue aprobado/);
  row.estado='registrado';const c=session();row.revision++;
  await c.aprobarGasto(row.id);assert.equal(writes,1);
  const d=session();d.revisionRechazo=row.revision;await d.confirmarRechazo();
  assert.equal(writes,2);assert.equal(row.estado,'rechazado');
});

test('Gastos · un pendiente fuera de la página de historial se conserva sin repetir filas',async()=>{
 const page=readFileSync('creditek/erp/gastos.html','utf8');
 const loader=page.slice(page.indexOf('async function cargarGastos()'),page.indexOf('function renderColaAprobacion()'));
 const actual={id:'reciente',estado:'registrado'},anterior={id:'anterior',estado:'registrado'};
 const rows=[actual,...Array.from({length:999},(_,id)=>({id,estado:'aprobado'}))];
 const ctx=vm.createContext({esCentral:()=>true,sb:{from(){let pending=false;return {select(){return this},eq(){pending=true;return this},async order(){return {data:pending?[actual,anterior]:rows}}}}},
 document:{getElementById(){return {style:{}}},dispatchEvent(){}},CustomEvent:class{},renderColaAprobacion(){},renderTablaGastos(){},gastosCache:[]});
 vm.runInContext(loader,ctx);await ctx.cargarGastos();
 assert.equal(ctx.gastosCache.length,1001);
 assert.equal(new Set(ctx.gastosCache.map(r=>r.id)).size,1001);
});
