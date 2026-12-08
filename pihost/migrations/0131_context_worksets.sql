-- Request views and recovery metadata; none of these rows grant completion.
CREATE TABLE IF NOT EXISTS context_documents (
  scope_key text NOT NULL,
  ref text NOT NULL,
  task_id bigint REFERENCES tasks(id) ON DELETE CASCADE,
  conversation_id bigint REFERENCES conversations(id) ON DELETE CASCADE,
  intent_id bigint REFERENCES exploration_nodes(id) ON DELETE CASCADE,
  role text NOT NULL,
  business_id text NOT NULL,
  session_id text NOT NULL,
  source_key text NOT NULL,
  source_kind text NOT NULL,
  source_policy text NOT NULL,
  authority_hash text NOT NULL,
  body_hash text NOT NULL,
  body text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(scope_key,ref)
);
CREATE INDEX IF NOT EXISTS context_documents_owner ON context_documents(task_id,scope_key,created_at,ref);
-- A bounded auxiliary index avoids unbounded lexeme amplification on huge tool
-- bodies. Exact context search still examines the complete scoped text.
CREATE INDEX IF NOT EXISTS context_documents_search ON context_documents USING gin(to_tsvector('simple',left(body,65536)));

CREATE TABLE IF NOT EXISTS context_checkpoints (
  scope_key text NOT NULL,
  revision bigserial,
  task_id bigint REFERENCES tasks(id) ON DELETE CASCADE,
  conversation_id bigint REFERENCES conversations(id) ON DELETE CASCADE,
  intent_id bigint REFERENCES exploration_nodes(id) ON DELETE CASCADE,
  role text NOT NULL,
  business_id text NOT NULL,
  session_id text NOT NULL,
  source_policy text NOT NULL,
  authority_hash text NOT NULL,
  state jsonb NOT NULL,
  host jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(scope_key,revision)
);
CREATE INDEX IF NOT EXISTS context_checkpoints_task ON context_checkpoints(task_id,scope_key,revision DESC);

CREATE TABLE IF NOT EXISTS task_context_review (
  task_id bigint NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  role text NOT NULL,
  business_id text NOT NULL,
  revision bigint NOT NULL DEFAULT 0,
  manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  history_cursor bigint NOT NULL DEFAULT 0,
  history_ceiling bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(task_id,role,business_id)
);
