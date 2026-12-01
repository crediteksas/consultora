from pathlib import Path
import re
r=Path(__file__).resolve().parent
h=(r/'candidate/clientes/form.html').read_text();css='\n'.join(re.findall(r'<style[^>]*>([\s\S]*?)</style>',h))
editor=(r/'edit-ui.js').read_text();render=h[h.index('function setCommercialSuccess('):h.index('// Page-memory only.')];render=render[:render.index('// Inline pending-only editor.')]+h[h.index('function renderRegistrationProgress('):h.index('// Page-memory only.')]
a=h[h.index('function appendNovaPendingAction('):h.index('function renderProgressRecovery(')]
compress=h[h.index('async function comprimirImagen('):h.index('function mostrarErrorDocumento(')]
setup='''
const API='http://127.0.0.1:8769';let documentosSession='fixture-parent';const enlaceToken='fixture-store';
const NOVA_MANAGEMENT_BASE='#fixture-management';function safeNovaManagement(){return '#fixture-management';}function novaManagementLink(text,url){const a=document.createElement('a');a.textContent=text;a.href='#fixture-management';return a;}
const fakeSource='00000000-0000-4000-8000-000000000001';let fakeState='correct';
let fakeData={name:'PERSONA FICTICIA',email:'prueba@example.test',city:'Ciudad',address:'Dirección ficticia',product:'Equipo'};
const fakePhotos=['frente','reverso','selfie'].map(type=>({type,status:type==='frente'?'needs_correction':'auto_approved',detail:type==='frente'?'El nombre leído no coincide con el escrito. Comprueba el nombre completo y la foto.':'Foto guardada y revisada.'}));
window.fetch=async(url,opts)=>{
 if(!String(url).startsWith(API+'/api/registro/nova-editar'))throw Error('No external calls in fixture');
 if(String(url).endsWith('contexto'))return Response.json({ok:true,sourceId:fakeSource,base:'a'.repeat(64),data:fakeData,photos:fakePhotos,edit_session:'fixture-edit-token',expiresAt:Date.now()+600000});
 const b=JSON.parse(opts.body);if(document.getElementById('fixtureScenario').value==='photo')return Response.json({ok:false,error:'EDIT_PHOTO_CORRECTION',message:'Revisa la foto del frente. Tus cambios se conservan.',errors:{frente:['La foto está borrosa. Toma una imagen nítida.']}},{status:422});
 fakeData=b.data;fakeState='authorized';return Response.json({ok:true,saved:true});
};
async function consultarRecepcion(){renderRegistrationProgress({nova_status:'received_by_nova',progress:{schema:'nova-registration-progress-v1',state:fakeState,terminal:fakeState==='authorized',title:fakeState==='authorized'?'Puedes continuar':'Corrige los datos indicados',detail:fakeState==='authorized'?'¡Sigue vendiendo y ganando!':'Corrige el nombre completo o la foto del frente. No necesitas iniciar otra solicitud.',pending:fakeState==='authorized'?[]:[{kind:'photo',type:'frente',action:'correct_photo',label:'Foto del frente de la cédula',owner:'Tienda',detail:'El nombre leído no coincide con el escrito. Puedes corregir el nombre o cambiar esta foto aquí.'}]}});}
function repairRequireAuth(){documentosSession=null;}function repairOpenAuth(){documentosSession='fresh-fixture-parent';void novaEditorVerifiedResume();}
'''
body='''<div style="background:#fff1cb;padding:12px;font:14px Arial">Prueba local con datos ficticios. No envía mensajes ni consulta clientes.<label>Resultado de la prueba <select id="fixtureScenario"><option value="photo">Foto requiere corrección</option><option value="success">Corrección completa</option></select></label></div><main class="wrap"><section id="successScreen" class="success-screen show"><div class="check">⚠️</div><h2>Estado de tu solicitud</h2><p id="novaReceipt">Solicitud guardada.</p><p id="novaResultBoundary">No es una aprobación de crédito.</p><button id="refreshReceipt" type="button">Actualizar estado</button></section></main>'''
(r/'preview.html').write_text('<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NOVA · Prueba local de corrección</title><style>'+css+'</style><body>'+body+'<script>'+setup+compress+editor+render+a+'\nvoid consultarRecepcion();</script></body></html>')
