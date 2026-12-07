-- A hypothesis is a pending question, never an observed fact or new authority.
CREATE TABLE task_hypotheses(
 id bigserial PRIMARY KEY,
 task_id bigint NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 fact_id bigint REFERENCES exploration_nodes(id) ON DELETE SET NULL,
 producer_intent_id bigint REFERENCES exploration_nodes(id) ON DELETE SET NULL,
 assigned_intent_id bigint REFERENCES exploration_nodes(id) ON DELETE SET NULL,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 fingerprint text NOT NULL,
 statement text NOT NULL,
 context_key text NOT NULL,
 surface text NOT NULL DEFAULT '',
 validation_plan text NOT NULL,
 acceptance_criteria text NOT NULL,
 rejection_criteria text NOT NULL,
 basis_evidence_ids jsonb NOT NULL DEFAULT '[]',
 request_reference text NOT NULL DEFAULT '',
 request_quote text NOT NULL DEFAULT '',
 state text NOT NULL DEFAULT 'pending' CHECK(state IN('pending','resolved','blocked')),
 verdict text CHECK(verdict IN('confirmed','not_reproduced','blocked')),
 summary text NOT NULL DEFAULT '',
 result jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 resolved_at timestamptz,
 UNIQUE(task_id,fingerprint)
);
CREATE INDEX task_hypotheses_pending ON task_hypotheses(task_id,state,id) WHERE state<>'resolved';
CREATE INDEX task_hypotheses_owner ON task_hypotheses(task_id,assigned_intent_id) WHERE state<>'resolved';

-- Keep administrator descriptions and unrelated tool fields untouched.
UPDATE tools SET schema=jsonb_set(schema::jsonb,'{properties,hypothesis_dispositions}',
 '{"type":"array","items":{"type":"object","properties":{"hypothesis_id":{"type":"integer"},"revision":{"type":"integer"},"reason":{"type":"string"},"evidence_ids":{"type":"array","items":{"type":"integer"}}},"required":["hypothesis_id","revision","reason","evidence_ids"]}}'::jsonb)
 WHERE key='confirm_completion_review';

-- HYPOTHESIS_TOOL_METADATA: the owning tool registry upgrades are appended here.

INSERT INTO tools(key,description,schema,agents,enabled,system,kind) VALUES
('record_hypothesis','将执行中有依据的待验证假设登记并实际分配：Worker默认在当前运行意图继续，或用queued进入正常队列；Planner/Main进入队列。需真实线索或原始请求引用、验证计划及成立/未复现标准。登记和派发都不等于已执行或验收。','{"type":"object","properties":{"statement":{"type":"string"},"context_key":{"type":"string"},"surface":{"type":"string","description":"可选的绝对HTTP(S)应用或接口URL，用于核对执行回执；相对路径、文件或业务对象放在context_key/validation_plan，省略surface。"},"validation_plan":{"type":"string"},"acceptance_criteria":{"type":"string"},"rejection_criteria":{"type":"string"},"basis_evidence_ids":{"type":"array","items":{"type":"integer"}},"request_quote":{"type":"string"},"assignment":{"type":"string","enum":["current","queued"]}},"required":["statement","context_key","validation_plan","acceptance_criteria","rejection_criteria"]}'::jsonb,'["planner","mainagent","worker"]'::jsonb,true,true,'builtin'),
('list_hypotheses','列出本任务假设的真实入队、执行回执、验收及受阻状态；当前Worker可按intent_id读取所接手的验证要求。','{"type":"object","properties":{"intent_id":{"type":"integer"}}}'::jsonb,'["planner","mainagent","worker"]'::jsonb,true,true,'builtin'),
('dispatch_hypothesis','原验证意图结束且假设未验收时，显式重派给新意图或已有可执行意图；绑定新revision防止旧会话提交，不重复派发仍在运行或排队的验证。','{"type":"object","properties":{"hypothesis_id":{"type":"integer"},"revision":{"type":"integer"},"intent_id":{"type":"integer"}},"required":["hypothesis_id","revision"]}'::jsonb,'["planner","mainagent"]'::jsonb,true,true,'builtin'),
('submit_hypothesis_result','当前验证Worker提交假设结果。confirmed/not_reproduced需本次实际执行回执与独立基线/验证/负对照observed事实；blocked需实际检查缺失条件的回执和新事实，保留未解决。不得用原假设、旧事实或管理工具自证。','{"type":"object","properties":{"hypothesis_id":{"type":"integer"},"revision":{"type":"integer"},"verdict":{"type":"string","enum":["confirmed","not_reproduced","blocked"]},"summary":{"type":"string"},"baseline_id":{"type":"integer"},"proof_id":{"type":"integer"},"control_id":{"type":"integer"},"execution_ids":{"type":"array","items":{"type":"integer"}},"blocker_evidence_ids":{"type":"array","items":{"type":"integer"}}},"required":["hypothesis_id","revision","verdict","summary","execution_ids"]}'::jsonb,'["worker"]'::jsonb,true,true,'builtin')
ON CONFLICT(key) DO NOTHING;
INSERT INTO tool_defaults(key,description,schema,agents) SELECT key,description,schema,agents FROM tools WHERE key IN('record_hypothesis','list_hypotheses','dispatch_hypothesis','submit_hypothesis_result') AND system ON CONFLICT(key) DO NOTHING;
UPDATE tools SET schema=jsonb_set(COALESCE(schema,'{}'::jsonb),'{properties}',COALESCE(schema->'properties','{}'::jsonb)||jsonb_build_object('validation_hypothesis','{"type":"object","properties":{"statement":{"type":"string"},"context_key":{"type":"string"},"surface":{"type":"string","description":"可选的绝对HTTP(S)应用或接口URL，用于核对执行回执；相对路径、文件或业务对象放在context_key/validation_plan，省略surface。"},"validation_plan":{"type":"string"},"acceptance_criteria":{"type":"string"},"rejection_criteria":{"type":"string"},"basis_evidence_ids":{"type":"array","items":{"type":"integer"}},"request_quote":{"type":"string"},"assignment":{"type":"string","enum":["current","queued"]}},"required":["statement","context_key","validation_plan","acceptance_criteria","rejection_criteria"]}'::jsonb)) WHERE key='add_intent' AND system;
UPDATE tools SET schema=jsonb_set(COALESCE(schema,'{}'::jsonb),'{properties}',COALESCE(schema->'properties','{}'::jsonb)||jsonb_build_object('validation_hypothesis','{"type":"object","properties":{"statement":{"type":"string"},"context_key":{"type":"string"},"surface":{"type":"string","description":"可选的绝对HTTP(S)应用或接口URL，用于核对执行回执；相对路径、文件或业务对象放在context_key/validation_plan，省略surface。"},"validation_plan":{"type":"string"},"acceptance_criteria":{"type":"string"},"rejection_criteria":{"type":"string"},"basis_evidence_ids":{"type":"array","items":{"type":"integer"}},"request_quote":{"type":"string"},"assignment":{"type":"string","enum":["current","queued"]}},"required":["statement","context_key","validation_plan","acceptance_criteria","rejection_criteria"]}'::jsonb)) WHERE key='record_fact' AND system;
