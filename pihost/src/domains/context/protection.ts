import type {PoolClient} from 'pg';
import {pendingHypotheses} from '../tasks/hypotheses.ts';
import {contextHash,type ContextScope} from './types.ts';

/** Read only current task-owned sources, within the caller's repeatable-read
 * snapshot. Never promote a directed handoff into a task-wide instruction. */
export async function protectedInputs(db:PoolClient,scope:ContextScope){
  if((scope.sourcePolicy!=='task'&&!(scope.sourcePolicy==='intent'&&scope.intentId&&scope.role==='worker'))||!scope.taskId)throw new Error('Task protection requires task source authority');
  const id=scope.taskId,intent=scope.intentId;
  const task=(await db.query('SELECT id,original_request,goal,description,status,paused,policy_revision FROM tasks WHERE id=$1 AND deleted_at IS NULL',[id])).rows[0];
  if(!task)throw new Error('Task unavailable while preparing protected inputs');
  const constraints=(await db.query('SELECT * FROM task_constraints WHERE task_id=$1 ORDER BY id',[id])).rows;
  const amendments=(await db.query(`SELECT a.id,a.worker,a.summary,a.detail FROM activity a JOIN tasks t ON t.exploration_id=a.exploration_id
    WHERE t.id=$1 AND a.kind='user' ORDER BY a.id`,[id])).rows;
  const handoffs=(await db.query(`SELECT id,recipient,recipient_intent_id,body FROM team_messages
    WHERE task_id=$1 AND sender='user' AND recipient=$2 AND (recipient_intent_id IS NULL OR recipient_intent_id=$3) ORDER BY id`,
    [id,scope.role,intent??null])).rows;
  const goals=(await db.query("SELECT id,state,payload,content_version FROM exploration_nodes WHERE task_id=$1 AND kind='goal' ORDER BY id",[id])).rows;
  const hypotheses=(await pendingHypotheses(db,id)).filter(h=>!intent||Number(h.assigned_intent_id)===intent||Number(h.producer_intent_id)===intent);
  const basis=new Set<number>(hypotheses.flatMap(h=>(h.basis_evidence_ids??[]).map(Number)));
  for(const h of hypotheses)if(h.fact_id)basis.add(Number(h.fact_id));
  if(intent){
    const dependencies=(await db.query(`SELECT DISTINCT n.id FROM exploration_edges e JOIN exploration_nodes n
      ON n.id=CASE WHEN e.src_id=$2 THEN e.dst_id ELSE e.src_id END
      WHERE (e.src_id=$2 OR e.dst_id=$2) AND n.task_id=$1 AND n.kind IN ('fact','finding') AND e.rel<>'yields'`,[id,intent])).rows;
    for(const row of dependencies)basis.add(Number(row.id));
  }
  const conflicts=(await db.query(`SELECT id,fact_a,fact_b,review_intent_id,state FROM task_conflicts
    WHERE task_id=$1 AND state='pending' AND ($2::bigint IS NULL OR review_intent_id=$2 OR fact_a=ANY($3::bigint[]) OR fact_b=ANY($3::bigint[])) ORDER BY id`,
    [id,intent??null,[...basis]])).rows;
  for(const row of conflicts){basis.add(Number(row.fact_a));basis.add(Number(row.fact_b));}
  // Include explicit premises and counterevidence in either direction.
  const links=(await db.query(`SELECT e.src_id,e.rel,e.dst_id FROM exploration_edges e
    JOIN exploration_nodes a ON a.id=e.src_id JOIN exploration_nodes b ON b.id=e.dst_id
    WHERE a.task_id=$1 AND b.task_id=$1 AND (e.src_id=ANY($2::bigint[]) OR e.dst_id=ANY($2::bigint[]))
    AND a.kind IN ('fact','finding') AND b.kind IN ('fact','finding') ORDER BY 1,2,3`,[id,[...basis]])).rows;
  for(const row of links){basis.add(Number(row.src_id));basis.add(Number(row.dst_id));}
  const evidence=(await db.query(`SELECT n.id,n.kind,n.state,n.assessment_state,n.content_version,n.payload,
    f.evidence AS finding_evidence FROM exploration_nodes n LEFT JOIN findings f ON f.node_id=n.id AND f.task_id=n.task_id
    WHERE n.task_id=$1 AND n.id=ANY($2::bigint[]) AND n.kind IN ('fact','finding') ORDER BY n.id`,[id,[...basis]])).rows;
  const present=new Set(evidence.map(row=>Number(row.id)));
  const missing=[...basis].filter(key=>!present.has(key));
  const instructions=contextHash([task.original_request,task.goal,task.description,constraints,amendments,handoffs,goals]);
  const protectedEvidence={conflicts,links,evidence,missing_ids:missing,
    guidance:'核对原文、版本、适用前提和反证。缺失、冲突或失效时先补读，不得据此宣告验收。用户历史消息按来源和时间理解，后续更正优先，定向交接仅适用于指定岗位。'};
  return {task,constraints,amendments,handoffs,goals,hypotheses,instructions,protectedEvidence};
}
