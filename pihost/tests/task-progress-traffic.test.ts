import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {TrafficStore} from '../src/domains/traffic/store.ts';

test('task traffic progress aggregates all capture rows with bounded, task-isolated time buckets',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'gatyusha-progress-traffic-'));
  const store=new TrafficStore(dir);
  try{
    const start=Date.parse('2026-12-06T00:00:00Z')/1000;
    const capture=(taskId:number|undefined,ts:number,view:'wire'|'plaintext'='wire')=>store.record({
      url:'http://local.test/item',method:'GET',status:200,contentType:'text/plain',requestType:'',
      reqHead:'GET /item HTTP/1.1',respHead:'HTTP/1.1 200 OK',reqBody:Buffer.alloc(0),respBody:Buffer.from('ok'),ts,
      context:taskId?{taskId,requestId:'same-request',view}:undefined,
    });
    for(let i=0;i<520;i++)capture(124,start+1);
    capture(124,start+60,'plaintext');capture(124,start+180);capture(124,start-1);
    capture(125,start+1);capture(undefined,start+1);
    const report=store.taskProgress('124',new Date(start*1000).toISOString(),new Date((start+180)*1000).toISOString(),60);
    assert.equal(report.counting,'capture_records');assert.equal(report.total,521);
    assert.deepEqual(report.buckets.map(b=>b.count),[520,1,0]);
    assert.equal(report.buckets.at(-1)!.end,'2026-12-06T00:03:00.000000Z');
    const micro=store.taskProgress('124','2026-12-06T00:00:01.000001Z','2026-12-06T00:03:00.000001Z',60);
    assert.equal(micro.total,2,'microsecond boundaries exclude start integer, include end integer');
    assert.deepEqual(micro.buckets.map(b=>b.count),[1,0,1]);
    assert.equal(micro.buckets[0].start,'2026-12-06T00:00:01.000001Z');
    assert.equal(store.taskProgress('125','2026-12-06T00:00:00Z','2026-12-06T00:03:00Z',60).total,1);
    assert.deepEqual(store.taskProgress('999','2026-12-06T00:00:00Z','2026-12-06T00:03:00Z',60).buckets,[]);
    for(const taskId of ['','0','-1','124 OR 1=1','9007199254740993'])
      assert.throws(()=>store.taskProgress(taskId,'2026-12-06T00:00:00Z','2026-12-06T00:03:00Z',60));
    assert.throws(()=>store.taskProgress('124','2026-12-06T00:00:00Z','2026-12-06T03:00:00Z',60));
    assert.throws(()=>store.taskProgress('124','invalid','2026-12-06T00:03:00Z',60));
    assert.throws(()=>store.taskProgress('124','2026-12-06T00:03:00Z','2026-12-06T00:00:00Z',60));
    const before=store.count();store.taskProgress('124','2026-12-06T00:00:00Z','2026-12-06T00:03:00Z',60);assert.equal(store.count(),before);
  }finally{store.close();await rm(dir,{recursive:true,force:true});}
});
