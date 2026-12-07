import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import {FindingReads} from '../findings/reads.ts';
import {ExplorationService,type GraphPayload} from './service.ts';
import {directExplorationScope} from './scope.ts';

type Row=Record<string,unknown>;
type ReadReference={key:string;version:string};
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value??null,(_key,item)=>
 item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item)).digest('hex');
const readKey=(taskId:number,kind:string,selector:unknown)=>JSON.stringify([taskId,kind,selector]);

/** Presence is established only by the final context actually sent to a provider.
 * Returning a result, remembering a previous round or seeing an ID is insufficient.
 * This stores hashes/references, never a cached database result or execution receipt. */
export class PlannerReadContext {
 private candidates=new Map<string,{tool:string;references:ReadReference[]}>();
 private present=new Set<string>();
 private reference({key,version}:ReadReference){return JSON.stringify([key,version]);}
 has(key:string,version:string){return this.present.has(this.reference({key,version}));}
 full(tool:string,output:unknown,references:ReadReference[]){
  if(!references.length)return;
  // Tool assembly serializes the output with JSON.stringify into one text block.
  // Match that complete block, not a substring, an assistant quote or UI details.
  const text=JSON.stringify(output??null),hash=createHash('sha256').update(text).digest('hex');
  this.candidates.set(hash,{tool,references:references.map(r=>({...r}))});
  if(this.candidates.size>1024)this.candidates.delete(this.candidates.keys().next().value!);
 }
 sync(messages:readonly unknown[]){
  const next=new Set<string>();
  for(const value of messages){
   if(!value||typeof value!=='object')continue;
   const message=value as {role?:unknown;toolName?:unknown;isError?:unknown;content?:unknown};
   if(message.role!=='toolResult'||message.isError===true||!Array.isArray(message.content))continue;
   for(const value of message.content){
    if(!value||typeof value!=='object')continue;
    const block=value as {type?:unknown;text?:unknown};
    if(block.type!=='text'||typeof block.text!=='string')continue;
    const candidate=this.candidates.get(createHash('sha256').update(block.text).digest('hex'));
    if(candidate&&candidate.tool===message.toolName)for(const reference of candidate.references)next.add(this.reference(reference));
   }
  }
  this.present=next;
 }
 reset(){this.candidates.clear();this.present.clear();}
}

export interface PlannerReadOptions {known_version?:string;force_full?:boolean}
export interface PlannerNodeRead extends PlannerReadOptions {id:number}
interface NodeSnapshot {node:Row;relations:Row[];version:string;key:string}

/** Pure reads with the same live, direct-source authorization as node_detail and
 * list_facts. Each request still queries PostgreSQL; a conditional response saves
 * repeated model input, never bypasses authorization, evidence checks or execution. */
