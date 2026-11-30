import {requestDiscoveryFinish} from '../tasks/continuous.ts';
import {FindingReads} from '../findings/reads.ts';
import {completeAchievedTask} from '../tasks/completion.ts';
import type {Pool} from 'pg';
import {registerTool,type ToolContext,type ToolSchema} from '../tools/gate.ts';
import {ExplorationService,type GraphPayload} from './service.ts';
const str={type:'string'},integer={type:'integer'},id={anyOf:[{type:'integer'},{type:'string',pattern:'^[0-9]+$'}]},idArray={type:'array',items:integer};
const obj=(properties:Record<string,unknown>,required:string[]=[])=>({type:'object',properties,...(required.length?{required}:{})});
export const GRAPH_TOOLS={
  planner:['graph_overview','list_facts','node_detail','list_goals','add_intent','prove_goal','resolve_goal','goal_met','finish_discovery','expand_digest'],
  worker:['record_fact','node_detail'],
  mainagent:['graph_overview','list_facts','node_detail','add_hint','add_intent','set_goals','set_constraints','record_fact','resolve_goal','expand_digest'],
  goals:['set_goals','set_constraints'],
};
export function registerGraphTools(pool:Pool,graph:ExplorationService,notify:(taskId:number)=>void,revive?:(taskId:number)=>Promise<void>,completed?:(taskId:number)=>void):void{
  const task=(ctx:ToolContext)=>{if(!ctx.taskId)throw new Error('需要任务上下文');return ctx.taskId;};
  const specs:ToolSchema[]=[];
  const add=(key:string,description:string,schema:Record<string,unknown>,execute:ToolSchema['execute'])=>specs.push({key,description,schema,params:{},required:[],execute});
  const intentFields={validation_contract:obj({surface:str,action:str,invariant:str,identity_context:str},['surface','action','invariant','identity_context']),scenario_id:integer,branch_key:str,summary:str,asset_ids:idArray,parent_ids:idArray,priority:integer,test_key:str,hypothesis:str,stop_condition:str,new_evidence_ids:idArray,fingerprint_observation_ids:{...idArray,maxItems:20},poc_candidate_ids:{...idArray,maxItems:20},business_system_id:integer,depends_on:idArray,requires_capabilities:idArray,
    decision:{type:'object',additionalProperties:false,properties:{question:{type:'string',maxLength:500},expected_signal:{type:'string',maxLength:600},information_gain:{type:'integer',minimum:0,maximum:3},estimated_seconds:{type:'integer',minimum:1,maximum:3600},basis_fact_ids:{...idArray,minItems:1,maxItems:8}},required:['question','expected_signal','information_gain','estimated_seconds','basis_fact_ids']}};
  const factFields={summary:str,detail:str,evidence:str,confidence:str,intent_id:id,asset_ids:idArray,poc_candidate_ids:{...idArray,maxItems:20},hunt_source_ids:{type:'array',maxItems:20,items:{type:'string',pattern:'^[0-9a-fA-F-]{36}$'}}};
  const batch=(key:string,fields:Record<string,unknown>,required:string[],fn:(taskId:number,p:GraphPayload,ctx:ToolContext)=>Promise<number>,message:(id:number)=>string)=>
    async(p:GraphPayload,ctx:ToolContext)=>{
      const taskId=task(ctx),items=Array.isArray(p[key])&&p[key].length?p[key] as GraphPayload[]:[p];
      const isBatch=Array.isArray(p[key])&&(p[key] as unknown[]).length>0,ids:number[]=[],errors:Record<string,string>={};
      for(let i=0;i<items.length;i++){if(ctx.signal?.aborted)throw new Error('运行已取消');try{ids.push(await fn(taskId,{...(p.intent_id?{intent_id:p.intent_id}:{}),...items[i]!},ctx));}catch(e){ids.push(0);errors[String(i)]=e instanceof Error?e.message:String(e);}}
      if(!isBatch){if(errors['0'])throw new Error(errors['0']);return message(ids[0]!);}
      return {ids,...(Object.keys(errors).length?{errors}:{})};
    };
  const batched=(field:string,fields:Record<string,unknown>,required:string[])=>obj({...fields,[field]:{type:'array',items:obj(fields,required)}});
  add('add_intent','生成探索方向并连入 frontier。parent_ids 仅允许本任务或直接关联任务的 fact/finding；留空连接 origin fact。',batched('intents',intentFields,['summary']),async(p,ctx)=>{
    const result=await batch('intents',intentFields,['summary'],(t,v)=>graph.addIntent(t,v,{viaAgent:true,allowCompleted:ctx.agentKey==='mainagent',author:ctx.agentKey,planningToken:ctx.planningToken}),n=>`intent created: ${n}`)(p,ctx);
    if(ctx.agentKey==='mainagent'){await revive?.(task(ctx));notify(task(ctx));}return result;
  });
  add('record_fact','记录真实探索结论、证据和置信度，intent → yields → fact。',batched('facts',factFields,['summary']),batch('facts',factFields,['summary'],(t,p,ctx)=>{if(ctx.agentKey==='worker'&&p.intent_id&&Number(p.intent_id)!==ctx.intentId)throw Error('Worker只能向当前意图记录事实');return graph.recordFact(t,p,ctx.agentKey,Number(p.intent_id)||ctx.intentId||0);},n=>`fact recorded: ${n}`));
  const goalFields={text:str,vulnclass:str,objective_type:{type:'string',enum:['coverage','finding']}};
  add('set_goals','新增最终可核验目标。目标不是攻击步骤，调用 prove_goal 以事实/发现证明达成。',batched('goals',goalFields,['text']),async(p,ctx)=>{
    const result=await batch('goals',goalFields,['text'],(t,v,c)=>graph.addGoal(t,v,c.agentKey==='mainagent'?'human':c.agentKey),n=>`goal created: ${n}`)(p,ctx);
    if(ctx.agentKey==='mainagent')await revive?.(task(ctx));return result;
  });
  const constraints={text:str,type:{type:'string',enum:['allow','deny']}};
  add('set_constraints','只登记用户明确规定的 allow/deny 操作约束。',batched('constraints',constraints,['text']),batch('constraints',constraints,['text'],(t,v,c)=>graph.addConstraint(t,v,c.agentKey),n=>`constraint created: ${n}`));
  const hintFields={text:str,asset_ids:idArray,traffic_refs:{type:'array',items:obj({traffic_id:str,role:{type:'string',enum:['baseline','proof','verification','supporting']},note:str},['traffic_id'])}};
  add('add_hint','把人类战略提示挂到探索图并唤醒规划者。',batched('hints',hintFields,['text']),async(p,c)=>graph.addHints(task(c),p,c.signal));
  add('prove_goal','事实/漏洞证明一个目标，连接 proves 并置 met；普通任务全部目标 met 时自动完成；持续挖掘任务继续其他方向。',obj({goal_id:id,evidence_id:id,reason:str},['goal_id','evidence_id']),async(p,ctx)=>{
    const t=task(ctx),r=await graph.proveGoal(t,Number(p.goal_id),Number(p.evidence_id));
    if(r.completed)completed?.(t);
    return `goal ${p.goal_id} marked met${r.completed?`；本任务所有 ${r.goals} 个目标均已达成，任务自动判定完成`:r.allMet?'；阶段目标已标记；持续挖掘任务继续覆盖，普通任务等待在途安卓验证、受管清理及知识审阅完成后收尾':''}`;
  });
  add('resolve_goal','记录测试阴性或条件不足，必须引用实际事实；不标记漏洞已证实。',obj({goal_id:integer,evidence_id:integer,outcome:{type:'string',enum:['tested_negative','blocked']},reason:str},['goal_id','evidence_id','outcome','reason']),async(p,ctx)=>{
    await graph.resolveGoal(task(ctx),Number(p.goal_id),Number(p.evidence_id),String(p.outcome),String(p.reason));
    return {goal_id:p.goal_id,outcome:p.outcome,achieved:false};
  });
  add('goal_met','立即结束整个任务。仅当所有目标真正达成时使用，不用于结束本轮规划。',obj({reason:str},['reason']),async(p,ctx)=>{
    if((await pool.query('SELECT execution_mode FROM tasks WHERE id=$1',[task(ctx)])).rows[0]?.execution_mode==='continuous')throw new Error('持续挖掘任务不能用 goal_met 结束；继续覆盖或用 finish_discovery 提交证据化覆盖审查');
    const done=await completeAchievedTask(pool,task(ctx));if(done)completed?.(task(ctx));notify(task(ctx));return done?'acknowledged: goal marked met':'completion deferred: waiting for active Android work, cleanup, fingerprint / PoC queue or review';
  });
  add('finish_discovery','持续挖掘任务确无可执行新方向时提交覆盖审查；宿主审阅知识库并核对没有新增工作后结束。',obj({reason:str,evidence_ids:idArray,coverage:{type:'array',items:obj({area:str,outcome:{type:'string',enum:['tested','blocked','not_applicable']},reason:str},['area','outcome','reason'])}},['reason','evidence_ids','coverage']),async(p,ctx)=>{await requestDiscoveryFinish(pool,task(ctx),String(p.reason??''),p.evidence_ids as number[],p.coverage);notify(task(ctx));return '覆盖审查已提交；宿主将在本轮成功完成并核对知识审阅后判定结束。';});
  add('graph_overview','任务目标、提示、开放/执行中意图、结论和血缘概览。',obj({}),async(_p,c)=>graph.overview(task(c)));
  add('list_goals','列本任务目标节点与 open/met 状态。',obj({}),async(_p,c)=>graph.nodes(task(c),'goal'));
  add('list_facts','分页列本任务及直接关联任务事实，返回 facts/total/has_more/next_before。',obj({limit:integer,before:integer,q:str}),async(p,c)=>graph.facts(task(c),p));
  add('node_detail','按探索节点 id 读取完整内容，直接关联任务只读。',obj({id},['id']),async(p,c)=>{
    if(Number(p.id)<=0)throw new Error('id 必填');
    const n=await new FindingReads(pool).node(task(c),Number(p.id));if(!n)throw new Error(`未找到探索节点 ${p.id}。若你想查的是资产，请用 list_assets / asset_neighbors（资产与探索节点是不同的 id 空间，资产 id 不能传给 node_detail）。`);return n;
  });
  add('expand_digest','展开冷区 digest 的成员及完整节点。',obj({id},['id']),async(p,c)=>graph.expandDigest(task(c),Number(p.id)));
  for(const s of specs)registerTool(s);
}
