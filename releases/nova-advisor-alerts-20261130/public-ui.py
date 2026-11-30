form=(root/'baseline/form.html').read_text()
helpers=(root/'public-followup.js').read_text()
a=form.index('function renderProgressRecovery(status){')
b=form.index('\nasync function consultarRecepcion(',a)
form=form[:a]+helpers+form[b:]
form=once(form,"if(novaReceiptBusy||!novaReceiptPoll.before({manual:options?.automatic!==true}))return;novaReceiptBusy=true;","if(novaReceiptBusy||!documentosSession||!novaReceiptPoll.before({manual:options?.automatic!==true}))return;novaReceiptBusy=true;syncNovaFollowup();const activeSession=documentosSession;")
form=once(form,"const r = await fetch(API+'/api/registro/nova-estado',{signal:AbortSignal.timeout(15000),method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({documentos_session:documentosSession})});","const r = await fetchNovaFollowup(activeSession);\n    if(activeSession!==documentosSession)return;")
form=once(form,"receiptStatus=data.nova_status;if(receiptStatus!=='received_by_nova')setCommercialSuccess(false);","rememberNovaFollowup(data,activeSession);\n    receiptStatus=data.nova_status;if(receiptStatus!=='received_by_nova')setCommercialSuccess(false);")
form=once(form,"} catch {const existing=document.getElementById('novaTracking');", "} catch {if(activeSession!==documentosSession)return;const existing=document.getElementById('novaTracking');")
form=once(form,"'La sesión de seguimiento venció. Retoma la solicitud guardada verificando el mismo celular.'","'Venció el acceso de esta pestaña al seguimiento. La solicitud está guardada. El asesor puede consultar el estado actual y gestionar las correcciones desde su acceso de tienda.'")
form=once(form,"isVisible:()=>!document.hidden&&navigator.onLine!==false&&document.getElementById('successScreen').classList.contains('show')","isVisible:()=>Boolean(documentosSession)&&!document.hidden&&navigator.onLine!==false&&document.getElementById('successScreen').classList.contains('show')")
form=once(form,"li.append(label,text);list.append(li);","li.append(label,text);appendNovaPendingAction(item,li,data);list.append(li);")
form=once(form,"section.hidden=false;section.replaceChildren();\n const p=data?.progress,","section.hidden=false;section.replaceChildren();section.setAttribute('role','status');section.setAttribute('aria-live','polite');\n const p=data?.progress,")
(root/'candidate/clientes/form.html').write_text(form)
m=re.search(r'var pilot_form_default = ("[^\n]+);',clientes)
if not m:raise RuntimeError('Embedded public form missing')
clientes=clientes[:m.start(1)]+json.dumps(form,ensure_ascii=True)+clientes[m.end(1):]

# A read-only follow-up must never assert receipt/document confirmation before it exists.
form=once(form,"pending_sync:'Documentos confirmados. Estamos comprobando automáticamente la recepción en NOVA. Conservamos tu registro.'","pending_sync:'Tu solicitud está guardada. Estamos confirmando su recepción en NOVA. El asesor puede revisar el avance desde la gestión de la tienda.'")
form=once(form,"let tracking=document.getElementById('novaTracking');if(tracking)tracking.hidden=receiptStatus!=='received_by_nova';","let tracking=document.getElementById('novaTracking');if(tracking)tracking.hidden=receiptStatus!=='received_by_nova';\n    const recovery=document.getElementById('novaProgressRecovery');if(recovery)recovery.hidden=true;\n    if(receiptStatus==='pending_sync')renderProgressRecovery('sync_pending');")
(root/'candidate/clientes/form.html').write_text(form)
m=re.search(r'var pilot_form_default = ("[^\n]+);',clientes)
clientes=clientes[:m.start(1)]+json.dumps(form,ensure_ascii=True)+clientes[m.end(1):]
