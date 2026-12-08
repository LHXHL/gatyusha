import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import {directExplorationScope} from '../exploration/scope.ts';

type Row=Record<string,any>;
export interface PlannerContextInput {
  overview:Row;
  completionReview:Row;
  constraints:unknown;
  flow:unknown;
  originalRequest?:unknown;
}
export interface PlannerFactManifest {
  review?:{pending:number[];delivered:Record<string,string>;instructions?:string;keys?:Record<string,string[]>};
  facts:Record<string,string>;
  source_tasks:number[];
  global:string;
}
export interface PlannerContextSnapshot {
  id:string;
  expectedRevision:number;
  manifest:PlannerFactManifest;
  historyCursor:number;
  nextHistoryCursor:number;
  historyCeiling:number;
  nextHistoryCeiling:number;
}
export interface PreparedPlannerContext {
  taskId:number;
  snapshot:PlannerContextSnapshot;
  overview:Row;
  original_request:unknown;
  request_sources:Row[];
  constraints:unknown;
  completionReview:Row;
  flow:unknown;
  catalogue:{snapshot_id:string;total:number;items:Row[];relations:Row[]};
  history_review:Row;
}

const HISTORY_WINDOW=12;
const DETAIL_CHARS=1800;
function stable(value:any):any {
  if(value instanceof Date)return value.toISOString();
  if(Array.isArray(value))return value.map(stable);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]));
  return value;
}
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const fullRef=(id:number)=>({tool:'node_detail',arguments:{id}});
function excerpt(value:unknown,limit:number) {
  const text=typeof value==='string'?value:JSON.stringify(value??null);
  const chars=Array.from(text);
  return {text:chars.length>limit?chars.slice(0,limit).join('')+'…':text,truncated:chars.length>limit};
}
function projectDigests(rows:unknown):Row[]|undefined {
  if(!Array.isArray(rows))return undefined;
  return rows.map((digest:Row)=> {
    const {body,...rest}=digest,preview=excerpt(body??'',600);
    return {...rest,preview:preview.text,truncated:preview.truncated,full_ref:{tool:'expand_digest',arguments:{id:Number(digest.id)}}};
  });
}
function compactHypothesis(row:Row):Row {
  const out:Row={};
  for(const key of ['id','hypothesis_id','fact_id','producer_intent_id','assigned_intent_id','revision','state','canonical_state',
    'assignment_state','intent_state','intent_attempts','assigned_attempt','current_attempt_execution_count','execution_count',
    'last_result_execution_count','statement','context_key','surface','basis_evidence_ids','request_reference']) {
    if(Object.hasOwn(row,key))out[key]=row[key];
  }
  if(row.summary){const summary=excerpt(row.summary,400);out.summary=summary.text;out.summary_truncated=summary.truncated;}
  if(Array.isArray(row.result?.evidence_ids))out.result_evidence_ids=row.result.evidence_ids;
  if(row.result?.evidence_roles)out.result_evidence_roles=row.result.evidence_roles;
  const id=Number(row.id??row.hypothesis_id);
  out.detail_ref={tool:'list_hypotheses',arguments:{hypothesis_ids:[id]}};
  out.full_details_omitted=true;
  return out;
}

/** This is an input projection, never the authoritative completion-review model. */
export function projectPlannerInput(input:PlannerContextInput,originalRequest:unknown) {
  const overview=structuredClone(input.overview);
  const userInputs=Array.isArray(overview.user_inputs)?overview.user_inputs:[];
  delete overview.user_inputs;
  delete overview.original_request;
  delete overview.recent_facts; // The complete catalogue below replaces this recent-N view.
  if(overview.task&&typeof overview.task==='object') {
    delete overview.task.original_request;
    delete overview.task.goal;
    delete overview.task.description;
  }
  if(Array.isArray(overview.cold_digests))overview.cold_digests=projectDigests(overview.cold_digests);
  for(const related of Array.isArray(overview.related_tasks)?overview.related_tasks:[]) {
    delete related.recent_facts;
    if(Array.isArray(related.cold_digests))related.cold_digests=projectDigests(related.cold_digests);
  }
  if(overview.constraint_source_guidance)overview.constraint_source_guidance='约束原文取自original_request或request_sources；来源引用仍使用task.original_request、task.goal或activity编号。Auto改写目标不是用户原话。';
  // Preserve goals (including text, state and resolution); they are executable obligations.
  const canonicalSources=Array.isArray(input.completionReview.request_sources)?input.completionReview.request_sources:[];
  const sources=structuredClone([...canonicalSources,...userInputs
    .filter((row:Row)=>!canonicalSources.some((source:Row)=>source.reference===row.source_reference))
    .map((row:Row)=>({reference:row.source_reference,kind:'user',text:row.text}))]);
  const originalText=typeof (originalRequest as Row)?.text==='string'?(originalRequest as Row).text:undefined;
  const requestSources=sources.map((source:Row)=> {
    if(originalText!==undefined&&source.text===originalText) {
      const {text:_,...rest}=source;
      return {...rest,text_ref:'original_request.text'};
    }
    return source;
  });
  const completionReview=structuredClone(input.completionReview);
  if(!completionReview.required) {
    delete completionReview.request_sources;
    // The same goals remain in overview. Keep the review's goal identities and decisions.
    if(Array.isArray(completionReview.goals))completionReview.goals=completionReview.goals.map((goal:Row)=> {
      const {text:_,...rest}=goal;return rest;
    });
    if(Array.isArray(completionReview.pending_hypotheses))completionReview.pending_hypotheses=completionReview.pending_hypotheses.map(compactHypothesis);
  }
  // required=true is intentionally byte-for-byte equivalent data, including source quotes.
  return {overview,original_request:structuredClone(originalRequest),request_sources:requestSources,
    constraints:structuredClone(input.constraints),completionReview,flow:structuredClone(input.flow)};
}

