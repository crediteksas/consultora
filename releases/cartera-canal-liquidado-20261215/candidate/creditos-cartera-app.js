(function () {
  'use strict';
  const D = window.KoraCreditPortfolioDomain;
  let collectionEvents = [], eventsAvailable = false;
  let sb, profile, rows = [], settings = null, activeTab = 'portfolio', action = null;
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));

  function waitForShell() {
    if (window.creditekSidebar?.sb) return Promise.resolve(window.creditekSidebar);
    return new Promise(resolve => document.addEventListener('kora-sidebar-ready', () => resolve(window.creditekSidebar), { once:true }));
  }
  function setNotice(message, error=false) { const n=$('notice'); n.hidden=!message; n.textContent=message||''; n.className=`notice card${error?' error':''}`; }
  // These legacy RPCs only accept corporate roles. Quality follow-up has its
  // own capability check and must not expose legacy payment controls.
  function canManage() { return ['gerencia','auditoria'].includes(profile?.rol); }
  function unique(key) { return [...new Map(rows.filter(r=>r[key]).map(r=>[r[key],r])).values()]; }
  function selectedRows() { return D.filter(rows,{query:$('query').value,platform:$('platform').value,status:$('status').value,origin:$('origin').value}); }

  function renderMetrics(filtered) {
    const s=D.summarize(filtered), work=D.agenda(filtered,collectionEvents);
    const items=activeTab==='nova'
      ? [['Decisiones Nova',s.novaApproved],['Créditos pre‑Nova',s.preNova],['Sin decisión',filtered.filter(r=>r.nova_status==='missing').length],['Reglas activas',settings?.nova_enforcement_enabled?'Sí':'No']]
      : activeTab==='cobra'
        ? [['Prioridades de hoy',eventsAvailable?work.filter(x=>x.priority>0&&x.priority<=5).length:'No disponible'],['Datos por completar',work.filter(x=>x.missing.length).length],['Compromisos registrados',eventsAvailable?work.filter(x=>x.promise).length:'No disponible'],['Sin gestión registrada',eventsAvailable?work.filter(x=>!x.last).length:'No disponible']]
        : [['Créditos',s.credits],['Saldo de cartera',D.money(s.outstanding)],['Pagos registrados y validados en KORA',D.money(s.paid)],['Mora registrada · verificar vencimientos',s.risk]];
    $('metrics').innerHTML=items.map(([label,value])=>`<article class="metric card"><small>${esc(label)}</small><strong>${esc(value)}</strong></article>`).join('');
  }

  document.addEventListener('click', event => {
    const boton = event.target.closest('button[data-permiso]');
    if (!boton || $('canalesCredito').hidden) return;
    $('canalesCredito').open = true;
    $('canalesFinanciera').value = boton.dataset.financiera;
    $('canalesContrato').value = boton.dataset.permiso;
    $('canalesContrato').form.requestSubmit();
    $('canalesCredito').scrollIntoView({block:'center'});
  });
  let consultaCanales = 0;
  async function consultarCanales(event) {
    event.preventDefault();
    const turno = ++consultaCanales;
    const salida = $('canalesResultado');
    salida.textContent = 'Consultando permiso…';
    const mensaje = await permisoCredito($('canalesFinanciera').value.trim(), $('canalesContrato').value.trim());
    if (turno === consultaCanales) salida.textContent = mensaje;
  }
  async function permisoCredito(financiera, contrato) {
    try {
      const {data,error} = await sb.rpc('cartera_consultar_canales_credito',{
        p_financiera:financiera,p_contrato:contrato
      });

      if (error || !Array.isArray(data?.channels)) throw Error();
      const etiquetas = {call:'Llamada',whatsapp:'WhatsApp'};
      const estados = {
        needs_review:'Por verificar. Falta confirmar la relación con la solicitud NOVA.',
        unlinked:'Por verificar. El número de crédito aún no tiene una vinculación confirmada.',
        no_current_authorization:'Sin autorización de cobranza vigente para este crédito.'
      };
      if (data.status === 'verified' && data.channels.length && data.channels.every(c=>Object.hasOwn(etiquetas,c))) {
        return ['whatsapp','call'].map(c => etiquetas[c] + (data.channels.includes(c) ? (c==='call'?' autorizada':' autorizado') : ' sin permiso')).join(' · ');
      } else if (Object.hasOwn(estados,data.status) && data.channels.length === 0) {
        return estados[data.status];
      } else throw Error();
    } catch (_) {
      return 'No se pudo consultar el permiso. Vuelve a intentarlo.';
    }
  }
  $('canalesConsulta').addEventListener('submit',consultarCanales);
  $('canalesConsulta').addEventListener('input',()=>{consultaCanales++;$('canalesResultado').textContent='';});
  function iniciarTareas() {
    const tab=$('misTareasTab'), panel=$('misTareas'), lista=$('listaTareas'), aviso=$('estadoTareas');
    const filtro=$('filtroTareas'), actualizar=$('recargarTareas'), dialog=$('detalleTarea');
    const form=$('formTarea'), accion=$('accionTarea'), fecha=$('fechaTarea'), nota=$('notaTarea');
    const nombres={seguimiento:'Seguimiento',cerrar:'Cerrada',reprogramar:'Reprogramada'};
    let datos=null, actual=null, ocupado=false;
    const crear=(tipo,texto)=>{const nodo=document.createElement(tipo);nodo.textContent=texto;return nodo;};
    const dia=v=>v.split('-').reverse().join('/');
    function dibujar(){
      lista.replaceChildren();
      if(!datos)return;
      const pendientes=datos.tareas.filter(t=>!t.cerrada && t.dia<=datos.hoy);
      tab.textContent='Pendientes de hoy · '+pendientes.length;
      const visibles=datos.tareas.filter(t=>filtro.value==='cerradas'?t.cerrada:!t.cerrada&&(filtro.value==='hoy'?t.dia<=datos.hoy:t.dia>datos.hoy));
      aviso.textContent=visibles.length?'KrediYA · '+visibles.length+' tareas · '+dia(datos.hoy):'Sin tareas en esta vista.';
      for(const t of visibles){
        const fila=crear('article','');fila.className='tarea-fila';
        const quien=crear('div','');quien.append(crear('strong',t.cliente||'Cliente por verificar'),crear('small',t.tienda+' · '+t.credito));
        const detalle=crear('div','');detalle.append(crear('strong',t.atrasadas+' cuota'+(t.atrasadas===1?' atrasada':'s atrasadas')),crear('small','Corte '+dia(t.corte)+' · '+t.pagadas+' pagadas'));
        const estado=crear('div','');estado.append(crear('strong',t.cerrada?'Cerrada':t.dia<datos.hoy?'Vencida':t.dia===datos.hoy?'Hoy':dia(t.dia)),crear('small',t.actualizar?'Hay un corte más reciente':t.historial.length?'En seguimiento':'Sin gestionar'));
        const abrir=crear('button',t.cerrada?'Ver historial':'Gestionar');abrir.type='button';abrir.className='btn';
        abrir.onclick=()=>mostrar(t);fila.append(quien,detalle,estado,abrir);lista.append(fila);
      }
    }
    function mostrar(t){
      if(ocupado)return;
      actual=t;form.reset();accion.onchange();form.hidden=t.cerrada;
      $('tituloTarea').textContent='KrediYA · '+t.credito;
      $('clienteTarea').textContent=t.cliente+' · '+t.tienda;
      $('resumenTarea').textContent='Corte '+dia(t.corte)+' · '+t.atrasadas+' cuotas en atraso. '+(t.actualizar?'Existe un corte posterior. Revisa los datos actuales.':'');
      $('errorTarea').textContent='';
      const historial=$('historialTarea');historial.replaceChildren();
      for(const h of [...t.historial].reverse()){
        const cuando=new Date(h.fecha).toLocaleString('es-CO',{timeZone:'America/Bogota'});
        historial.append(crear('strong',nombres[h.accion]+' · '+cuando+(h.proxima?' · Próxima '+dia(h.proxima):'')),crear('p',h.nota));
      }
      $('permisoTarea').textContent='Consultando permiso de cobranza…';
      dialog.showModal();
      permisoCredito('krediya',t.credito).then(msg=>{if(actual===t&&dialog.open)$('permisoTarea').textContent=msg;});
    }
    async function consultar(args={}){
      if(ocupado)return;
      ocupado=true;actualizar.disabled=$('guardarTarea').disabled=$('salirTarea').disabled=true;
      const guardar=Boolean(args.p_id);
      if(!guardar){aviso.textContent='Consultando tareas…';lista.replaceChildren();datos=null;}
      try{
        const {data,error}=await sb.rpc('cartera_mis_tareas',args);
        if(error||!data?.hoy||!Array.isArray(data.tareas))throw Error();
        if(guardar&&!data.tareas.some(t=>t.id===args.p_id&&t.historial.length===args.p_revision+1&&t.historial.at(-1).accion===args.p_accion))throw Error();
        datos=data;dibujar();
        if(guardar){dialog.close();aviso.textContent='Seguimiento guardado. '+aviso.textContent;}
      }catch{
        if(guardar)$('errorTarea').textContent='No se confirmó el cambio. Cierra y actualiza la lista antes de volver a guardar.';
        else{tab.textContent='Pendientes de hoy · Revisar';aviso.textContent='No se pudieron consultar las tareas. Pulsa Actualizar tareas.';}
      }finally{ocupado=false;actualizar.disabled=$('guardarTarea').disabled=$('salirTarea').disabled=false;}
    }
    accion.onchange=()=>{const programar=accion.value==='reprogramar';fecha.required=programar;fecha.parentElement.hidden=!programar;};
    form.onsubmit=e=>{
      e.preventDefault();if(!actual||ocupado||actual.cerrada)return;
      if(!nota.value.trim()||(fecha.required&&fecha.value<=datos.hoy)){$('errorTarea').textContent='Escribe una nota y, si reprogramas, elige un día posterior a hoy.';return;}
      consultar({p_id:actual.id,p_revision:actual.historial.length,p_accion:accion.value,p_nota:nota.value.trim(),p_dia:fecha.required?fecha.value:null});
    };
    dialog.oncancel=e=>{if(ocupado)e.preventDefault();};
    dialog.onclose=()=>{actual=null;};
    $('salirTarea').onclick=()=>dialog.close();
    filtro.onchange=dibujar;
    actualizar.onclick=()=>consultar();
    tab.hidden=false;
    tab.addEventListener('click',()=>{filtro.value='hoy';consultar();});
    consultar();
  }
  function iniciarLiquidadas() {
    const tab=$('liqTab'),dlg=$('liqFicha'),form=$('liqForm'),vista=$('liqVista'),entidad=$('liqEntidad');
    let ventas=[], hoy='', actual, turno=0, guardando=false, intento=null;
    const hora=valor=>new Date(valor).toLocaleString('es-CO',{timeZone:'America/Bogota'});
    const etiqueta=r=>r.financiera+' · '+(r.contrato||'Sin contrato');
    const grupo=r=>['Anulado','Sin gestión activa'].includes(r.revision)?'cerradas':r.revision?'revision':'activas';
    function dibujarVentas(){
      const busca=$('liqBusca').value.trim().toLowerCase();
      const visibles=ventas.filter(r=>{
        if(entidad.value && r.financiera!==entidad.value)return false;
        if(![r.contrato,r.cliente,r.vendedor,r.origen,r.tienda].some(v=>String(v||'').toLowerCase().includes(busca)))return false;
        if(vista.value==='excepcion')return r.excepcion==='revision';
        if(vista.value==='incierta')return r.excepcion==='verificar';
        if(['hoy','futuro'].includes(vista.value))return grupo(r)==='activas' && r.proxima && (r.proxima<=hoy)===(vista.value==='hoy');
        return grupo(r)===vista.value;
      });
      $('liqResumen').textContent=visibles.length+' visibles · '+ventas.filter(r=>grupo(r)==='activas').length+' para gestión en total · '+ventas.filter(r=>grupo(r)==='revision').length+' con incidencias de liquidación · '+ventas.filter(r=>!r.revision&&r.proxima&&r.proxima<=hoy).length+' para hoy o vencidas';
      $('liqFilas').replaceChildren(...visibles.map(r=>{
        const tr=document.createElement('tr');
        const btn=document.createElement('button');btn.className='btn';btn.type='button';
        btn.textContent=r.revision||r.proxima||'Gestionar';btn.onclick=()=>abrirVenta(r);
        const celda=tr.insertCell();celda.append(btn);
        if(r.excepcion){
          const aviso=document.createElement('div');
          aviso.textContent=r.excepcion==='revision'?'Historial · NOVA en revisión al vender':'Historial · Sin constancia de validación previa';
          celda.append(aviso);
        }
        for(const texto of [etiqueta(r),r.cliente||'Nombre pendiente',r.tienda||r.origen||'Por identificar',r.monto==null?'—':D.money(r.monto),r.lote])tr.insertCell().textContent=texto;
        return tr;
      }));
    }
    async function consulta(args){
      const {data,error}=await sb.rpc('cartera_ventas_liquidadas',args);
      if(error||!Array.isArray(data?.ventas)||!data.hoy)throw Error();
      return data;
    }
    async function actualizarVentas(){
      if($('liqActualizar').disabled)return;
      $('liqActualizar').disabled=true;ventas=[];$('liqFilas').replaceChildren();$('liqResumen').textContent='Consultando liquidaciones…';
      try{
        const datos=await consulta({});ventas=datos.ventas;hoy=datos.hoy;
        const anterior=entidad.value;
        entidad.replaceChildren(new Option('Todas las financieras',''),...[...new Set(ventas.map(r=>r.financiera).filter(Boolean))].sort().map(v=>new Option(v,v)));
        entidad.value=anterior;if(entidad.selectedIndex<0)entidad.selectedIndex=0;
        dibujarVentas();
      }catch{$('liqResumen').textContent='No se pudo consultar la cartera. Pulsa Actualizar ventas.';}
      finally{$('liqActualizar').disabled=false;}
    }
    function historial(r){
      $('liqHistorial').replaceChildren(...r.historial.map(n=>{
        const li=document.createElement('li');li.textContent=hora(n.creada)+' · '+n.nota+(n.proxima?' · Próximo seguimiento '+n.proxima:'');return li;
      }));
    }
    async function abrirVenta(r){
      const id=++turno;actual=null;intento=null;form.reset();
      $('liqTitulo').textContent=etiqueta(r);$('liqCliente').textContent=[r.cliente,r.tienda,r.tipo,r.vendedor && "Vendedor · "+r.vendedor].filter(Boolean).join(' · ');
      $('liqEdicion').hidden=true;$('liqHistorial').replaceChildren();$('liqAviso').textContent='';
      $('liqExcepcion').hidden=true;$('liqCorte').textContent='';$('liqPermiso').textContent='Verificando…';dlg.showModal();
      try{
        const datos=await consulta({p_id:r.id});if(id!==turno)return;
        const fila=datos.ventas[0];if(datos.ventas.length!==1||fila.id!==r.id||fila.contrato!==r.contrato||fila.financiera!==r.financiera)throw Error();
        $('liqCliente').textContent=[fila.cliente,fila.tienda,fila.tipo,fila.vendedor && "Vendedor · "+fila.vendedor].filter(Boolean).join(' · ');
        historial(fila);
        if(fila.revision){$('liqPermiso').textContent=fila.revision+' · No contactar.';return;}
        actual=fila;$('liqDia').min=datos.hoy;$('liqDia').value=fila.proxima>=datos.hoy?fila.proxima:'';
        $('liqEdicion').hidden=false;
        if(fila.excepcion){
          $('liqExcepcion').textContent='Venta liquidada. No requiere otra aprobación. '+(fila.excepcion==='revision'
            ? 'NOVA seguía en revisión al vender.'
            : 'Sin constancia de validación previa en NOVA.');
          $('liqExcepcion').hidden=false;
        }
        const cruce=fila.cruce, corte=cruce?.corte;
        let resumen='Sin corte vinculado. Saldo pendiente de confirmar en la financiera.';
        if(corte?.conflicto) resumen='Corte por verificar. Los datos del archivo y la venta no coinciden.';
        else if(corte?.fecha){
          const fecha='Corte del '+corte.fecha+' · ';
          if(corte.cerrado) resumen=fecha+'Crédito cerrado o anulado.';
          else if(fila.financiera==='krediya') resumen=fecha+corte.pagadas+' de '+corte.total+' cuotas pagadas · '+corte.atrasadas+' en atraso.';
          else if(fila.financiera==='payjoy') resumen=fecha+'Cuotas faltantes reportadas · '+(corte.faltantes??'Sin dato')+'. Pago y mora sin confirmar.';
        }
        $('liqCorte').textContent=resumen;
        let mensaje='Sin permiso de contacto confirmado para este crédito. No contactar.';
        if(corte?.conflicto) mensaje='Datos del corte en conflicto. No contactar.';
        else if(corte?.cerrado) mensaje='Sin gestión activa · No contactar.';
        // En el detalle de liquidaciones, recorded solo se devuelve tras el cruce
        // único de venta y consentimiento vigente. No acredita entrega en NOVA.
        else if((cruce?.status==='verified' ||
            (cruce?.status==='recorded' && typeof cruce.revision_nova==='boolean' &&
             typeof fila.contrato==='string' && fila.contrato.trim() && fila.financiera)) &&
            Array.isArray(cruce.channels) && new Set(cruce.channels).size===cruce.channels.length &&
            cruce.channels.every(c=>['call','whatsapp'].includes(c))){
          const canales=cruce.channels.length ? [
            cruce.channels.includes('call')?'Llamada autorizada':'Llamada sin permiso',
            cruce.channels.includes('whatsapp')?'WhatsApp autorizado':'WhatsApp sin permiso'
          ].join(' · '):'Sin canales autorizados. No contactar.';
          mensaje=cruce.status==='recorded' && cruce.channels.length
            ? canales+'. Permiso de NOVA vinculado por la venta liquidada. Confirma el saldo antes de cobrar.'
            : canales;
        }else if(cruce?.status==='no_current_authorization') mensaje='Sin permiso vigente · No contactar.';
        $('liqPermiso').textContent=mensaje;
      }catch{$('liqPermiso').textContent='No se pudo consultar el permiso. No contactar. Cierra y actualiza las ventas.';}
    }
    form.onsubmit=async e=>{
      e.preventDefault();if(!actual||guardando)return;
      const nota=$('liqNota').value.trim(),dia=$('liqDia').value||null;
      if(!nota){$('liqAviso').textContent='Escribe una nota.';return;}
      if(!intento||intento.p_nota!==nota||intento.p_proxima!==dia)intento={
        p_id:actual.id,p_solicitud:crypto.randomUUID(),p_financiera:actual.financiera,p_contrato:actual.contrato,p_nota:nota,p_proxima:dia};
      guardando=$('liqEdicion').disabled=$('liqCerrar').disabled=true;
      try{
        const datos=await consulta(intento),fila=datos.ventas[0];
        if(fila?.id!==actual.id||!fila.historial.some(h=>h.solicitud===intento.p_solicitud))throw Error();
        historial(fila);intento=null;$('liqNota').value='';$('liqAviso').textContent='Seguimiento guardado.';
        await actualizarVentas();
      }catch{$('liqAviso').textContent='Sin confirmación. Reintenta con la misma nota y fecha.';}
      finally{guardando=$('liqEdicion').disabled=$('liqCerrar').disabled=false;}
    };
    dlg.oncancel=e=>{if(guardando)e.preventDefault();};dlg.onclose=()=>{turno++;actual=null;};
    $('liqCerrar').onclick=()=>dlg.close();$('liqBusca').oninput=entidad.onchange=vista.onchange=dibujarVentas;
    $('liqActualizar').onclick=actualizarVentas;tab.onclick=actualizarVentas;tab.hidden=false;
  }
  function hasFilters() { return ['query','platform','status','origin'].some(id => String($(id)?.value || '').trim()); }
  function empty(title, text) { return `<div class="empty"><strong>${esc(title)}</strong>${esc(text)}</div>`; }
  function actionButtons(row) {
    const permiso = !$('canalesCredito').hidden && row.external_credit_id && row.plataforma
      ? `<button type="button" class="btn" data-permiso="${esc(row.external_credit_id)}" data-financiera="${esc(row.plataforma)}">Permisos</button>` : '';
    if (!canManage()) return permiso;
    return `<div class="row-actions">${permiso}<button class="btn" data-action="manage" data-id="${esc(row.id)}">Gestionar</button><button class="btn" data-action="payment" data-id="${esc(row.id)}">Registrar pago</button></div>`;
  }
  function portfolioTable(filtered, mode='portfolio') {
    const visible=mode==='cobra'?filtered.filter(r=>['late','delinquent','loss'].includes(r.status)||D.number(r.broken_promises)>0):filtered;
    if(!visible.length && hasFilters()) return empty('Sin coincidencias con estos filtros','Cambia la búsqueda o los filtros para consultar otros créditos.');
    if(!visible.length) return empty(mode==='cobra'?'No hay gestiones pendientes':'No hay créditos para mostrar',mode==='cobra'?'La cola de Cobra está al día.':'Los créditos aparecerán al registrarse el pago al aliado.');
    return `<div class="table-wrap"><table class="table"><thead><tr><th>Cliente</th><th>Crédito</th><th>Tienda</th><th>Original</th><th>Pagado</th><th>Saldo</th><th>Estado</th><th>Nova</th><th>Acciones</th></tr></thead><tbody>${visible.map(r=>`<tr><td><b>${esc(r.cliente_nombre)}</b><small>${esc(r.cliente_documento||'Sin cédula vinculada')}</small></td><td><b>${esc(r.external_credit_id)}</b><small>${esc(r.plataforma)}</small></td><td>${esc(r.tienda||r.origen_codigo||'Sin tienda')}</td><td class="amount">${D.money(r.original_amount)}</td><td class="amount">${D.money(r.validated_repayments)}</td><td class="amount">${D.money(r.outstanding_amount)}</td><td><span class="pill ${esc(r.status)}">${esc(D.statusLabel(r.status))}</span></td><td><span class="pill ${esc(r.nova_status)}">${esc(D.statusLabel(r.nova_status))}</span></td><td>${actionButtons(r)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function renderNova(filtered) {
    if(!filtered.length && hasFilters()) return empty('Sin coincidencias con estos filtros','Cambia la búsqueda o los filtros para consultar las decisiones registradas.');
    if(!filtered.length) return empty('Aún no hay decisiones asociadas','Las decisiones llegarán desde Nova por el canal de servicio seguro.');
    return `<div class="table-wrap"><table class="table"><thead><tr><th>Cliente</th><th>Plataforma</th><th>Crédito</th><th>Decisión</th><th>Regla</th><th>Origen</th></tr></thead><tbody>${filtered.map(r=>`<tr><td><b>${esc(r.cliente_nombre)}</b><small>${esc(r.cliente_documento||'')}</small></td><td>${esc(r.plataforma)}</td><td>${esc(r.external_credit_id)}</td><td><span class="pill ${esc(r.nova_status)}">${esc(D.statusLabel(r.nova_status))}</span></td><td>${esc(r.nova_rule_version||'—')}</td><td>${esc(r.tienda||r.origen_codigo||'—')}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function renderPerformance(filtered) {
    const s=D.summarize(filtered), evaluated=Math.max(0,s.credits-s.preNova), good=s.current+s.closed;
    const cards=[['Créditos evaluables',evaluated,'Créditos vinculados a una decisión de Nova.'],['Activos, al día o pagados',good,'Estado registrado en KORA. Confirma el comportamiento con el último corte de la plataforma.'],['Mora o pérdida',s.risk,'Resultado observado, sin convertir datos faltantes en mora.'],['Promesas incumplidas',s.brokenPromises,'Señal operativa para retroalimentar futuras reglas.']];
    $('performanceContent').innerHTML=cards.map(([title,value,text])=>`<article class="card"><b>${esc(title)}</b><strong style="display:block;font:800 26px Montserrat;margin-top:10px">${esc(value)}</strong><p>${esc(text)}</p></article>`).join('');
  }

  const eventLabels = {contacted:'Cliente contactado',contact_attempt:'Intento de contacto',promise:'Promesa de pago',promise_kept:'Promesa cumplida',promise_broken:'Promesa incumplida',dispute:'Reclamo',escalated:'Escalado',note:'Nota'};
  const channelLabels = {call:'Llamada',whatsapp:'WhatsApp',sms:'SMS',email:'Correo',platform:'Plataforma',internal:'Interno'};
  function channelLabel(value) { return value ? (Object.hasOwn(channelLabels,value) ? channelLabels[value] : 'Canal por verificar') : 'Sin canal'; }
  function dateLabel(value) { if(value && (Number.isNaN(Date.parse(value)) || /^\d{4}-\d{2}-\d{2}$/.test(value) && !D.validDay(value)))return 'Fecha por verificar'; return value ? (D.validDay(value) ? value.split('-').reverse().join('/') : new Intl.DateTimeFormat('es-CO',{timeZone:'America/Bogota',dateStyle:'short',timeStyle:'short'}).format(new Date(value))) : 'Sin registro'; }
  function collectionCards(items) {
    if (!eventsAvailable) return empty('Historial no disponible','No se puede determinar la agenda completa. Actualiza para volver a consultar.');
    if (!items.length) return empty('Sin casos en esta vista','Revisa los filtros y la cobertura de datos antes de concluir que no hay pendientes.');
    return `<div class="collection-list">${items.map(x=>`<article class="collection-card"><div class="collection-head"><div><h3>${esc(x.row.cliente_nombre)}</h3><p>${esc(x.row.external_credit_id)} · ${esc(x.row.plataforma)} · ${esc(x.row.tienda||'Sin tienda')}</p></div><span class="pill ${x.missing.length?'expired':x.priority<5?'late':''}">${esc(x.reason)}</span></div><div class="collection-fields"><div><small>Saldo registrado · no equivale a cuota vencida</small><strong>${x.missing.includes('Confirmar saldo')?'Por confirmar':D.money(x.row.outstanding_amount)}</strong></div><div><small>Próximo vencimiento registrado</small><strong>${D.validDay(x.row.next_due_date)?dateLabel(x.row.next_due_date):'Pendiente de actualizar'}</strong></div><div><small>Atraso según fecha registrada</small><strong>${x.days===null?'Sin información':`${x.days} días`}</strong></div><div><small>Última gestión</small><strong>${x.last?dateLabel(x.last.created_at):'Sin gestión registrada'}</strong></div></div>${x.promise?`<p class="commitment">Compromiso: ${D.validDay(x.promise.promise_date)?dateLabel(x.promise.promise_date):'Fecha por completar'} · ${x.promise.promise_amount>0?D.money(x.promise.promise_amount):'Valor por completar'}. Pendiente de verificar cumplimiento.</p>`:''}${x.missing.length?`<p class="data-warning">${esc(x.missing.join(' · '))}. No preparar cobro con información incompleta.</p>`:''}<div class="row-actions"><button class="btn" data-action="history" data-id="${esc(x.row.id)}">Ver historial</button>${canManage()?`<button class="btn" data-action="manage" data-id="${esc(x.row.id)}">Registrar gestión o compromiso</button>`:''}</div></article>`).join('')}</div>`;
  }
  function renderCollection(filtered) {
    const items = D.agenda(filtered, collectionEvents);
    const incomplete = items.filter(x=>x.missing.length).length;
    $('collectionCoverage').textContent = `${items.length} créditos abiertos · ${incomplete} con datos pendientes de completar. Los saldos son registros de KORA; confirma su actualización con la plataforma. Recordatorios automáticos desactivados.`;
    const selected=$('agendaScope').value;
    const visible=D.selectAgenda(items,selected);
    $('cobraContent').innerHTML=collectionCards(visible);
    $('promisesContent').innerHTML=collectionCards(items.filter(x=>x.promise || x.reason==='Promesa incumplida registrada'));
    const scopedEvents=collectionEvents.filter(e=>filtered.some(r=>r.id===e.obligation_id));
    $('historyContent').innerHTML=!eventsAvailable?empty('Historial no disponible','Actualiza para volver a consultar.'):scopedEvents.length?`<div class="collection-list">${scopedEvents.map(e=>{const r=filtered.find(r=>r.id===e.obligation_id);return `<article class="collection-card"><h3>${esc(r.cliente_nombre)} · ${esc(r.external_credit_id)}</h3><p>${esc(eventLabels[e.event_type]||e.event_type)} · ${esc(channelLabel(e.channel))} · ${esc(dateLabel(e.created_at))}</p><p>${esc(e.note||'Sin nota')}</p>${e.promise_date?`<p>Fecha prometida: ${esc(dateLabel(e.promise_date))} · ${e.promise_amount>0?D.money(e.promise_amount):'Sin valor'}</p>`:''}</article>`;}).join('')}</div>`:empty('Sin gestiones registradas','Las gestiones que guardes aparecerán aquí.');
    $('exportCollections').disabled=!eventsAvailable||!filtered.length;
  }
  function showHistory(id) {
    const row=rows.find(r=>r.id===id);if(!row)return;
    action='history';$('modalTitle').textContent=`Historial · ${row.cliente_nombre}`;$('modalSubmit').hidden=true;$('modalMessage').hidden=true;
    const items=collectionEvents.filter(e=>e.obligation_id===id);
    $('modalFields').innerHTML=`<div class="field full">${!eventsAvailable?'No fue posible consultar el historial.':items.length?items.map(e=>`<article><strong>${esc(eventLabels[e.event_type]||e.event_type)}</strong><p>${esc(dateLabel(e.created_at))} · ${esc(channelLabel(e.channel))} · ${esc(e.actor_type)}</p><p>${esc(e.note||'Sin nota')}</p>${e.promise_date?`<p>Compromiso: ${esc(dateLabel(e.promise_date))} · ${e.promise_amount>0?D.money(e.promise_amount):'Sin valor'}</p>`:''}</article>`).join('<hr>'):'Sin gestiones registradas.'}</div>`;
    $('modalBg').hidden=false;
  }
  function exportCollections() {
    if(!eventsAvailable)return;
    const records=D.selectAgenda(D.agenda(selectedRows(),collectionEvents),$('agendaScope').value);
    const cell=v=>'"'+String(v??'').replace(/^(\s*[=+@-]|[\t\r\n])/,"'$&").replaceAll('"','""')+'"';
    const lines=[['Cliente','Crédito','Plataforma','Tienda','Saldo registrado','Vencimiento registrado','Días desde vencimiento','Orden de atención','Motivo','Datos faltantes','Compromiso fecha','Compromiso valor','Última gestión'],...records.map(x=>[x.row.cliente_nombre,x.row.external_credit_id,x.row.plataforma,x.row.tienda,x.row.outstanding_amount,x.row.next_due_date,x.days,x.priority+1,x.reason,x.missing.join(' / '),x.promise?.promise_date,x.promise?.promise_amount,x.last?.created_at])];
    const url=URL.createObjectURL(new Blob(['\ufeff'+lines.map(r=>r.map(cell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download=`KORA-agenda-cartera-${D.bogotaToday()}.csv`;a.click();URL.revokeObjectURL(url);
  }

  function render() {
    const quality = activeTab === 'quality' || activeTab === 'misTareas' || activeTab === 'liquidadas';
    for (const id of ['metrics','portfolioFilters','collectionCoverage']) $(id).hidden = quality;
    if (quality) return;
    const filtered=selectedRows(); renderMetrics(filtered);
    $('portfolioContent').innerHTML=portfolioTable(filtered);
    $('novaContent').innerHTML=renderNova(filtered);
    renderCollection(filtered);
    renderPerformance(filtered);
  }
  function fillFilters() {
    $('platform').innerHTML='<option value="">Todas las plataformas</option>'+unique('plataforma').sort((a,b)=>a.plataforma.localeCompare(b.plataforma)).map(r=>`<option value="${esc(r.plataforma)}">${esc(r.plataforma)}</option>`).join('');
    $('origin').innerHTML='<option value="">Todas las tiendas</option>'+unique('origen_codigo').sort((a,b)=>(a.tienda||'').localeCompare(b.tienda||'')).map(r=>`<option value="${esc(r.origen_codigo)}">${esc(r.tienda||r.origen_codigo)}</option>`).join('');
  }
  async function loadAllPortfolio() {
    const pageSize=500, all=[];
    for(let from=0;;from+=pageSize){
      const result=await sb.from('creditos_cartera_operaciones').select('*')
        .order('ally_paid_at',{ascending:false,nullsFirst:false}).order('id').range(from,from+pageSize-1);
      if(result.error) return result;
      all.push(...(result.data||[]));
      if(!result.data||result.data.length<pageSize) return {data:all,error:null};
    }
  }
  async function loadCollectionEvents() {
    const all=[], pageSize=500;
    for(let from=0;;from+=pageSize){
      const result=await sb.from('credit_collection_events').select('id,obligation_id,operation_id,event_type,channel,note,promise_date,promise_amount,created_at,actor_type')
        .order('created_at',{ascending:false}).order('id',{ascending:false}).range(from,from+pageSize-1);
      if(result.error) return result;
      all.push(...(result.data||[]));
      if(!result.data||result.data.length<pageSize)return {data:all,error:null};
    }
  }
  async function load() {
    setNotice('Actualizando créditos y cartera…');
    const [config,portfolio,events]=await Promise.all([
      sb.from('credit_portfolio_settings').select('*').eq('singleton',true).maybeSingle(),
      loadAllPortfolio(),
      loadCollectionEvents(),
    ]);
    if(config.error||portfolio.error){ console.error(config.error||portfolio.error); setNotice('No fue posible consultar el nuevo módulo. Verifica que la migración de Créditos y Cartera esté aplicada.',true); return; }
    settings=config.data; rows=portfolio.data||[]; eventsAvailable=!events.error; collectionEvents=[];
    if(eventsAvailable){
      try{collectionEvents=window.CobraQualityPersistence.mapEventsToPortfolio(events.data||[],rows).events;}
      catch(error){eventsAvailable=false;events.error={message:error.code==='COBRA_REFERENCE_INVALID'?'collection_reference_mismatch':'collection_component_missing'};}
    }
    const saved={platform:$('platform').value,origin:$('origin').value};fillFilters();$('platform').value=saved.platform;$('origin').value=saved.origin;
    setNotice(events.error?(events.error.message==='collection_component_missing'?'No se pudo cargar el componente de seguimiento. La cartera sigue disponible; recarga KORA para consultar gestiones.':'No fue posible consultar las gestiones. La agenda y el historial están incompletos.'):'',Boolean(events.error));
    const state=$('novaState'); state.classList.toggle('on',Boolean(settings?.nova_enforcement_enabled));
    state.querySelector('span').textContent=settings?.nova_enforcement_enabled?`Nova obligatoria desde ${settings.nova_enforcement_from}`:'Nova preparada · validación obligatoria desactivada';
    render();
  }

  function field(label,name,type='text',extra='') { return `<div class="field${name==='note'?' full':''}"><label for="field_${name}">${esc(label)}</label><input class="control" id="field_${name}" name="${esc(name)}" type="${esc(type)}" ${extra}></div>`; }
  function openModal(kind,id) {
    if(kind==='history')return showHistory(id);
    $('modalSubmit').hidden=false;
    action=kind; $('modalObligation').value=id; $('modalMessage').hidden=true;
    if(kind==='payment'){
      $('modalTitle').textContent='Registrar pago validado del cliente'; $('modalSubmit').textContent='Registrar pago';
      $('modalFields').innerHTML=field('Referencia del pago','reference','text','required')+field('Valor pagado','amount','number','min="1" step="1" required')+field('Fecha y hora','paid_at','datetime-local','required');
    } else {
      $('modalTitle').textContent='Registrar gestión de cartera'; $('modalSubmit').textContent='Guardar gestión';
      $('modalFields').innerHTML=`<div class="field"><label>Resultado</label><select class="control" name="event_type" required><option value="contacted">Cliente contactado</option><option value="contact_attempt">Intento de contacto</option><option value="promise">Promesa de pago</option><option value="promise_kept">Promesa cumplida</option><option value="promise_broken">Promesa incumplida</option><option value="dispute">Reclamo</option><option value="escalated">Escalado</option><option value="note">Nota</option></select></div><div class="field"><label>Canal</label><select class="control" name="channel"><option value="whatsapp">WhatsApp</option><option value="call">Llamada</option><option value="sms">SMS</option><option value="email">Correo</option><option value="internal">Interno</option></select></div>`+field('Fecha prometida','promise_date','date')+field('Valor prometido','promise_amount','number','min="1" step="1"')+field('Nota','note','text','maxlength="600"');
    }
    if(kind!=='payment'){
      const type=$('modalFields').querySelector('[name="event_type"]');
      const validatePromise=()=>{for(const name of ['promise_date','promise_amount'])$('modalFields').querySelector(`[name="${name}"]`).required=type.value==='promise';};
      type.addEventListener('change',validatePromise);validatePromise();
    }
    $('modalBg').hidden=false;
  }
  function closeModal(){ $('modalBg').hidden=true; action=null; $('actionForm').reset(); }
  async function submitAction(event){
    event.preventDefault(); const data=new FormData(event.currentTarget), id=$('modalObligation').value; $('modalSubmit').disabled=true;
    const request=action==='payment'
      ? sb.rpc('creditos_cartera_registrar_pago_cliente',{p_obligation_id:id,p_platform_payment_id:data.get('reference'),p_amount:Number(data.get('amount')),p_paid_at:new Date(data.get('paid_at')).toISOString(),p_evidence:{source:'kora_manual'}})
      : sb.rpc('creditos_cartera_registrar_gestion',{p_obligation_id:id,p_actor_type:'humano',p_event_type:data.get('event_type'),p_channel:data.get('channel')||null,p_note:data.get('note')||null,p_promise_date:data.get('promise_date')||null,p_promise_amount:data.get('promise_amount')?Number(data.get('promise_amount')):null});
    const {error}=await request; $('modalSubmit').disabled=false;
    if(error){$('modalMessage').textContent='No fue posible guardar. Revisa los datos e intenta nuevamente.';$('modalMessage').hidden=false;console.error(error);return;}
    closeModal(); await load();
  }

  document.addEventListener('click',event=>{const button=event.target.closest('[data-action]');if(button)openModal(button.dataset.action,button.dataset.id);});
  document.querySelectorAll('[data-tab]').forEach(button=>button.addEventListener('click',()=>{activeTab=button.dataset.tab;document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-selected',String(b===button)));document.querySelectorAll('.panel').forEach(p=>p.classList.toggle('active',p.id===activeTab));render();}));
  ['query','platform','status','origin'].forEach(id=>$(id).addEventListener(id==='query'?'input':'change',render));
  $('agendaScope').addEventListener('change',render);
  $('exportCollections').addEventListener('click',exportCollections);
  $('refresh').addEventListener('click',load); $('modalCancel').addEventListener('click',closeModal); $('actionForm').addEventListener('submit',submitAction);
  waitForShell().then(context=>{sb=context.sb;profile=context.perfil;sb.rpc('cobra_quality_operator').then(({data,error})=>{$('canalesCredito').hidden=Boolean(error)||data!==true;if(data===true && !error) { window.consultarPermisoCredito = permisoCredito; render(); iniciarTareas(); iniciarLiquidadas(); }},()=>{});if(profile.rol==='operador_cartera')$('classicScope').textContent=profile.tienda_codigo?'Cartera clásica del origen '+profile.tienda_codigo+'. El seguimiento general de KrediYA se consulta en Calidad KrediYA.':'Cartera clásica pendiente de asignar un origen. La lista vacía no significa que no existan créditos. El seguimiento general de KrediYA está en su pestaña.';$('app').hidden=false;load();});
})();
