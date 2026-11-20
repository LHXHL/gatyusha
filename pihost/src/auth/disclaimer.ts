import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import type {Pool} from 'pg';
const content=readFileSync(new URL('../../resources/legal/disclaimer.md',import.meta.url),'utf8').replace(/\r\n/g,'\n');
export const disclaimer=Object.freeze({effective_date:'2026-11-20',version:'2026-11-20.'+createHash('sha256').update(content).digest('hex'),content});
export function acceptedDisclaimer(body:Record<string,unknown>|null|undefined):boolean{
 return body?.disclaimer_accepted===true&&body.disclaimer_version===disclaimer.version;
}
/** Local confirmation metadata, not an identity-certified electronic signature. */
export async function recordDisclaimerAcceptance(pool:Pool,username:string,action:'login'|'init'){
 await pool.query(`INSERT INTO app_settings(key,value) VALUES($1,$2)
 ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()`,
 ['auth.disclaimer.last_acceptance',JSON.stringify({username,action,version:disclaimer.version,accepted_at:new Date().toISOString()})]);
}
