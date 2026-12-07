-- Add optional read parameters without replacing administrator prose, bindings
-- or enablement. These are model-input optimizations, not execution budgets.
UPDATE tools SET schema=jsonb_set(COALESCE(schema,'{}'::jsonb),'{properties}',
 COALESCE(schema->'properties','{}'::jsonb)||'{"known_version":{"type":"string","description":"Planner上次读取的read_version；仅当前上下文仍有相同版本全文时省略重复正文。"},"force_full":{"type":"boolean","description":"始终重新返回完整正文。"}}'::jsonb)
 WHERE key IN('node_detail','list_facts') AND system;
UPDATE tool_defaults SET schema=jsonb_set(COALESCE(schema,'{}'::jsonb),'{properties}',
 COALESCE(schema->'properties','{}'::jsonb)||'{"known_version":{"type":"string","description":"Planner上次读取的read_version；仅当前上下文仍有相同版本全文时省略重复正文。"},"force_full":{"type":"boolean","description":"始终重新返回完整正文。"}}'::jsonb)
 WHERE key IN('node_detail','list_facts');

UPDATE tools SET schema=jsonb_set(COALESCE(schema,'{}'::jsonb),'{properties}',
 COALESCE(schema->'properties','{}'::jsonb)||'{"hypothesis_ids":{"type":"array","items":{"type":"integer"},"description":"可选：只展开指定假设的完整要求与当前有效状态；省略时保留原全量列表。"}}'::jsonb)
 WHERE key='list_hypotheses' AND system;
UPDATE tool_defaults SET schema=jsonb_set(COALESCE(schema,'{}'::jsonb),'{properties}',
 COALESCE(schema->'properties','{}'::jsonb)||'{"hypothesis_ids":{"type":"array","items":{"type":"integer"},"description":"可选：只展开指定假设的完整要求与当前有效状态；省略时保留原全量列表。"}}'::jsonb)
 WHERE key='list_hypotheses';

INSERT INTO tools(key,description,schema,agents,enabled,system,kind) VALUES
('read_nodes','Planner一次读取1至32个探索节点及可见关系；逐项返回full/unchanged/not_found/error。更多节点可继续分批读取，force_full始终重读完整正文；读取不表示验证或验收。',
 '{"type":"object","properties":{"nodes":{"type":"array","minItems":1,"maxItems":32,"items":{"type":"object","properties":{"id":{"anyOf":[{"type":"integer"},{"type":"string","pattern":"^[0-9]+$"}]},"known_version":{"type":"string"},"force_full":{"type":"boolean"}},"required":["id"]}},"force_full":{"type":"boolean"}},"required":["nodes"]}'::jsonb,
 '["planner"]'::jsonb,true,true,'builtin') ON CONFLICT(key) DO NOTHING;
INSERT INTO tool_defaults(key,description,schema,agents)
 SELECT key,description,schema,agents FROM tools WHERE key='read_nodes' AND system ON CONFLICT(key) DO NOTHING;

-- Retire only an unedited built-in instruction to reread a preloaded overview.
UPDATE tools t SET description='读取当前任务目标、提示、开放与执行中意图及血缘概览。宿主已在本轮提供概览和完整事实目录时，按需要刷新，不必进场重复读取。'
 FROM tool_defaults d WHERE t.key='graph_overview' AND d.key=t.key AND t.system AND t.description=d.description;
UPDATE tool_defaults SET description='读取当前任务目标、提示、开放与执行中意图及血缘概览。宿主已在本轮提供概览和完整事实目录时，按需要刷新，不必进场重复读取。'
 WHERE key='graph_overview';
