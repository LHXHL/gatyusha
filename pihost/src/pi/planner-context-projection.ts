/** A request-only view. The native transcript and persisted receipts stay intact. */
import {createHash} from 'node:crypto';

// Explicitly enumerate observation-only tools. Never deduplicate execution,
// mutations, hypothesis submissions or completion acknowledgements.
const repeatableReads=new Set([
  'graph_overview','list_facts','node_detail','read_nodes','list_goals','list_hypotheses',
  'list_assets','list_findings','list_untested_assets','asset_neighbors',
  'get_worker_trace','get_worker_output','get_task_worker_trace','get_task_worker_output',
  'list_worker_traces','search_all_worker_traces','read_team_context','orchestration_state',
  'identity_status','expand_digest',
  'read_context','search_context','read_context_checkpoint','context_catalogue','read_context_fact',
]);

export interface PlannerProjectionStats {
  repeated_results:number;
  removed_characters:number;
}

/** Rehydrate the host-owned global view after native compaction. Checking the
 * exact block (rather than a marker/ID) prevents an abbreviated summary from
 * masquerading as the complete directory or pending-work manifest. */
export function restorePlannerFrame<T>(messages:readonly T[],text:string):{messages:T[];restored:boolean}{
  if(!text||messages.some(message=>{
    const row=message as Record<string,any>|null;
    if(row?.role!=='user')return false;
    if(typeof row.content==='string')return row.content.includes(text);
    return Array.isArray(row.content)&&row.content.some(block=>block?.type==='text'&&typeof block.text==='string'&&block.text.includes(text));
  }))return {messages:[...messages],restored:false};
  return {messages:[...messages,{role:'user',content:text,timestamp:Date.now()} as T],restored:true};
}

/** Keep one full copy in THIS request, preserving every tool-call/result pair.
 * Recompute from the current branch on every request: no remembered pointer can
 * outlive compaction, a new session or removal of its full-text anchor. */
export function projectPlannerContext<T>(messages:readonly T[],pinned:readonly string[]=[]):{messages:T[];stats:PlannerProjectionStats}{
  const seen=new Map<string,{id:string;body:string}>();
  const forceFull=new Set<string>(pinned.map(ref=>ref.replace(/^tool:/,'')));
  for(const message of messages){
    const row=message as Record<string,any>|null;
    if(row?.role!=='assistant'||!Array.isArray(row.content))continue;
    for(const block of row.content){
      if(block?.type!=='toolCall')continue;
      const args=block.arguments;
      if(args?.force_full===true||Array.isArray(args?.nodes)&&args.nodes.some((item:any)=>item?.force_full===true))forceFull.add(String(block.id));
    }
  }
  const stats:PlannerProjectionStats={repeated_results:0,removed_characters:0};
  const projected=messages.map(message=>{
    if(!message||typeof message!=='object')return message;
    const row=message as Record<string,unknown>;
    if(row.role!=='toolResult'||row.isError===true||!repeatableReads.has(String(row.toolName))||!row.toolCallId||forceFull.has(String(row.toolCallId)))return message;
    const content=row.content;
    if(!Array.isArray(content)||!content.length||content.some(block=>!block||block.type!=='text'||typeof block.text!=='string'))return message;
    const body=JSON.stringify(content);
    // A pointer should never be larger than the body it replaces.
    if(body.length<768)return message;
    const key=String(row.toolName)+':'+createHash('sha256').update(body).digest('hex');
    const anchor=seen.get(key);
    if(!anchor){seen.set(key,{id:String(row.toolCallId),body});return message;}
    if(anchor.body!==body||anchor.id===String(row.toolCallId))return message;
    const replacement=[{type:'text',text:JSON.stringify({
      unchanged_duplicate:true,same_as_tool_call_id:anchor.id,tool_name:String(row.toolName),
      note:'The identical full result is still present at this tool call in the current context. This is a read reference, not execution or validation evidence. Use force_full when an explicit full read is needed.',
    })}];
    const removed=body.length-JSON.stringify(replacement).length;
    if(removed<=0)return message;
    stats.repeated_results++;stats.removed_characters+=removed;
    return {...row,content:replacement} as T;
  });
  return {messages:projected,stats};
}
