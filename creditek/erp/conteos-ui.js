(function (global) {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const local = value => new Intl.DateTimeFormat('sv-SE', { timeZone:'America/Bogota', year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit' }).format(new Date(value));
  const money = n => n == null ? 'Por confirmar' : new Intl.NumberFormat('es-CO',{ style:'currency',currency:'COP',maximumFractionDigits:0 }).format(n);
  const estados = { abierto:'Pendiente de conteo', pendiente:'Pendiente de Mayte / Óscar', aplicado:'Inventario cerrado · ajuste aplicado',sin_diferencias:'Inventario cerrado sin diferencias',rechazado:'Corte descartado sin aplicar' };
  const fechaCorte = c => c.revision_fuente?.fecha_confirmada || local(c.corte_at);
  const estadoCorte = c => c.revision_fuente?.solo_comparativo && c.estado==='pendiente' ? 'Comparativo histórico · pendiente de revisión' : estados[c.estado];
  const soporteArchivo = c => c.archivo_nombre?.trim() && /^[a-f0-9]{64}$/i.test(c.archivo_sha256||'')
    ? `Archivo de conteo: ${c.archivo_nombre} · SHA256: ${c.archivo_sha256}` : '';
  function seleccionarCortesCerrados(cortes, mes) {
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes||''))throw new Error('Selecciona el mes de inventarios.');
    const ultimos=new Map();
    for(const c of cortes) {
      if(!['aplicado','sin_diferencias'].includes(c.estado)||!c.contado_at||!c.autorizado_at||
        c.base_conteo!=='corte_fijo'||c.revision_fuente?.solo_comparativo)continue;
      if(local(c.corte_at).slice(0,7)!==mes)continue;
      const anterior=ultimos.get(c.tienda_codigo);
      if(!anterior||new Date(c.corte_at)>new Date(anterior.corte_at)||
        (c.corte_at===anterior.corte_at&&c.id>anterior.id))ultimos.set(c.tienda_codigo,c);
    }
    return ultimos;
  }
  function agregarTotalTiendas(filas,campos) {
    const total={Tienda:'TOTAL GENERAL'};
    let incompleto=false;
    for(const campo of campos) {
      const completo=filas.length>0&&filas.every(f=>typeof f[campo]==='number'&&Number.isFinite(f[campo]));
      total[campo]=completo?Math.round(filas.reduce((s,f)=>s+f[campo],0)*100)/100:'';
      if(!completo)incompleto=true;
    }
    const provisional=filas.some(f=>f.Estado&&f.Estado!=='Confirmada');
    total.Tienda=incompleto?'TOTAL INCOMPLETO':provisional?'TOTAL PROVISIONAL':'TOTAL GENERAL';
    if(filas.some(f=>Object.hasOwn(f,'Estado')))total.Estado=incompleto?'Falta información':provisional?'Calculado, no confirmado':'Confirmada';
    return [...filas,total];
  }
  function resumirValores(lineas) {
    const total={faltantes:0,sobrantes:0,unidadesFaltantes:0,unidadesSobrantes:0,sinCosto:0,valorSistema:0,valorReportado:0};
    for (const l of lineas) {
      if (l.cantidad_fisica == null) continue;
      const delta=Number(l.diferencia||0), costo=Number(l.costo_tienda);
      if (!Number.isFinite(costo) || costo<=0) {
        if (delta!==0 || Number(l.cantidad_fisica)>0 || Number(l.cantidad_corte)>0) total.sinCosto++;
        continue;
      }
      total.valorSistema+=Number(l.cantidad_corte||0)*costo;
      total.valorReportado+=Number(l.cantidad_fisica||0)*costo;
      const valor=l.valor_ajuste == null ? delta*costo : Number(l.valor_ajuste);
      if (delta<0) { total.faltantes-=valor; total.unidadesFaltantes-=delta; }
      if (delta>0) { total.sobrantes+=valor; total.unidadesSobrantes+=delta; }
    }
    total.impactoNeto=total.sobrantes-total.faltantes;
    return total;
  }
  function init({ sb, XLSX, tiendaActual, refrescar, perfil }) {
    let config, detalle, documento, utilidad, puedeCerrar=false, noConformes=[], tareasFotos=[], cortesPendientes=[], busy=false, editando=false, ready;
    let revisionClave='', decisionesConteo=new Map(), costosConteo=new Map();
    const el = id => document.getElementById(`conteos-${id}`);
    document.body.insertAdjacentHTML('beforeend', `<div id="conteos-modal" class="modal-bg" style="z-index:10000" role="dialog" aria-modal="true" aria-label="Conteos y ajustes de inventario">
      <style>#conteos-evidencia-form[hidden],#conteos-edicion[hidden],#conteos-form-decidir[hidden],#conteos-crear[hidden],#conteos-ciego[hidden]{display:none!important}

@media screen {
  html body.kora-product-page[data-kora-finish] #conteos-utilidad-general { margin: 24px 0; padding: 20px; border: 1px solid #dce2e8; border-radius: 14px; background: #f7f8fa; }
  html body.kora-product-page[data-kora-finish] #conteos-utilidad-general h3 { margin: 0 0 12px; }
  html body.kora-product-page[data-kora-finish] #conteos-utilidad-general > p { margin: 8px 0; line-height: 1.5; }
  html body.kora-product-page[data-kora-finish] .kora-last-cuts { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 14px; margin: 20px 0; padding: 0; list-style: none; }
  html body.kora-product-page[data-kora-finish] .kora-last-cuts > li { min-width: 0; padding: 18px; background: #fff; border: 1px solid #dce2e8; border-radius: 12px; }
  html body.kora-product-page[data-kora-finish] .kora-last-cuts__store { display: block; font-size: 15px; }
  html body.kora-product-page[data-kora-finish] .kora-last-cuts__status { display: block; margin-top: 8px; color: #586575; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
  html body.kora-product-page[data-kora-finish] .kora-last-cuts dl { margin: 16px 0 0; }
  html body.kora-product-page[data-kora-finish] .kora-last-cuts dl > div + div { margin-top: 14px; }
  html body.kora-product-page[data-kora-finish] .kora-last-cuts dt { font-size: 11px; color: #586575; }
  html body.kora-product-page[data-kora-finish] .kora-last-cuts dd { margin: 5px 0 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
  html body.kora-product-page[data-kora-finish] .kora-last-cuts__amount { font-size: 20px; font-weight: 700; }
  html body.kora-product-page[data-kora-finish] .kora-last-cuts__amount[data-resultado="Pérdida"] { color: #b42318; }
  html body.kora-product-page[data-kora-finish] .kora-last-cuts__amount[data-resultado="Utilidad"] { color: #137343; }
  @media(max-width:1000px) { html body.kora-product-page[data-kora-finish] .kora-last-cuts { grid-template-columns: repeat(2,minmax(0,1fr)); } }
  @media(max-width:700px) {
    html body.kora-product-page[data-kora-finish] #conteos-utilidad-general { padding: 16px; }
    html body.kora-product-page[data-kora-finish] .kora-last-cuts { grid-template-columns: minmax(0,1fr); }
  }
}
</style>
      <div class="modal-box" style="max-width:1250px;width:100%">
        <div style="display:flex;justify-content:space-between;gap:16px"><h2>Proceso de inventario</h2><button id="conteos-cerrar" class="btn-export">Cerrar</button></div>
        <p>Selecciona la tienda para iniciar o continuar su inventario.</p>
        <div class="inventario-form"><label>Tienda<select id="conteos-tienda"></select></label>
        <div class="form-actions"><button id="conteos-crear" class="primary">Iniciar inventario y descargar Excel</button><button id="conteos-ciego" class="secondary">Iniciar y descargar sin cantidades</button></div></div>
        <p id="conteos-permiso-apertura" style="margin:8px 0">Solo Mayte u Óscar pueden inicializar inventarios. Cada tienda puede tener un solo inventario en proceso, aunque sea de otro día. Las tiendas pueden cargar y corregir el conteo sin cambiar existencias; Mayte u Óscar autorizan su ajuste o cierre.</p>
        <section id="conteos-detalle" style="margin-top:20px"></section>
        <section id="conteos-tareas-fotos" aria-label="Tareas de fotos pendientes" hidden>
          <h3>Fotos pendientes · tarea de la administradora de cada tienda</h3>
          <p>El ajuste ya está aplicado. Estas fotos pendientes no bloquean la operación ni el cierre de utilidad. Adjuntarlas no vuelve a descontar inventario ni gastos.</p>
          <div id="conteos-tareas-lista"></div>
          <form id="conteos-evidencia-form" class="inventario-form" hidden>
            <input id="conteos-evidencia-id" type="hidden">
            <p id="conteos-evidencia-referencia"></p>
            <label>Foto pendiente del producto<input id="conteos-evidencia-foto" type="file" accept="image/jpeg,image/png,image/webp" required></label>
            <button type="submit" class="secondary">Adjuntar foto y completar tarea</button>
            <p id="conteos-evidencia-mensaje" role="alert" tabindex="-1" style="white-space:pre-wrap" hidden></p>
          </form>
        </section>
        <details id="conteos-fotos-panel"><summary>Adjuntar fotos y registrar productos no conformes</summary>
          <p>Adjunta aquí la foto de cada referencia imperfecta. Si pertenece a un conteo, selecciona ese corte: la foto queda vinculada al ajuste y no genera una segunda salida. Las existencias solo cambian cuando Mayte u Óscar autoricen.</p>
          <form id="conteos-no-conforme-form" class="inventario-form">
            <label>Corte de inventario<select id="conteos-nc-corte"><option value="">Antes de iniciar el corte</option></select></label>
            <label>Código del producto<input id="conteos-nc-codigo" required></label>
            <label>IMEI (solo equipos)<input id="conteos-nc-imei"></label>
            <label>Cantidad<input id="conteos-nc-cantidad" type="number" min="1" step="1" required></label>
            <label>Clasificación del gasto<select id="conteos-nc-categoria" required><option value="">Selecciona</option><option value="producto_deteriorado">Producto deteriorado / baja</option><option value="imperfecto">Imperfecto</option><option value="garantia">Garantía</option></select></label>
            <label>Foto del producto<input id="conteos-nc-foto" type="file" accept="image/jpeg,image/png,image/webp" required></label>
            <label>Motivo<input id="conteos-nc-motivo" minlength="5" required></label>
            <label>Referencia del soporte<input id="conteos-nc-soporte" minlength="5" required placeholder="Archivo del conteo o referencia de la foto"></label>
            <button class="secondary" type="submit">Solicitar salida de no conformes</button>
            <p id="conteos-nc-mensaje" role="alert" tabindex="-1" style="white-space:pre-wrap" hidden></p>
          </form><details><summary>Historial de productos no conformes y gasto anual</summary><div id="conteos-no-conformes" style="margin:12px 0"></div>
          <label>Año del gasto <input id="conteos-nc-anio" type="number" min="2000" max="9999"></label> <button type="button" id="conteos-nc-consultar" class="secondary">Consultar</button>
          <div id="conteos-nc-resumen" style="margin:12px 0"></div></details>
        </details>
        <section id="conteos-utilidad-general" hidden tabindex="-1"></section>
        <p id="conteos-mensaje" role="status" style="margin:12px 0;white-space:pre-wrap"></p>
        <section id="conteos-mensual-panel" aria-label="Informe mensual de inventarios" hidden>
          <h3>Informe de inventarios del mes · todas las tiendas</h3>
          <p>Último inventario cerrado de cada tienda en el mes seleccionado. Ventas, costos, gastos y utilidad corresponden al período entre inventarios, con sus fechas desde y hasta. La deuda y los saldos a favor con Creditek B2B se muestran al corte, separados de la utilidad. Descargar no aplica ajustes ni confirma resultados.</p>
          <div class="inventario-form conteos-reporte-controles"><label>Mes de inventarios<input id="conteos-mes" type="month"></label>
            <label class="conteos-resumido"><input id="conteos-mes-resumido" type="checkbox" checked aria-describedby="conteos-mes-ayuda"><span>Resumido: cifras por tienda y total general</span></label>
            <button id="conteos-consultar-mes" type="button" class="secondary">Consultar</button>
            <div class="conteos-descarga">
              <button id="conteos-informe-mes" type="button" disabled data-disabled="true" class="btn-export" aria-expanded="false" aria-controls="conteos-formatos">Descargar informe del mes ▾</button>
              <div id="conteos-formatos" class="conteos-formatos" hidden>
                <strong>Elige el formato</strong>
                <button id="conteos-mes-excel" type="button">Descargar Excel</button>
                <button id="conteos-mes-pdf" type="button">Generar PDF</button>
              </div>
            </div>
          </div>
          <p id="conteos-resultado-mes" role="status"></p>
          <p id="conteos-mes-ayuda" class="conteos-ayuda">Sin marcar: incluye también el detalle del inventario. Ambos formatos incluyen logo y trazabilidad.</p>
        </section>
        <details><summary>Historial por fecha del corte</summary><div class="inventario-form" style="margin-top:12px">
          <div class="conteos-rango-fechas"><label>Desde<input id="conteos-desde" type="date"></label><label>Hasta<input id="conteos-hasta" type="date"></label></div>
          <label>Responsable (creó, contó o autorizó)<input id="conteos-responsable" placeholder="Nombre"></label>
          <div class="form-actions"><button id="conteos-buscar" class="secondary">Consultar</button><button id="conteos-informe" class="secondary" disabled data-disabled="true">Descargar informe completo</button><button id="conteos-ultimos" class="secondary" style="display:none">Consultar último corte de todas las tiendas</button></div>
        </div><div id="conteos-historial" style="margin:14px 0"></div></details>
      </div></div>`);
    let cortesConsultados=null, mensualConsultado=null;
    let versionHistorial=0, versionMensual=0, versionUltimos=0, versionGastoAnual=0;
    function habilitar(id,valor){
      el(id).disabled=!valor;
      el(id).dataset.disabled=String(!valor);
    }
    function limpiarHistorial(){
      versionHistorial++;cortesConsultados=null;el('historial').replaceChildren();habilitar('informe',false);
    }
    el('desde').value=`${local(new Date()).slice(0,4)}-01-01`;
    el('hasta').value=local(new Date()).slice(0,10);
    el('mes').value=local(new Date()).slice(0,7);
    async function rpc(accion,datos={}) {
      const { data,error }=await sb.rpc('inventario_conteos',{ p_accion:accion,p_datos:datos });
      if(error) throw new Error(error.message);
      if(!data) throw new Error('El servidor no devolvió confirmación.');
      return data;
    }
    async function rpcNoConformes(accion,datos={}) {
      const {data,error}=await sb.rpc('inventario_no_conformes',{p_accion:accion,p_datos:datos});
      if(error) throw new Error(error.message);
      if(!data) throw new Error('No se confirmó la salida de no conformes.');
      return data;
    }
    async function rpcDocumento(accion,datos) {
      const {data,error}=await sb.rpc('inventario_ajuste_documento',{p_accion:accion,p_datos:datos});
      if(error)throw new Error(error.message);
      if(!data)throw new Error('No se confirmó el documento de ajuste.');
      return data;
    }
    async function rpcCorrecciones(accion,datos) {
      const {data,error}=await sb.rpc('inventario_conteo_correcciones',{p_accion:accion,p_datos:datos});
      if(error)throw new Error(error.message);
      if(!data)throw new Error('No se confirmó la corrección del conteo.');
      return data;
    }
    async function cargarNoConformes() {
      noConformes=(await rpcNoConformes('listar')).registros||[];
      tareasFotos=(await rpcNoConformes('tareas_fotos')).tareas||[];
      const tienda=el('tienda').value;
      const items=noConformes.filter(n=>n.tienda_codigo===tienda);
      const tareas=tareasFotos.filter(n=>!tienda||n.tienda_codigo===tienda);
      el('tareas-fotos').hidden=tareas.length===0;
      el('tareas-lista').innerHTML=tareas.map(n=>`<div class="hist-item"><span>${esc(n.tienda_nombre)} · ${esc(n.producto_nombre)} · ${esc(n.codigo)} ${esc(n.imei)} · ${esc(n.cantidad)} unidad(es)<br>
        Ajuste ${esc(n.documento_numero||'aplicado')} · Responsable: administradora de la tienda · Foto pendiente</span>
        <button type="button" data-nc-completar="${esc(n.id)}">Adjuntar foto pendiente</button></div>`).join('');
      el('tareas-lista').querySelectorAll('[data-nc-completar]').forEach(b=>b.onclick=()=>{
        const tarea=tareasFotos.find(n=>n.id===b.dataset.ncCompletar);
        el('evidencia-form').reset();el('evidencia-id').value=tarea.id;
        el('evidencia-referencia').textContent=`${tarea.tienda_nombre} · ${tarea.codigo} ${tarea.imei} · ${tarea.cantidad} unidad(es) · ${tarea.documento_numero||'Ajuste aplicado'}`;
        el('evidencia-mensaje').hidden=true;el('evidencia-form').hidden=false;
        el('evidencia-form').scrollIntoView({block:'nearest'});
      });
      limpiarGastoAnual();
      el('no-conformes').innerHTML=items.length?items.map(n=>`<div class="hist-item">
        <span>${esc(n.producto_nombre)} · ${esc(n.codigo)} ${esc(n.imei)} · ${esc(n.cantidad)} unidad(es)<br>
        ${esc(n.estado==='solicitado'?(n.corte_id?'Pendiente: Mayte u Óscar autorizan al aplicar el corte':'Pendiente de Mayte / Óscar'):n.estado==='separado_pendiente_destino'?'Fuera del inventario vendible · destino pendiente':'Rechazado')}
        · ${esc(n.categoria_gasto)} · ${esc(n.motivo)} · ${esc(n.soporte)} · ${esc(n.costo_tienda==null?'Sin baja aprobada':money(n.cantidad*n.costo_tienda))}</span>
        <span>${n.foto_path?`<button type="button" data-nc-foto="${esc(n.id)}">Ver foto</button>`:'<strong>Foto pendiente · tarea de la tienda</strong>'}
        ${config.autoriza&&n.estado==='solicitado'&&!n.corte_id?`<button type="button" data-nc-aprobar="${esc(n.id)}">Autorizar salida</button>`:''}
        ${config.autoriza&&n.estado==='solicitado'?`<button type="button" data-nc-rechazar="${esc(n.id)}">Rechazar</button>`:''}</span></div>`).join(''):'No hay salidas de no conformes registradas para esta tienda.';
      el('no-conformes').querySelectorAll('[data-nc-foto]').forEach(b=>b.onclick=()=>{
        const preview=global.open('','_blank');
        run(async()=>{
        const item=noConformes.find(n=>n.id===b.dataset.ncFoto);
        const {data,error}=await sb.storage.from('inventario-no-conformes').createSignedUrl(item.foto_path,60);
        if(error||!data?.signedUrl){preview?.close();throw new Error(error?.message||'No se pudo abrir la foto privada.');}
        if(preview){preview.opener=null;preview.location.replace(data.signedUrl);}
        else throw new Error('Permite las ventanas emergentes para ver la foto.');
        });
      });
      el('no-conformes').querySelectorAll('[data-nc-aprobar]').forEach(b=>b.onclick=()=>run(async()=>{
        if(!global.confirm('¿Autorizar la salida de este producto del inventario vendible? Se conservará su costo y destino pendiente.'))return;
        await rpcNoConformes('autorizar',{id:b.dataset.ncAprobar});await cargarNoConformes();await refrescar();
      }));
      el('no-conformes').querySelectorAll('[data-nc-rechazar]').forEach(b=>b.onclick=()=>run(async()=>{
        const motivo=global.prompt('Motivo del rechazo (mínimo 5 caracteres)');
        if(motivo===null)return;
        await rpcNoConformes('rechazar',{id:b.dataset.ncRechazar,motivo});await cargarNoConformes();
      }));
    }
    function limpiarGastoAnual(){
      versionGastoAnual++;
      el('nc-resumen').replaceChildren();
    }
    function exportarReporte(informe, opciones) {
      if(!global.KoraReportExport?.exportData)throw new Error('El generador de informes aún no está listo. Actualiza KORA y vuelve a intentarlo.');
      return global.KoraReportExport.exportData(informe, opciones);
    }
    async function consultarGastoAnual(){
      const version=++versionGastoAnual;
      const year=el('nc-anio').value, tienda=el('tienda').value;
      if(!/^\d{4}$/.test(year)||Number(year)<2000)throw new Error('Selecciona un año válido.');
      const yearly=await rpcNoConformes('resumen',{anio:year,tienda:tienda||null});
      if(version!==versionGastoAnual || year!==el('nc-anio').value || tienda!==el('tienda').value)return;
      const totals=yearly.filas||[];
      el('nc-resumen').innerHTML=`<strong>Gasto de inventario no monetario ${esc(year)}</strong>: `+
        (totals.length?totals.map(r=>`${esc(config.tiendas.find(t=>t.codigo===r.tienda_codigo)?.nombre||'Tienda sin nombre')} (${esc(r.tienda_codigo)}) · ${esc(r.categoria_gasto)}: ${esc(money(r.gasto_no_monetario))} (${esc(r.unidades)} unidades)`).join(' · '):'Sin bajas autorizadas.');
    }
    async function run(task, feedbackId) {
      if(busy) return;
      const feedback=feedbackId&&el(feedbackId);
      if(feedback){feedback.hidden=false;feedback.textContent='Procesando…';}
      busy=true;el('mensaje').textContent='Procesando…';
      el('modal').setAttribute('aria-busy','true');
      el('modal').querySelectorAll('button,input,select,textarea').forEach(control=>{control.disabled=true;});
      try {
        const result=await task();
        el('mensaje').textContent=result===false?'Cancelado: no se aplicó ninguna decisión.':typeof result==='string'?result:'Listo.';
        if(feedback?.isConnected){feedback.textContent=el('mensaje').textContent;}
      }
      catch(e) {
        el('mensaje').textContent=e.message;
        if(feedback?.isConnected){feedback.textContent=e.message;feedback.scrollIntoView({block:'nearest'});feedback.focus();}
      }
      finally { busy=false;el('modal').removeAttribute('aria-busy');el('modal').querySelectorAll('button,input,select,textarea').forEach(control=>{control.disabled=control.dataset.disabled==='true';}); }
    }
    function guardarLibro(libro,nombre) { XLSX.writeFile(libro,nombre); }
    function hoja(libro,filas,nombre) {
      const sheet=XLSX.utils.json_to_sheet(filas);
      sheet['!cols']=Object.keys(filas[0]||{}).map(k=>({wch:/Referencia|Observación|Motivo|Soporte/.test(k)?40:23}));
      sheet['!autofilter']={ref:sheet['!ref']||'A1:A1'};
      XLSX.utils.book_append_sheet(libro,sheet,nombre);
    }
    const resultadoFilas=u=>[
      ['Ventas',u.ventas_totales],['Costo vendido',-Number(u.costo_vendido)],
      ['Gastos de la tienda',-Number(u.gastos_totales)],['Faltantes y bajas de inventario',-Number(u.perdidas_ajustes)],
      ['Sobrantes de inventario',u.ganancias_ajustes],['Ajustes financieros',u.ajuste_conciliacion],
      ['Utilidad neta del corte',u.utilidad_neta]
    ];
    const nombreDocumento=()=>documento?.estado==='sin_diferencias'?'Documento de cierre sin diferencias':'Documento de ajuste';
    function documentoHTML() {
      const d=documento,t=d.totales;
      return `<h2>${nombreDocumento()} ${esc(d.numero)}</h2><p>${esc(d.tienda_nombre)} · ${esc(d.tienda_codigo)}<br>
        Corte: ${esc(local(d.corte_at))}<br>Aplicado por ${esc(d.autorizado_nombre)} · ${esc(local(d.autorizado_at))}<br>
        Motivo: ${esc(d.motivo)}<br>Soporte: ${esc(d.soporte)}</p>
        <p>${esc(t.referencias)} referencias · Faltantes: ${esc(t.unidades_faltantes)} unidades (${esc(money(t.faltantes))}) · Sobrantes: ${esc(t.unidades_sobrantes)} unidades (${esc(money(t.sobrantes))})<br>
        Impacto neto del ajuste: <strong>${esc(money(t.impacto_neto))}</strong>. No mueve caja, banco ni cartera.</p>
        <div style="overflow:auto"><table><thead><tr><th>Referencia / IMEI</th><th>Diferencia</th><th>Antes</th><th>Después</th><th>Costo tienda</th><th>Valor ajuste</th><th>Clasificación / movimiento</th></tr></thead><tbody>
        ${d.lineas.map(l=>`<tr><td>${esc(l.nombre)}<br>${esc(l.codigo)} ${esc(l.imei)}</td><td>${Number(l.diferencia)>0?'+':''}${esc(l.diferencia)}</td><td>${esc(l.anterior)}</td><td>${esc(l.posterior)}</td><td>${esc(money(l.costo_tienda))}</td><td>${esc(money(l.valor_ajuste))}</td><td>${esc(l.clasificacion)}<br>${esc((l.movimientos||[]).join(', '))}</td></tr>`).join('')||'<tr><td colspan="7">Corte revisado sin diferencias; no creó movimientos.</td></tr>'}</tbody><tfoot><tr><td colspan="5">Impacto neto del ajuste</td><td>${esc(money(t.impacto_neto))}</td><td>${esc(t.referencias)} referencias</td></tr></tfoot></table></div>
        ${utilidad?`<h3>Resultado económico · ${utilidad.cerrado?'Cerrado':'Provisional, no cerrado'}</h3><p>${esc(local(utilidad.inicio_at))} a ${esc(local(utilidad.fin_at))}</p>
          ${resultadoFilas(utilidad).map(([k,v])=>`<p>${esc(k)}: ${esc(money(v))}</p>`).join('')}
          <p>${utilidad.cerrado?`Cierre ${esc(utilidad.cierre_id)} · ${esc(local(utilidad.cerrado_at))}`:esc((utilidad.bloqueos||[]).join(' '))}</p>`:''}`;
    }
    function descargarDocumento() {
      if(!documento)throw new Error('Este corte no tiene documento de ajuste o cierre registrado.');
      const d=documento,t=d.totales,libro=XLSX.utils.book_new();
      hoja(libro,[{Documento:d.numero,Tipo:nombreDocumento(),Tienda:d.tienda_nombre,'Código tienda':d.tienda_codigo,
        Corte:local(d.corte_at),Autorizó:d.autorizado_nombre,'Fecha autorización':local(d.autorizado_at),
        Motivo:d.motivo,Soporte:d.soporte,'Referencias ajustadas':t.referencias,
        'Unidades faltantes':t.unidades_faltantes,'Unidades sobrantes':t.unidades_sobrantes,
        'Valor faltantes':t.faltantes,'Valor sobrantes':t.sobrantes,'Impacto neto':t.impacto_neto,
        'ID corte':d.corte_id,'ID documento':d.documento_id,'Archivo contado':d.archivo_nombre,SHA256:d.archivo_sha256}],'Documento');
      hoja(libro,d.lineas.length?d.lineas.map(l=>({Código:l.codigo,Referencia:l.nombre,IMEI:l.imei,
        'Sistema al corte':l.cantidad_corte,'Reportado al corte':l.cantidad_fisica,Diferencia:l.diferencia,
        'Antes del ajuste':l.anterior,'Después del ajuste':l.posterior,'Costo tienda':l.costo_tienda,
        'Valor ajuste':l.valor_ajuste,Clasificación:l.clasificacion,Observación:l.nota,
        Movimientos:(l.movimientos||[]).join(', ')})):[{Observación:'Sin diferencias, no creó movimientos.'}],'Movimientos');
      if(d.lineas.length){const summary=Object.fromEntries(Object.keys(XLSX.utils.sheet_to_json(libro.Sheets.Movimientos)[0]).map(key=>[key,'']));summary.Código='TOTAL AJUSTE';summary.Diferencia=Number(t.unidades_sobrantes)-Number(t.unidades_faltantes);summary['Valor ajuste']=t.impacto_neto;XLSX.utils.sheet_add_json(libro.Sheets.Movimientos,[summary],{skipHeader:true,origin:-1});}
      if(utilidad)hoja(libro,resultadoFilas(utilidad).map(([Concepto,Valor])=>({Concepto,Valor,
        Estado:utilidad.cerrado?'Cerrada':'Provisional, no cerrada',Inicio:local(utilidad.inicio_at),
        Fin:local(utilidad.fin_at),'ID cierre':utilidad.cierre_id||'',Bloqueos:(utilidad.bloqueos||[]).join(' ')})),'Utilidad neta');
      if(d.correcciones?.length)hoja(libro,filasCorrecciones(d.correcciones),'Correcciones');
      guardarLibro(libro,`${d.numero}.xlsx`);
    }
    function imprimirDocumento() {
      const frame=document.createElement('iframe');frame.style.display='none';frame.title=nombreDocumento();
      frame.onload=()=>{frame.contentWindow.focus();frame.contentWindow.print();};
      frame.srcdoc=`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(documento.numero)}</title><style>body{font:10px Arial;color:#10213e}header{border-bottom:3px solid #00c4cc;padding-bottom:8px;display:flex;justify-content:space-between;align-items:center}header strong{color:#008a96;font-size:18px}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #ddd;padding:5px;text-align:left;overflow-wrap:anywhere}thead{display:table-header-group}tfoot{background:#eafbfc;font-weight:bold}tr{break-inside:avoid}@page{size:A4 portrait;margin:12mm}</style></head><body><header><img src="${new URL('/creditek/shared/branding/creditek-logo.png',location.origin).href}" width="150" alt="Creditek"><strong>KORA</strong></header>${documentoHTML()}<footer>Creditek S.A.S. · KORA · ${esc(documento.numero)}</footer></body></html>`;
      document.body.appendChild(frame);
      frame.contentWindow.addEventListener('afterprint',()=>frame.remove(),{once:true});
    }
    async function cargarCierre() {
      const corte=detalle.corte;
      if(!config.central||!corte.contado_at||corte.base_conteo!=='corte_fijo'||corte.revision_fuente?.solo_comparativo||corte.estado==='rechazado')return;
      el('cierre').innerHTML='<p role="status">Consultando documento y utilidad neta…</p>';
      try {
        const data=await rpcDocumento('ver',{id:corte.id});
        documento=data.documento;puedeCerrar=data.puede_cerrar_utilidad;
        const {data:u,error}=await sb.rpc('cierre_utilidad_retail',{p_accion:'vista',p_corte_id:corte.id});
        if(error)throw new Error(error.message);
        if(!u)throw new Error('No se obtuvo el cálculo de utilidad.');
        utilidad=u;
        el('cierre').innerHTML=`<section aria-label="Cierre de inventario y utilidad" style="padding:14px;border:1px solid #cbd5e1;border-radius:12px;margin:16px 0">
          ${documento?`<details><summary>${nombreDocumento()} ${esc(documento.numero)} · ${esc(documento.totales.referencias)} referencias</summary>${documentoHTML()}</details>
            <div class="form-actions" style="margin:12px 0"><button id="conteos-documento-excel" type="button" class="secondary">Descargar documento de ${documento.estado==='sin_diferencias'?'cierre':'ajuste'}</button><button id="conteos-documento-imprimir" type="button" class="secondary">Imprimir / PDF</button></div>`:
            `<p>${corte.estado==='pendiente'?'Al cerrar el inventario, con o sin ajuste, se generará aquí el documento numerado de esta tienda.':'Este corte se aplicó antes de los documentos numerados; no se vuelve a ajustar.'}</p>`}
          <h3>Utilidad neta del corte · ${u.cerrado?'Cerrada':corte.estado==='pendiente'?'Provisional':'Pendiente de cierre'}</h3>
          <p>${esc(local(u.inicio_at))} a ${esc(local(u.fin_at))} · ${esc(u.ventas_count??'—')} ventas</p>
          <dl>${resultadoFilas(u).map(([k,v])=>`<div style="display:flex;justify-content:space-between;gap:16px;padding:6px 0"><dt>${esc(k)}</dt><dd style="margin:0;white-space:nowrap">${esc(money(v))}</dd></div>`).join('')}</dl>
          <p>Inventario físico y deuda B2B se muestran aparte: no se restan otra vez de la utilidad. Este cierre no crea pagos ni mueve efectivo.</p>
          ${(u.bloqueos||[]).length?`<p role="alert">Pendiente para cerrar: ${esc(u.bloqueos.join(' '))}</p>`:''}
          ${u.cerrado?`<p>Cierre ${esc(u.cierre_id)} · ${esc(local(u.cerrado_at))}. Resultado guardado, no se vuelve a cerrar.</p>`:
            puedeCerrar?`<button id="conteos-utilidad-cerrar" type="button" class="primary" data-disabled="${!u.listo}" ${!u.listo?'disabled':''}>Cerrar utilidad del corte</button>`:'<p>Solo Gerencia puede cerrar la utilidad; Mayte puede revisar el resultado.</p>'}
        </section>`;
        if(documento){el('documento-excel').onclick=()=>run(async()=>descargarDocumento());el('documento-imprimir').onclick=imprimirDocumento;}
        if(el('utilidad-cerrar'))el('utilidad-cerrar').onclick=()=>run(async()=>{
          if(!utilidad.listo||!puedeCerrar)throw new Error('Resuelve los pendientes antes de cerrar la utilidad.');
          if(!global.confirm(`¿Cerrar la utilidad neta de ${corte.tienda_nombre} por ${money(utilidad.utilidad_neta)}? El resultado quedará guardado; no mueve caja, banco ni cartera.`))return;
          const {data:closed,error:e}=await sb.rpc('cierre_utilidad_retail',{p_accion:'cerrar',p_corte_id:corte.id,p_huella:utilidad.huella});
          if(e){await cargarCierre();throw new Error(e.message);}
          if(!closed?.cerrado)throw new Error('El servidor no confirmó el cierre.');
          await cargarCierre();document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));
        });
      } catch(e) {
        el('cierre').innerHTML=`${documento?`<details><summary>${nombreDocumento()} ${esc(documento.numero)}</summary>${documentoHTML()}</details><button id="conteos-documento-excel" class="secondary">Descargar documento de ${documento.estado==='sin_diferencias'?'cierre':'ajuste'}</button><button id="conteos-documento-imprimir" class="secondary">Imprimir / PDF</button>`:''}<p role="alert">No se pudo consultar el cierre: ${esc(e.message)}. Consultar no aplica nuevos ajustes.</p><button id="conteos-cierre-reintentar" class="secondary">Actualizar utilidad y documento</button>`;
        if(documento){el('documento-excel').onclick=()=>run(async()=>descargarDocumento());el('documento-imprimir').onclick=imprimirDocumento;}
        el('cierre-reintentar').onclick=()=>run(cargarCierre);
      }
    }
    function descargar(ciego=false) {
      const { corte,lineas }=detalle;
      if(corte.revision_fuente?.solo_comparativo) return descargarComparativo();
      const libro=XLSX.utils.book_new();
      hoja(libro,lineas.map(l=>({
        'Código producto':l.codigo,'Referencia':l.nombre,'Tipo':l.tipo==='cantidad'?'Accesorio / cantidad':'Equipo individual',
        'IMEI / serial':l.imei,...(ciego?{}:{'Cantidad sistema al corte':l.cantidad_corte,'Costo de la tienda':l.costo_tienda}),
        'Cantidad reportada al corte':'','Observación':''
      })),'Conteo');
      if (!lineas.length) libro.Sheets.Conteo=XLSX.utils.aoa_to_sheet([['Código producto','Referencia','Tipo','IMEI / serial','Cantidad reportada al corte','Observación']]);
      const resumen=XLSX.utils.aoa_to_sheet([
        ['Formato','KORA-CONTEO-2'],['Identificador del corte',corte.id],['Tienda',corte.tienda_nombre],['Fecha del corte (Colombia)',local(corte.corte_at)],
        ['Instrucciones','Completa Cantidad reportada al corte en TODAS las filas; cero es distinto de vacío. No borres ni repitas filas.'],
        ['Equipos','Una fila por IMEI/serial, cantidad 0 o 1. Accesorios sin IMEI.'],
        ['Sobrantes','Añade código de producto y serial si corresponde. Mayte debe identificar códigos desconocidos antes de subir.'],
        ['Regla del corte','Reportado al corte = físico contado + ventas y otras salidas posteriores al corte − compras, devoluciones y otras entradas posteriores al corte. La tienda hace esta conciliación manual; el sistema no la calcula.'],
        ['Ejemplo','Corte 100; físico 90 y 10 vendidos después: reporta 100. Diferencia cero; no se modifica el saldo actual de 90. Registra la explicación en Observación.'],
        ['Inventario incluido','Disponible de toda la tienda, sin los filtros de pantalla. No incluye equipos vendidos, en traslado o en garantía.'],
        ['Aprobación','Subir no aplica cambios. Mayte u Óscar revisan motivo, evidencia y valoración.']
      ]);
      resumen['!cols']=[{wch:31},{wch:110}];XLSX.utils.book_append_sheet(libro,resumen,'Resumen');
      guardarLibro(libro,`conteo-${corte.tienda_nombre}-${corte.id.slice(0,8)}${ciego?'-ciego':''}.xlsx`);
    }
    function pendientesFuente(c) {
      return (c.revision_fuente?.pendientes || []).map(p=>({Tienda:c.tienda_nombre,Corte:fechaCorte(c),Archivo:p.archivo,Fila:p.fila,Código:p.codigo||'',Referencia:p.nombre,'Base escrita en archivo':p.base,'Conteo escrito':p.conteo,Observación:p.motivo}));
    }
    function descargarComparativo() {
      const {corte:c,lineas}=detalle, libro=XLSX.utils.book_new();
      hoja(libro,lineas.map(l=>({Tienda:c.tienda_nombre,Corte:fechaCorte(c),Referencia:l.nombre,Código:l.codigo,IMEI:l.imei,'Base del archivo':l.cantidad_corte,'Reportado al corte':l.cantidad_fisica,Diferencia:l.diferencia,'Actual (consulta)':l.actual,'Costo tienda del archivo':l.costo_tienda,Observación:l.nota||''})),'Comparativo');
      const pendientes=pendientesFuente(c);if(pendientes.length)hoja(libro,pendientes,'Por aclarar');
      hoja(libro,(c.revision_fuente.fuentes||[]).map(f=>({Archivo:f.nombre,SHA256:f.sha256,'Fecha impresa':f.fecha_impresa,'Fecha confirmada por Óscar':fechaCorte(c),Alcance:'Solo comparación. No se aplicaron ajustes.'})),'Fuentes');
      guardarLibro(libro,`comparativo-${c.tienda_nombre}-${fechaCorte(c)}.xlsx`);
    }
    function filasCorrecciones(correcciones) {
      return correcciones.flatMap(h=>(h.cambios||[]).map(l=>({Versión:h.version,Fecha:local(h.creado_at),
        Responsable:h.creado_nombre,Motivo:h.motivo,Código:l.codigo,Referencia:l.nombre,IMEI:l.imei,
        'Sistema al corte':l.cantidad_corte,'Cantidad anterior':l.cantidad_anterior,'Cantidad nueva':l.cantidad_nueva,
        'Diferencia anterior':l.diferencia_anterior,'Diferencia nueva':l.diferencia_nueva,
        'Observación anterior':l.nota_anterior,'Observación nueva':l.nota_nueva,
        'Archivo original':h.archivo_nombre,'SHA256 original':h.archivo_sha256})));
    }
    async function descargarDiferencias() {
      if(editando)throw new Error('Guarda o cancela la edición antes de descargar el informe.');
      detalle=await rpcCorrecciones('ver',{id:detalle.corte.id});
      await renderDetalle();
      await cargarNoConformes();
      const {corte:c,lineas,correcciones=[]}=detalle,libro=XLSX.utils.book_new(),t=resumirValores(lineas);
      const diferencias=lineas.filter(l=>l.diferencia!=null&&l.diferencia!==0);
      hoja(libro,[{Marca:'Creditek · KORA',Informe:'Diferencias de inventario para reconteo y validación',
        Tienda:c.tienda_nombre,'Código tienda':c.tienda_codigo,'ID corte':c.id,Corte:fechaCorte(c),
        Estado:estadoCorte(c),'Versión del conteo':c.conteo_version||0,'Fecha del informe':local(new Date()),
        'Registró el conteo':c.contado_nombre,'Archivo original':c.archivo_nombre,SHA256:c.archivo_sha256,
        Referencias:diferencias.length,'Sistema al corte':t.valorSistema,'Reportado al corte':t.valorReportado,
        'Unidades faltantes':t.unidadesFaltantes,'Valor faltantes':t.faltantes,
        'Unidades sobrantes':t.unidadesSobrantes,'Valor sobrantes':t.sobrantes,'Impacto neto al costo':t.impactoNeto,
        'Filas sin costo válido':t.sinCosto,'Documento de ajuste':documento?.numero||'Pendiente, no aplicado',
        Instrucciones:'Reconstruye la cantidad al corte: físico + salidas posteriores − entradas posteriores. Completa reconteo, observación y quién validó. Este informe no aplica ajustes ni se carga automáticamente.'}],'Resumen');
      hoja(libro,diferencias.length?diferencias.map(l=>({Código:l.codigo,Referencia:l.nombre,IMEI:l.imei,
        'Sistema al corte':l.cantidad_corte,'Reportado al corte':l.cantidad_fisica,Diferencia:l.diferencia,
        Actual:l.actual,'Propuesto hoy / aplicado':l.posterior??l.actual+l.diferencia,'Costo tienda':l.costo_tienda,
        'Valor diferencia':Number(l.costo_tienda)>0?(l.valor_ajuste??l.diferencia*l.costo_tienda):'',Observación:l.nota||'',
        'Clasificación de baja / diferencia':documento?.lineas.find(d=>d.codigo===l.codigo&&d.imei===l.imei)?.clasificacion||'Pendiente de revisión',
        'Reconteo reportado al corte':'','Observación del reconteo':'','Validado por':'','Fecha de validación':''})):
        [{Observación:'Sin diferencias registradas en esta versión del conteo.'}],'Diferencias');
      const bajas=noConformes.filter(n=>n.corte_id===c.id);
      const salidas=diferencias.filter(l=>l.diferencia<0);
      if(salidas.length)hoja(libro,salidas.map(l=>{
        const n=bajas.find(n=>n.codigo===l.codigo&&n.imei===l.imei&&n.estado!=='rechazado');
        const d=documento?.lineas.find(d=>d.codigo===l.codigo&&d.imei===l.imei);
        return {Código:l.codigo,Referencia:l.nombre,IMEI:l.imei,Cantidad:-l.diferencia,
          Clasificación:n?.categoria_gasto||d?.clasificacion||'Pendiente de revisión',Estado:n?.estado||estadoCorte(c),
          Motivo:n?.motivo||c.motivo||l.nota||'',Soporte:n?.soporte||c.soporte||c.archivo_nombre||'',
          'Foto pendiente':n?!n.foto_path:'No aplica / por clasificar','Costo tienda':l.costo_tienda,
          'Valor baja al costo':Number(l.costo_tienda)>0?-l.diferencia*l.costo_tienda:'',
          'ID solicitud':n?.id||'','Documento de ajuste':documento?.numero||'No aplicado',
          Autorizó:c.autorizado_nombre||'','Fecha de autorización':c.autorizado_at?local(c.autorizado_at):''};
      }),'Control de bajas');
      if(correcciones.length)hoja(libro,filasCorrecciones(correcciones),'Correcciones');
      guardarLibro(libro,`diferencias-${c.tienda_nombre}-${c.id.slice(0,8)}-v${c.conteo_version||0}.xlsx`);
    }
    async function crear(ciego) {
      if(!el('tienda').value) throw new Error('Selecciona una tienda; el corte no mezcla tiendas.');
      const activos=(await rpc('en_proceso',{tienda:el('tienda').value})).cortes;
      if(activos.length) {
        detalle=await rpc('ver',{id:activos[0].id});
        await renderDetalle();await refrescarCortesPendientes();
        el('detalle').scrollIntoView({block:'start'});
        if(detalle.corte.estado==='abierto')descargar(ciego);
        return `${activos.length>1?'Hay '+activos.length+' inventarios anteriores en proceso. ':''}Se abrió el inventario pendiente del ${fechaCorte(detalle.corte)}. No se creó otro corte ni se anuló ninguno. ${detalle.corte.estado==='abierto'?'Completa y carga su conteo.':'Revisa el conteo cargado antes de autorizar su ajuste o cierre.'}`;
      }
      if(!config.autoriza)throw new Error('Solo Mayte u Óscar pueden inicializar inventarios. Solicita la apertura del corte; podrás cargar y editar su conteo.');
      const tienda=config.tiendas.find(t=>t.codigo===el('tienda').value);
      if(!global.confirm(`¿Usted quiere inicializar inventario?\n\nTienda: ${tienda?.nombre||el('tienda').value}.\nSe creará un nuevo corte con las existencias de este momento. Después deberá cargar el conteo y autorizar el ajuste o cierre antes de iniciar otro inventario.\nEsta acción no modifica existencias ni saldos.\n\nAceptar: inicializar inventario. Cancelar: no crear ningún corte.`))return false;
      detalle=await rpc('crear',{tienda:el('tienda').value});await renderDetalle();descargar(ciego);await refrescarCortesPendientes();
    }
    async function guardarFoto(tienda,foto) {
      if(!foto||!['image/jpeg','image/png','image/webp'].includes(foto.type)||foto.size>10*1024*1024)
        throw new Error('Adjunta una foto JPG, PNG o WebP de máximo 10 MB.');
      const extension={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[foto.type];
      const foto_path=`${tienda}/${crypto.randomUUID()}.${extension}`;
      const {error}=await sb.storage.from('inventario-no-conformes').upload(foto_path,foto,{contentType:foto.type,upsert:false});
      if(error)throw new Error(`No se guardó la foto: ${error.message}`);
      return foto_path;
    }
    async function completarEvidencia() {
      const tarea=tareasFotos.find(n=>n.id===el('evidencia-id').value);
      if(!tarea)throw new Error('Selecciona una tarea de foto pendiente.');
      const foto_path=await guardarFoto(tarea.tienda_codigo,el('evidencia-foto').files[0]);
      await rpcNoConformes('completar_foto',{id:tarea.id,foto_path});
      el('evidencia-form').reset();el('evidencia-form').hidden=true;
      document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));
      await cargarNoConformes();
    }
    async function solicitarNoConforme() {
      const tienda=el('tienda').value;
      if(!tienda)throw new Error('Selecciona la tienda antes de solicitar la salida.');
      const foto_path=await guardarFoto(tienda,el('nc-foto').files[0]);
      await rpcNoConformes('solicitar',{tienda,corte_id:el('nc-corte').value||null,foto_path,
        categoria_gasto:el('nc-categoria').value,codigo:el('nc-codigo').value.trim(),
        imei:el('nc-imei').value.trim(),cantidad:Number(el('nc-cantidad').value),
        motivo:el('nc-motivo').value.trim(),soporte:el('nc-soporte').value.trim()});
      el('no-conforme-form').reset();await cargarNoConformes();
    }
    async function obtenerHistorial(filtros) {
      const datos={...(filtros||{desde:el('desde').value,hasta:el('hasta').value,tienda:el('tienda').value,responsable:el('responsable').value.trim()})};
      const all=[];let page;
      do {
        page=(await rpc('informe',datos)).cortes;all.push(...page);
        const last=page.at(-1);if(last){datos.despues_fecha=last.corte_at;datos.despues_id=last.id;}
      } while(page.length===200);
      return all;
    }
    let cantidadAnterior, comprobandoCorte=false;
    document.addEventListener('kora-approval-snapshot', async ({detail:event})=>{
      if(event.key!=='conteos' || !config?.autoriza || busy || editando || comprobandoCorte || !el('modal').classList.contains('show')) return;
      comprobandoCorte=true;
      try {
        const actual=detalle?.corte;
        if(actual?.estado==='pendiente' && !actual.revision_fuente?.solo_comparativo){
          const vigente=await rpc('ver',{id:actual.id});
          if(busy || editando || actual!==detalle?.corte) return;
          if(vigente.corte.estado!=='pendiente'){
            detalle=vigente;
            await renderDetalle();
            el('mensaje').textContent='Este conteo ya fue resuelto. Se actualizó el estado.';
          }
        }
        if(cantidadAnterior!==event.signature && cortesConsultados && !busy && !editando) await historial();
        cantidadAnterior=event.signature;
      } catch { cantidadAnterior=undefined; }
      finally { comprobandoCorte=false; }
    });
    async function refrescarCortesPendientes() {
      limpiarHistorial();
      const tienda=el('tienda').value;
      const cortes=tienda?(await rpc('en_proceso',{tienda})).cortes:[];
      cortesPendientes=cortes.filter(c=>c.tienda_codigo===el('tienda').value&&c.estado==='pendiente');
      el('nc-corte').innerHTML='<option value="">Antes de iniciar el corte</option>'+cortesPendientes.map(c=>`<option value="${esc(c.id)}">${esc(fechaCorte(c))} · ${esc(estadoCorte(c))}</option>`).join('');
      if(cortesPendientes.length)el('nc-corte').value=cortesPendientes[0].id;
    }
    async function historial() {
      limpiarHistorial();
      if(!el('desde').value || !el('hasta').value || el('desde').value>el('hasta').value)throw new Error('Selecciona un rango de fechas válido.');
      const version=versionHistorial;
      const cortes=await obtenerHistorial();
      if(version!==versionHistorial)return;
      cortesConsultados=cortes;habilitar('informe',cortes.length>0);
      cortes.sort((a,b)=>Number(b.estado==='pendiente')-Number(a.estado==='pendiente') || new Date(b.corte_at)-new Date(a.corte_at));
      el('historial').innerHTML=cortes.length?cortes.map(c=>`<div class="hist-item"><span>${esc(c.tienda_nombre)} · ${esc(fechaCorte(c))}<br>${esc(estadoCorte(c))} · ${esc(c.contado_nombre||c.creado_nombre)}</span><button class="btn-export" data-conteo-id="${esc(c.id)}">Ver</button></div>`).join(''):'No hay cortes con estos filtros. Incluye hoy en «Hasta» y deja Responsable vacío si el corte lo creó otra persona.';
      el('historial').querySelectorAll('[data-conteo-id]').forEach(b=>b.onclick=()=>run(async()=>{detalle=await rpc('ver',{id:b.dataset.conteoId});await renderDetalle();}));
    }
    async function renderDetalle() {
      capturarRevision();
      editando=false;
      el('modal').querySelectorAll('[data-edicion-disabled="true"]').forEach(control=>{
        control.disabled=false;control.dataset.disabled='false';delete control.dataset.edicionDisabled;
      });
      documento=null;utilidad=null;puedeCerrar=false;
      if(detalle.corte.contado_at&&!detalle.corte.revision_fuente?.solo_comparativo)
        detalle=await rpcCorrecciones('ver',{id:detalle.corte.id});
      const { corte,lineas }=detalle;
      const clave=`${corte.id}:${corte.conteo_version||0}:${corte.estado}`;
      if(clave!==revisionClave){decisionesConteo.clear();costosConteo.clear();revisionClave=clave;}
      const pendiente=corte.estado==='pendiente', corteFijo=corte.base_conteo==='corte_fijo';
      const historico=!!corte.revision_fuente?.solo_comparativo;
      const archivoSoporte=soporteArchivo(corte);
      const diferencias=lineas.filter(l=>l.diferencia!==null&&l.diferencia!==0);
      const valores=resumirValores(lineas);
      el('detalle').innerHTML=`<h2>${esc(corte.tienda_nombre)} · ${esc(estadoCorte(corte))}</h2>
        <p>Corte: ${esc(fechaCorte(corte))}</p>
        ${corte.contado_at&&!historico?`<section aria-label="Resultado del inventario" style="padding:16px;margin:12px 0;border:1px solid #cbd5e1;border-radius:12px;background:#f8fafc">
          <h3>Resultado del inventario</h3>
          <p><strong>${diferencias.length?`${valores.unidadesFaltantes} faltantes · ${valores.unidadesSobrantes} sobrantes`:'Sin diferencias'}</strong></p>
          <p>Diferencia neta al costo${pendiente?' (pendiente de aplicar)':corte.autorizado_at?' (revisada)':''}: <strong>${valores.impactoNeto<0?'-':''}${money(Math.abs(valores.impactoNeto))}</strong>${valores.sinCosto?' (parcial)':''}</p>
          <p>Valor de faltantes: ${money(valores.faltantes)} · Valor de sobrantes: ${money(valores.sobrantes)}</p>
          ${pendiente&&!valores.sinCosto?`<p>${diferencias.length?'Clasifica las diferencias para aplicar el ajuste y cerrar.':'El conteo está listo para revisión y cierre.'}</p>`:''}
          ${valores.sinCosto?`<p role="alert">${valores.sinCosto} fila(s) sin costo válido. Revisa los costos antes de aprobar.</p>`:''}
          <details><summary>Ver valoración al corte</summary>
            <p>Inventario según KORA: ${money(valores.valorSistema)} · Inventario contado: ${money(valores.valorReportado)}</p>
          </details>
        </section>`:!corte.contado_at?'<p>Pendiente de cargar el conteo.</p>':''}
        ${corte.contado_at?`<details><summary>Datos del conteo</summary><p>${lineas.length} referencias/equipos · ${esc(historico?fechaCorte(corte):local(corte.contado_at))} · Registrado por ${esc(corte.contado_nombre)}${corte.recibido_at?' el '+esc(local(corte.recibido_at)):''}</p></details>`:''}
        ${historico?`<div style="margin:12px 0;padding:12px;border:1px solid #b7791f"><strong>Solo comparativo: no modifica inventario.</strong><p>${esc(corte.revision_fuente.nota)}</p><h3>Filas por aclarar</h3>${(corte.revision_fuente.pendientes||[]).map(p=>`<p>${esc(p.nombre)} · ${esc(p.codigo||'Sin código')} · fila ${esc(p.fila)} · base escrita: ${esc(p.base)} · conteo: ${esc(p.conteo)}.<br>${esc(p.motivo)}</p>`).join('')}</div>`:''}
        ${corte.autorizado_at?`<p>Revisión: ${esc(corte.autorizado_nombre)} · ${esc(local(corte.autorizado_at))}<br>Motivo: ${esc(corte.motivo)}<br>Soporte: ${esc(corte.soporte||'—')}</p>`:''}
        <button id="conteos-redescargar" class="btn-export">${historico?'Descargar comparativo':'Descargar este corte'}</button>
        ${corte.contado_at&&!historico?`<button id="conteos-diferencias-excel" type="button" class="btn-export">Descargar informe de diferencias</button>
          ${detalle.puede_editar===true&&pendiente&&corteFijo?'<button id="conteos-editar" type="button" class="btn-export">Editar conteo</button>':''}
          <p>Versión del conteo: ${Number(corte.conteo_version||0)}. Las correcciones conservan el archivo original y no modifican existencias hasta aplicar el ajuste.</p>`:''}
        ${corte.estado==='abierto'?`<form id="conteos-form-subir" class="inventario-form" style="margin:16px 0">
          <label>Archivo único contado<input id="conteos-archivo" type="file" accept=".xlsx" required></label>
          <label><input id="conteos-confirmar-corte" type="checkbox" required> Confirmo que la tienda sumó las salidas y restó las entradas posteriores al corte. El Excel reporta lo que había al corte, no el físico de hoy.</label>
          <button class="btn-export" type="submit">Registrar conteo sin aplicar ajustes</button></form>`:''}
        <details><summary>Cómo se calcula la diferencia</summary><p>${historico?'Diferencia = conteo del archivo − base del archivo. Actual es solo consulta, no una nueva base. Las filas por aclarar no están sumadas a las diferencias.':'Diferencia = cantidad reportada al corte − cantidad del sistema al corte. Propuesto hoy = inventario actual + diferencia. No se descuentan ventas otra vez. Si el resultado es negativo o el IMEI ya cambió de situación, debe conciliarse antes de aplicar.'}</p></details>
        <label><input type="checkbox" id="conteos-solo-dif" ${pendiente?'checked':''}> Mostrar solo diferencias</label>
        <div class="inventario-form" style="margin:8px 0"><label>Buscar referencia / IMEI<input id="conteos-buscar-linea" type="search" placeholder="Código, nombre o IMEI"></label></div>
        <form id="conteos-edicion" class="inventario-form" hidden novalidate>
          <p>Edita «Reportado al corte», no el inventario actual. Puedes sumar, restar o escribir la cantidad. Guardar conserva el historial y recalcula las diferencias, pero no cambia existencias ni saldos. Solo Mayte u Óscar pueden aplicar el ajuste.</p>
          <label>Motivo de la corrección<textarea id="conteos-edicion-motivo" minlength="5" required></textarea></label>
          <div class="form-actions"><button type="submit" class="primary">Guardar correcciones del conteo</button><button id="conteos-edicion-cancelar" type="button" class="secondary">Cancelar edición</button></div>
          <p id="conteos-edicion-mensaje" role="alert" tabindex="-1" style="white-space:pre-wrap" hidden></p>
        </form>
        <div class="tabla-wrap" style="overflow:auto;max-height:450px;margin:12px 0"><table><thead><tr><th>Referencia / IMEI</th><th>KORA al corte</th><th>Reportado al corte</th><th>Diferencia</th><th>Actual</th><th>Propuesto hoy / aplicado</th><th>Costo tienda</th><th>Valor diferencia</th><th>Observación</th><th>Decisión</th></tr></thead><tbody id="conteos-lineas"></tbody></table></div>
        ${config.autoriza&&!historico&&(pendiente||corte.estado==='abierto')?`<form id="conteos-form-decidir" class="inventario-form" novalidate>
          <label>Motivo de la decisión<textarea id="conteos-motivo" minlength="5" required></textarea></label>
          ${archivoSoporte?`<p id="conteos-archivo-soporte" style="overflow-wrap:anywhere"><strong>Excel de soporte:</strong> ${esc(corte.archivo_nombre)}</p>`:''}
          <label>${archivoSoporte?'Referencia adicional (opcional)':'Referencia del soporte (obligatoria si no hay Excel registrado)'}<input id="conteos-soporte" placeholder="${archivoSoporte?'Aclaración o referencia adicional, si existe':'Nombre del archivo o referencia documental'}"></label>
          <p>Las fotos de productos «No conforme» pueden adjuntarse después: no bloquean este ajuste ni el cierre de utilidad. Cada foto faltante quedará como tarea de la administradora de la tienda, visible en Inventario y en la campana.</p>
          ${pendiente&&corteFijo?'<button type="button" id="conteos-adjuntar-fotos" class="secondary">Adjuntar fotos de no conformes</button>':''}
          ${pendiente&&corteFijo&&!diferencias.length?'<input id="conteos-clasificacion" type="hidden" value="correccion_registro"><p>El conteo no tiene diferencias. Cerrar inventario registra la revisión y su documento, sin ajustar existencias.</p>':'<label>Clasificación general<select id="conteos-clasificacion"><option value="">Selecciona</option><option value="correccion_registro">Corrección de registro / sin diferencias</option><option value="faltante">Faltante identificado</option><option value="no_conforme">No conformes</option><option value="sobrante_por_aclarar">Sobrante por aclarar</option><option value="mixto">Diferencias mixtas</option></select></label>'}
          ${pendiente&&!corteFijo?'<p>Este conteo usa el método anterior. Ciérralo sin aplicar y registra un nuevo conteo referido al corte.</p>':''}<p>Un sobrante no genera utilidad B2B ni una ganancia ocasional automática. Este registro valora el ajuste de inventario; no crea pagos ni cartera.</p>
          <div class="form-actions">${pendiente&&corteFijo?`<button type="submit" class="primary">${diferencias.length?'Aplicar ajuste y cerrar inventario':'Cerrar inventario sin diferencias'}</button>`:''}<button type="button" id="conteos-rechazar" class="secondary">Descartar corte sin aplicar</button></div>
          <p id="conteos-decision-mensaje" role="alert" tabindex="-1" style="white-space:pre-wrap" hidden></p></form>`:''}
        ${(detalle.correcciones||[]).length?`<details><summary>Historial de correcciones · ${detalle.correcciones.length}</summary>
          ${detalle.correcciones.map(h=>`<p>Versión ${Number(h.version)} · ${esc(h.creado_nombre)} · ${esc(local(h.creado_at))}<br>${esc(h.motivo)}</p>
            ${(h.cambios||[]).map(l=>`<p>${esc(l.codigo)} ${esc(l.imei)} · ${esc(l.cantidad_anterior)} → ${esc(l.cantidad_nueva)} · ${esc(l.nota_nueva)}</p>`).join('')}`).join('')}</details>`:''}
        <div id="conteos-cierre"></div>`;
      const borrador=new Map();
      function pintarLineas() {
        const busqueda=el('buscar-linea').value.trim().toLocaleLowerCase('es');
        const filas=(el('solo-dif').checked?lineas.filter(l=>l.diferencia!==null&&l.diferencia!==0):lineas)
          .filter(l=>!busqueda||`${l.codigo} ${l.nombre} ${l.imei}`.toLocaleLowerCase('es').includes(busqueda));
        capturarRevision();
        el('lineas').innerHTML=filas.map(l=>{
          const index=lineas.indexOf(l),b=borrador.get(index);
          return `<tr><td>${esc(l.nombre)}<br>${esc(l.codigo)} ${esc(l.imei)}</td><td>${l.cantidad_corte}</td><td>${editando?`<div style="display:flex;gap:4px;align-items:center"><button type="button" data-sumar="${index}" data-delta="-1" aria-label="Restar una unidad a ${esc(l.codigo)}">−</button><input type="number" min="0" ${l.tipo==='serializado'?'max="1"':''} step="1" inputmode="numeric" data-cantidad="${index}" value="${esc(b?.cantidad??l.cantidad_fisica)}" style="width:90px" aria-label="Reportado al corte de ${esc(l.codigo)}"><button type="button" data-sumar="${index}" data-delta="1" aria-label="Sumar una unidad a ${esc(l.codigo)}">+</button></div>`:l.cantidad_fisica??'—'}</td><td>${l.diferencia??'—'}</td><td>${l.actual}</td><td>${historico?'Por validar':l.posterior??(l.diferencia===null?'—':l.actual+l.diferencia)}</td><td>${!editando&&config.autoriza&&!historico&&pendiente&&l.diferencia!==0&&!(Number(l.costo_tienda)>0)?`<input type="number" min="0.01" step="0.01" style="width:130px" data-costo-codigo="${esc(l.codigo)}" data-costo-imei="${esc(l.imei)}" aria-label="Costo de tienda para ${esc(l.codigo)}">`:esc(money(l.costo_tienda))}</td><td>${l.diferencia==null||!(Number(l.costo_tienda)>0)?'—':esc(money(l.valor_ajuste==null?Number(l.diferencia)*Number(l.costo_tienda):Number(l.valor_ajuste)))}</td><td>${editando?`<input data-nota="${index}" value="${esc(b?.nota??l.nota)}" maxlength="2000" aria-label="Observación para ${esc(l.codigo)}">`:esc(l.nota)}</td><td>${!editando&&config.autoriza&&!historico&&pendiente&&l.diferencia!==0?`<select data-decision-codigo="${esc(l.codigo)}" data-decision-imei="${esc(l.imei)}" aria-label="Decisión para ${esc(l.codigo)}"><option value="">Clasificar</option>${l.diferencia<0?'<option value="no_conforme">No conforme · salida</option><option value="faltante">Faltante</option><option value="obsequio">Obsequio</option>':'<option value="sobrante">Sobrante</option>'}<option value="correccion_registro">Corrección de registro</option></select>`:'—'}</td></tr>`;
        }).join('')||'<tr><td colspan="10">Sin referencias con estos filtros.</td></tr>';
        el('lineas').querySelectorAll('[data-decision-codigo]').forEach(i=>{i.value=decisionesConteo.get(`${i.dataset.decisionCodigo}\u0000${i.dataset.decisionImei}`)?.clasificacion||'';});
        el('lineas').querySelectorAll('[data-costo-codigo]').forEach(i=>{i.value=costosConteo.get(`${i.dataset.costoCodigo}\u0000${i.dataset.costoImei}`)?.valor||'';});
        const guardarBorrador=index=>{
          const l=lineas[index],b=borrador.get(index)||{cantidad:String(l.cantidad_fisica),nota:l.nota||''};
          borrador.set(index,b);return b;
        };
        const pintarPropuesta=(index,input)=>{
          const b=borrador.get(index),l=lineas[index],cells=input.closest('tr').cells;
          try {
            if(b.cantidad==='')throw new Error('Vacío');
            const nueva=global.KoraConteos.corregirLinea(l,Number(b.cantidad),b.nota);
            cells[3].textContent=nueva.diferencia;cells[5].textContent=l.actual+nueva.diferencia;
            cells[7].textContent=Number(l.costo_tienda)>0?money(nueva.diferencia*l.costo_tienda):'Por confirmar';
          } catch {for(const i of [3,5,7])cells[i].textContent='Por validar';}
        };
        el('lineas').querySelectorAll('[data-cantidad]').forEach(i=>{
          i.oninput=()=>{const index=Number(i.dataset.cantidad);guardarBorrador(index).cantidad=i.value;pintarPropuesta(index,i);};
          if(borrador.has(Number(i.dataset.cantidad)))pintarPropuesta(Number(i.dataset.cantidad),i);
        });
        el('lineas').querySelectorAll('[data-nota]').forEach(i=>i.oninput=()=>{guardarBorrador(Number(i.dataset.nota)).nota=i.value;});
        el('lineas').querySelectorAll('[data-sumar]').forEach(b=>b.onclick=()=>{
          const index=Number(b.dataset.sumar),draft=guardarBorrador(index),input=el('lineas').querySelector(`[data-cantidad="${index}"]`);
          if(draft.cantidad==='')return;
          const cantidad=Number(draft.cantidad)+Number(b.dataset.delta);
          if(!Number.isSafeInteger(cantidad)||cantidad<0||cantidad>2147483647||(lineas[index].tipo==='serializado'&&cantidad>1))return;
          draft.cantidad=String(cantidad);input.value=draft.cantidad;
          pintarPropuesta(index,input);
        });
      }
      pintarLineas();el('solo-dif').onchange=pintarLineas;
      el('buscar-linea').oninput=pintarLineas;
      function modoEdicion(valor) {
        editando=valor;el('edicion').hidden=!valor;
        if(el('form-decidir'))el('form-decidir').hidden=valor;
        for(const id of ['editar','diferencias-excel'])if(el(id)){el(id).disabled=valor;el(id).dataset.disabled=String(valor);}
        for(const control of [el('tienda'),el('crear'),el('ciego'),el('buscar'),el('informe'),el('ultimos'),...el('historial').querySelectorAll('button')]){
          control.disabled=valor;control.dataset.disabled=String(valor);control.dataset.edicionDisabled=String(valor);
        }
        el('solo-dif').checked=false;pintarLineas();
      }
      if(el('editar'))el('editar').onclick=()=>{modoEdicion(true);el('edicion-motivo').focus();};
      el('edicion-cancelar').onclick=()=>{borrador.clear();el('edicion').reset();modoEdicion(false);};
      el('edicion').onsubmit=event=>{event.preventDefault();run(async()=>{
        const motivo=el('edicion-motivo').value.trim();if(motivo.length<5)throw new Error('Explica el motivo de la corrección (mínimo 5 caracteres).');
        const filas=[];
        for(const [index,b] of borrador){
          if(b.cantidad==='')throw new Error(`Escribe la cantidad de ${lineas[index].codigo}; vacío no equivale a cero.`);
          const nueva=global.KoraConteos.corregirLinea(lineas[index],Number(b.cantidad),b.nota.trim());
          if(nueva.cantidad_fisica!==lineas[index].cantidad_fisica||nueva.nota!==(lineas[index].nota||''))
            filas.push({codigo:nueva.codigo,imei:nueva.imei,cantidad:nueva.cantidad_fisica,nota:nueva.nota});
        }
        if(!filas.length)throw new Error('No hay cambios para guardar.');
        detalle=await rpcCorrecciones('guardar',{id:corte.id,conteo_version:corte.conteo_version||0,motivo,filas});
        document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));
        await renderDetalle();await refrescarCortesPendientes();
      },'edicion-mensaje');};
      if(el('diferencias-excel'))el('diferencias-excel').onclick=()=>run(descargarDiferencias);
      el('redescargar').onclick=()=>descargar();
      el('form-subir')?.addEventListener('submit',event=>{event.preventDefault();run(subir);});
      el('form-decidir')?.addEventListener('submit',event=>{event.preventDefault();run(()=>decidir(diferencias.length?'aplicar':'cerrar'),'decision-mensaje');});
      if(el('rechazar')) el('rechazar').onclick=()=>run(()=>decidir('rechazar'),'decision-mensaje');
      if(el('adjuntar-fotos'))el('adjuntar-fotos').onclick=()=>{
        el('tienda').value=corte.tienda_codigo;
        if(!Array.from(el('nc-corte').options).some(o=>o.value===corte.id))el('nc-corte').add(new Option(`${corte.tienda_nombre} · ${fechaCorte(corte)}`,corte.id));
        el('nc-corte').value=corte.id;
        el('nc-soporte').value=archivoSoporte;
        el('fotos-panel').open=true;
        el('no-conforme-form').scrollIntoView({block:'start'});el('nc-codigo').focus();
      };
      await cargarCierre();
    }
    async function subir() {
      const file=el('archivo').files[0];if(!file)throw new Error('Selecciona el Excel contado.');
      if(file.size>10*1024*1024)throw new Error('El archivo supera 10 MB.');
      const buffer=await file.arrayBuffer();
      const parsed=global.KoraConteos.leerLibro(XLSX,XLSX.read(buffer,{type:'array'}));
      if(parsed.corte!==detalle.corte.id)throw new Error('Este archivo corresponde a otro corte. Ábrelo desde el historial.');
      if(!el('confirmar-corte').checked)throw new Error('Confirma que la tienda reconstruyó las cantidades a la fecha del corte.');
      const contado_at=detalle.corte.corte_at;
      const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),b=>b.toString(16).padStart(2,'0')).join('');
      detalle=await rpc('subir',{id:parsed.corte,base_conteo:'corte_fijo',contado_at,filas:parsed.filas,archivo:file.name,sha256});
      document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));
      await renderDetalle();await refrescarCortesPendientes();
    }
    async function decidir(accion) {
      if(editando)throw new Error('Guarda o cancela las correcciones antes de aplicar el ajuste.');
      const motivo=el('motivo').value.trim(),referencia=el('soporte').value.trim(),clasificacion=el('clasificacion').value;
      const soporte=[soporteArchivo(detalle.corte),referencia].filter(Boolean).join(' · Referencia adicional: ');
      if(motivo.length<5)throw new Error('Explica el motivo de la revisión.');
      if(accion==='aplicar'&&!clasificacion)throw new Error('Selecciona la clasificación general antes de aplicar.');
      if(accion!=='rechazar'&&soporte.length<5)throw new Error('Este corte no tiene un Excel registrado con identificador. Completa la referencia del soporte antes de aplicar o cerrar.');
      capturarRevision();
      const costos=Array.from(costosConteo.values(),c=>({codigo:c.codigo,imei:c.imei,costo_tienda:Number(c.valor)}));
      const decisiones=detalle.lineas.filter(l=>l.diferencia!==null&&l.diferencia!==0).map(l=>({codigo:l.codigo,imei:l.imei,
        clasificacion:decisionesConteo.get(`${l.codigo}\u0000${l.imei}`)?.clasificacion||''}));
      if(accion==='aplicar'&&decisiones.some(d=>!d.clasificacion))throw new Error('Clasifica cada diferencia. Los imperfectos no son faltantes.');
      const noConformes=decisiones.filter(d=>d.clasificacion==='no_conforme');
      const valorizadas=detalle.lineas.map(l=>{
        const confirmado=costos.find(c=>c.codigo===l.codigo&&c.imei===l.imei);
        return confirmado&&confirmado.costo_tienda>0?{...l,costo_tienda:confirmado.costo_tienda}:l;
      });
      const valoracion=resumirValores(valorizadas);
      if(accion==='aplicar'&&valorizadas.some(l=>l.diferencia!==0&&!(Number(l.costo_tienda)>0)))
        throw new Error('Confirma el costo de todas las diferencias antes de autorizar.');
      const impacto=valoracion.impactoNeto;
      if(!global.confirm(accion==='aplicar'?`¿Aplicar las diferencias y cerrar el inventario de ${detalle.corte.tienda_nombre}? Impacto neto estimado al costo: ${impacto<0?'-':''}${money(Math.abs(impacto))}. ${noConformes.length} referencia(s) no conforme(s) quedarán fuera del inventario vendible, con gasto de tienda no monetario y destino pendiente. Las fotos faltantes quedan como tarea de la administradora y no bloquean el ajuste ni el cierre. No se puede descontar dos veces.`:accion==='cerrar'?`¿Cerrar el inventario de ${detalle.corte.tienda_nombre} sin diferencias? Se guardará el documento de cierre, sin ajustar existencias.`:'¿Descartar este corte sin modificar existencias?'))return false;
      const datos={id:detalle.corte.id,base_conteo:'corte_fijo',conteo_version:detalle.corte.conteo_version||0,motivo,soporte,clasificacion,costos,decisiones};
      detalle=accion==='rechazar'?await rpc(accion,datos):await rpcDocumento(accion,datos);
      document.dispatchEvent(new CustomEvent('kora-notifications-refresh'));
      await renderDetalle();await refrescarCortesPendientes();if(accion==='aplicar'){await cargarNoConformes();await refrescar();}
    }
    function capturarRevision() {
      el('lineas')?.querySelectorAll('[data-decision-codigo]').forEach(i=>decisionesConteo.set(`${i.dataset.decisionCodigo}\u0000${i.dataset.decisionImei}`,
        {codigo:i.dataset.decisionCodigo,imei:i.dataset.decisionImei,clasificacion:i.value}));
      el('lineas')?.querySelectorAll('[data-costo-codigo]').forEach(i=>costosConteo.set(`${i.dataset.costoCodigo}\u0000${i.dataset.costoImei}`,
        {codigo:i.dataset.costoCodigo,imei:i.dataset.costoImei,valor:i.value}));
    }
    async function informe() {
      const cortes=cortesConsultados, version=versionHistorial, rows=[], pendientes=[];
      if(!cortes)throw new Error('Consulta primero el historial del período.');
      for(const c of cortes) {
        const data=await rpc('ver',{id:c.id});
        if(version!==versionHistorial)return;
        pendientes.push(...pendientesFuente(c));
        for(const l of data.lineas.length?data.lineas:[{}])rows.push({
          Tienda:c.tienda_nombre,Corte:fechaCorte(c),Estado:estadoCorte(c),
          'Método del conteo':c.base_conteo==='corte_fijo'?'Referido al corte':'Método anterior','Fecha base del conteo':c.contado_at?(c.revision_fuente?fechaCorte(c):local(c.contado_at)):'',Creó:c.creado_nombre,Contó:c.contado_nombre||'',Autorizó:c.autorizado_nombre||'',
          'Fecha de subida':c.recibido_at?local(c.recibido_at):'','Fecha autorización':c.autorizado_at?local(c.autorizado_at):'',Referencia:l.nombre||'',Código:l.codigo||'',IMEI:l.imei||'',
          'Cantidad corte':l.cantidad_corte,'Base usada para comparar':l.esperado_conteo,'Cantidad entregada (según método)':l.cantidad_fisica,
          Diferencia:l.diferencia,'Antes del ajuste':l.anterior,'Después del ajuste':l.posterior,'Costo tienda':l.costo_tienda,'Valor ajuste':l.valor_ajuste,
          Clasificación:c.clasificacion||'',Motivo:c.motivo||'',Soporte:c.soporte||'',Observación:l.nota||'',Archivo:c.archivo_nombre||'',SHA256:c.archivo_sha256||'','ID corte':c.id
        });
      }
      if(!rows.length)throw new Error('No hay cortes para este rango.');
      const libro=XLSX.utils.book_new();hoja(libro,rows,'Conteos y ajustes');if(pendientes.length)hoja(libro,pendientes,'Por aclarar');guardarLibro(libro,`informe-inventarios-${el('desde').value}-${el('hasta').value}.xlsx`);
    }
    async function saldoB2BAlCorte(tiendaCodigo,corteAt) {
        let saldo=0,desde=0,filas;
        do {
          const {data,error}=await sb.from('cuenta_corriente')
            .select('id,tipo,monto,created_at').eq('tienda_codigo',tiendaCodigo)
            .lt('created_at',corteAt).order('id').range(desde,desde+999);
          if(error)throw new Error(`No se pudo calcular la deuda B2B al corte de ${tiendaCodigo}: ${error.message}`);
          if(!Array.isArray(data))throw new Error(`No se recibió la cuenta corriente de ${tiendaCodigo}.`);
          filas=data;
          for(const movimiento of filas) {
            const monto=Number(movimiento.monto);
            if(!['cargo','abono'].includes(movimiento.tipo)||movimiento.monto==null||movimiento.monto===''||!Number.isFinite(monto)||monto<0)
              throw new Error(`La cuenta corriente de ${tiendaCodigo} tiene un movimiento inválido (${movimiento.id}).`);
            saldo+=(movimiento.tipo==='cargo'?monto:-monto);
          }
          desde+=filas.length;
        } while(filas.length===1000);
        return Math.round(saldo*100)/100;
    }
    async function informeUltimos(hasta) {
      if(!config.central)throw new Error('Solo Gestión o Gerencia pueden descargar el último corte de todas las tiendas.');
      if(!hasta)throw new Error('Selecciona la fecha de corte.');
      const cortes=await obtenerHistorial({desde:'2000-01-01',hasta,tienda:'',responsable:''});
      const ultimos=new Map();
      for(const c of cortes) {
        if(!config.tiendas.some(t=>t.codigo===c.tienda_codigo))continue;
        const anterior=ultimos.get(c.tienda_codigo);
        if(!anterior || new Date(c.corte_at)>new Date(anterior.corte_at) ||
          (c.corte_at===anterior.corte_at&&c.id>anterior.id))ultimos.set(c.tienda_codigo,c);
      }
      const resumen=[],resultadoCortes=[],control=[],detalleFilas=[],diferencias=[],pendientes=[];
      for(const tienda of config.tiendas) {
        const c=ultimos.get(tienda.codigo);
        if(!c) {
          resumen.push({Tienda:tienda.nombre,'Código tienda':tienda.codigo,'Estado del corte':'Sin corte'});
          continue;
        }
        const data=await rpc('ver',{id:c.id});
        const lineas=data.lineas||[],contado=!!c.contado_at,valores=resumirValores(lineas);
        const diferenciasCorte=lineas.filter(l=>l.diferencia!=null&&Number(l.diferencia)!==0);
        const valorCompleto=contado&&valores.sinCosto===0;
        let pasivoSaldo=null;
        try { pasivoSaldo=await saldoB2BAlCorte(tienda.codigo,c.corte_at); }
        catch(errorSaldo) { pendientes.push({Tienda:tienda.nombre,'ID corte':c.id,Motivo:errorSaldo.message}); }
        const {data:liquidacion,error:liquidacionError}=await sb.rpc('cierre_utilidad_retail',{p_accion:'vista',p_corte_id:c.id});
        const camposResultado=['ventas_totales','costo_vendido','gastos_totales','perdidas_ajustes',
          'ganancias_ajustes','ajuste_conciliacion','utilidad_neta'];
        const cifrasCompletas=liquidacion&&camposResultado.every(campo=>
          liquidacion[campo]!=null&&Number.isFinite(Number(liquidacion[campo])));
        const utilidadDisponible=!liquidacionError&&liquidacion&&c.base_conteo!=='observacion_fisica'&&
          !c.revision_fuente?.solo_comparativo&&c.estado!=='rechazado'&&valorCompleto&&cifrasCompletas;
        const utilidad=utilidadDisponible?Number(liquidacion.utilidad_neta):null;
        const resultado=utilidad===null?'':utilidad<0?'Pérdida':utilidad>0?'Utilidad':'Equilibrio';
        const estadoLiquidacion=liquidacionError||!liquidacion?`No disponible: ${liquidacionError?.message||'sin respuesta del cálculo'}`:
          !contado?'Falta subir el conteo':!valorCompleto?'Faltan costos de inventario':
          !cifrasCompletas?'Faltan datos del resultado económico':
          liquidacion.cerrado?'Cerrada':liquidacion.listo?'Calculada, pendiente de cierre':
          `Pendiente: ${(liquidacion.bloqueos||[]).join(' ')}`;
        const estadoCorto=utilidadDisponible?(liquidacion.cerrado?'Confirmada':
          c.estado==='pendiente'?`Provisional · pendiente de autorizar ${diferenciasCorte.length} diferencias`:
          liquidacion.listo?'Calculada, pendiente de cierre':estadoLiquidacion):
          liquidacionError||!liquidacion?'No disponible':'Pendiente de validación';
        resumen.push({Tienda:tienda.nombre,'Código tienda':tienda.codigo,'Fecha del corte':fechaCorte(c),
          'Estado del corte':estadoCorte(c),'Inventario físico al costo':valorCompleto?valores.valorReportado:'',
          'Deuda con B2B al corte':pasivoSaldo===null?'':Math.max(pasivoSaldo,0),'Saldo a favor en B2B al corte':pasivoSaldo===null?'':Math.max(-pasivoSaldo,0),
          'Estado saldo B2B':pasivoSaldo===null?'No disponible':'Calculado al corte',
          'Ajuste físico neto al costo':valorCompleto?valores.impactoNeto:'',
          'Utilidad o pérdida del corte':utilidad===null?'':utilidad,
          Resultado:resultado,'Estado de utilidad':estadoCorto,'Observaciones de utilidad':estadoLiquidacion});
        const cuadre=utilidadDisponible?Math.abs(Number(liquidacion.ventas_totales)-Number(liquidacion.costo_vendido)
          -Number(liquidacion.gastos_totales)-Number(liquidacion.perdidas_ajustes)+Number(liquidacion.ganancias_ajustes)
          +Number(liquidacion.ajuste_conciliacion)-utilidad)<0.01:null;
        resultadoCortes.push({Tienda:tienda.nombre,'Código tienda':tienda.codigo,
          'Inicio del tramo':liquidacion?.inicio_at?local(liquidacion.inicio_at):'',
          'Fin del tramo':fechaCorte(c),
          'Ventas del tramo':utilidadDisponible?Number(liquidacion.ventas_totales):'',
          'Costo vendido':utilidadDisponible?Number(liquidacion.costo_vendido):'',
          'Gastos aprobados':utilidadDisponible?Number(liquidacion.gastos_totales):'',
          'Pérdidas de inventario':utilidadDisponible?Number(liquidacion.perdidas_ajustes):'',
          'Sobrantes de inventario':utilidadDisponible?Number(liquidacion.ganancias_ajustes):'',
          'Ajuste financiero':utilidadDisponible?Number(liquidacion.ajuste_conciliacion):'',
          'Utilidad o pérdida del corte':utilidad===null?'':utilidad,
          Resultado:resultado,'Cuadre de utilidad':cuadre===null?'No disponible':cuadre?'Cuadra':'Revisar',
          'Estado de utilidad':estadoLiquidacion,'ID corte':c.id});
        control.push({Tienda:tienda.nombre,'Código tienda':tienda.codigo,Estado:estadoCorte(c),
          'Fecha del corte':fechaCorte(c),'Fecha de carga':c.recibido_at?local(c.recibido_at):'',
          'Referencias/IMEI':lineas.length,'Referencias con diferencia':contado?diferenciasCorte.length:'',
          'Unidades faltantes':contado?valores.unidadesFaltantes:'','Valor faltantes':valorCompleto?valores.faltantes:'',
          'Unidades sobrantes':contado?valores.unidadesSobrantes:'','Valor sobrantes':valorCompleto?valores.sobrantes:'',
          'Impacto neto al costo':valorCompleto?valores.impactoNeto:'',
          'Inventario sistema al corte':valorCompleto?valores.valorSistema:'',
          'Inventario reportado al corte':valorCompleto?valores.valorReportado:'',
          'Referencias sin costo':contado?valores.sinCosto:'',
          'Creó':c.creado_nombre||'','Contó':c.contado_nombre||'','Autorizó':c.autorizado_nombre||'',
          'Fecha de autorización':c.autorizado_at?local(c.autorizado_at):'',
          'Clasificación general':c.clasificacion||'',Motivo:c.motivo||'',Soporte:c.soporte||'',
          Archivo:c.archivo_nombre||'','ID corte':c.id});
        pendientes.push(...pendientesFuente(c));
        for(const l of lineas) {
          const fila={Tienda:tienda.nombre,'Código tienda':tienda.codigo,'Fecha del corte':fechaCorte(c),
            Estado:estadoCorte(c),Referencia:l.nombre,Código:l.codigo,IMEI:l.imei||'',
            'Sistema al corte':l.cantidad_corte,'Reportado al corte':l.cantidad_fisica??'',
            Diferencia:l.diferencia??'','Actual al consultar':l.actual??'',
            'Posterior al ajuste':l.posterior??'','Costo tienda':l.costo_tienda??'',
            'Valor diferencia':l.diferencia==null||!(Number(l.costo_tienda)>0)?'':
              l.valor_ajuste??Number(l.diferencia)*Number(l.costo_tienda),
            Observación:l.nota||'','ID corte':c.id};
          detalleFilas.push(fila);
          if(l.diferencia!=null&&Number(l.diferencia)!==0)diferencias.push(fila);
        }
      }
      const moneda=/^(inventario .*costo|deuda con|saldo a favor|ajuste.*(?:costo|financiero)|utilidad o pérdida|ventas del|costo vendido|gastos aprobados|pérdidas de|sobrantes de|valor (?:faltantes|sobrantes|diferencia)|impacto neto|inventario (?:sistema|reportado)|costo tienda)/i;
      const cantidad=/^(referencias|unidades|sistema al corte|reportado al corte|diferencia$|actual al consultar|posterior al ajuste)/i;
      const tabla=(heading,filas,totalRows=[])=>{
        const headers=[...new Set(filas.flatMap(fila=>Object.keys(fila)))];
        return {heading,headers,totalRows:totalRows.map(fila=>headers.map(campo=>fila[campo]??'')),
          columnTypes:headers.map(campo=>moneda.test(campo)?'currency':cantidad.test(campo)?'number':'text'),
          rows:filas.map(fila=>headers.map(campo=>fila[campo]??'')),
          rowTones:filas.map(fila=>headers.map(campo=>
            (campo==='Utilidad o pérdida del corte'||campo==='Resultado')&&fila['Utilidad o pérdida del corte']<0
              ?'negative':campo==='Cuadre de utilidad'&&fila[campo]==='Revisar'?'negative':null))};
      };
      const campoUtilidad='Utilidad o pérdida del corte';
      const confirmadas=resumen.filter(fila=>fila['Estado de utilidad']==='Confirmada');
      const totales=confirmadas.length?[{Tienda:`Total confirmado (${confirmadas.length}/${resumen.length})`,
        [campoUtilidad]:confirmadas.reduce((suma,fila)=>suma+Number(fila[campoUtilidad]),0)}]:[];
      const tablas=[tabla('Resumen tiendas',resumen,totales)];
      for(const [nombre,filas] of [['Resultado del corte',resultadoCortes],['Control de cortes',control],
        ['Diferencias',diferencias],['Detalle inventario',detalleFilas],['Por aclarar',pendientes]]){
        if(filas.length)tablas.push(tabla(nombre,filas));
      }
      const informe={title:'Último corte de inventario por tienda',mode:'detailed',
        orientation:'landscape',logoCompleto:true,scope:{label:'Todas las tiendas Retail',code:''},
        filters:[['Hasta',hasta],['Cortes incluidos','Último corte físico de cada tienda'],['Moneda','COP sin centavos']],
        tables:tablas,notes:['Las fechas de los cortes pueden variar por tienda. El total confirmado excluye resultados pendientes de cierre.']};
      return {resumen,informe};
    }
    function mostrarUltimos(resumen,informe) {
        const confirmadas=resumen.filter(r=>r['Estado de utilidad']==='Confirmada');
        const total=confirmadas.reduce((suma,r)=>suma+Number(r['Utilidad o pérdida del corte']),0);
        const panel=el('ultimos-resultado');
        panel.innerHTML=`
          <p>Se toma el último corte físico de cada tienda. Las fechas pueden variar entre tiendas.</p>
          <p>${confirmadas.length ? `<strong>Utilidad neta confirmada: ${money(total)}</strong> · ${confirmadas.length} de ${resumen.length} tiendas` : 'Todavía no hay utilidades confirmadas para sumar.'}</p>
          <ul class="kora-last-cuts">${resumen.map(r=>`<li>
            <strong class="kora-last-cuts__store">${esc(r.Tienda)}</strong>
            <span class="kora-last-cuts__status">${esc(r['Estado de utilidad']||r['Estado del corte'])}</span>
            <dl><div><dt>Corte físico</dt><dd>${esc(r['Fecha del corte']||'Sin corte')}</dd></div>
            <div><dt>Utilidad / pérdida</dt><dd class="kora-last-cuts__amount" data-resultado="${esc(r.Resultado||'Pendiente')}">${typeof r['Utilidad o pérdida del corte']==='number'?money(r['Utilidad o pérdida del corte']):'Por confirmar'}</dd></div></dl>
            </li>`).join('')}</ul>
          <button id="conteos-utilidad-general-excel" type="button" class="btn-export">Descargar Excel del último corte</button>`;
        el('utilidad-general-excel').onclick=()=>run(async()=>{
          const id=await exportarReporte(informe,{format:'xlsx',sb,profile:perfil||global.creditekSidebar?.perfil});
          return 'Excel descargado. Código: '+id;
        });
    }
    async function informeMensual() {
      if(!config.central)throw new Error('Solo Gestión o Gerencia pueden descargar el informe mensual de todas las tiendas.');
      const mes=el('mes').value, resumido=el('mes-resumido').checked;
      seleccionarCortesCerrados([],mes);
      if(!config.tiendas.length)throw new Error('No hay tiendas activas disponibles para el informe.');
      const [anio,numeroMes]=mes.split('-').map(Number);
      const hasta=`${mes}-${new Date(Date.UTC(anio,numeroMes,0)).getUTCDate()}`;
      const cortes=await obtenerHistorial({desde:`${mes}-01`,hasta,tienda:'',responsable:''});
      const ultimos=seleccionarCortesCerrados(cortes,mes),filas=[],detalleFilas=[],fuentes=[],avisos=[];
      const campos=['Ventas','Costo vendido','Gastos','Faltantes y bajas','Sobrantes','Ajustes financieros','Utilidad neta','Inventario al corte','Deuda B2B al corte','A favor B2B al corte'];
      // Fecha de pared de Colombia: Excel conserva fecha y hora, sin convertirlas al huso del equipo.
      const fechaExcel=valor=>new Date(`${local(valor).replace(' ','T')}Z`);
      for(const tienda of config.tiendas) {
        const c=ultimos.get(tienda.codigo);
        const fila={Tienda:tienda.nombre,Desde:'',Hasta:'',...Object.fromEntries(campos.map(k=>[k,''])),Estado:'Sin inventario cerrado en el mes','Estado saldo B2B':'Sin inventario cerrado en el mes'};
        if(!c){filas.push(fila);avisos.push(`${tienda.nombre}: falta un inventario cerrado en ${mes}.`);continue;}
        fila.Hasta=fechaExcel(c.corte_at);
        const data=await rpc('ver',{id:c.id}),lineas=data.lineas||[],valores=resumirValores(lineas);
        if(valores.sinCosto===0)fila['Inventario al corte']=valores.valorReportado;
        const {data:u,error}=await sb.rpc('cierre_utilidad_retail',{p_accion:'vista',p_corte_id:c.id});
        const claves=['ventas_totales','costo_vendido','gastos_totales','perdidas_ajustes','ganancias_ajustes','ajuste_conciliacion','utilidad_neta'];
        const completo=!error&&u&&valores.sinCosto===0&&claves.every(k=>u[k]!=null&&u[k]!==''&&Number.isFinite(Number(u[k])));
        if(u?.corte_id&&u.corte_id!==c.id)throw new Error(`El resultado económico no corresponde al inventario de ${tienda.nombre}.`);
        if(u?.inicio_at)fila.Desde=fechaExcel(u.inicio_at);
        if(completo) {
          for(let i=0;i<claves.length;i++)fila[campos[i]]=Number(u[claves[i]]);
          const neta=fila.Ventas-fila['Costo vendido']-fila.Gastos-fila['Faltantes y bajas']+fila.Sobrantes+fila['Ajustes financieros'];
          if(Math.abs(neta-fila['Utilidad neta'])>0.01)throw new Error(`La utilidad de ${tienda.nombre} no cuadra con ventas, costos, gastos y ajustes.`);
          fila.Estado=u.cerrado?'Confirmada':u.listo?'Calculada':'Por validar';
          if(!u.cerrado&&!u.listo)avisos.push(`${tienda.nombre}: ${(u.bloqueos||[]).join(' ')||'resultado pendiente de validar.'}`);
        } else {
          fila.Estado='Resultado no disponible';
          avisos.push(`${tienda.nombre}: ${error?.message||'faltan cifras o costos verificables.'}`);
        }
        try {
          const saldo=await saldoB2BAlCorte(tienda.codigo,c.corte_at);
          fila['Deuda B2B al corte']=Math.max(saldo,0);
          fila['A favor B2B al corte']=Math.max(-saldo,0);
          fila['Estado saldo B2B']='Calculado al corte';
        } catch(errorSaldo) {
          fila['Estado saldo B2B']='No disponible';
          avisos.push(`${tienda.nombre}: ${errorSaldo.message}`);
        }
        filas.push(fila);
        fuentes.push({Tienda:tienda.nombre,Desde:fila.Desde,Hasta:fila.Hasta,'ID corte':c.id});
        if(!resumido)for(const l of lineas)detalleFilas.push({Tienda:tienda.nombre,Corte:fechaExcel(c.corte_at),
          Referencia:l.nombre,Código:l.codigo,IMEI:l.imei||'','Sistema al corte':l.cantidad_corte,
          'Conteo al corte':l.cantidad_fisica??'',Diferencia:l.diferencia??'','Costo tienda':l.costo_tienda??'',
          'Valor inventario':l.cantidad_fisica!=null&&Number(l.costo_tienda)>0?Number(l.cantidad_fisica)*Number(l.costo_tienda):'',
          'Valor diferencia':l.diferencia!=null&&Number(l.costo_tienda)>0?Number(l.valor_ajuste??l.diferencia*l.costo_tienda):''});
      }
      const resumen=agregarTotalTiendas(filas,campos);
      const tabla=(heading,rows,headers,total=true)=>({heading,headers,
        rows:(total?rows.slice(0,-1):rows).map(f=>headers.map(k=>f[k]??'')),
        totalRows:total?[headers.map(k=>rows.at(-1)[k]??'')]:[],
        columnTypes:headers.map(k=>['Desde','Hasta','Corte'].includes(k)?'datetime':campos.includes(k)||/Costo tienda|Valor inventario|Valor diferencia/.test(k)?'currency':/Sistema al corte|Conteo al corte|Diferencia/.test(k)?'number':'text')});
      const tables=[tabla('Resumen tiendas',resumen,Object.keys(resumen[0]))];
      const pdfTables=[tabla('Ventas, gastos y utilidad',resumen,['Tienda','Ventas','Gastos','Utilidad neta']),
        tabla('Inventario y diferencias',resumen,['Tienda','Inventario al corte','Faltantes y bajas','Sobrantes']),
        tabla('Costos y resultado',resumen,['Tienda','Costo vendido','Ajustes financieros','Estado']),
        tabla('Saldo con Creditek B2B al corte',resumen,['Tienda','Deuda B2B al corte','A favor B2B al corte','Estado saldo B2B'])];
      if(detalleFilas.length){
        const detalleReporte=agregarTotalTiendas(detalleFilas,['Valor inventario','Valor diferencia']);
        const monedaInforme=valor=>valor===''||valor==null?'Por confirmar':new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:0,maximumFractionDigits:0}).format(valor);
        tables.push(tabla('Detalle inventario',detalleReporte,Object.keys(detalleFilas[0])));
        // Cinco columnas legibles en PDF vertical, conservando todos los campos del Excel.
        pdfTables.push({heading:'Detalle inventario',headers:['Tienda y corte','Referencia e identificación','Cantidades','Costo e inventario','Valor diferencia'],
          rows:detalleFilas.map(f=>[`${f.Tienda} · ${f.Corte.toISOString().slice(0,16).replace('T',' ')}`,
            `${f.Referencia} · Código: ${f.Código}${f.IMEI?` · IMEI: ${f.IMEI}`:''}`,
            `Sistema: ${f['Sistema al corte']} · Conteo: ${f['Conteo al corte']} · Diferencia: ${f.Diferencia}`,
            `Costo: ${monedaInforme(f['Costo tienda'])} · Inventario: ${monedaInforme(f['Valor inventario'])}`,f['Valor diferencia']]),
          totalRows:[[detalleReporte.at(-1).Tienda,'','',monedaInforme(detalleReporte.at(-1)['Valor inventario']),detalleReporte.at(-1)['Valor diferencia']]],
          columnTypes:['text','text','text','text','currency']});
      }
      const trazabilidad=tabla('Períodos y cortes',fuentes,['Tienda','Desde','Hasta','ID corte'],false);
      tables.push(trazabilidad);pdfTables.push(trazabilidad);
      const informe={title:`Inventarios ${mes}`,mode:resumido?'summary':'detailed',
        scope:{label:'Todas las tiendas Retail',code:''},filters:[['Mes de inventarios',mes],['Cortes incluidos','Último inventario cerrado de cada tienda']],
        tables,pdfTables,notes:[]};
      return {informe,avisos,filas};
    }
    function limpiarMensual(){
      versionMensual++;mensualConsultado=null;habilitar('informe-mes',false);
      el('resultado-mes').replaceChildren();cerrarFormatos();
    }
    function abrirUltimos(){
      versionUltimos++;const panel=el('utilidad-general');panel.hidden=false;el('modal').classList.add('show');
      panel.innerHTML='<h3>Utilidad del último corte · Todas las tiendas</h3><label>Hasta <input type="date" id="conteos-ultimos-hasta"></label> <button id="conteos-consultar-ultimos" class="secondary" type="button">Consultar</button><div id="conteos-ultimos-resultado"></div>';
      el('ultimos-hasta').value=local(new Date()).slice(0,10);
      el('ultimos-hasta').oninput=el('ultimos-hasta').onchange=()=>{versionUltimos++;el('ultimos-resultado').replaceChildren();};
      el('consultar-ultimos').onclick=()=>run(async()=>{
        el('ultimos-resultado').replaceChildren();const version=++versionUltimos, hasta=el('ultimos-hasta').value;await ready;
        const {resumen,informe}=await informeUltimos(hasta);
        if(version!==versionUltimos)return;
        mostrarUltimos(resumen,informe);
      });
      panel.focus();
    }
    el('cerrar').onclick=()=>{if(!busy&&(!editando||global.confirm('Hay una edición sin guardar. ¿Cerrar y descartarla?'))){editando=false;el('modal').classList.remove('show');}};
    el('crear').onclick=()=>run(()=>crear(false));el('ciego').onclick=()=>run(()=>crear(true));
    el('buscar').onclick=()=>run(historial);el('informe').onclick=()=>run(informe);
    el('ultimos').onclick=abrirUltimos;
    el('nc-anio').value=local(new Date()).slice(0,4);
    el('nc-anio').oninput=el('nc-anio').onchange=limpiarGastoAnual;
    el('nc-consultar').onclick=()=>run(consultarGastoAnual);
    for(const id of ['desde','hasta','responsable'])el(id).oninput=el(id).onchange=limpiarHistorial;
    for(const id of ['mes','mes-resumido'])el(id).oninput=el(id).onchange=limpiarMensual;
    el('consultar-mes').onclick=()=>run(async()=>{
      limpiarMensual();
      const version=versionMensual, consulta=await informeMensual();
      if(version!==versionMensual)return;
      mensualConsultado=consulta;
      const {informe,avisos,filas}=mensualConsultado;
      el('resultado-mes').textContent=informe.title+' · '+filas.length+' tiendas. '+avisos.join(' ');
      habilitar('informe-mes',true);
    });
    const cerrarFormatos=()=>{el('formatos').hidden=true;el('informe-mes').setAttribute('aria-expanded','false');};
    el('informe-mes').onclick=()=>{el('formatos').hidden=!el('formatos').hidden;el('informe-mes').setAttribute('aria-expanded',String(!el('formatos').hidden));};
    document.addEventListener('click',event=>{if(!event.target.closest?.('.conteos-descarga'))cerrarFormatos();});
    el('modal').addEventListener('keydown',event=>{if(event.key==='Escape'&&!el('formatos').hidden){cerrarFormatos();el('informe-mes').focus();event.stopPropagation();}});
    for(const [id,formato] of [['mes-excel','xlsx'],['mes-pdf','pdf']])el(id).onclick=()=>{
      if(busy||!mensualConsultado)return;
      cerrarFormatos();
      // Abrir antes del primer await: conserva el gesto de usuario y evita el bloqueo de ventanas.
      const popup=formato==='pdf'?global.open('','_blank'):null;
      if(popup)popup.opener=null;
      return run(async()=>{try{if(formato==='pdf'&&!popup)throw new Error('Permite ventanas emergentes para generar el PDF.');const id=await exportarReporte(mensualConsultado.informe,{format:formato,popup,sb,profile:perfil||global.creditekSidebar?.perfil});return 'Informe preparado. Código: '+id;}catch(error){popup?.close();throw error;}});
    };
    el('no-conforme-form').onsubmit=event=>{event.preventDefault();run(solicitarNoConforme,'nc-mensaje');};
    el('evidencia-form').onsubmit=event=>{event.preventDefault();run(completarEvidencia,'evidencia-mensaje');};
    el('tienda').onchange=()=>{detalle=null;el('detalle').innerHTML='';el('evidencia-form').reset();el('evidencia-form').hidden=true;run(async()=>{await refrescarCortesPendientes();await cargarNoConformes();});};
    ready=rpc('config').then(data=>{config=data;el('tienda').innerHTML=(config.central?'<option value="">Todas las tiendas (solo informe)</option>':'')+config.tiendas.map(t=>`<option value="${esc(t.codigo)}">${esc(t.nombre)}</option>`).join('');el('ultimos').style.display=config.central?'':'none';el('mensual-panel').hidden=!config.central;
      for(const id of ['crear','ciego']){el(id).hidden=!config.autoriza;el(id).setAttribute('aria-describedby','conteos-permiso-apertura');}
    });
    // Mantener rechazo observable, sin promesas rechazadas huérfanas.
    ready.catch(e=>{el('mensaje').textContent=e.message;});
    return {
      abrirUtilidadUltima:abrirUltimos,
      async abrir(){limpiarMensual();el('utilidad-general').hidden=true;el('modal').classList.add('show');await run(async()=>{await ready;const tienda=tiendaActual();if(tienda&&config.tiendas.some(t=>t.codigo===tienda))el('tienda').value=tienda;await refrescarCortesPendientes();await cargarNoConformes();});} };
  }
  global.KoraConteosUI=Object.freeze({init,resumirValores,seleccionarCortesCerrados,agregarTotalTiendas});
})(window);
