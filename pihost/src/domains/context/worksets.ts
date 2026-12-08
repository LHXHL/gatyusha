import type {Pool} from 'pg';
import {directExplorationScope} from '../exploration/scope.ts';
import {PlannerReadContext,PlannerReads} from '../exploration/planner-reads.ts';
import {protectedInputs} from './protection.ts';
import {pendingFollowUps} from '../tasks/completion-review.ts';
import {planFactReview,type PreparedPlannerContext} from '../tasks/planner-context.ts';
import {contextAuthorization} from './authorization.ts';
import {contextHash,missingContextTable,type ContextScope,type ContextRow} from './types.ts';

/** Request directory is an exact, live entry point, not a substitute for reading
 * proof. Changed IDs and historical delivery remain complete and inspectable. */
export function plannerCatalogueSummary(prepared:PreparedPlannerContext){
  const states:Record<string,number>={};
  for(const item of prepared.catalogue.items)states[String(item.assessment_state??item.state??'unknown')]=(states[String(item.assessment_state??item.state??'unknown')]??0)+1;
  return {snapshot_id:prepared.catalogue.snapshot_id,total:prepared.catalogue.total,relation_count:prepared.catalogue.relations.length,
    states,directory_mode:'indexed',complete_directory_retained:true,
    read:{tool:'context_catalogue',arguments:{after:0}},changed_ids:prepared.history_review.changed_ids,
    removed_ids:prepared.history_review.removed_ids,history_cursor:prepared.snapshot.nextHistoryCursor,
    history_ceiling:prepared.snapshot.nextHistoryCeiling,
    notice:'Full facts and relations are available by deterministic pagination and exact fact reads. Indexed or delivered does not mean verified.'};
}

export interface PreparedContextWorkset {
  text:string;revision:string;authority:ContextRow;obligations:ContextRow;catalogue:ContextRow;history_review:ContextRow;
  checkpoint:unknown;
  acknowledgement?:{taskId:number;role:string;businessId:string;expectedRevision:number;manifest:unknown;cursor:number;ceiling:number;fingerprint:string};
}

const taskScope=(scope:ContextScope)=>{
  if(scope.sourcePolicy!=='task'||!scope.taskId)throw new Error('This role must use its source-owned evidence tools; task-wide context access is not granted');
  return scope.taskId;
};
const factQuery=`WITH ${directExplorationScope} SELECT n.id,n.title,n.payload,n.state,n.assessment_state,n.content_version,n.delete_reason,
  s.task_id AS source_task_id,s.inherited FROM scopes s JOIN exploration_nodes n ON n.exploration_id=s.exploration_id WHERE n.kind='fact'`;
const edgeQuery=`WITH ${directExplorationScope} SELECT e.src_id,e.rel,e.dst_id,e.exploration_id,s.task_id AS source_task_id
  FROM scopes s JOIN exploration_edges e ON e.exploration_id=s.exploration_id
  JOIN exploration_nodes src ON src.id=e.src_id JOIN scopes ss ON ss.exploration_id=src.exploration_id
  JOIN exploration_nodes dst ON dst.id=e.dst_id JOIN scopes ds ON ds.exploration_id=dst.exploration_id
  WHERE (NOT ss.inherited OR src.kind<>'intent' OR src.state IN('done','blocked','exhausted','stopped'))
    AND (NOT ds.inherited OR dst.kind<>'intent' OR dst.state IN('done','blocked','exhausted','stopped'))`;

