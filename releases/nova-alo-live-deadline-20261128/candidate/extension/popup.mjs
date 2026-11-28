import{connectorState,connectorLabel}from'./presentation.mjs';
async function update(action='status'){
 const r=await chrome.runtime.sendMessage({action});
 const state=connectorState(r),connecting=r?.enabled===true&&(!state||state==='disabled');
 document.getElementById('state').textContent=connectorLabel(r);
 document.getElementById('enable').hidden=r?.enabled===true;
 document.getElementById('disable').hidden=r?.enabled!==true;
 document.getElementById('resume').hidden=state!=='paused'&&r?.health?.paused!==true;
 if(connecting&&action!=='probe')setTimeout(()=>{void update();},1000);
}
for(const id of ['enable','disable','resume','probe'])document.getElementById(id).addEventListener('click',()=>{void update(id);});void update();
