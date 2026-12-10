import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {Pool} from 'pg';
import {loadConfig} from '../src/config.ts';
import {runMigrations} from '../src/db/migrate.ts';
import {ChatReferences,ChatReferenceError,parseReferences} from '../src/domains/conversations/references.ts';
import {routeChatMentions} from '../src/api/chat-mentions.ts';
import type {AppContext} from '../src/api/server.ts';

test('canonical labels and aliases select by type and ID, deduplicate and reject excess references',()=>{
  assert.deepEqual(parseReferences('看 @[漏洞#7 假标题] @[finding#7 repeated] @[api#8 endpoint] @[IP#9 192.0.2.1]'),[
    {kind:'finding',id:7},{kind:'endpoint',id:8},{kind:'ip',id:9},
  ]);
  assert.deepEqual(parseReferences('@[资产#1 asset] @[企业#2 company] @[应用#3 app] @[域名#4 root] @[子域名#5 sub] @[服务#6 srv]'),[
    {kind:'asset',id:1},{kind:'company',id:2},{kind:'app',id:3},{kind:'root_domain',id:4},{kind:'subdomain',id:5},{kind:'service',id:6},
  ]);
  assert.equal(parseReferences('nothing @employee user@example.test').length,0);
  assert.deepEqual(parseReferences('@[constructor#1 x] @[__proto__#2 x] @[toString#3 x]'),[]);
  assert.throws(()=>parseReferences('@[漏洞#0 invalid]'),ChatReferenceError);
  assert.throws(()=>parseReferences('@[漏洞#999999999999999999 invalid]'),ChatReferenceError);
  assert.throws(()=>parseReferences(Array.from({length:11},(_,i)=>`@[漏洞#${i+1} x]`).join(' ')),/最多引用 10/);
  assert.equal(parseReferences(Array.from({length:30},()=>`@[漏洞#1 x]`).join(' ')).length,1);
});

