import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {test} from 'node:test';
import {TaskBrowsers} from '../src/domains/browser/task-browser.ts';

const origin='http://browser.fixture.invalid';
class FixturePage extends EventEmitter {
  address='about:blank'; closed=false; label='';
  setDefaultTimeout(){} setDefaultNavigationTimeout(){}
  mainFrame(){return this;}
  isClosed(){return this.closed;}
  url(){return this.address;}
  async title(){return this.label;}
  async goto(url:string){
    this.emit('request',{isNavigationRequest:()=>true,frame:()=>this,headers:()=>({}),url:()=>url});
    if(url.endsWith('/fail'))throw new Error('fixture navigation failed');
    this.address=url;this.label='Title '+new URL(url).pathname;
    this.emit('framenavigated',this);this.emit('domcontentloaded');
  }
  locator(){return {ariaSnapshot:async()=>this.label};}
  async close(){this.closed=true;this.emit('close');}
}
function fixture(human=false){
  const task={id:7,status:'running',paused:false,queued:false,web_targets:[origin+'/first']};
  const pool={query:async()=>({rows:[task]})};
  const browsers=new TaskBrowsers(pool as never,{} as never,{} as never,()=>{});
  const pages:FixturePage[]=[];
  const context={newPage:async()=>{const page=new FixturePage();pages.push(page);return page;},pages:()=>pages};
  const first=new FixturePage();first.address=origin+'/first';first.label='First';pages.push(first);
  const session={id:'environment',name:'fixture',shared:true,authLocked:false,tabs:new Map(),headers:new Map(),taskId:7,worker:'worker',origin,context,page:first,busy:false,human:false,crawl:false,basePath:'/'};
  const internals=browsers as any;
  internals.sessions.set(session.id,session);
  const initial=internals.attach(session,first,human,human?undefined:'worker');
  internals.workers.set('7:worker',{environment:session.id,tab:initial.id});
  const ctx={taskId:7,agentKey:'worker',businessKind:'worker',businessId:'worker'};
  const cleanup=()=>clearTimeout((session as any).idle);
  return {browsers,internals,session,initial,ctx,first,pages,cleanup};
}
test('explicit new-tab open preserves the original page; legacy open and navigate keep the current page',async()=>{
  const f=fixture();
  try{
    const opened=await f.browsers.execute(f.ctx,{action:'open',open_mode:'new_tab',url:origin+'/second'}) as any;
    assert.notEqual(opened.tab_id,f.initial.id);
    assert.equal(f.first.url(),origin+'/first');
    assert.equal(f.browsers.list(7)[0]!.tabs.length,2);
    const tab=f.browsers.list(7)[0]!.tabs.find(tab=>tab.id===opened.tab_id)!;
    assert.equal(tab.title,'Title /second');assert.equal(tab.loading,false);
    const reused=await f.browsers.execute(f.ctx,{action:'open',url:origin+'/third'}) as any;
    assert.equal(reused.tab_id,opened.tab_id);assert.equal(f.browsers.list(7)[0]!.tabs.length,2);
    const moved=await f.browsers.execute(f.ctx,{action:'navigate',url:origin+'/fourth'}) as any;
    assert.equal(moved.tab_id,opened.tab_id);assert.equal(f.first.url(),origin+'/first');
  }finally{f.cleanup();}
});
test('failed Worker new-tab navigation closes only the new page and restores its previous tab binding',async()=>{
  const f=fixture();
  try{
    await assert.rejects(f.browsers.execute(f.ctx,{action:'open',open_mode:'new_tab',url:origin+'/fail'}),/fixture navigation failed/);
    assert.equal(f.pages[1]!.closed,true);assert.equal(f.first.closed,false);
    assert.deepEqual(f.internals.workers.get('7:worker'),{environment:f.session.id,tab:f.initial.id});
    assert.equal(f.browsers.list(7)[0]!.tabs.length,1);
    const resumed=await f.browsers.execute(f.ctx,{action:'snapshot'}) as any;
    assert.equal(resumed.tab_id,f.initial.id);assert.equal(resumed.url,origin+'/first');
  }finally{f.cleanup();}
});
test('closed pages clear ownership references; busy environments and another owner cannot be navigated',async()=>{
  const f=fixture();
  try{
    f.session.busy=true;
    await assert.rejects(f.browsers.execute(f.ctx,{action:'new_tab',environment_id:f.session.id,url:origin+'/second'}),/正在执行/);
    assert.equal(f.pages.length,1);f.session.busy=false;
    const other=await f.browsers.execute({...f.ctx,businessId:'other-worker'},{action:'navigate',environment_id:f.session.id,tab_id:f.initial.id,url:origin+'/second'}) as any;
    assert.equal(other.status,'waiting_for_user');assert.equal(f.first.url(),origin+'/first');
    await assert.rejects(f.browsers.execute(f.ctx,{action:'navigate',open_mode:'new_tab',url:origin+'/second'}),/open_mode/);
    await f.first.close();assert.equal(f.internals.workers.has('7:worker'),false);
  }finally{f.cleanup();}
});
test('human new-tab failure preserves existing pages and successful tabs expose title and loading state',async()=>{
  const f=fixture(true);
  try{
    await assert.rejects(f.browsers.humanAction(7,f.session.id,'new_tab',{url:origin+'/fail'}),/fixture navigation failed/);
    assert.equal(f.pages[1]!.closed,true);assert.equal(f.first.closed,false);
    const opened=await f.browsers.humanAction(7,f.session.id,'new_tab',{url:origin+'/second'}) as any;
    const tabs=f.browsers.list(7)[0]!.tabs;
    assert.equal(tabs.length,2);
    assert.deepEqual(tabs.find(tab=>tab.id===opened.tab_id),{id:opened.tab_id,url:origin+'/second',title:'Title /second',loading:false,human:true,worker:'',loginRequested:false});
  }finally{f.cleanup();}
});
