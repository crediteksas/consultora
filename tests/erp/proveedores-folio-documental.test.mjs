import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import '../../creditek/erp/proveedores-folio-documental.js';

const {registrar} = globalThis.CreditekFolioDocumental;
const proveedor = {id:'00000000-0000-4000-8000-000000000001', nit:'800.000.000-1'};
const id = '00000000-0000-4000-8000-000000000002';
const idHistorico = '00000000-0000-4000-8000-000000000003';
const original = new Blob(['%PDF-1.4\nPDF ficticio para prueba\n%%EOF']);
const cufe = 'a'.repeat(96);
const sha = createHash('sha256').update(await original.bytes()).digest('hex');
const base = {emisor:'800000000',receptor:'901.259.859-2',cufe:cufe.toUpperCase(),folio:'QA-101',fecha:'2025-01-17',
  modo:'pdf',archivo:original,total:'1000.25',retencion:'0',fuente:'Prueba ficticia A',verificada:true};
const historico = {id:idHistorico,proveedor_id:proveedor.id,cufe,folio:base.folio,fecha_emision:base.fecha,total:base.total,
  pdf_path:'compras/evidencia/historico/'+idHistorico+'.pdf'};
function fixture(opts = {}) {
  const logs = [], guardados = new Map();
  if (opts.historico) guardados.set(historico.pdf_path, original);
  let fila = null, fallosRpc = opts.fallosRpc || 0;
  const sb = {from(tabla) {
    assert.ok(['facturas_recibidas_documentales','proveedor_folios_documentales'].includes(tabla));
    return {select(){ return this; }, or(filtro) {
      assert.ok(filtro.includes(cufe) && filtro.includes(proveedor.id) && filtro.includes('folio_clave.eq.QA101')); return this;
    },eq(){ return this; }, async maybeSingle(){ return {data:tabla === 'facturas_recibidas_documentales' ? opts.historico : fila}; },
    async single(){ return {data:opts.alLeer ? opts.alLeer(fila) : fila}; }};
  }, storage:{from(bucket) {
    assert.equal(bucket, 'proveedores-soportes-privados');
    return {async upload(path,archivo,options) {
      logs.push('upload'); assert.deepEqual(options,{upsert:false,contentType:'application/pdf'});
      if (guardados.has(path)) return {error:{code:'Duplicate',statusCode:'409'}};
      guardados.set(path, archivo); return {data:{path}};
    },async download(path) {logs.push('download'); opts.trasDescarga?.(); return {data:opts.otraCopia || guardados.get(path)};}};
  }}, async rpc(name,p) {
    logs.push('rpc');
    assert.equal(name, 'registrar_folio_documental_proveedor');
    if (fallosRpc-- > 0) return {error:{message:'Red no disponible'}};
    fila = {id,...Object.fromEntries(Object.entries(p).map(([k,v])=>[k.slice(2),v])),
      pdf_path:p.p_pdf_sha256 ? p.p_archivo_historico_id ? historico.pdf_path :
        'compras/evidencia/complementario/'+proveedor.id+'/'+cufe+'/'+sha+'.pdf' : null};
    return {data:id};
  }};
  return {logs,guardados,guardar:(datos={},vigente=()=>true)=>registrar(sb,proveedor,{...base,...datos},vigente)};
}

test('archiva bytes verificados sin XML, coteja la fila privada y conserva una retención explícita de cero', async () => {
  const f = fixture(), fila = await f.guardar();
  assert.equal(fila.cufe,cufe); assert.equal(fila.folio,'QA-101');
  assert.equal(fila.pdf_sha256,sha); assert.deepEqual([...f.guardados.keys()],[fila.pdf_path]); assert.equal(fila.retefuente_documental,0);
  assert.equal(fila.retefuente_calculada,null); assert.deepEqual(f.logs,['upload','download','rpc']);
});

test('sin original solo guarda retención calculada, conserva su fuente y después permite documentarla', async () => {
  const f = fixture();
  const pendiente = await f.guardar({modo:'calculo',archivo:null,retencion:'25.00',fuente:'Cálculo ficticio'});
  assert.equal(pendiente.retefuente_documental,null); assert.equal(pendiente.retefuente_calculada,25);
  assert.equal(pendiente.fuente,'Cálculo ficticio'); assert.equal(pendiente.pdf_path,null);
  assert.deepEqual(f.logs,['rpc']);
  const exacta = await f.guardar(); assert.equal(exacta.id,pendiente.id); assert.equal(exacta.retefuente_documental,0);
});

test('reutiliza el mismo PDF de un folio histórico y rechaza bytes distintos antes de la RPC', async () => {
  const f = fixture({historico});
  const fila = await f.guardar();
  assert.equal(fila.archivo_historico_id,idHistorico); assert.equal(fila.pdf_path,historico.pdf_path);
  assert.deepEqual(f.logs,['download','rpc']);
  const g = fixture({historico, otraCopia:new Blob(['%PDF-1.4\nOtro documento\n%%EOF'])});
  await assert.rejects(g.guardar(),/no coincide/); assert.deepEqual(g.logs,['download']);
});

test('reintento tras una subida con respuesta RPC fallida confirma la huella sin sobrescribir', async () => {
  const f = fixture({fallosRpc:1});
  await assert.rejects(f.guardar(),/Red no disponible/);
  const primera = await f.guardar(), segunda = await f.guardar();
  assert.deepEqual(primera,segunda); assert.equal(f.guardados.size,1);
  assert.deepEqual(f.logs,['upload','download','rpc','upload','download','rpc','download','rpc']);
});

test('un conflicto de folio, proveedor, fecha o importe se detecta antes de subir', async () => {
  for (const otro of [{cufe:'b'.repeat(96)}, {proveedor_id:id}, {fecha_emision:'2025-01-01'}, {total:'30'}]) {
    const f = fixture({historico:{...historico,...otro}}); await assert.rejects(f.guardar(),/otros datos/);
    assert.deepEqual(f.logs,[]);
  }
});

test('bloquea acceso fuera del proveedor seleccionado incluso si cambia durante la descarga', async () => {
  let activo = true;
  const f = fixture({trasDescarga:()=>{activo=false;}});
  await assert.rejects(f.guardar({},()=>false),/proveedor/);
  assert.deepEqual(f.logs,[]);
  await assert.rejects(f.guardar({},()=>activo),/proveedor/); assert.deepEqual(f.logs,['upload','download']);
});

test('valida NIT de las dos partes, CUFE, fecha real, importes, fuente, cotejo y firma binaria', async () => {
  for (const invalido of [{emisor:'900111222'}, {receptor:'999999999'}, {receptor:'falso901259859'}, {cufe:'F123'},
    {folio:'---'},{fecha:'2025-02-30'},{fecha:'2999-01-01'},{total:'0'},{retencion:''},{retencion:'1200'},
    {retencion:'1.234'},{retencion:'-2.00'},{fuente:' '},{verificada:false},{modo:'pdf',archivo:null},
    {modo:'calculo'}, {archivo:new Blob(['<html>PDF</html>'])},{archivo:new Blob(['%PDF-1.4\ntruncado'])}]) {
    const f = fixture(); await assert.rejects(f.guardar(invalido)); assert.deepEqual(f.logs,[]);
  }
});

test('si falla la relectura no anuncia éxito', async () => {
  for (const distinto of [null, {pdf_path:null}, {retefuente_documental:null}, {fuente:'otra'}]) {
    const f = fixture({alLeer:fila=>distinto === null ? null : {...fila,...distinto}});
    await assert.rejects(f.guardar(),/confirmar/);
  }
});