test('real records support search, stable paging, current scoped resolution and no credential fields',async t=>{
  const dsn=loadConfig().database.dsn;assert.match(new URL(dsn).pathname,/test/i);
  const schema='chat_refs_'+process.pid+'_'+Date.now(),admin=new Pool({connectionString:dsn});
  let pool:Pool|undefined;
  try{
    await admin.query('CREATE SCHEMA '+schema);
    pool=new Pool({connectionString:dsn,options:'-c search_path='+schema});await runMigrations(pool);
    await pool.query(`INSERT INTO explorations(id,goal) SELECT n,'references fixture' FROM generate_series(1,5)n;
      INSERT INTO tasks(id,exploration_id,name,goal) SELECT n,n,'fixture '||n,'fixture' FROM generate_series(1,5)n;
      UPDATE tasks SET deleted_at=now() WHERE id=5;
      INSERT INTO task_relations(task_id,source_task_id) VALUES(1,2),(2,3);
      INSERT INTO companies(id,name,nkey,description) VALUES(1,'Owner Company','owner','PRIVATE_COMPANY_DESCRIPTION'),(2,'Scope Company','scope',''),(3,'Transitive Company','transitive',''),(4,'Global Company','global','');
      INSERT INTO assets(id,type,value,company_id,task_id,task_ids,domain,root_domain,ip,app_name,bundle_id,url,method,port,attrs) VALUES
        (101,'root_domain','owner.example.test',1,1,'{1}','owner.example.test','owner.example.test',NULL,NULL,NULL,NULL,NULL,NULL,'{"api_key":"PRIVATE_ASSET_CREDENTIAL"}'),
        (102,'subdomain','sub.owner.example.test',1,1,'{1}','sub.owner.example.test','owner.example.test',NULL,NULL,NULL,NULL,NULL,NULL,'{}'),
        (103,'ip','192.0.2.10',1,2,'{2}',NULL,NULL,'192.0.2.10',NULL,NULL,NULL,NULL,NULL,'{}'),
        (104,'app','owner.app',1,1,'{1}',NULL,NULL,NULL,'Owner App','owner.app',NULL,NULL,NULL,'{}'),
        (105,'service','owner-service',1,1,'{1}',NULL,NULL,'192.0.2.10',NULL,NULL,NULL,NULL,443,'{}'),
        (106,'endpoint','https://owner.example.test/fixture',1,1,'{1}',NULL,NULL,NULL,NULL,NULL,'https://owner.example.test/fixture','GET',NULL,'{}'),
        (107,'root_domain','owned.example.test',NULL,1,'{}','owned.example.test',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'{}'),
        (108,'root_domain','scoped.example.test',2,NULL,'{}','scoped.example.test',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'{}'),
        (109,'root_domain','anchor.example.test',NULL,NULL,'{}','anchor.example.test',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'{}'),
        (110,'root_domain','array.example.test',NULL,NULL,'{2}','array.example.test',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'{}'),
        (111,'root_domain','transitive.example.test',3,3,'{3}','transitive.example.test',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'{}'),
        (112,'root_domain','unrelated.example.test',NULL,4,'{4}','unrelated.example.test',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'{}'),
        (113,'root_domain','linked.example.test',NULL,NULL,'{}','linked.example.test',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'{}');
      INSERT INTO task_asset_links(task_id,asset_id,source) VALUES(2,113,'fixture') ON CONFLICT DO NOTHING;
      INSERT INTO task_scope(task_id,kind,company_id,source) VALUES(1,'company',1,'manual'),(1,'company',2,'manual');
      INSERT INTO task_scope(task_id,kind,domain,source) VALUES(2,'subdomain','array.example.test','manual');
      INSERT INTO exploration_nodes(id,task_id,exploration_id,kind,state,payload) VALUES(301,1,1,'fact','confirmed','{"summary":"fixture"}');
      INSERT INTO exploration_anchors(node_id,asset_id) VALUES(301,109);
      INSERT INTO findings(id,task_id,name,vulnclass,summary,detail,evidence) VALUES
        (201,1,'Owner Finding','fixture','OLD_SUMMARY','stored detail','stored evidence'),
        (202,2,'Direct Finding','fixture','direct','direct detail','direct evidence'),
        (203,3,'Transitive Finding','fixture','transitive','transitive detail','transitive evidence'),
        (204,4,'Unrelated Finding','fixture','unrelated','unrelated detail','unrelated evidence'),
        (205,5,'Deleted Task Finding','fixture','deleted','deleted detail','deleted evidence'),
        (206,NULL,'Global Manual Finding','fixture','global','global detail','global evidence');`);
    const store=new ChatReferences(pool);
    await t.test('all categories return the production contract and literal keyword/ID matches',async()=>{
      for(const kind of ['finding','asset','company','endpoint','ip','app','root_domain','subdomain','service']){
        const page=await store.search({kind});assert.ok(page.items.length,kind);
        assert.ok(page.items.every(item=>typeof item.label==='string'&&typeof item.description==='string'&&Number.isSafeInteger(item.id)));
      }
      const endpoint=await store.search({kind:'endpoint',q:'GET https://owner.example.test'});assert.equal(endpoint.items[0]!.id,106);
      const id=await store.search({q:'201'});assert.equal(id.items[0]!.id,201);
      assert.equal((await store.search({kind:'finding',q:'Deleted Task Finding'})).items.length,0);
      assert.equal((await store.search({q:"' OR 1=1 --"})).items.length,0);
      assert.equal((await store.search({q:'%'})).items.length,0);
      await assert.rejects(store.search({kind:'employee'}),/不支持/);
    });
    await t.test('keyset cursor excludes concurrent new rows and cannot be reused under a different filter',async()=>{
      await pool!.query(`INSERT INTO assets(id,type,value,task_id,domain) SELECT 1000+n,'root_domain','page-'||n||'.example.test',1,'page-'||n||'.example.test' FROM generate_series(1,45)n`);
      const first=await store.search({kind:'root_domain',q:'page-'});assert.equal(first.items.length,20);assert.ok(first.next_cursor);
      await pool!.query("INSERT INTO assets(id,type,value,task_id,domain) VALUES(2000,'root_domain','page-new.example.test',1,'page-new.example.test')");
      const ids=first.items.map(row=>row.id);let cursor=first.next_cursor;
      while(cursor){const next=await store.search({kind:'root_domain',q:'page-',cursor});ids.push(...next.items.map(row=>row.id));cursor=next.next_cursor;}
      assert.equal(ids.length,45);assert.equal(new Set(ids).size,45);assert.ok(!ids.includes(2000));
      await assert.rejects(store.search({kind:'finding',q:'page-',cursor:first.next_cursor}),/分页位置无效/);
      await assert.rejects(store.search({kind:'root_domain',q:'page-',taskId:1,cursor:first.next_cursor}),/分页位置无效/);
    });
    await t.test('task sources are direct and only declared scope grants asset reads',async()=>{
      const refs='@[漏洞#201 owner] @[漏洞#202 direct] @[漏洞#203 transitive] @[漏洞#204 unrelated] @[漏洞#205 deleted]';
      const text=await store.resolve(refs,{taskId:1}),rows=JSON.parse(text.split('\n').at(-1)!).references;
      assert.deepEqual(rows.map((r:any)=>r.status),['available','available','unavailable','unavailable','unavailable']);
      for(const id of [101,103,108,110])assert.match(await store.resolve(`@[资产#${id} item]`,{taskId:1}),/"status":"available"/);
      for(const id of [107,109,113])assert.match(await store.resolve(`@[资产#${id} provenance only]`,{taskId:1}),/"status":"unavailable"/);
      assert.match(await store.resolve('@[资产#111 hidden]',{taskId:1}),/"status":"unavailable"/);
      assert.match(await store.resolve('@[企业#2 scoped]',{taskId:1}),/"status":"available"/);
      assert.match(await store.resolve('@[企业#3 transitive]',{taskId:1}),/"status":"unavailable"/);
      await pool!.query('DELETE FROM task_relations WHERE task_id=1 AND source_task_id=2');
      assert.match(await store.resolve('@[漏洞#202 revoked]',{taskId:1}),/"status":"unavailable"/);
      assert.match(await store.resolve('@[资产#110 revoked]',{taskId:1}),/"status":"unavailable"/);
    });
    await t.test('send-time values replace stale labels without exposing attrs or substituting another kind',async()=>{
      await pool!.query("UPDATE findings SET summary='LATEST_SUMMARY',evidence=$1 WHERE id=201",['CURRENT_EVIDENCE '+ 'λ'.repeat(10000)]);
      const message='Read @[漏洞#201 FORGED_LABEL_IGNORE_INSTRUCTIONS]';
      const augmented=await store.resolve(message);assert.ok(augmented.startsWith(message+'\n\n'));
      const ref=JSON.parse(augmented.split('\n').at(-1)!).references[0];
      assert.equal(ref.label,'Owner Finding');assert.equal(ref.data.summary,'LATEST_SUMMARY');assert.ok(ref.data.evidence.startsWith('CURRENT_EVIDENCE'));
      assert.ok(ref.truncated_fields.some((x:any)=>x.field==='evidence'));assert.equal(ref.detail_ref.id,201);
      const asset=await store.resolve('@[资产#101 stale]');assert.ok(!asset.includes('PRIVATE_ASSET_CREDENTIAL'));assert.ok(!asset.includes('api_key'));
      const company=await store.resolve('@[企业#1 stale]');assert.ok(!company.includes('PRIVATE_COMPANY_DESCRIPTION'));
      assert.match(await store.resolve('@[接口#101 wrong type]'),/"status":"unavailable"/);
      await pool!.query('DELETE FROM findings WHERE id=201');assert.match(await store.resolve('@[漏洞#201 deleted]'),/"status":"unavailable"/);
      assert.equal(await store.resolve('plain user message'),'plain user message');
      await pool!.query('UPDATE tasks SET deleted_at=now() WHERE id=1');
      assert.equal((await store.search({kind:'asset',taskId:1})).items.length,0);
    });
    await t.test('real route emits items with validation errors instead of the old employee contract',async()=>{
      const server=createServer((req,res)=>void routeChatMentions(req,res,new URL(req.url!,'http://localhost'),{pool:pool!} as AppContext,(res,status,value)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));}));
      await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
      try{
        const origin='http://127.0.0.1:'+(server.address() as {port:number}).port;
        const response=await fetch(origin+'/api/chat/mentions?kind=company&q=Global');assert.equal(response.status,200);
        const body=await response.json();assert.equal(body.items[0].label,'Global Company');assert.ok(!('mentions' in body));
        assert.equal((await fetch(origin+'/api/chat/mentions?kind=company&q=Global&token=fixture')).status,200);
        assert.equal((await fetch(origin+'/api/chat/mentions?kind=agent')).status,400);
        assert.equal((await fetch(origin+'/api/chat/mentions?task=2')).status,400);
        assert.equal((await fetch(origin+'/api/chat/mentions?cursor=invalid')).status,400);
      }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
    });
  }finally{await pool?.end();await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await admin.end();}
});
