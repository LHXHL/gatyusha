import test from 'node:test';
import assert from 'node:assert/strict';
import {endpointBudgetKey,retryAfterMilliseconds,observeEndpointResponse,waitEndpointBudget} from '../src/domains/llm/endpoint-budget.ts';
import type {RuntimeProfile} from '../src/domains/llm/profile-runtime.ts';
const p={id:1,format:'openai',base_url:'http://local.invalid/v1/',model:'fixture',api_key:'fixture-only',retry:{}} as RuntimeProfile;
test('endpoint identity joins duplicate profiles without logging secrets and parses Retry-After',()=>{assert.equal(endpointBudgetKey(p),endpointBudgetKey({...p,id:99,base_url:'http://local.invalid/v1'}));assert.notEqual(endpointBudgetKey(p),endpointBudgetKey({...p,api_key:'different'}));assert.equal(retryAfterMilliseconds('2'),2000);assert.equal(retryAfterMilliseconds('bad'),0);assert.equal(retryAfterMilliseconds('Thu, 01 Jan 1970 00:00:03 GMT',1000),2000);});
test('provider cooldown is shared across profiles and waits can be cancelled',async()=>{const pool={};observeEndpointResponse(pool,p,429,new Headers({'retry-after':'0.03'}));const started=Date.now();await waitEndpointBudget(pool,{...p,id:2},100);assert.ok(Date.now()-started>=15);observeEndpointResponse(pool,p,503,new Headers({'retry-after':'1'}));await assert.rejects(waitEndpointBudget(pool,p,100,AbortSignal.abort()),/abort/i);});
