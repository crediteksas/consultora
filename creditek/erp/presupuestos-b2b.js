(function (global) {
  'use strict';
  const money = n => new Intl.NumberFormat('es-CO', {style:'currency',currency:'COP',maximumFractionDigits:0}).format(n);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function mesActual(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {timeZone:'America/Bogota',year:'numeric',month:'2-digit'}).formatToParts(now);
    return `${parts.find(p=>p.type==='year').value}-${parts.find(p=>p.type==='month').value}`;
  }
  function compararVentas(filas) {
    const resumen={celulares:0,accesorios:0,otros:0,valorCelulares:0,valorAccesorios:0,valorOtros:0}, vistos=new Set();
    const accesorios=new Set(['ACC_CELULAR','PARLANTES','PROTECTOR','VARIEDADES','VIDRIOS']);
    for(const fila of filas) {
      if(!fila.margen_id || vistos.has(fila.margen_id)) throw Error('La consulta contiene registros duplicados o sin identificación.');
      vistos.add(fila.margen_id);
      const cantidad=Number(fila.cantidad);
      if(!Number.isSafeInteger(cantidad)||cantidad<0) throw Error('Hay cantidades de remisión inválidas.');
      if(fila.facturado==null || String(fila.facturado).trim()==='' || !Number.isFinite(Number(fila.facturado))) throw Error('Hay valores de remisión inválidos.');
      const valor=Number(fila.facturado);
      const nombre=String(fila.producto_nombre||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
      const categoria=String(fila.categoria||'').toUpperCase();
      const tableta=/\b(TABLET|TABLE|TAB|IPAD)\b/.test(nombre);
      const accesorio=/\b(CARG|CARGADOR|PENCIL|STYLUS|AUDIFONO|CABLE|VIDRIO|PROTECTOR|FUNDA|ESTUCHE)\b/.test(nombre);
      if(accesorio) {resumen.accesorios+=cantidad;resumen.valorAccesorios+=valor;}
      else if(tableta) {resumen.celulares+=cantidad;resumen.valorCelulares+=valor;}
      else if(accesorios.has(categoria)) {resumen.accesorios+=cantidad;resumen.valorAccesorios+=valor;}
      else if(categoria==='CELULAR' && nombre) {resumen.celulares+=cantidad;resumen.valorCelulares+=valor;}
      else {resumen.otros+=cantidad;resumen.valorOtros+=valor;}
    }
    return resumen;
  }
  async function cargarVentas(sb,mes) {
    const [ano,m]=mes.split('-').map(Number);
    const ultimo=new Date(Date.UTC(ano,m,0)).getUTCDate();
    const filas=[];
    for(let desde=0;;desde+=500) {
      const {data,error}=await sb.rpc('consultar_utilidad_creditek_rango',{p_desde:`${mes}-01`,p_hasta:`${mes}-${ultimo}`}).order('margen_id').range(desde,desde+499);
      if(error)throw error;
      if(!Array.isArray(data))throw Error('La consulta de remisiones está incompleta.');
      filas.push(...data);if(data.length<500)break;
    }
    return compararVentas(filas);
  }
  function validar({mes,celulares,accesorios,ventasCelulares,ventasAccesorios,notas,revision}) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw Error('Selecciona un mes válido.');
    function entero(value, nombre, min, max) {
      if (String(value ?? '').trim()==='' || !Number.isSafeInteger(Number(value)) || Number(value)<min || Number(value)>max)
        throw Error(`${nombre}: escribe un número entero válido.`);
      return Number(value);
    }
    if (String(notas ?? '').length>1000) throw Error('La nota no debe superar 1.000 caracteres.');
    const pesosCelulares=entero(ventasCelulares,'Meta en pesos de celulares y tabletas',0,999999999999999);
    const pesosAccesorios=entero(ventasAccesorios,'Meta en pesos de accesorios',0,999999999999999);
    const total=pesosCelulares+pesosAccesorios;
    if(!Number.isSafeInteger(total)||total>999999999999999)throw Error('La suma de las metas en pesos supera el máximo permitido.');
    return {p_mes:`${mes}-01`,p_meta_ventas:total,
      p_meta_celulares:entero(celulares,'Meta en unidades de celulares y tabletas',0,2147483647),
      p_meta_accesorios:entero(accesorios,'Meta en unidades de accesorios',0,2147483647),
      p_meta_ventas_celulares:pesosCelulares,
      p_meta_ventas_accesorios:pesosAccesorios,
      p_notas:String(notas ?? '').trim(),p_revision:entero(revision,'Revisión',0,2147483646)};
  }
  async function montar(container, {sb,perfil}) {
    if (!perfil?.activo || !['gerencia','auditoria'].includes(perfil.rol)) {
      container.textContent='No tienes permiso para consultar presupuestos B2B.';return;
    }
    const editable=perfil.rol==='gerencia';
    container.className='presupuesto-b2b';
    container.innerHTML=`<div class="page-top"><h1>Presupuesto de B2B</h1></div>
      <div class="card"><h2>Programación mensual</h2><p class="sub">Metas propias de B2B. No se suman ni reemplazan los presupuestos de Retail o Aliados. Programar una meta no registra ingresos, gastos ni movimientos de dinero.</p>
      <div class="form-inline"><label class="campo">Mes a programar<input id="b2bMes" type="month" required></label>
      <button type="button" id="b2bActualizar" class="btn-secundario">Actualizar</button></div>
      <p id="b2bEstado" role="status" aria-live="polite">Consultando…</p><div id="b2bResumen" class="resultado"></div><section><h2>Avance de ventas</h2><p class="sub">Unidades y valor de las remisiones B2B del mes. Celulares y tabletas comparten una meta; los demás productos se muestran por separado.</p><div id="b2bAvance" role="status">Consultando ventas…</div></section>
      <form id="b2bForm"><fieldset id="b2bCampos" style="border:0;padding:0" disabled>
      <section class="b2b-meta"><h3>Celulares y tabletas</h3><div class="form-inline">
      <label class="campo">Meta en unidades<input id="b2bCelulares" type="number" min="0" max="2147483647" step="1" required></label>
      <label class="campo">Meta en pesos (COP)<input id="b2bVentasCelulares" type="number" min="0" max="999999999999999" step="1" required></label></div></section>
      <section class="b2b-meta"><h3>Accesorios</h3><div class="form-inline">
      <label class="campo">Meta en unidades<input id="b2bAccesorios" type="number" min="0" max="2147483647" step="1" required></label>
      <label class="campo">Meta en pesos (COP)<input id="b2bVentasAccesorios" type="number" min="0" max="999999999999999" step="1" required></label></div></section>
      <p class="b2b-total">Meta total de ventas <strong id="b2bTotal" aria-live="polite">Completa las dos metas en pesos</strong><span id="b2bTotalUnidades" aria-live="polite">Completa las dos metas en unidades</span></p>
      <p class="sub">El total suma las metas en pesos de ambas categorías. Escribe pesos enteros, sin puntos ni comas. Las metas anteriores sin desglose se conservan hasta que programes ambas categorías.</p>
      <label class="campo">Notas de la programación<textarea id="b2bNotas" maxlength="1000"></textarea></label>
      <button class="btn-primary" type="submit" id="b2bGuardar"${editable?'':' hidden'}>Guardar presupuesto B2B</button>
      </fieldset></form>${editable?'':'<p class="sub">Solo Gerencia puede guardar las metas. Auditoría puede consultarlas.</p>'}</div>`;
    const $=id=>container.querySelector(`#${id}`);
    let actual=null,ventasReales=null,disponible=false,busy=false,dirty=false,secuencia=0,mesConsultado='';
    container.dataset.koraReportSource='presupuesto-b2b';
    container.koraReportData=()=>{
      if(!disponible||busy)throw Error('Espera a que termine la consulta del presupuesto B2B.');
      if(!actual)throw Error('No hay presupuesto B2B guardado para este mes.');
      return {filters:[['Negocio','B2B'],['Mes del presupuesto',mesConsultado],['Versión','Presupuesto guardado · revisión '+actual.revision]],tables:[{heading:'Presupuesto mensual B2B',kind:'summary',headers:['Indicador','Meta mensual'],rows:[['Ventas COP',money(actual.meta_ventas)],['Celulares y tabletas · unidades',actual.meta_celulares??'Sin programar'],['Celulares y tabletas · COP',actual.meta_ventas_celulares==null?'Sin programar':money(actual.meta_ventas_celulares)],['Accesorios · unidades',actual.meta_accesorios??'Sin programar'],['Accesorios · COP',actual.meta_ventas_accesorios==null?'Sin programar':money(actual.meta_ventas_accesorios)],['Unidades históricas sin distribuir',actual.meta_unidades??'Sin programar']]}]};
    };
    const estado=(mensaje,error=false)=>{$('b2bEstado').textContent=mensaje;$('b2bEstado').className=error?'error':'';};
    function controles() {
      $('b2bCampos').disabled=!editable||!disponible||busy;
      $('b2bMes').disabled=busy;$('b2bActualizar').disabled=busy;
    }
    function pintar(data) {
      actual=data;dirty=false;
      $('b2bCelulares').value=data?.meta_celulares??'';$('b2bAccesorios').value=data?.meta_accesorios??'';$('b2bNotas').value=data?.notas??'';
      $('b2bVentasCelulares').value=data?.meta_ventas_celulares??'';$('b2bVentasAccesorios').value=data?.meta_ventas_accesorios??'';
      pintarTotal();
      $('b2bResumen').innerHTML=data?`<p>Ventas<strong>${esc(money(data.meta_ventas))}</strong></p>
        <p>Celulares y tabletas<strong>${data.meta_celulares==null?'Sin programar':esc(data.meta_celulares)+' unidades'} · ${data.meta_ventas_celulares==null?'sin meta en pesos':esc(money(data.meta_ventas_celulares))}</strong></p>
        <p>Accesorios<strong>${data.meta_accesorios==null?'Sin programar':esc(data.meta_accesorios)+' unidades'} · ${data.meta_ventas_accesorios==null?'sin meta en pesos':esc(money(data.meta_ventas_accesorios))}</strong></p>${data.meta_unidades==null?'':`<p>Meta anterior sin distribuir<strong>${esc(data.meta_unidades)}</strong></p>`}`:'';
    }
    function pintarTotal() {
      const a=$('b2bVentasCelulares').value,b=$('b2bVentasAccesorios').value;
      const x=Number(a),y=Number(b),n=x+y;
      $('b2bTotal').textContent=a!==''&&b!==''&&Number.isSafeInteger(x)&&x>=0&&Number.isSafeInteger(y)&&y>=0&&Number.isSafeInteger(n)&&n<=999999999999999?money(n):'Completa las dos metas en pesos';
      const u=$('b2bCelulares').value,v=$('b2bAccesorios').value,unidades=Number(u)+Number(v);
      $('b2bTotalUnidades').textContent=u!==''&&v!==''&&Number.isSafeInteger(Number(u))&&Number(u)>=0&&Number(u)<=2147483647&&Number.isSafeInteger(Number(v))&&Number(v)>=0&&Number(v)<=2147483647?`${unidades.toLocaleString('es-CO')} unidades en total`:'Completa las dos metas en unidades';
    }
    function pintarAvance() {
      if(!ventasReales){$('b2bAvance').textContent='No se pudieron consultar las remisiones. Actualiza para intentar de nuevo.';return;}
      const texto=(nombre,cantidad,valor,meta,metaPesos)=>`${nombre}: ${cantidad.toLocaleString('es-CO')} unidades · ${money(valor)} · meta unidades ${meta==null?'sin programar':Number(meta).toLocaleString('es-CO')}${meta>0?` (${(cantidad/meta*100).toLocaleString('es-CO',{maximumFractionDigits:1})}%)`:''} · meta pesos ${metaPesos==null?'sin programar':money(metaPesos)}${metaPesos>0?` (${(valor/metaPesos*100).toLocaleString('es-CO',{maximumFractionDigits:1})}%)`:''}`;
      $('b2bAvance').innerHTML=[texto('Celulares y tabletas',ventasReales.celulares,ventasReales.valorCelulares,actual?.meta_celulares,actual?.meta_ventas_celulares),texto('Accesorios',ventasReales.accesorios,ventasReales.valorAccesorios,actual?.meta_accesorios,actual?.meta_ventas_accesorios),`Otros productos o sin clasificar: ${ventasReales.otros.toLocaleString('es-CO')} unidades · ${money(ventasReales.valorOtros)}`].map(linea=>`<p>${esc(linea)}</p>`).join('');
    }
    async function cargar() {
      const mes=$('b2bMes').value,turno=++secuencia;
      disponible=false;ventasReales=null;$('b2bAvance').textContent='Consultando ventas…';controles();pintar(null);
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)){estado('Selecciona un mes válido.',true);return;}
      estado('Consultando presupuesto B2B…');
      try{
        const {data,error}=await sb.from('b2b_presupuestos').select('mes,meta_ventas,meta_unidades,meta_celulares,meta_accesorios,meta_ventas_celulares,meta_ventas_accesorios,notas,revision,actualizado_at').eq('mes',`${mes}-01`).maybeSingle();
        if(turno!==secuencia)return;
        if(error)throw error;
        pintar(data);mesConsultado=mes;disponible=true;controles();
        estado(data?`Presupuesto guardado · ${mes} · revisión ${data.revision}.`:`No hay presupuesto B2B programado para ${mes}. No se interpreta como una meta de cero.`);
        try {const v=await cargarVentas(sb,mes);if(turno===secuencia){ventasReales=v;pintarAvance();}}
        catch(error){if(turno===secuencia)pintarAvance();}
      }catch(error){if(turno===secuencia){estado('No se pudo consultar el presupuesto: '+error.message,true);controles();}}
    }
    $('b2bForm').addEventListener('input',()=>{dirty=true;pintarTotal();});
    $('b2bMes').addEventListener('change',()=>{
      if(dirty&&!global.confirm('Tienes cambios sin guardar. ¿Descartarlos y cambiar de mes?')){$('b2bMes').value=mesConsultado;return;}
      cargar();
    });
    $('b2bActualizar').onclick=()=>{if(!dirty||global.confirm('¿Descartar los cambios sin guardar y volver a consultar?'))cargar();};
    $('b2bForm').onsubmit=async event=>{
      event.preventDefault();if(!editable||!disponible||busy)return;
      let payload;
      try{payload=validar({mes:mesConsultado,
        celulares:$('b2bCelulares').value,accesorios:$('b2bAccesorios').value,ventasCelulares:$('b2bVentasCelulares').value,ventasAccesorios:$('b2bVentasAccesorios').value,notas:$('b2bNotas').value,revision:actual?.revision??0});}
      catch(error){estado(error.message,true);return;}
      const unidades=v=>v==null?'Sin programar':Number(v).toLocaleString('es-CO');
      const pesos=v=>v==null?'Sin programar':money(v);
      if(!global.confirm(`¿Guardar presupuesto B2B de ${mesConsultado}?\nVentas generales: ${money(payload.p_meta_ventas)}\nCelulares y tabletas: ${unidades(payload.p_meta_celulares)} unidades · ${pesos(payload.p_meta_ventas_celulares)}\nAccesorios: ${unidades(payload.p_meta_accesorios)} unidades · ${pesos(payload.p_meta_ventas_accesorios)}\nNo modifica saldos ni otros negocios.`))return;
      busy=true;controles();estado('Guardando metas B2B…');
      try{
        const {data,error}=await sb.rpc('guardar_presupuesto_b2b_metas_pesos',payload);
        if(error)throw error;
        if(!data||data.mes!==payload.p_mes)throw Error('No se recibió confirmación del presupuesto. Actualiza para verificar.');
        pintar(data);pintarAvance();estado(`Presupuesto B2B guardado para ${mesConsultado} · revisión ${data.revision}.`);
      }catch(error){estado('No se confirmó el guardado: '+error.message,true);}
      finally{busy=false;controles();}
    };
    $('b2bMes').value=mesActual();await cargar();
  }
  global.KoraPresupuestoB2B=Object.freeze({montar,validar,mesActual,compararVentas,cargarVentas});
})(window);
