const names={disabled:'Consultas pausadas',ready:'Listo para nuevas solicitudes',running:'Consulta en curso',paused:'Requiere revisión antes de continuar',disconnected:'Conector local desconectado',not_confirmed:'Operación sin confirmar'};
export function connectorState(r){return r?.health?.browserState??r?.status?.state;}
export function connectorLabel(r){
 if(r?.error)return 'No se confirmó la operación';
 if(r?.enabled!==true)return 'Consultas pausadas';
 if(r?.health?.paused===true&&r?.health?.lastResult?.reason==='BROWSER_PROTECTED_CONTEXT')return 'Chrome bloqueó la conexión por otra extensión. Revisa su acceso automático al portal.';
 const state=connectorState(r);
 if(r?.health?.paused===true||state==='paused')return names.paused;
 if(r?.probeOK&&state==='ready')return 'Conexión local verificada; lector listo';
 if(!state||state==='disabled')return 'Consultas activadas; conectando…';
 return names[state]??'Estado pendiente';
}