export class PlannerReads {
 constructor(private readonly pool:Pool){}
 private async snapshot<T>(read:(db:Pool)=>Promise<T>):Promise<T>{
  const c=await this.pool.connect();
  try{
   await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   // Only the query-only read methods below use this adapter, on this snapshot.
   const result=await read(c as unknown as Pool);
   await c.query('COMMIT');return result;
  }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
 }
 private async authorization(db:Pool,taskId:number){
  return (await db.query(`WITH ${directExplorationScope} SELECT jsonb_build_object(
   'sources',COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.ordinal,s.task_id) FROM scopes s),'[]'::jsonb),
   'tasks',COALESCE((SELECT jsonb_agg(jsonb_build_array(t.id,t.exploration_id,t.status,t.policy_revision,t.original_request,t.goal,t.description) ORDER BY t.id) FROM tasks t JOIN scopes s ON s.task_id=t.id),'[]'::jsonb),
   'scope',COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM task_scope r JOIN scopes s ON s.task_id=r.task_id),'[]'::jsonb),
   'constraints',COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM task_constraints r JOIN scopes s ON s.task_id=r.task_id),'[]'::jsonb)
  ) AS authorization`,[taskId])).rows[0]?.authorization;
 }
 private async relations(db:Pool,taskId:number,nodeIds:number[]):Promise<Row[]>{
  if(!nodeIds.length)return [];
  return (await db.query(`WITH ${directExplorationScope}
   SELECT e.exploration_id,e.src_id,e.rel,e.dst_id FROM exploration_edges e
   JOIN scopes owner ON owner.exploration_id=e.exploration_id
   JOIN exploration_nodes src ON src.id=e.src_id JOIN scopes ss ON ss.exploration_id=src.exploration_id
   JOIN exploration_nodes dst ON dst.id=e.dst_id JOIN scopes ds ON ds.exploration_id=dst.exploration_id
   WHERE (e.src_id=ANY($2::bigint[]) OR e.dst_id=ANY($2::bigint[]))
    AND (NOT ss.inherited OR src.kind<>'intent' OR src.state IN('done','blocked','exhausted','stopped'))
    AND (NOT ds.inherited OR dst.kind<>'intent' OR dst.state IN('done','blocked','exhausted','stopped'))
   ORDER BY e.exploration_id,e.src_id,e.rel,e.dst_id`,[taskId,nodeIds])).rows;
 }
 private async nodeSnapshot(db:Pool,taskId:number,id:number,authorization:unknown):Promise<NodeSnapshot|null>{
  const node=await new FindingReads(db).node(taskId,id);
  if(!node)return null;
  const relations=await this.relations(db,taskId,[id]);
  // Include canonical node contents/version as well as the returned projection.
  // Equal summaries cannot hide a changed detail, assessment or relationship.
  const raw=(await db.query('SELECT * FROM exploration_nodes WHERE id=$1',[id])).rows[0];
  const version='planner-read-v1:'+digest({taskId,authorization,node,raw,relations});
  return {node,relations,version,key:readKey(taskId,'node',id)};
 }
 async node(taskId:number,id:number,context:PlannerReadContext,options:PlannerReadOptions={}):Promise<Row|null>{
  return this.snapshot(async db=>{
   const snapshot=await this.nodeSnapshot(db,taskId,id,await this.authorization(db,taskId));
   if(!snapshot)return null;
   const {node,relations,version,key}=snapshot;
   if(!options.force_full&&options.known_version===version&&context.has(key,version))return {
    id,read_version:version,unchanged:true,body_in_current_context:true,
    notice:'完整节点正文已在当前上下文；unchanged不代表不存在。需要正文可用force_full=true重读。'};
   const output={...node,relations,read_version:version,unchanged:false};
   context.full('node_detail',output,[{key,version}]);return output;
  });
 }
 async nodes(taskId:number,requests:PlannerNodeRead[],context?:PlannerReadContext,forceFull=false):Promise<Row>{
  if(!Array.isArray(requests)||!requests.length||requests.length>32)throw new Error('read_nodes每次需要1至32项；更多节点请分批读取，不会自动丢弃。');
  return this.snapshot(async db=>{
   const authorization=await this.authorization(db,taskId),references:ReadReference[]=[],nodes:Row[]=[];
   for(const request of requests){
    const id=Number(request?.id);
    if(!Number.isSafeInteger(id)||id<=0){nodes.push({id:request?.id,status:'error',error:'需要有效的探索节点id'});continue;}
    const snapshot=await this.nodeSnapshot(db,taskId,id,authorization);
    if(!snapshot){nodes.push({id,status:'not_found',error:'节点不存在或不在当前任务及直接关联任务的可读范围内'});continue;}
    const {node,relations,version,key}=snapshot;
    if(!forceFull&&!request.force_full&&request.known_version===version&&context?.has(key,version))nodes.push({id,version,status:'unchanged',body_in_current_context:true});
    else{nodes.push({id,version,status:'full',node,relations});references.push({key,version});}
   }
   const output={nodes,total_requested:requests.length};
   context?.full('read_nodes',output,references);return output;
  });
 }
 async facts(taskId:number,params:GraphPayload,context:PlannerReadContext):Promise<Row>{
  return this.snapshot(async db=>{
   const page=await new ExplorationService(db).facts(taskId,params),authorization=await this.authorization(db,taskId);
   const nodeIds=(page.facts as Row[]).map(n=>Number(n.id)),relations=await this.relations(db,taskId,nodeIds);
   const raw=nodeIds.length?(await db.query('SELECT * FROM exploration_nodes WHERE id=ANY($1::bigint[]) ORDER BY id',[nodeIds])).rows:[];
   const selector={limit:Math.min(100,Math.max(1,Number(params.limit)||20)),before:Number(params.before)||0,q:String(params.q??'').trim()};
   const version='planner-read-v1:'+digest({taskId,authorization,selector,page,raw,relations}),key=readKey(taskId,'facts',selector);
   if(params.force_full!==true&&params.known_version===version&&context.has(key,version))return {
    ...page,facts:[],relations:[],read_version:version,unchanged:true,body_in_current_context:true,
    notice:'本页完整事实目录已在当前上下文；facts=[]只表示本次省略重复正文，不是空页。total/has_more/next_before仍按完整查询计算，force_full=true可重读。'};
   const output={...page,relations,read_version:version,unchanged:false};
   context.full('list_facts',output,[{key,version}]);return output;
  });
 }
}
