// Finite budgets for Chrome promises; no provider retry or browser identity changes.
export const deadlineError=()=>Object.assign(Error('CHROME_DEADLINE'),{code:'CHROME_DEADLINE'});
export function bounded(start,{deadline,now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout,onLate}={}){
 return new Promise((resolve,reject)=>{
  if(!Number.isFinite(deadline)||deadline<=now()){reject(deadlineError());return;}
  let settled=false;
  const timer=setTimer(()=>{if(!settled){settled=true;reject(deadlineError());}},deadline-now());
  Promise.resolve().then(()=>{if(settled||now()>=deadline)throw deadlineError();return start();}).then(value=>{
   if(settled||now()>=deadline){if(!settled){settled=true;clearTimer(timer);reject(deadlineError());}if(onLate)void Promise.resolve().then(()=>onLate(value)).catch(()=>{});return;}
   settled=true;clearTimer(timer);resolve(value);
  },error=>{if(!settled){settled=true;clearTimer(timer);reject(error);}});
 });
}
