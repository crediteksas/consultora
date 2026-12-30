(function(){
  'use strict';
  const MAITE='d1782db6-bacc-4caf-af6f-ce1b8d1c0391';
  const OSCAR='6de0ad26-64af-4966-8cd9-d468880af627';
  const env=window.__KORA_ENV__;
  const sb=supabase.createClient(env.KORA_ERP_SUPABASE_URL,env.KORA_ERP_SUPABASE_ANON_KEY);
  const $=id=>document.getElementById(id);
  const treasuryWorkspace=$('supplierPaymentsWorkspace');
  const isTreasury=Boolean(treasuryWorkspace);
  const money=n=>new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(Number(n));
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'America/Bogota'});
  let perfil=null,cuenta=null,proveedores=[],facturas=[],solicitudes=[],aplicaciones=[],busy=false,requestId=null;
  let reporteListo=false;
  function estadoPresentacion(s){
    return s.estado==='rechazado' && s.pagado_at && String(s.concepto||'').includes('SUSTITUIDO: pago directo de Óscar, sin Banco Creditek') ? 'sustituido' : s.estado;
  }
  function etiquetaEstado(s){return estadoPresentacion(s)==='sustituido'?'Registro sustituido · pago personal de Óscar':s.estado;}
  function reportData(){
    if(!reporteListo)throw new Error('Actualiza la consulta antes de exportar; aún no ha terminado.');
    const exact=n=>n==null?'Sin saldo registrado':new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:0,maximumFractionDigits:0}).format(Number(n));
    if(!isTreasury)return {filters:[['Cuenta','Banco Creditek · •••• 4006'],['Corte del saldo',cuenta?.fecha_corte||'Sin apertura registrada']],metrics:[['Saldo de control de Banco',exact(cuenta?.saldo_actual)]],tables:[]};
    const estados=['pendiente','autorizado','pagado','rechazado','sustituido'];
    return {filters:[['Cuenta','Banco Creditek · •••• 4006'],['Corte del saldo',cuenta?.fecha_corte||'Sin apertura registrada'],['Cobertura de pagos','Hasta 200 solicitudes más recientes; los importes son de esta consulta']],
      metrics:[['Saldo de control de Banco',exact(cuenta?.saldo_actual)],...estados.map(estado=>['Importe '+estado+' · solicitudes consultadas',exact(solicitudes.filter(s=>estadoPresentacion(s)===estado).reduce((n,s)=>n+Number(s.monto),0))])],
      tables:estados.map(estado=>({heading:'Pagos a proveedores · '+estado,kind:'detail',headers:['Fecha solicitud','Proveedor','Concepto','Estado','Valor COP',estado==='sustituido'?'Fecha pago personal':'Fecha giro','Referencia bancaria'],rows:solicitudes.filter(s=>estadoPresentacion(s)===estado).map(s=>[fecha(s.solicitado_at),nombre(s.proveedor_id),s.concepto,etiquetaEstado(s),exact(s.monto),s.pagado_at?fecha(s.pagado_at):'—',estado==='sustituido'?'—':s.referencia_bancaria||'—']),sumColumns:[4],currencyColumns:[4]}))};
  }
  function nombre(id){return proveedores.find(p=>p.id===id)?.nombre||id}
  function deuda(id){return facturas.filter(f=>f.proveedor_id===id).reduce((sum,f)=>sum+Number(f.saldo||0),0)}
  function fecha(value){return value?new Date(value).toLocaleString('es-CO',{timeZone:'America/Bogota'}):'—'}
  function aviso(id,message,error=false){const el=$(id);el.textContent=message;el.className=error?'error':'ok'}
  async function obtenerFacturas(){
    const rows=[];
    for(let from=0;;from+=1000){
      const {data,error}=await sb.from('facturas_proveedor').select('id,proveedor_id,numero,fecha,saldo').order('id').range(from,from+999);
      if(error)throw error;
      rows.push(...(data||[]));
      if((data||[]).length<1000)return rows;
    }
  }
  function renderCuenta(){
    if(!cuenta){$('cuentaEstado').textContent='No se encontró la cuenta Creditek; no se puede solicitar ni registrar pagos.';return;}
    const sincronizada=cuenta.saldo_actual!==null;
    const diferencia=sincronizada&&Number(cuenta.saldo_actual)<0;
    $('cuentaEstado').innerHTML=`<p><strong>Creditek S.A.S. · •••• 4006</strong><br>${cuenta.banco?esc(cuenta.banco)+' · '+esc(cuenta.tipo_cuenta):'Banco y tipo de cuenta pendientes de confirmar'}</p>
      <p class="${sincronizada&&!diferencia?'ok':'error'}">${sincronizada?'Saldo de control: '+money(cuenta.saldo_actual)+' · corte '+esc(cuenta.fecha_corte):'Saldo bancario todavía no sincronizado. Ningún giro a proveedores puede registrarse.'}</p>
      ${diferencia?`<p class="error" role="status"><strong>Pendiente de conciliación: ${money(-Number(cuenta.saldo_actual))}.</strong> Los pagos realizados y sus soportes están registrados. Este saldo de control negativo no es el saldo disponible confirmado por el banco. Revisa ingresos y movimientos faltantes; no repitas los pagos.</p>`:''}
      ${!sincronizada&&perfil.id===OSCAR&&!isTreasury?`<form id="sincronizarForm"><p>Óscar registra una sola apertura con el saldo real y su fecha de corte. Esta acción no crea pagos ni aplica facturas.</p>
        <div class="grid"><label class="field">Saldo real (COP)<input name="saldo" type="number" min="0" step="1" required></label>
        <label class="field">Fecha de corte<input name="fecha" type="date" max="${today()}" required></label>
        <label class="field wide">Motivo y fuente de la cifra<input name="motivo" minlength="10" maxlength="300" required></label></div>
        <button class="btn primary" type="submit">Sincronizar saldo inicial</button><p id="sincronizarEstado" role="status"></p></form>`:''}`;
    if($('sincronizarForm'))$('sincronizarForm').onsubmit=sincronizar;
  }
  function validarSolicitud(){
    const id=$('proveedor').value,monto=Number($('monto').value),concepto=$('concepto').value.trim();
    const saldo=id?deuda(id):0;
    $('deuda').value=id?(saldo<0?money(-saldo)+' a favor de Creditek':money(saldo)):'';
    $('excedenteAviso').textContent=id&&monto>Math.max(0,saldo)?`El giro supera la deuda neta. El saldo quedaría ${money(saldo-monto)} (${money(monto-saldo)} a favor de Creditek). Requiere autorización de Óscar.`:'';
    $('solicitar').disabled=busy||!id||!Number.isSafeInteger(monto)||monto<=0||monto>=1e15||concepto.length<8;
  }
  function tarjeta(s,acciones){
    const sustituido=estadoPresentacion(s)==='sustituido';
    const asignaciones=aplicaciones.filter(a=>a.solicitud_id===s.id).sort((a,b)=>a.orden-b.orden);
    const detalle=asignaciones.length?`<details><summary>Aplicación a ${asignaciones.length} documento(s), incluidos anticipos si hubo excedente</summary><ol>${asignaciones.map(a=>{
      const f=facturas.find(row=>row.id===a.factura_id);
      return `<li>${esc(f?.numero||a.factura_id)} · ${money(a.monto)}</li>`;
    }).join('')}</ol></details>`:'';
    const control=acciones==='decidir'&&perfil.id===OSCAR?`<div class="actions"><button class="btn primary" data-aprobar="${s.id}">Autorizar</button><button class="btn" data-rechazar="${s.id}">Rechazar</button></div>`:
      acciones==='pagar'&&perfil.id===MAITE?`<form class="pagoForm" data-pago="${s.id}"><div class="grid">
        <label class="field">Fecha real del giro<input name="fecha" type="date" max="${today()}" value="${today()}" required></label>
        <label class="field">Referencia bancaria<input name="referencia" minlength="3" required></label>
        <label class="field wide">Comprobante bancario (PDF, JPG o PNG; máximo 10 MB)<input name="soporte" type="file" accept="application/pdf,image/jpeg,image/png" required></label></div>
        <button class="btn primary" type="submit" ${cuenta?.saldo_actual==null?'disabled':''}>Registrar giro comprobado y aplicar a facturas</button>
        ${cuenta?.saldo_actual==null?'<p class="error">Pendiente de sincronizar Banco. La autorización no permite mover saldos todavía.</p>':''}</form>`:'';
    return `<article class="card"><strong>${esc(nombre(s.proveedor_id))}</strong> <span class="tag ${esc(estadoPresentacion(s))}">${esc(etiquetaEstado(s))}</span>
      <p><strong>${money(s.monto)}</strong> · ${esc(s.concepto)}</p>
      ${s.estado==='pagado'&&Number(s.saldo_favor_generado)>0?`<p class="ok">Excedente registrado a favor de Creditek: ${money(s.saldo_favor_generado)}.</p>`:''}
      ${!sustituido&&s.estado!=='pagado'&&s.monto>Math.max(0,deuda(s.proveedor_id))?`<p>Supera la deuda neta actual; después del giro quedaría ${money(Number(s.monto)-deuda(s.proveedor_id))} a favor de Creditek.</p>`:''}
      <p class="muted">Solicitó Maite · ${esc(fecha(s.solicitado_at))}${s.autorizado_at?' · Decisión '+esc(fecha(s.autorizado_at)):''}${s.pagado_at?(sustituido?' · Pago personal ':' · Giro ')+esc(fecha(s.pagado_at)):''}</p>
      ${s.motivo_rechazo?`<p class="${sustituido?'muted':'error'}">${sustituido?'Motivo de sustitución':'Rechazo'}: ${esc(s.motivo_rechazo)}</p>`:''}
      ${s.estado==='pagado'?`<p>Banco ${money(s.saldo_banco_antes)} → ${money(s.saldo_banco_despues)} · Referencia ${esc(s.referencia_bancaria)}</p>`:''}
      ${detalle}${control}</article>`;
  }
  function renderSolicitudes(){
    $('pendientes').innerHTML=solicitudes.filter(s=>s.estado==='pendiente').map(s=>tarjeta(s,'decidir')).join('')||'<p>No hay solicitudes pendientes.</p>';
    $('autorizados').innerHTML=solicitudes.filter(s=>s.estado==='autorizado').map(s=>tarjeta(s,'pagar')).join('')||'<p>No hay pagos autorizados por girar.</p>';
    $('historial').innerHTML=solicitudes.filter(s=>['pagado','rechazado'].includes(s.estado)).map(s=>tarjeta(s,'')).join('')||'<p>No hay movimientos en este libro.</p>';
    (treasuryWorkspace||document).querySelectorAll('[data-aprobar]').forEach(b=>b.onclick=()=>decidir(b.dataset.aprobar,true));
    (treasuryWorkspace||document).querySelectorAll('[data-rechazar]').forEach(b=>b.onclick=()=>decidir(b.dataset.rechazar,false));
    (treasuryWorkspace||document).querySelectorAll('.pagoForm').forEach(f=>f.onsubmit=registrarGiro);
  }
  async function cargar(){
    reporteListo=false;
    $('cuentaEstado').dataset.koraReportSource='banco';
    $('cuentaEstado').koraReportData=reportData;
    const [c,p,s,a]=await Promise.all([
      sb.from('banco_creditek_cuentas').select('*').eq('numero_cuenta','87600004006').maybeSingle(),
      sb.from('proveedores').select('id,nombre').eq('activo',true).order('nombre'),
      sb.from('banco_creditek_pagos_proveedor').select('*').order('solicitado_at',{ascending:false}).limit(200),
      sb.from('banco_creditek_aplicaciones_proveedor').select('solicitud_id,factura_id,monto,orden').limit(500),
    ]);
    for(const result of [c,p,s,a])if(result.error)throw result.error;
    cuenta=c.data;proveedores=p.data||[];solicitudes=s.data||[];aplicaciones=a.data||[];
    facturas=await obtenerFacturas();
    $('proveedor').innerHTML='<option value="">Selecciona</option>'+proveedores.map(x=>`<option value="${x.id}">${esc(x.nombre)}</option>`).join('');
    renderCuenta();renderSolicitudes();validarSolicitud();reporteListo=true;
  }
  async function solicitar(){
    if(busy||perfil.id!==MAITE)return;
    validarSolicitud();if($('solicitar').disabled)return;
    const proveedor=$('proveedor').value,monto=Number($('monto').value),concepto=$('concepto').value.trim();
    if(!confirm(`¿Solicitar ${money(monto)} para ${nombre(proveedor)}?\n${$('excedenteAviso').textContent}\n\nNo se escogerá factura ni se descontará dinero hasta el giro comprobado.`))return;
    busy=true;validarSolicitud();requestId||=crypto.randomUUID();
    const {error}=await sb.rpc('banco_creditek_solicitar_pago_proveedor',{
      p_id:requestId,p_proveedor_id:proveedor,p_monto:monto,p_concepto:concepto,
    });
    busy=false;
    if(error){aviso('solicitarEstado','No se registró: '+error.message,true);validarSolicitud();return;}
    requestId=null;$('monto').value='';$('concepto').value='';
    aviso('solicitarEstado','Solicitud enviada a Óscar. Banco y facturas no cambiaron.');await cargar();document.dispatchEvent(new CustomEvent('kora-supplier-payment-changed',{detail:{source:'supplier-workspace'}}));
  }
  async function decidir(id,aprobar){
    if(busy||perfil.id!==OSCAR)return;
    let motivo=null;
    if(aprobar){if(!confirm('¿Autorizas el monto completo de este pago al proveedor, incluido cualquier anticipo o excedente? Todavía no se descontará Banco ni se abonarán facturas. El excedente quedará a favor de Creditek.'))return;}
    else{motivo=prompt('Motivo del rechazo (mínimo 10 caracteres):');if(motivo===null)return;if(motivo.trim().length<10){alert('Escribe al menos 10 caracteres.');return;}}
    busy=true;
    const {error}=await sb.rpc('banco_creditek_decidir_pago_proveedor',{
      p_id:id,p_aprobar:aprobar,p_motivo_rechazo:motivo,
    });
    busy=false;
    if(error){alert('No se registró la decisión: '+error.message);return;}
    await cargar();document.dispatchEvent(new CustomEvent('kora-supplier-payment-changed',{detail:{source:'supplier-workspace'}}));
  }
  async function sincronizar(event){
    event.preventDefault();if(busy||perfil.id!==OSCAR)return;
    const form=event.currentTarget,values=Object.fromEntries(new FormData(form));
    const saldo=Number(values.saldo);
    if(!Number.isInteger(saldo)||saldo<0)return aviso('sincronizarEstado','El saldo debe estar en pesos enteros.',true);
    if(!confirm(`¿Registrar ${money(saldo)} como saldo inicial de ${cuenta.banco} •••• 4006, corte ${values.fecha}?\n\nLa apertura queda auditada y no se puede repetir.`))return;
    busy=true;
    const {error}=await sb.rpc('banco_creditek_sincronizar_saldo',{
      p_saldo:saldo,p_fecha_corte:values.fecha,p_motivo:values.motivo,
    });
    busy=false;
    if(error){aviso('sincronizarEstado','No se sincronizó: '+error.message,true);return;}
    if(isTreasury)await cargar();else{const result=await sb.from('banco_creditek_cuentas').select('*').eq('numero_cuenta','87600004006').maybeSingle();if(result.error)throw result.error;cuenta=result.data;renderCuenta();}
  }
  async function registrarGiro(event){
    event.preventDefault();if(busy||perfil.id!==MAITE||cuenta?.saldo_actual==null)return;
    const form=event.currentTarget,id=form.dataset.pago,s=solicitudes.find(x=>x.id===id);
    if(!s)return;
    const values=Object.fromEntries(new FormData(form)),file=form.elements.soporte.files[0];
    if(!file||!['application/pdf','image/jpeg','image/png'].includes(file.type)||file.size>10*1024*1024){
      alert('Selecciona un PDF, JPG o PNG de máximo 10 MB.');return;
    }
    if(!confirm(`Confirma que el banco YA giró ${money(s.monto)} a ${nombre(s.proveedor_id)} y que el comprobante corresponde a ese pago. KORA descontará el giro completo de Banco, abonará las facturas más antiguas y conservará cualquier excedente como saldo a favor.`))return;
    busy=true;form.querySelector('button[type=submit]').disabled=true;
    const ext=file.type==='application/pdf'?'pdf':file.type==='image/png'?'png':'jpg';
    const path=`aliados/tesoreria/${crypto.randomUUID()}.${ext}`;
    const uploaded=await sb.storage.from('soportes').upload(path,file,{contentType:file.type,upsert:false});
    if(uploaded.error){busy=false;form.querySelector('button[type=submit]').disabled=false;alert('No se cargó el soporte: '+uploaded.error.message);return;}
    const {error}=await sb.rpc('banco_creditek_registrar_giro_proveedor',{
      p_id:id,p_fecha_pago:values.fecha,p_referencia_bancaria:values.referencia,p_soporte_path:path,
    });
    busy=false;
    if(error){form.querySelector('button[type=submit]').disabled=false;alert('No se registró el giro ni se movió ningún saldo: '+error.message);return;}
    await cargar();document.dispatchEvent(new CustomEvent('kora-supplier-payment-changed',{detail:{source:'supplier-workspace'}}));
  }
  function prepararDatafono(){
    const dia=$('diaDatafono'), panel=$('datafonoPanel'), salida=$('cobrosDatafono');
    const abono=$('fechaAbonoDatafono'), hasta=$('hastaDatafono');
    if(!dia || !panel || !salida)return;
    dia.value=hasta.value=abono.value=today();
    let consulta=0;
    const cents=n=>Math.round(Number(n)*100);
    const cop=n=>(n/100).toLocaleString('es-CO',{style:'currency',currency:'COP'});
    async function todas(f){
      const rows=[];
      for(;;){
        const {data,error}=await f().range(rows.length,rows.length+199);
        if(error)throw error;
        if(!data.length)return rows;
        rows.push(...data);
      }
    }
    async function consultar(){
      const turno=++consulta, desde=dia.value, fin=hasta.value, fecha=abono.value;
      if(!desde || !fin || fin<desde || !fecha){salida.textContent='Revisa las fechas seleccionadas.';return;}
      salida.textContent='Consultando cobros…';
      try{
        const [ventas,grupos,docs]=await Promise.all([
          todas(()=>sb.from('ventas').select('id,fecha,consecutivo,tienda_codigo,tipo,datafono_ref,datafono_monto,origen:tienda_codigo(nombre)')
            .gte('fecha',desde).lte('fecha',fin).eq('anulada',false).not('datafono_ref','is',null).order('id')),
          todas(()=>sb.from('datafono_conciliaciones').select('id,ventas,fecha,neto,clave,bruto').order('id')),
          todas(()=>sb.from('ingresos_plataformas_extractos').select('id,abonos,cuenta_referencia').eq('mes',fecha.slice(0,7)+'-01').order('id'))
        ]);
        if(turno!==consulta)return;
        const usadas=new Map(grupos.flatMap(g=>g.ventas.map(id=>[id,g])));
        const claves=new Set(grupos.map(g=>g.clave));
        const opciones=docs.flatMap(d=>d.abonos.filter(a=>a.date===fecha && cents(a.amount)>0 && !claves.has(a.key))
          .map(a=>({...a,doc:d.id,cuenta:d.cuenta_referencia})));
        const confirmar=perfil.rol==='gerencia';
        const pendientes=ventas.filter(v=>!usadas.has(v.id));
        const total=vs=>vs.reduce((s,v)=>s+cents(v.datafono_monto),0);
        const detalle=v=>esc(v.fecha)+' · '+esc(v.origen?.nombre || v.tienda_codigo)+' · Venta #'+esc(v.consecutivo)+
          ' · '+(v.tipo==='credito'?'Inicial':'Contado')+' · '+cop(cents(v.datafono_monto))+' · Ref. '+esc(v.datafono_ref);
        const confirmados=grupos.filter(g=>ventas.some(v=>usadas.get(v.id)===g));
        salida.innerHTML='<h3>Ingreso esperado · '+cop(total(pendientes))+'</h3>'+
          pendientes.map((v,i)=>'<label style="display:block;padding:8px">'+(confirmar?'<input type="checkbox" value="'+i+'"> ':'')+detalle(v)+'</label>').join('')+
          (!confirmar ? '<p>Solo Gerencia puede confirmar el abono neto.</p>' : pendientes.length && opciones.length ? '<label>Abono neto del extracto<select style="width:100%"><option value="">Selecciona un abono</option>'+
            opciones.map((a,i)=>'<option value="'+i+'">'+esc(a.cuenta)+' · '+cop(cents(a.amount))+' · '+esc(a.description)+' · '+esc(a.key)+'</option>').join('')+
            '</select></label><p role="status"></p><button type="button" class="btn" disabled>Confirmar abono neto</button>' :
            '<p>'+(!pendientes.length?'Sin cobros pendientes en el período.':!docs.length?'Falta el extracto de ese mes. Los cobros siguen pendientes.':'No hay abonos disponibles en la fecha elegida.')+'</p>')+
          confirmados.map(g=>'<details><summary>Confirmado · '+esc(g.fecha)+' · Neto del grupo '+cop(cents(g.neto))+'</summary><p>Grupo completo de '+g.ventas.length+
            ' ventas · Bruto '+cop(cents(g.bruto))+' · Diferencia '+cop(cents(g.bruto)-cents(g.neto))+'</p>'+
            ventas.filter(v=>usadas.get(v.id)===g).map(v=>'<p>'+detalle(v)+'</p>').join('')+'</details>').join('');
        const select=salida.querySelector('select'), btn=salida.querySelector('button'), msg=salida.querySelector('[role=status]');
        salida.onchange=null;
        if(!select)return;
        const elegidas=()=>Array.from(salida.querySelectorAll('input:checked'),c=>pendientes[Number(c.value)]);
        let guardando=false;
        salida.onchange=()=>{
          const vs=elegidas(), a=opciones[select.value], bruto=total(vs);
          btn.disabled=guardando || !a || !vs.length || vs.length>500 || cents(a.amount)>bruto || vs.some(v=>v.fecha>fecha);
          msg.textContent='Seleccionado '+cop(bruto)+(a?' · Neto '+cop(cents(a.amount))+' · Diferencia '+cop(bruto-cents(a.amount)):'')+
            (a && (cents(a.amount)>bruto || vs.some(v=>v.fecha>fecha))?' · Revisa el importe o la fecha del abono.':'');
        };
        btn.onclick=async()=>{
          if(turno!==consulta || guardando || btn.disabled)return;
          const vs=elegidas(), a=opciones[select.value], bruto=total(vs);
          if(!confirm('¿Vincular '+vs.length+' cobros por '+cop(bruto)+' al abono de '+cop(cents(a.amount))+' del '+fecha+'? Diferencia '+cop(bruto-cents(a.amount))+'. El saldo no cambia.'))return;
          guardando=true;btn.disabled=true;
          try{
            const {error}=await sb.from('datafono_conciliaciones').insert({ventas:vs.map(v=>v.id),extracto_id:a.doc,clave:a.key,neto:a.amount,fecha,bruto:bruto/100});
            if(error)throw error;
            if(turno===consulta)await consultar();
          }catch(e){msg.textContent='No se pudo verificar la confirmación. Consulta nuevamente antes de reintentar. '+(e.code==='23505'?'Ya se usó una venta o el abono.':'');}
        };
      }catch(e){if(turno===consulta)salida.textContent='No se pudieron consultar los cobros. '+e.message;}
    }
    panel.ontoggle=()=>{if(panel.open)consultar();};
    dia.onchange=hasta.onchange=abono.onchange=consultar;
    $('consultarDatafono').onclick=consultar;
  }
  async function iniciar(){
    const {data:{session}}=await sb.auth.getSession();if(!session)return;
    const {data:p,error}=await sb.from('perfiles').select('id,rol,activo').eq('id',session.user.id).single();
    if(error||!p?.activo||!((p.id===MAITE&&p.rol==='auditoria')||(p.id===OSCAR&&p.rol==='gerencia')))return;
    perfil=p;if(!isTreasury)$('app').hidden=false;
    if(!isTreasury){
      prepararDatafono();
      window.KoraBankIncome?.(sb);
      try{const result=await sb.from('banco_creditek_cuentas').select('*').eq('numero_cuenta','87600004006').maybeSingle();if(result.error)throw result.error;cuenta=result.data;renderCuenta();$('cuentaEstado').dataset.koraReportSource='banco';$('cuentaEstado').koraReportData=reportData;reporteListo=true;}
      catch(e){$('cuentaEstado').textContent='No fue posible cargar Banco: '+e.message;}
      try{if(!window.CreditekCobrosPlataformas)throw new Error('No se cargó el módulo de cobros.');const cobros=window.CreditekCobrosPlataformas.create({sb,canEdit:p.id===OSCAR,canVoid:p.id===OSCAR,compactBank:true,openDetails:new URLSearchParams(location.search).get('vista')==='cobros'});await cobros.mount($('cobrosPlataformas'));if(new URLSearchParams(location.search).get('vista')==='cobros')$('cobrosPlataformas').scrollIntoView({block:'start'});}catch(e){$('cobrosPlataformas').textContent='No fue posible consultar cobros de plataformas: '+e.message;}
      return;
    }
    treasuryWorkspace.hidden=false;
    if(p.id===MAITE)$('solicitarPanel').hidden=false;
    $('proveedor').onchange=validarSolicitud;
    $('monto').oninput=()=>{requestId=null;validarSolicitud()};
    $('concepto').oninput=()=>{requestId=null;validarSolicitud()};
    $('solicitar').onclick=solicitar;
    let deferred = $('showHistory')?.classList.contains('active') ||
      (!$('showSupplierPayments')?.classList.contains('active') && ['historial','pagos-realizados'].includes(new URLSearchParams(location.search).get('vista')));
    const cargarSolicitudes = () => cargar().catch(e=>{ $('cuentaEstado').textContent='No fue posible cargar Banco: '+e.message; });
    document.addEventListener('kora-tesoreria-vista',event=>{
      if (event.detail === 'history') deferred = true;
      if (deferred && event.detail === 'suppliers') { deferred = false; cargarSolicitudes(); }
    });
    if (!deferred) await cargarSolicitudes();
    document.addEventListener('kora-supplier-payment-changed',event=>{if(!deferred && event.detail?.source!=='supplier-workspace'&&!busy)cargarSolicitudes();});
  }
  iniciar();
})();