/** All facts participate, including old, dismissed, inherited and unlinked facts. */
export function planFactReview(facts:Row[],edges:Row[],previous:Partial<PlannerFactManifest>,cursor:number,ceiling=0,instructions?:string) {
  const ordered=[...facts].sort((a,b)=>Number(a.id)-Number(b.id));
  const byFact=new Map<number,Row[]>();
  for(const edge of edges)for(const key of ['src_id','dst_id']) {
    const id=Number(edge[key]);
    if(!byFact.has(id))byFact.set(id,[]);
    byFact.get(id)!.push(edge);
  }
  const manifest:Record<string,string>={};
  const items=ordered.map(fact=> {
    const id=Number(fact.id),links=(byFact.get(id)??[]).sort((a,b)=>Number(a.src_id)-Number(b.src_id)||String(a.rel).localeCompare(String(b.rel))||Number(a.dst_id)-Number(b.dst_id));
    const contentHash=hash([fact.title,fact.state,fact.assessment_state,fact.content_version,fact.payload,links]);
    manifest[String(id)]=contentHash;
    const summary=excerpt(fact.payload?.summary??fact.title??'',180);
    const conditions:Row={};
    for(const key of ['confidence','hypothesis','conditions','constraints','preconditions','context_key','surface','identity_context',
      'scope','limitations','negative_control','acceptance','follow_up','report_gap']) {
      if(fact.payload?.[key]!=null&&fact.payload[key]!=='') {
        const part=excerpt(fact.payload[key],240);conditions[key]={text:part.text,truncated:part.truncated};
      }
    }
    return {id,source_task_id:Number(fact.source_task_id),inherited:!!fact.inherited,
      state:fact.state,assessment_state:fact.assessment_state,version:Number(fact.content_version)||0,
      content_hash:contentHash,summary:summary.text,summary_truncated:summary.truncated,
      ...(fact.payload?.confidence?{confidence:fact.payload.confidence}:{}),
      ...(Object.keys(conditions).length?{key_conditions:conditions}:{}),full_ref:fullRef(id)};
  });
  const changedIds=ordered.filter(fact=>previous.facts?.[String(fact.id)]!==manifest[String(fact.id)]).map(fact=>Number(fact.id));
  const removedIds=Object.keys(previous.facts??{}).filter(id=>!Object.hasOwn(manifest,id)).map(Number).sort((a,b)=>a-b);
  // Freeze each cycle's upper bound: an endless stream of new facts cannot postpone old facts forever.
  let nextCeiling=ceiling||Number(ordered.at(-1)?.id)||0;
  const rotating=ordered.filter(fact=>Number(fact.id)>cursor&&Number(fact.id)<=nextCeiling).slice(0,HISTORY_WINDOW);
  let nextCursor=Number(rotating.at(-1)?.id)||cursor;
  if(rotating.length<Math.min(HISTORY_WINDOW,ordered.length)) {
    nextCeiling=Number(ordered.at(-1)?.id)||0;
    const selectedIds=new Set(rotating.map(fact=>Number(fact.id)));
    const freshCycle=ordered.filter(fact=>!selectedIds.has(Number(fact.id))).slice(0,HISTORY_WINDOW-rotating.length);
    rotating.push(...freshCycle);nextCursor=Number(freshCycle.at(-1)?.id)||0;
  }
  const rotatingIds=rotating.map(fact=>Number(fact.id));
  // Keep a FIFO alongside the fixed historical sweep. A new observation can
  // invalidate an unchanged neighbour or an earlier observation in the same
  // business context. Never discard overflow when advancing the manifest.
  const changed=new Set(changedIds);
  const keys=(fact:Row)=>['context_key','surface','identity_context','entity_id']
    .filter(k=>['string','number'].includes(typeof fact.payload?.[k])&&String(fact.payload[k]).trim())
    .map(k=>k+'='+String(fact.payload[k]).trim().toLowerCase());
  const changedKeys=new Set(ordered.filter(f=>changed.has(Number(f.id))).flatMap(keys));
  for(const id of [...changedIds,...removedIds])for(const key of previous.review?.keys?.[id]??[])changedKeys.add(key);
  const affected=new Set<number>();
  for(const edge of edges){
    if(changed.has(Number(edge.src_id)))affected.add(Number(edge.dst_id));
    if(changed.has(Number(edge.dst_id)))affected.add(Number(edge.src_id));
  }
  const instructionsChanged=!!instructions&&previous.review?.instructions!==instructions;
  for(const fact of ordered)if(instructionsChanged||keys(fact).some(key=>changedKeys.has(key)))affected.add(Number(fact.id));
  const queue=[...new Set([...(previous.review?.pending??[]),...affected,...changedIds])]
    .filter(id=>Object.hasOwn(manifest,id));
  const priority=queue.slice(0,HISTORY_WINDOW);
  const selected=new Set([...rotatingIds,...priority,...changedIds.slice(0,HISTORY_WINDOW)]);
  const pending=queue.filter(id=>!selected.has(id));
  const waiting=new Set(pending);
  const delivered:Record<string,string>={};
  for(const [id,version] of Object.entries(manifest)){
    if(selected.has(Number(id))||(!affected.has(Number(id))&&!waiting.has(Number(id))&&previous.review?.delivered?.[id]===version))delivered[id]=version;
  }
  const review={pending,delivered,instructions,keys:Object.fromEntries(ordered.map(f=>[String(f.id),keys(f)]))};
  const coverage={priority_ids:priority,pending_count:pending.length,delivered_current_versions:Object.keys(delivered).length,
    instructions_changed:instructionsChanged,meaning:'Delivery of excerpts only. Recheck dependencies and counterevidence against originals. No inference of analysis, execution or acceptance.'};
  const details=ordered.filter(fact=>selected.has(Number(fact.id))).map(fact=> {
    const body=excerpt(fact.payload,DETAIL_CHARS),id=Number(fact.id);
    return {id,source_task_id:Number(fact.source_task_id),inherited:!!fact.inherited,state:fact.state,
      assessment_state:fact.assessment_state,excerpt:body.text,truncated:body.truncated,full_ref:fullRef(id)};
  });
  const relations=edges.map(edge=>({src_id:Number(edge.src_id),rel:edge.rel,dst_id:Number(edge.dst_id),
    ...(edge.source_task_id!=null?{source_task_id:Number(edge.source_task_id)}:{})}));
  return {manifest,review,coverage,items,relations,changedIds,removedIds,rotatingIds,details,nextCursor,nextCeiling,remaining:ordered.length-selected.size};
}

