import type {Pool} from 'pg';
import type {BudgetExit} from '../../pi/budget.ts';
export function workerCompletion(last:{stopReason?:string;content?:{type:string}[]}|undefined,budget?:BudgetExit):'complete'|'budget_limited'|'incomplete'{
 if(budget&&(!budget.settled||last?.stopReason!=='stop'||last.content?.some(c=>c.type==='toolCall')))return 'budget_limited';
 return last?.stopReason==='stop'&&!last.content?.some(c=>c.type==='toolCall')?'complete':'incomplete';
}
export async function markWorkerBudgetBlocked(pool:Pool,taskId:number,intentId:number,budget:BudgetExit){
 const reason=budget.reason==='timeout'?'worker_time_budget':'worker_turn_budget';
 const message=budget.reason==='timeout'?'Worker达到执行/收尾时间上限，尚未完整结束；已有证据已保留':'Worker达到执行/收尾轮次上限，尚未完整结束；已有证据已保留';
 const row=await pool.query(`UPDATE exploration_nodes SET state='blocked',blocked_reason=$3,last_error=$4,
  claimed_by=NULL,claimed_at=NULL,updated_at=now(),payload=jsonb_set(payload,'{worker_completion}',$5::jsonb)
  WHERE id=$1 AND task_id=$2 AND state='running'
   AND EXISTS(SELECT 1 FROM tasks t WHERE t.id=task_id AND t.status='running' AND NOT t.paused AND t.deleted_at IS NULL)
  RETURNING id`,[intentId,taskId,reason,message,JSON.stringify({outcome:'budget_limited',...budget})]);
 return {changed:!!row.rowCount,reason,message};
}
