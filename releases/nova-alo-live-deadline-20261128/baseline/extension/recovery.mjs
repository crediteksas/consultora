// Only interrupted input/browser contexts may recover automatically. Provider
// observations, verification challenges, identity mismatches and uncertain saves
// never enter this path. A retry always remains within the original lease.
export const isRecoverableFailure=reason=>['browser_closed','input_not_confirmed'].includes(reason);
// A saved timeout must not stop unrelated authorized cases. It is not replayed
// immediately: the provider may already have received that particular query.
export const isNonBlockingFailure=reason=>isRecoverableFailure(reason)||reason==='browser_timeout';
const recoverableReason=reason=>['BROWSER_BROWSER_CLOSED','BROWSER_INPUT_NOT_CONFIRMED','BROWSER_BROWSER_TIMEOUT'].includes(reason);
export function canRecoverNativePause(health){
 return health?.transport==='browser'&&health.paused===true&&health.active===0&&['paused','disconnected'].includes(health.browserState)&&health.lastResult?.category==='saved'&&recoverableReason(health.lastResult.reason);
}
export function canRecoverIdleReader(health){
 if(health?.transport!=='browser'||health.paused!==false||health.active!==0||health.browserState!=='ready')return false;
 const last=health.lastResult;
 return last==null||(last.category==='saved'&&(last.reason===null||recoverableReason(last.reason)));
}
export async function runWithRecovery(job,{run,check,now=Date.now}){
 const first=await run(job);
 if(!isRecoverableFailure(first?.failure)||Date.parse(job.expiresAt)-now()<55000)return first;
 if((await check(job)).allowed!==true)return {authorizationBlocked:true};
 // One fresh tab only. No cached response/input is reused across runs.
 return run(job);
}