/** Durable delivery progress is independent of hypothesis validation and completion gates. */
export class PlannerContextStore {
  constructor(private readonly pool:Pool){}

  async prepare(taskId:number,input:PlannerContextInput):Promise<PreparedPlannerContext> {
    const c=await this.pool.connect();let begun=false;
    try {
      await c.query('INSERT INTO task_planner_context(task_id) VALUES($1) ON CONFLICT(task_id) DO NOTHING',[taskId]);
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');begun=true;
      const task=(await c.query('SELECT original_request,goal,description FROM tasks WHERE id=$1 AND deleted_at IS NULL',[taskId])).rows[0];
      if(!task)throw new Error('Planner context task does not exist');
      const state=(await c.query('SELECT revision,manifest,history_cursor,history_ceiling FROM task_planner_context WHERE task_id=$1',[taskId])).rows[0]!;
      const sources=(await c.query(`WITH ${directExplorationScope} SELECT task_id FROM scopes ORDER BY ordinal`,[taskId])).rows.map(row=>Number(row.task_id));
      const facts=(await c.query(`WITH ${directExplorationScope}
        SELECT n.id,n.state,n.assessment_state,n.content_version,n.title,n.payload,s.task_id AS source_task_id,s.inherited
        FROM scopes s JOIN exploration_nodes n ON n.exploration_id=s.exploration_id
        WHERE n.kind='fact' ORDER BY n.id`,[taskId])).rows;
      const edges=(await c.query(`WITH ${directExplorationScope}
        SELECT e.exploration_id,e.src_id,e.rel,e.dst_id,s.task_id AS source_task_id FROM scopes s JOIN exploration_edges e ON e.exploration_id=s.exploration_id
        WHERE EXISTS(SELECT 1 FROM exploration_nodes n JOIN scopes visible ON visible.exploration_id=n.exploration_id
          WHERE n.kind='fact' AND n.id IN(e.src_id,e.dst_id))
        AND NOT EXISTS(SELECT 1 FROM exploration_nodes endpoint WHERE endpoint.id IN(e.src_id,e.dst_id)
          AND NOT EXISTS(SELECT 1 FROM scopes visible WHERE visible.exploration_id=endpoint.exploration_id
            AND (NOT visible.inherited OR endpoint.kind<>'intent' OR endpoint.state IN('done','blocked','exhausted','stopped'))))
        ORDER BY e.exploration_id,e.src_id,e.rel,e.dst_id`,[taskId])).rows;
      const original=input.originalRequest??task.original_request??{kind:'legacy',text:[task.goal,task.description].filter(Boolean).join('\n\n')};
      const projection=projectPlannerInput(input,original);
      const previous:Partial<PlannerFactManifest>=state.manifest??{},cursor=Number(state.history_cursor)||0;
      const handoffs=(await c.query("SELECT id,body FROM team_messages WHERE task_id=$1 AND sender='user' AND recipient='planner' ORDER BY id",[taskId])).rows;
      const instructions=hash([projection.original_request,projection.request_sources,projection.constraints,handoffs]);
      const ceiling=Number(state.history_ceiling)||0,review=planFactReview(facts,edges,previous,cursor,ceiling,instructions);
      const global=hash({original:projection.original_request,sources:projection.request_sources,constraints:projection.constraints,
        goals:projection.overview.goals,hints:projection.overview.hints,review:input.completionReview,flow:input.flow,source_tasks:sources,
        capabilities:{adaptive:input.overview.adaptive,android:input.overview.android,windows:input.overview.windows,
          browser_environments:input.overview.browser_environments,fingerprints:input.overview.fingerprints,
          poc_knowledge:input.overview.poc_knowledge,business_models:input.overview.business_models,experience:input.overview.experience}});
      const manifest={facts:review.manifest,source_tasks:sources,global,review:review.review};
      const snapshot={id:'',expectedRevision:Number(state.revision),manifest,historyCursor:cursor,nextHistoryCursor:review.nextCursor,
        historyCeiling:ceiling,nextHistoryCeiling:review.nextCeiling};
      snapshot.id=hash({taskId,...snapshot,id:undefined});
      const globalRecheck=review.coverage.instructions_changed||!previous.global||previous.global!==global||!!input.completionReview.required||review.changedIds.length>0||review.removedIds.length>0;
      await c.query('COMMIT');begun=false;
      // Catalogue identity follows the data, not delivery counters or the history
      // cursor, so an unchanged directory remains reusable across planning rounds.
      const catalogueId='facts-v1:'+hash({taskId,sources,facts:review.manifest});
      return {taskId,snapshot,...projection,catalogue:{snapshot_id:catalogueId,total:review.items.length,items:review.items,relations:review.relations},
        history_review:{delivery_only:true,reason:!previous.global?'initial':input.completionReview.required?'completion_review':review.changedIds.length||review.removedIds.length?'fact_changes':globalRecheck?'context_changed':'rotating_history',
          global_recheck:globalRecheck,changed_ids:review.changedIds,removed_ids:review.removedIds,rotating_ids:review.rotatingIds,
          coverage:review.coverage,details:review.details,remaining:review.remaining,remaining_basis:'not_detailed_this_round',cycle_ceiling:review.nextCeiling,
          guidance:'目录包含全部事实，摘要与节选不是完整证据。全局复查时结合全部目录重新检查待验证方向；相关正文用full_ref读取。材料交付与轮转不表示已验证、已解决或可以结案。'}};
    }catch(error){if(begun)await c.query('ROLLBACK');throw error;}finally{c.release();}
  }

  async acknowledge(prepared:PreparedPlannerContext):Promise<boolean> {
    const {snapshot,taskId}=prepared;
    if(snapshot.id!==hash({taskId,...snapshot,id:undefined}))throw new Error('Planner context snapshot was modified');
    const result=await this.pool.query(`UPDATE task_planner_context SET revision=revision+1,manifest=$3::jsonb,history_cursor=$4,history_ceiling=$5,updated_at=now()
      WHERE task_id=$1 AND revision=$2`,[taskId,snapshot.expectedRevision,JSON.stringify(snapshot.manifest),snapshot.nextHistoryCursor,snapshot.nextHistoryCeiling]);
    return !!result.rowCount;
  }
}