export class ContextWorksets {
  constructor(readonly pool:Pool){}
  async catalogue(scope:ContextScope,input:{after?:number;limit?:number;q?:string;related_to?:number}={}){
    const taskId=taskScope(scope),after=Math.max(0,Number(input.after)||0),limit=Math.min(100,Math.max(1,Number(input.limit)||24)),q=String(input.q??'').trim();
    if(!Number.isSafeInteger(after)||!Number.isSafeInteger(limit)||q.length>1000||input.related_to!==undefined&&(!Number.isSafeInteger(input.related_to)||input.related_to<=0))throw new Error('Invalid context catalogue query');
    const c=await this.pool.connect();
    try{
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const authorization=await contextAuthorization(c,scope);
      const all=(await c.query(factQuery+' ORDER BY n.id',[taskId])).rows;
      const relations=(await c.query(edgeQuery+' ORDER BY e.src_id,e.rel,e.dst_id',[taskId])).rows;
      const connected=input.related_to===undefined?null:new Set<number>([input.related_to,...relations.filter(row=>Number(row.src_id)===input.related_to||Number(row.dst_id)===input.related_to).flatMap(row=>[Number(row.src_id),Number(row.dst_id)])]);
      const matches=all.filter(row=>(!connected||connected.has(Number(row.id)))&&(!q||JSON.stringify([row.id,row.title,row.payload]).toLowerCase().includes(q.toLowerCase())));
      const page=matches.filter(row=>Number(row.id)>after).slice(0,limit),ids=new Set(page.map(row=>Number(row.id)));
      const items=page.map(row=>{const summary=String(row.payload?.summary??row.title??'');return {id:Number(row.id),source_task_id:Number(row.source_task_id),inherited:row.inherited,
        state:row.state,assessment_state:row.assessment_state,version:Number(row.content_version),delete_reason:row.delete_reason,
        summary:summary.slice(0,240),summary_truncated:summary.length>240,confidence:row.payload?.confidence??null,
        full_ref:{tool:'read_context_fact',arguments:{id:Number(row.id)}}};});
      const snapshot='context-facts-v1:'+contextHash({authorization,facts:all,relations});
      await c.query('COMMIT');
      const next=Number(items.at(-1)?.id)||after,hasMore=matches.some(row=>Number(row.id)>next);
      return {snapshot_id:snapshot,authority_revision:authorization,items,relations:relations.filter(row=>ids.has(Number(row.src_id))||ids.has(Number(row.dst_id))),
        total:all.length,total_matching:matches.length,has_more:hasMore,next_after:hasMore?next:null,
        source:'live_authoritative_rows',index_watermark:snapshot,includes_inactive_and_unlinked:true,
        exhaustive_for_query:!hasMore,empty_is_not_no_evidence:true};
    }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
  }
  async fact(scope:ContextScope,id:number){
    const taskId=taskScope(scope);
    if(!Number.isSafeInteger(id)||id<=0)throw new Error('Invalid fact ID');
    await contextAuthorization(this.pool,scope);
    const value=await new PlannerReads(this.pool).node(taskId,id,new PlannerReadContext(),{force_full:true});
    if(!value||value.kind!=='fact')return {status:'not_found',id,reason:'Fact is not in the live authorized direct-source catalogue'};
    return {...value,status:'full',not_execution_or_acceptance:true};
  }
  async plannerProtection(scope:ContextScope,frame=''){
    if(scope.sourcePolicy!=='task')return {text:'',evidenceIds:[]};
    const c=await this.pool.connect();
    try{
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const {task,constraints,amendments,handoffs,goals,hypotheses,protectedEvidence}=await protectedInputs(c,scope);
      await c.query('COMMIT');
      // Only reference exact host-owned sections, never model-written summaries.
      const same=(label:string,value:unknown)=>frame.split('\n').includes(label+JSON.stringify(value));
      const currentTask={...task};
      if(frame.includes('【用户原始输入，不以模型改写替代】\n'+JSON.stringify(task.original_request)+'\n'))
        currentTask.original_request={source:'本轮用户原始输入原文'};
      const text=JSON.stringify({task:currentTask,constraints:same('操作约束：',constraints)?{source:'本轮操作约束原文'}:constraints,amendments,handoffs,goals,protectedEvidence,
        pending:hypotheses.map(h=>({id:h.id,revision:h.revision,state:h.state,statement:h.statement,
          validation_plan:h.validation_plan,acceptance_criteria:h.acceptance_criteria,rejection_criteria:h.rejection_criteria}))});
      return {text,evidenceIds:protectedEvidence.evidence.map(row=>Number(row.id))};
    }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
  }
  async prepare(scope:ContextScope,checkpoint:unknown=null):Promise<PreparedContextWorkset>{
    if(!['task','intent'].includes(scope.sourcePolicy)||!scope.taskId){
      const authority={role:scope.role,source_policy:scope.sourcePolicy,scope:'host-owned current session only',
        guidance:'Continue to use the role-owned context/evidence tools. No task-wide authority or tools are granted by context indexing.'};
      const data={authority,obligations:{source:'existing_role_owned_inputs'},catalogue:{tool:'search_context',scope:'current_business_identity'},checkpoint};
      return {text:JSON.stringify(data),revision:contextHash(data),...data,history_review:{delivery_only:true}};
    }
    const taskId=scope.taskId,c=await this.pool.connect();
    try{
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const authorization=await contextAuthorization(c,scope);
      const {task,constraints,amendments,handoffs,goals,hypotheses:relevantHypotheses,instructions,protectedEvidence}=await protectedInputs(c,scope);
      const intent=scope.intentId?(await c.query(`SELECT n.id,n.state,n.attempts,n.content_version,n.payload,h.checkpoint
        FROM exploration_nodes n LEFT JOIN worker_handoffs h ON h.intent_id=n.id AND h.task_id=n.task_id WHERE n.id=$1 AND n.task_id=$2 AND n.kind='intent'`,[scope.intentId,taskId])).rows[0]:undefined;
      if(scope.intentId&&!intent)throw new Error('Current context intent does not belong to task');
      if(scope.attempt!==undefined&&intent&&Number(intent.attempts)!==scope.attempt)throw new Error('Current context attempt has changed');
      const followUps=await pendingFollowUps(c,taskId);
      const yielded=scope.intentId?new Set((await c.query(`SELECT f.id FROM exploration_edges e JOIN exploration_nodes f ON f.id=e.dst_id
        WHERE e.src_id=$1 AND e.rel='yields' AND f.task_id=$2 AND f.kind='fact'`,[scope.intentId,taskId])).rows.map(row=>Number(row.id))):null;
      const relevantFollowUps=!scope.intentId?followUps:followUps.filter(row=>Number(row.intent_id)===scope.intentId||row.state==='pending'&&yielded?.has(Number(row.fact_id)));
      const hypotheses=relevantHypotheses.map(row=>({id:row.id,revision:row.revision,state:row.state,statement:row.statement,context_key:row.context_key,
        assigned_intent_id:row.assigned_intent_id,intent_attempts:row.intent_attempts,basis_evidence_ids:row.basis_evidence_ids,
        ...(scope.intentId?{validation_plan:row.validation_plan,acceptance_criteria:row.acceptance_criteria,rejection_criteria:row.rejection_criteria}:{}),
        full_ref:{tool:'list_hypotheses',arguments:{hypothesis_ids:[Number(row.id)]}}}));
      const limited=scope.sourcePolicy==='intent';
      const facts=limited?protectedEvidence.evidence.filter(row=>row.kind==='fact').map(row=>({...row,source_task_id:taskId,inherited:false})):(await c.query(factQuery+' ORDER BY n.id',[taskId])).rows;
      const edges=limited?protectedEvidence.links:(await c.query(edgeQuery+' ORDER BY e.src_id,e.rel,e.dst_id',[taskId])).rows;
      let previous:ContextRow={};
      try{
        // Savepoints allow old archives without the optional delivery table.
        await c.query('SAVEPOINT optional_context_state');
        previous=(await c.query('SELECT revision,manifest,history_cursor,history_ceiling FROM task_context_review WHERE task_id=$1 AND role=$2 AND business_id=$3',[taskId,scope.role,scope.businessId])).rows[0]??{};
        await c.query('RELEASE SAVEPOINT optional_context_state');
      }catch(error){if(!missingContextTable(error))throw error;await c.query('ROLLBACK TO SAVEPOINT optional_context_state');}
      const review=planFactReview(facts,edges,previous.manifest??{},Number(previous.history_cursor)||0,Number(previous.history_ceiling)||0,instructions);
      const authority={role:scope.role,source_policy:scope.sourcePolicy,authorization_revision:authorization,task,constraints,amendments,handoffs};
      const obligations={goals,protectedEvidence,intent:!intent?undefined:{id:intent.id,state:intent.state,attempt:intent.attempts,version:intent.content_version,
        contract:intent.payload?.validation_contract,summary:intent.payload?.summary,hypothesis:intent.payload?.hypothesis,
        unfinished:intent.checkpoint,completion:intent.payload?.worker_completion},hypotheses,follow_ups:relevantFollowUps,
        notice:'These are current work inputs, not an approval to finish. The canonical completion gates recheck all current obligations and original receipts.'};
      const catalogue={snapshot_id:'context-facts-v1:'+contextHash({authorization,facts,relations:edges}),total:facts.length,relation_count:edges.length,
        ...(limited?{scope:'current_intent_only',read:{tool:'node_detail',arguments:{id:scope.intentId}}}:{read:{tool:'context_catalogue',arguments:{after:0}},complete_directory_retained:true}),index_source:'live_authoritative_rows'};
      const historyReview={delivery_only:true,coverage:review.coverage,changed_ids:review.changedIds,removed_ids:review.removedIds,rotating_ids:review.rotatingIds,
        cycle_ceiling:review.nextCeiling,details:limited?[]:review.details,remaining:review.remaining,independence:scope.role==='counter_planner'?'Direct evidence only; do not preload main Planner reasoning.':undefined};
      const data={authority,obligations,catalogue,history_review:historyReview,checkpoint},revision=contextHash(data);
      const expectedRevision=Number(previous.revision)||0;
      const acknowledgement={taskId,role:scope.role,businessId:scope.businessId,expectedRevision,
        manifest:{facts:review.manifest,review:review.review},cursor:review.nextCursor,ceiling:review.nextCeiling,fingerprint:contextHash([taskId,scope.role,scope.businessId,expectedRevision,{facts:review.manifest,review:review.review},review.nextCursor,review.nextCeiling])};
      await c.query('COMMIT');
      return {text:JSON.stringify(data),revision,...data,acknowledgement};
    }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
  }
  async acknowledge(prepared:PreparedContextWorkset):Promise<boolean>{
    const state=prepared.acknowledgement;if(!state)return false;
    if(state.fingerprint!==contextHash([state.taskId,state.role,state.businessId,state.expectedRevision,state.manifest,state.cursor,state.ceiling]))throw new Error('Context delivery acknowledgement was modified');
    try{
      const result=await this.pool.query(`INSERT INTO task_context_review(task_id,role,business_id,revision,manifest,history_cursor,history_ceiling)
        SELECT $1,$2,$3,1,$5::jsonb,$6,$7 WHERE $4=0 OR EXISTS(SELECT 1 FROM task_context_review WHERE task_id=$1 AND role=$2 AND business_id=$3)
        ON CONFLICT(task_id,role,business_id) DO UPDATE SET revision=task_context_review.revision+1,manifest=$5::jsonb,history_cursor=$6,history_ceiling=$7,updated_at=now()
        WHERE task_context_review.revision=$4 RETURNING revision`,[state.taskId,state.role,state.businessId,state.expectedRevision,JSON.stringify(state.manifest),state.cursor,state.ceiling]);
      return !!result.rowCount;
    }catch(error){if(missingContextTable(error))return false;throw error;}
  }
}
