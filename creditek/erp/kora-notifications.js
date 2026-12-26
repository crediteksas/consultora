(function (global) {
  'use strict';

  const OSCAR = '6de0ad26-64af-4966-8cd9-d468880af627';

  const MAYTE = 'd1782db6-bacc-4caf-af6f-ce1b8d1c0391';
  const sharedApprovals = new Set(['inventory-counts','sales-approval','incidents','store-expenses']);
  const delegatedToMayte = new Set(['transfers']);
  // Estas respuestas solo se leen al mostrar su contenido en el detalle.
  const detailNotices = new Set(['incident_comment', 'incident_resolved', 'incident_information_requested']);
  function personalQueue(profile) {
    if (profile.rol==='gerencia' && profile.id===OSCAR) return 'gerencia';
    if (profile.rol==='auditoria' && profile.id===MAYTE) return 'gestion';
    return null;
  }

  // Consultas de solo lectura: RLS sigue siendo la autoridad sobre lo visible.
  const colombiaToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', {timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  function pendingSources(profile, financialAccess = false, salesApprovalAccess = false) {
    if (!profile?.id || profile.activo === false) return [];
    const central = ['gerencia', 'auditoria'].includes(profile.rol);
    const sources = [{key:'incidents',owner:central?'compartido':'tienda',table:'kora_incidents',title:'Incidencias abiertas en KORA',hint:'Responder no cambia el estado. Se retiran del contador al resolver, cerrar o descartar la incidencia.',path:'/creditek/erp/incidencias.html',filters:[['in','status',['nuevo','en_revision','confirmado','en_desarrollo','pendiente_validacion','reabierto']]]}];
    if (central || (profile.rol === 'admin_tienda' && profile.tienda_codigo)) sources.push(
      {key:'inventory-photo-tasks',owner:'tienda',rpc:'inventario_fotos_pendientes_cantidad',title:'Fotos de inventario pendientes · tarea de la tienda',hint:'El ajuste está aplicado. Adjunta las fotos pendientes en Inventario; no bloquean la operación ni el cierre de utilidad y no descuentan otra vez.',path:'/creditek/erp/inventario.html#conteos'},
    );
    if (central) {
      sources.push(
        {key:'store-debt-confirmations',owner:'tienda',rpc:'listar_confirmaciones_deuda',args:{p_fecha:colombiaToday()},resultKey:'diarias',title:'Tiendas sin confirmar el saldo de hoy',hint:'Cuenta administradoras activas que aún no confirmaron hoy. No significa que tengan una diferencia de saldo.',path:'/creditek/erp/confirmaciones-deuda.html#confirmacionesDelDia'},
        {key:'store-debt-differences',owner:'compartido',rpc:'listar_confirmaciones_deuda',args:{p_fecha:colombiaToday()},resultKey:'diferencias',title:'Reportes de diferencias de deuda por revisar',hint:'Incluye días anteriores: una tienda puede tener varios reportes. No son las tiendas sin confirmar hoy. Revisar no modifica su deuda.',path:'/creditek/erp/confirmaciones-deuda.html#diferenciasPendientes'},
        {key:'inventory-adjustments',owner:'compartido',table:'ajustes_inventario',title:'Ajustes de inventario por revisar',hint:'Revisa estas solicitudes en su cola: puedes revisar con un corte o cerrarlas sin aplicar. Leer el aviso no aplica ajustes ni retira el pendiente.',path:'/creditek/erp/ajustes.html#seccionCola',filters:[['eq','estado','pendiente']]},
        {key:'inventory-counts',owner:'compartido',rpc:'conteos_pendientes_cantidad',title:'Conteos de inventario por revisar',hint:'Maite y Gerencia ven el mismo pendiente. Abre el comparativo antes de autorizar diferencias; leer el aviso no aplica ajustes.',path:'/creditek/erp/inventario.html#conteos'},
        {key:'transfers',owner:'compartido',table:'traslados',title:'Traslados recibidos · falta autorización',path:'/creditek/erp/traslados.html',filters:[['eq','estado','recibido_pendiente_aprobacion']]},
        {key:'store-expenses',owner:'compartido',table:'gastos',title:'Gastos de tiendas por aprobar',hint:'Óscar y Mayte ven el mismo gasto pendiente. Se retira de ambas campanas al aprobarlo o rechazarlo; abrir el aviso no lo aprueba.',path:'/creditek/erp/gastos.html?pendientes=1',filters:[['eq','estado','registrado']]},
        {key:'ally-expenses',owner:'gerencia',table:'aliados_gastos_operativos',title:'Gastos de Aliados pendientes de aprobación',path:'/creditek/erp/aliados-gastos.html',filters:[['eq','estado','pendiente']]},
      );
      if (salesApprovalAccess) sources.push(
        {key:'sales-approval',owner:'compartido',table:'ventas_autorizaciones',title:'Ventas por autorizar · Brilla, bajo costo u obsequios',hint:'Mayte y Óscar reciben este mismo pendiente. Solo Gerencia resuelve las excepciones de registro Brilla. Incluye ventas de $0; se retira al aprobar o rechazar, no al leerlo.',path:'/creditek/erp/ventas.html#tituloAutorizaciones',filters:[['eq','estado','pendiente']]},
      );
    } else if (profile.rol === 'admin_tienda' && profile.tienda_codigo) {
      sources.push(
        {key:'brilla-registro',owner:'tienda',rpc:'brilla_tareas_registro',resultKey:'pendientes',title:'Brilla · registro de cliente pendiente',hint:'Completa NOVA y las referencias de la venta registrada.',path:'/creditek/erp/ventas.html#tituloAutorizaciones'},
        {key:'transfers',owner:'tienda',table:'traslados',title:'Traslados por recibir',path:'/creditek/erp/traslados.html',filters:[['eq','estado','despachado'],['eq','tienda_destino',profile.tienda_codigo]]},
        {key:'expense-corrections',owner:'tienda',table:'gastos',title:'Gastos devueltos · corregir y reenviar',path:'/creditek/erp/gastos.html',filters:[['eq','correccion_pendiente',true],['eq','tienda_codigo',profile.tienda_codigo]]},
      );
    }
    if (profile.rol === 'gerencia' && profile.id === OSCAR) sources.unshift(
      {key:'corozal-cash-correction',owner:'gerencia',rpc:'listar_rectificaciones_corozal',pendingStatus:'pendiente',title:'Rectificación del cierre de Corozal por autorizar',path:'/creditek/erp/ajustes-gerencia.html#rectificarCorozal'},
      {key:'management-adjustments',owner:'gerencia',table:'ajustes_gerencia_solicitudes',title:'Ajustes de caja y cartera por autorizar',path:'/creditek/erp/ajustes-gerencia.html#pendientes',filters:[['eq','estado','pendiente']]},
      {key:'supplier-adjustments',owner:'gerencia',table:'proveedores_ajustes_solicitudes',title:'Ajustes de proveedores por autorizar',path:'/creditek/erp/ajustes-gerencia.html#pendientes',filters:[['eq','estado','pendiente']]},
      {key:'bank-supplier-payments',owner:'gerencia',table:'banco_creditek_pagos_proveedor',title:'Pagos a proveedores por autorizar en Tesorería',path:'/creditek/erp/aliados-tesoreria.html#supplierBankApprovalSection',filters:[['eq','estado','pendiente']]},
    );
    if (financialAccess) sources.push(
      {key:'financial-approval',owner:'gerencia',table:'financial_entries',title:profile.rol==='gerencia'?'Gastos y retiros por autorizar':'Gastos y retiros · esperando autorización',path:'/creditek/erp/finanzas-programadas.html?vista=general#pendientes',filters:[['eq','status','pendiente_aprobacion']]},
      {key:'financial-payment',owner:'gestion',table:'financial_entries',title:'Ya autorizados · falta registrar el pago',hint:'Ya están autorizados. Siguen visibles hasta registrar y validar el pago con su soporte; no necesitan otra aprobación.',path:'/creditek/erp/aliados-tesoreria.html?vista=soportes',filters:[['eq','status','aprobado']]},
    );
    const queue = personalQueue(profile);
    if (queue === 'gestion') sources.push({
      key:'krediya-commerce',owner:'gestion',title:'KrediYA · comercios por vincular',
      hint:'Abre Novedades y verifica el comercio antes de liquidar su operación.',
      path:'/creditek/erp/aliados-liquidaciones?plataforma=krediya'
    });
    if (queue === 'gerencia') return sources.filter(source=>source.owner===queue||sharedApprovals.has(source.key));
    if (queue === 'gestion') return sources
      .filter(source=>source.owner===queue||source.owner==='compartido')
      .map(source=>delegatedToMayte.has(source.key)?{...source,owner:queue}:source);
    return sources;
  }

  const pendingOwnerLabels = Object.freeze({
    gerencia:'Gerencia',
    gestion:'Gestión · Mayte',
    compartido:'Gerencia y Gestión',
    tienda:'Tiendas',
    seguimiento:'Seguimiento',
  });

  function pendingGroups(items, role) {
    const order = role === 'auditoria'
      ? ['gestion','gerencia','compartido','tienda','seguimiento']
      : ['gerencia','gestion','compartido','tienda','seguimiento'];
    return order.map(owner=>({
      owner,
      label:pendingOwnerLabels[owner],
      items:items.filter(item=>(item.owner||'seguimiento')===owner&&(item.stale||item.count>0)),
    })).filter(group=>group.items.length);
  }

  async function pendingCount(sb, source, requests = new Map()) {
    if (source.key==='krediya-commerce') {
      // Read through existing reviewer RLS. Count the full queue, open its oldest item.
      const {data,count,error}=await sb.from('liquidation_incidents')
        .select('liquidation_id,liquidations!inner(plataforma,estado),liquidation_operations!inner(establishment_name,reconocida)',{count:'exact'})
        .eq('liquidations.plataforma','krediya').in('liquidations.estado',['importada','validada','con_novedades'])
        .eq('liquidation_operations.reconocida',false).eq('estado','abierta').eq('bloquea_aprobacion',true)
        .in('tipo',['comercio_no_reconocido','comercio_ambiguo']).order('created_at').order('id').limit(1);
      if(error || !Number.isSafeInteger(count) || count<0 || !Array.isArray(data) || (count && !data[0]?.liquidation_id))
        throw new Error('No se pudieron verificar las novedades de KrediYA.');
      if(!count)return {...source,count};
      const first=data[0];
      return {...source,count,hint:(first.liquidation_operations?.establishment_name||'Comercio sin nombre')+' · '+source.hint,
        path:source.path+'&lote='+encodeURIComponent(first.liquidation_id)+'&tab=incidents'};
    }
    if (source.rpc) {
      const key=JSON.stringify([source.rpc,source.args||{}]);
      if(!requests.has(key))requests.set(key,Promise.resolve().then(()=>source.args?sb.rpc(source.rpc,source.args):sb.rpc(source.rpc)));
      const result = await requests.get(key);
      if(source.resultKey){
        const rows=result.data?.[source.resultKey];
        if(result.error||!Array.isArray(rows)||rows.some(row=>!row||typeof row!=='object'||(source.resultKey==='diarias'&&(!Object.hasOwn(row,'confirmacion')||(row.confirmacion!==null&&typeof row.confirmacion!=='object')))))throw new Error('No se pudieron consultar todos los pendientes.');
        return {...source,count:source.resultKey==='diarias'?rows.filter(row=>row.confirmacion===null).length:rows.length};
      }
      if (source.pendingStatus) {
        if (result.error || !Array.isArray(result.data) || result.data.some(row => typeof row?.estado !== 'string')) {
          throw new Error('No se pudieron consultar todos los pendientes.');
        }
        return {...source,count:result.data.filter(row => row.estado === source.pendingStatus).length};
      }
      const count = Number(result.data);
      if (result.error || !['number','string'].includes(typeof result.data) || String(result.data).trim()==='' || !Number.isSafeInteger(count) || count < 0) throw new Error('No se pudieron consultar todos los pendientes.');
      return {...source, count};
    }
    let query = sb.from(source.table).select('id', {count:'exact', head:true});
    for (const [method, column, value] of source.filters) query = query[method](column, value);
    const result = await query;
    if (result.error || !Number.isSafeInteger(result.count) || result.count < 0) throw new Error('No se pudieron consultar todos los pendientes.');
    return {...source, count:result.count};
  }

  const formatDate = value => new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Bogota',
  }).format(new Date(value));

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  // Cada sesión consulta con sus propios permisos. Nunca replica una escritura.
  function watchApprovals(sb, profile, refresh) {
    if (!personalQueue(profile)) return;
    let running=false, previous={}, timer;
    const poll=async()=>{
      if (running || document.hidden) return;
      running=true;
      let changed=false;
      const check=async (key,query)=>{
        const controller=new AbortController();
        const timeout=global.setTimeout(()=>controller.abort(),12000);
        try {
          const {data,error}=await query.abortSignal(controller.signal);
          if(error || data==null || document.hidden) return;
          const signature=JSON.stringify(key==='gastos' ? data.map(({id,revision})=>({id,revision})) : data);
          if(previous[key]!==signature) {
            changed=true;
            previous[key]=signature;
          }
          document.dispatchEvent(new CustomEvent('kora-approval-snapshot',{detail:{key,signature}}));
        } finally { global.clearTimeout(timeout); }
      };
      try {
        await Promise.allSettled([
          check('gastos',sb.from('gastos').select('id,revision').eq('estado','registrado').order('id')),
          check('ventas',sb.from('ventas_autorizaciones').select('id').eq('estado','pendiente').order('id')),
          check('conteos',sb.rpc('conteos_pendientes_cantidad'))
        ]);
        if(changed) refresh();
      } finally { running=false; }
    };
    const start=()=>{global.clearInterval(timer);timer=global.setInterval(poll,10000);void poll();};
    global.addEventListener('pagehide',()=>global.clearInterval(timer));
    global.addEventListener('pageshow',start);
    global.addEventListener('focus',poll);
    global.addEventListener('online',poll);
    document.addEventListener('visibilitychange',poll);
    start();
  }

  function mount({ sb, profile }) {
    const trigger = document.querySelector('[data-kora-notifications]');
    if (!sb || !profile?.id || profile.activo===false || !trigger || trigger.dataset.koraNotificationsReady === 'true') return;
    trigger.dataset.koraNotificationsReady = 'true';
    trigger.disabled = false;
    trigger.setAttribute('aria-label', 'Notificaciones');
    trigger.title = 'Notificaciones';
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-haspopup', 'dialog');

    const count = element('span', '', 'kora-notifications-count');
    count.setAttribute('data-kora-notification-count', '');
    count.hidden = true;
    trigger.append(count);

    const panel = element('section', undefined, 'kora-notifications-panel');
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Notificaciones');
    panel.innerHTML = `<header class="kora-notifications-panel__header">
      <div><strong>Notificaciones</strong><span data-kora-notifications-summary></span></div>
      <div class="kora-notifications-panel__actions"><button type="button" class="ghost" data-kora-notifications-refresh>Actualizar</button><button type="button" class="ghost" data-kora-notifications-read-all>Marcar avisos como leídos</button></div>
    </header>
    <p class="kora-notifications-updated" data-kora-notifications-updated>Consultando pendientes…</p>
    <div class="kora-notifications-list" data-kora-notifications-list></div>
    <p class="kora-notifications-status" role="status" data-kora-notifications-status></p>`;
    document.body.append(panel);

    let notifications = [];
    let pending = [];
    let incomplete = false;
    let loading = false;
    let reloadRequested = false;
    let lastVerified = null;
    const refreshKey = `kora-notifications-refresh:${profile.id}`;

    function setStatus(message, isError = false) {
      const node = panel.querySelector('[data-kora-notifications-status]');
      node.textContent = message || '';
      node.dataset.kind = isError ? 'error' : 'success';
    }

    function updateCount() {
      const unread = notifications.filter(item => !item.read_at).length;
      const tasks = pending.filter(item=>!item.stale).reduce((sum,item)=>sum+item.count,0);
      // Los avisos históricos no son trámites pendientes ni se suman dos veces.
      const showDot = profile.rol === 'admin_tienda' && !tasks && unread > 0;
      count.textContent = incomplete ? '!' : showDot ? '•' : tasks > 99 ? '99+' : String(tasks);
      count.hidden = tasks === 0 && !incomplete && !showDot;
      const summary = `${tasks} pendientes${incomplete?' comprobados · consulta incompleta':''} · ${unread} ${unread === 1 ? 'aviso' : 'avisos'} sin leer`;
      trigger.setAttribute('aria-label', `Notificaciones, ${summary}`);
      trigger.title = summary;
      panel.querySelector('[data-kora-notifications-summary]').textContent = tasks || unread || incomplete ? summary : 'Sin pendientes ni avisos nuevos';
    }

    function safePath(item) {
      const configured = String(item.metadata?.internal_path || '');
      const allowed = /^\/creditek\/erp\/(?:mis-reportes|incidencias)\.html\?id=[0-9a-f-]{36}$/i;
      if (allowed.test(configured)) {
        return configured.replace('/mis-reportes.html', '/incidencias.html');
      }
      return `/creditek/erp/incidencias.html?id=${encodeURIComponent(item.incident_id)}`;
    }

    async function markRead(item) {
      if (item.read_at || detailNotices.has(item.type)) return;
      const readAt = new Date().toISOString();
      const { error } = await sb.from('kora_notifications')
        .update({ read_at: readAt })
        .eq('id', item.id)
        .is('read_at', null);
      if (error) throw error;
      item.read_at = readAt;
      updateCount();
      refreshAfterChange();
    }

    function render() {
      const list = panel.querySelector('[data-kora-notifications-list]');
      list.replaceChildren();
      if (pending.some(item=>item.stale||item.count>0)) {
        list.append(element('p','Pendientes por gestionar · se retiran al resolver el trámite, no al leerlos.','kora-notifications-empty'));
        pendingGroups(pending, profile.rol).forEach(group=>{
          const heading=element('h3',group.label,'kora-notifications-empty');
          heading.dataset.pendingOwner=group.owner;
          list.append(heading);
          group.items.forEach(item=>{
            const button=element('button',undefined,'kora-notification-item ghost');
            button.type='button';
            button.dataset.pending=item.key;
            button.dataset.unread='true';
            button.dataset.stale=String(Boolean(item.stale));
            button.append(element('strong',`${item.stale?'Por comprobar':item.count} · ${item.title}`));
            if(item.stale)button.append(element('span',Number.isSafeInteger(item.count)?`Último conteo: ${item.count}. No está actualizado; pulsa Actualizar.`:'No se pudo comprobar esta categoría; pulsa Actualizar.','kora-notification-item__detail'));
            if (item.hint) button.append(element('span',item.hint,'kora-notification-item__detail'));
            button.append(element('span','Abrir pendientes','kora-notification-item__link'));
            button.addEventListener('click',()=>location.assign(item.path));
            list.append(button);
          });
        });
      }
      if (!notifications.length) {
        if (!pending.some(item=>item.stale||item.count>0)) list.append(element('p', incomplete?'No se pudo comprobar si estás al día.':'No tienes notificaciones ni trámites pendientes.', 'kora-notifications-empty'));
        updateCount();
        return;
      }
      list.append(element('p','Historial de avisos · no se suma al contador de pendientes. Leer un aviso no cambia el estado del trámite.','kora-notifications-empty'));
      notifications.forEach(item => {
        const button = element('button', undefined, 'kora-notification-item ghost');
        button.type = 'button';
        button.dataset.unread = String(!item.read_at);
        const title = element('strong', item.title);
        const message = element('span', item.message);
        const metadata = item.metadata || {};
        if (item.type === 'incident_resolved') {
          if (metadata.resolution) button.append(element('span', `Resolución: ${metadata.resolution}`, 'kora-notification-item__detail'));
          if (metadata.fixed_version) button.append(element('span', `Versión: ${metadata.fixed_version}`, 'kora-notification-item__detail'));
          if (metadata.responsible) button.append(element('span', `Responsable: ${metadata.responsible}`, 'kora-notification-item__detail'));
        }
        const time = element('time', formatDate(item.created_at));
        time.dateTime = item.created_at;
        button.prepend(title, message);
        button.append(time, element('span', 'Ver incidencia', 'kora-notification-item__link'));
        button.addEventListener('click', async () => {
          try {
            await markRead(item);
            location.assign(safePath(item));
          } catch (error) {
            setStatus(error.message || 'No fue posible abrir la notificación.', true);
          }
        });
        list.append(button);
      });
      updateCount();
    }

    async function loadNotices() {
      if (personalQueue(profile)) return {data: []};
      const limit = 50;
      const latest = () => sb.from('kora_notifications')
        .select('id,type,title,message,incident_id,read_at,created_at,metadata')
        .order('created_at', { ascending: false })
        .limit(limit);
      const recent = await latest();
      if (recent.error || !Array.isArray(recent.data)) return recent;
      const read = recent.data.filter(item => item.read_at);
      if (!read.length) return recent;
      // Un aviso sin leer puede ser anterior a los últimos 50. Conservar el
      // orden de creación en ambos grupos, sin ordenar por fecha de lectura.
      const unread = recent.data.length === limit
        ? await latest().is('read_at', null)
        : {data: recent.data.filter(item => !item.read_at)};
      if (unread.error || !Array.isArray(unread.data)) return unread;
      return {data: [...unread.data, ...read].slice(0, limit)};
    }

    async function load() {
      if (loading) { reloadRequested = true; return; }
      loading = true;
      panel.setAttribute('aria-busy','true');
      panel.querySelector('[data-kora-notifications-refresh]').disabled=true;
      const bounded=request=>new Promise((resolve,reject)=>{
        const timer=global.setTimeout(()=>reject(new Error('La consulta tardó demasiado.')),15000);
        Promise.resolve(request).then(resolve,reject).finally(()=>global.clearTimeout(timer));
      });
      try {
        const results = await Promise.allSettled([loadNotices(),
          ['gerencia','auditoria'].includes(profile.rol)?sb.rpc('es_controlador_financiero'):Promise.resolve({data:false}),
          ['gerencia','auditoria'].includes(profile.rol)&&profile.activo!==false?sb.rpc('puede_autorizar_venta_excepcional'):Promise.resolve({data:false}),
        ].map(bounded));
        incomplete = false;
        const notices=results[0];
        if(notices.status==='rejected'||notices.value.error||!Array.isArray(notices.value.data)) incomplete=true;
        else notifications=notices.value.data;
        const access=results[1];
        const financialAccess=access.status==='fulfilled'&&!access.value.error&&access.value.data===true;
        if(access.status==='rejected'||access.value.error||typeof access.value.data!=='boolean') incomplete=true;
        const salesAccess=results[2];
        const salesApprovalAccess=salesAccess.status==='fulfilled'&&!salesAccess.value.error&&salesAccess.value.data===true;
        if(salesAccess.status==='rejected'||salesAccess.value.error||typeof salesAccess.value.data!=='boolean') incomplete=true;
        const sources=pendingSources(profile,financialAccess,salesApprovalAccess);
        const requests=new Map();
        const counts=await Promise.allSettled(sources.map(source=>bounded(pendingCount(sb,source,requests))));
        pending=counts.map((result,i)=>{
          if(result.status==='fulfilled')return result.value;
          incomplete=true;
          return {...(pending.find(item=>item.key===sources[i].key)||sources[i]),stale:true};
        });
        if(!incomplete)lastVerified=new Date();
        panel.querySelector('[data-kora-notifications-updated]').textContent=lastVerified?`${incomplete?'Última verificación completa':'Actualizado'}: ${formatDate(lastVerified)} · Colombia`:'Pendientes sin verificar';
        render();
        setStatus(incomplete?'No se pudieron actualizar todos los pendientes. El signo ! indica que el total no está verificado. Pulsa Actualizar para reintentar.':'',incomplete);
      } catch (error) {
        incomplete=true;
        pending=pending.map(item=>({...item,stale:true}));
        panel.querySelector('[data-kora-notifications-updated]').textContent=lastVerified?`Última verificación completa: ${formatDate(lastVerified)} · Colombia`:'Pendientes sin verificar';
        render();
        setStatus(error.message || 'No fue posible cargar las notificaciones.', true);
      } finally {
        loading = false;
        panel.setAttribute('aria-busy','false');
        panel.querySelector('[data-kora-notifications-refresh]').disabled=false;
        // Una aprobación puede terminar mientras el conteo anterior sigue en vuelo.
        if (reloadRequested) { reloadRequested = false; void load(); }
      }
    }

    function refreshAfterChange() {
      // Solo se transmite una invalidación, nunca datos financieros ni personales.
      try { localStorage.setItem(refreshKey, `${Date.now()}:${Math.random()}`); } catch (_) { /* foco y sondeo siguen disponibles */ }
      void load();
    }

    function close({ restoreFocus = true } = {}) {
      panel.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus();
    }

    async function open() {
      panel.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      await load();
      panel.querySelector('button')?.focus();
    }

    trigger.addEventListener('click', () => panel.hidden ? open() : close());
    panel.querySelector('[data-kora-notifications-refresh]').addEventListener('click',load);
    panel.querySelector('[data-kora-notifications-read-all]').addEventListener('click', async () => {
      const unread = notifications.filter(item => !item.read_at && !detailNotices.has(item.type));
      const remaining = notifications.some(item => !item.read_at && detailNotices.has(item.type));
      const hint = 'Abre cada incidencia para leer su respuesta.';
      if (!unread.length) {
        if (remaining) setStatus(hint);
        return;
      }
      const readAt = new Date().toISOString();
      const { error } = await sb.from('kora_notifications')
        .update({ read_at: readAt })
        .in('id', unread.map(item => item.id))
        .is('read_at', null);
      if (error) {
        setStatus(error.message || 'No fue posible marcar las notificaciones.', true);
        return;
      }
      unread.forEach(item => { item.read_at = readAt; });
      render();
      setStatus(remaining ? hint : 'Avisos marcados como leídos. Los trámites pendientes se retiran al resolverlos.');
      refreshAfterChange();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !panel.hidden) close();
    });
    document.addEventListener('pointerdown', event => {
      if (!panel.hidden && !panel.contains(event.target) && !trigger.contains(event.target)) {
        close({ restoreFocus: false });
      }
    });
    document.addEventListener('kora-notifications-refresh', refreshAfterChange);
    watchApprovals(sb,profile,load);
    window.addEventListener('storage', event => { if (event.key === refreshKey) void load(); });
    window.addEventListener('focus', load);
    window.addEventListener('online', load);
    const refreshVisible=()=>{if(!document.hidden)load();};
    document.addEventListener('visibilitychange',refreshVisible);
    let timer=window.setInterval(refreshVisible,60000);
    window.addEventListener('pagehide',()=>window.clearInterval(timer));
    window.addEventListener('pageshow',()=>{
      window.clearInterval(timer);
      timer=window.setInterval(refreshVisible,60000);
      void load();
    });
    load();
  }

  global.KoraNotifications = Object.freeze({ mount, pendingSources, pendingGroups, pendingCount, colombiaToday });
  document.dispatchEvent(new CustomEvent('kora-notifications-ready'));
})(window);
