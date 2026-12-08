import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import type {RuntimeProfile} from './profile-runtime.ts';
import {currentCallContext} from './call-policy.ts';

type EndpointState={cooldown:number;tokens:number;updated:number;limit:number};
const endpoints=new WeakMap<object,Map<string,EndpointState>>();
/** Profiles using one endpoint/model/account share quota without exposing credentials. */
export function endpointBudgetKey(p:Pick<RuntimeProfile,'format'|'base_url'|'model'|'api_key'>){
  return createHash('sha256').update(JSON.stringify([p.format,(p.base_url??'').replace(/\/+$/,''),p.model,p.api_key])).digest('hex');
}
function state(pool:object,p:RuntimeProfile){let map=endpoints.get(pool);if(!map){map=new Map();endpoints.set(pool,map);}const key=endpointBudgetKey(p);let value=map.get(key);if(!value){value={cooldown:0,tokens:0,updated:Date.now(),limit:0};map.set(key,value);}return value;}
export function retryAfterMilliseconds(value:string|null,now=Date.now()){
  if(!value)return 0;const seconds=Number(value),date=Date.parse(value);
  return Math.min(300_000,Math.max(0,Number.isFinite(seconds)?seconds*1000:Number.isFinite(date)?date-now:0));
}
export function observeEndpointResponse(pool:object,p:RuntimeProfile,status:number,headers:Headers){
  if(status!==429&&status!==503)return;
  const wait=retryAfterMilliseconds(headers.get('retry-after'))||(status===429?1000:0);
  if(wait){const value=state(pool,p);value.cooldown=Math.max(value.cooldown,Date.now()+wait);}
}
/** Optional administrator TPM is a local admission estimate, never billing usage. */
export async function waitEndpointBudget(pool:object,p:RuntimeProfile,estimatedTokens:number,signal?:AbortSignal){
  const value=state(pool,p);
  while(value.cooldown>Date.now())await delay(value.cooldown-Date.now(),undefined,{signal});
  signal?.throwIfAborted();
  const configured=Number(p.retry?.endpoint_tokens_per_minute??currentCallContext()?.endpointTokensPerMinute)||0;
  if(configured<=0)return (_actual?:number)=>{};
  const limit=Math.max(1,Math.floor(configured)),now=Date.now();
  if(value.limit!==limit){value.limit=limit;value.tokens=limit;value.updated=now;}
  value.tokens=Math.min(limit,value.tokens+(now-value.updated)*limit/60_000);value.updated=now;
  const reservation=Math.min(limit,Math.max(1,Math.ceil(estimatedTokens)));
  value.tokens-=reservation;
  try{if(value.tokens<0)await delay(-value.tokens*60_000/limit,undefined,{signal});
    while(value.cooldown>Date.now())await delay(value.cooldown-Date.now(),undefined,{signal});
  }catch(error){value.tokens=Math.min(limit,value.tokens+reservation);throw error;}
  let released=false;
  return (actual?:number)=>{if(released)return;released=true;
    // Unknown/aborted provider usage is not assumed free.
    if(actual!==undefined&&Number.isFinite(actual)&&actual>0&&actual<reservation)value.tokens=Math.min(limit,value.tokens+reservation-actual);
  };
}
