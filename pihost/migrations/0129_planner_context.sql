-- Successful Planner delivery checkpoints only. These are not validation receipts.
CREATE TABLE task_planner_context (
  task_id bigint PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
  manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  history_cursor bigint NOT NULL DEFAULT 0 CHECK (history_cursor >= 0),
  history_ceiling bigint NOT NULL DEFAULT 0 CHECK (history_ceiling >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
