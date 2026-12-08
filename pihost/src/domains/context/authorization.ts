import {directExplorationScope} from '../exploration/scope.ts';
import {contextHash,type ContextScope,type ContextDB} from './types.ts';

/** Includes live authorization, not task progress: past transcripts stay historical
 * when facts change, but cannot outlive a revoked source/constraint policy. */
export async function contextAuthorization(db:ContextDB,scope:ContextScope):Promise<string>{
  if(scope.conversationId!==undefined){
    const exists=await db.query('SELECT id FROM conversations WHERE id=$1',[scope.conversationId]);
    if(!exists.rowCount)throw new Error('Context conversation is deleted or unavailable');
  }
  if(scope.taskId===undefined)return contextHash(['conversation',scope.role,scope.businessId,scope.sourcePolicy]);
  const row=(await db.query(`WITH ${directExplorationScope} SELECT
    (SELECT count(*) FROM owner)::integer AS owner_count,
    COALESCE((SELECT jsonb_agg(jsonb_build_array(s.task_id,t.exploration_id,t.policy_revision,t.original_request,t.goal,t.description) ORDER BY s.ordinal,s.task_id)
      FROM scopes s JOIN tasks t ON t.id=s.task_id),'[]'::jsonb) AS sources,
    COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM task_constraints c JOIN scopes s ON s.task_id=c.task_id),'[]'::jsonb) AS constraints,
    COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM task_scope r JOIN scopes s ON s.task_id=r.task_id),'[]'::jsonb) AS scope`,[scope.taskId])).rows[0];
  if(!row||Number(row.owner_count)!==1)throw new Error('Context task is deleted or unavailable');
  return contextHash({policy:scope.sourcePolicy,role:scope.role,sources:row.sources,constraints:row.constraints,scope:row.scope});
}
