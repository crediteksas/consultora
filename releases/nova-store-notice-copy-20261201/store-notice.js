// Message presentation only. Decisions, queries, recipients and scopes are unchanged.
function storeNoticeContent(notice,c,storeName,at=Date.now()){
 if(!/^[a-f0-9-]{36}$/i.test(notice?.source_id||'')||!Number.isSafeInteger(notice.revision)||c?.revision!==notice.revision||c?.store_code!==notice.store_code||c?.state!==notice.case_state||typeof storeName!=='string'||!storeName.trim())throw Error('NOTICE_DETAILS_UNAVAILABLE');
 const clean=(v,max)=>String(v||'').replace(/[\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/g,' ').trim().slice(0,max);
 let text;
 if(c.delivered_at||c.deliveredAt)text='Entrega registrada. La entrega ya quedó guardada en NOVA.';
 else if(c.state==='authorized'&&c.decision?.state==='authorized'&&c.decision.canProcess===true&&Date.parse(c.valid_until)>at)text='Puedes continuar. ¡Sigue vendiendo y ganando!';
 else if(c.state==='rejected')text='No puedes continuar. Consulta la decisión y el siguiente paso en la solicitud.';
 else{
  const workflow=storeResult(c,at,false).workflow;
  text=clean(workflow?.nextAction?.title||'Hay información pendiente en tu solicitud',140)+'.';
  const tasks=(workflow?.pending||[]).filter(p=>['reference','photo','validation'].includes(p.kind));
  for(const task of tasks){const line=clean(task.label,90)+': '+clean(task.detail,280);if((text+' '+line+' Más pendientes en la ficha.').length>650){text+=' Más pendientes en la ficha.';break;}text+=' '+line;}
  if(!tasks.length)text+=' Abre la solicitud para ver qué falta y quién debe atenderlo.';
 }
 return {reference:clean(storeName,110)+' · NOVA-'+notice.source_id.slice(0,8).toUpperCase(),text:clean(text,650),url:'https://aura.crediteksas.com/creditek/agentes/nova-supervision.html?solicitud='+notice.source_id};
}
