-- Install the write path atomically. Historical JSON is indexed in small
-- background transactions after startup, never during this schema migration.
CREATE TABLE activity_queue (
  event_seq bigint PRIMARY KEY REFERENCES business_events(seq) ON DELETE CASCADE,
  run_id text NOT NULL, ordinal integer, created_at timestamptz NOT NULL,
  conversation_id text, task_id text, final_event boolean NOT NULL
);
CREATE INDEX activity_queue_order ON activity_queue(run_id,ordinal,event_seq);
CREATE INDEX activity_queue_chat ON activity_queue(conversation_id,event_seq DESC) WHERE conversation_id IS NOT NULL;
CREATE INDEX activity_queue_task ON activity_queue(task_id,event_seq DESC) WHERE task_id IS NOT NULL;
CREATE INDEX activity_queue_age ON activity_queue(created_at);
CREATE TABLE activity_runs (
  run_id text PRIMARY KEY, latest bigint NOT NULL, turn timestamptz NOT NULL DEFAULT clock_timestamp(),
  retry_at timestamptz NOT NULL DEFAULT '-infinity', failures integer NOT NULL DEFAULT 0, problem text
);
CREATE INDEX activity_runs_live ON activity_runs(latest DESC);
CREATE INDEX activity_runs_history ON activity_runs(turn,run_id);
CREATE TABLE activity_repair (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), cursor_seq bigint NOT NULL DEFAULT 0,
  ceiling bigint NOT NULL DEFAULT 0, finished_at timestamptz
);
INSERT INTO activity_repair(ceiling) SELECT coalesce(max(seq),0) FROM business_events;

CREATE FUNCTION enqueue_activity(s bigint,t timestamptz,p jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a jsonb:=p->'_activity'; r text:=a->>'runId'; n text:=a->>'ordinal'; o integer;
BEGIN
  IF r IS NULL OR length(r) NOT BETWEEN 1 AND 256 THEN r:='invalid:'||s; n:=NULL; END IF;
  IF jsonb_typeof(a->'ordinal')='number' AND n ~ '^[0-9]{1,10}$' THEN
    IF n::bigint<2147483647 THEN o:=n::integer; END IF;
  END IF;
  INSERT INTO activity_queue VALUES(s,r,o,t,left(a->>'conversationId',32),left(a->>'taskId',32),coalesce(p->>'type'='agent_end',false))
    ON CONFLICT DO NOTHING;
  IF FOUND THEN
    INSERT INTO activity_runs(run_id,latest) VALUES(r,s)
    ON CONFLICT(run_id) DO UPDATE SET latest=greatest(activity_runs.latest,excluded.latest),
      retry_at=CASE WHEN activity_runs.problem='gap' THEN '-infinity'::timestamptz ELSE activity_runs.retry_at END;
  END IF;
END $$;
CREATE FUNCTION capture_activity_queue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Keep the payload predicate inside the function so offline ALTER COLUMN
  -- rewrites of the event ledger remain possible.
  IF NOT NEW.activity_projected AND NEW.payload ? '_activity' THEN
    PERFORM enqueue_activity(NEW.seq,NEW.ts,NEW.payload);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER capture_activity_queue AFTER INSERT ON business_events
  FOR EACH ROW EXECUTE FUNCTION capture_activity_queue();

-- All writers, including direct user messages and approval notices, share
-- the same sequence allocator. Explicit higher sequence numbers stay valid.
-- SSE cursors use id. Allocate it after the lock so a later committed
-- insert cannot advance the cursor past an uncommitted smaller id.
ALTER TABLE conversation_activities ALTER COLUMN id DROP DEFAULT;
CREATE FUNCTION allocate_conversation_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE next_seq integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('activity:chat:'||NEW.conversation_id,0));
  IF NEW.id IS NULL THEN NEW.id:=nextval(pg_get_serial_sequence('conversation_activities','id')); END IF;
  SELECT coalesce(max(seq),0)+1 INTO next_seq FROM conversation_activities WHERE conversation_id=NEW.conversation_id;
  NEW.seq:=greatest(NEW.seq,next_seq);
  RETURN NEW;
END $$;
CREATE TRIGGER allocate_conversation_activity BEFORE INSERT ON conversation_activities
  FOR EACH ROW EXECUTE FUNCTION allocate_conversation_activity();

-- The team stream also tails committed IDs. Serialize allocation with direct
-- task messages, scoped to the exploration rather than the whole table.
ALTER TABLE activity ALTER COLUMN id DROP DEFAULT;
CREATE FUNCTION allocate_team_activity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('activity:exploration:'||NEW.exploration_id,0));
  IF NEW.id IS NULL THEN NEW.id:=nextval(pg_get_serial_sequence('activity','id')); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER allocate_team_activity BEFORE INSERT ON activity
  FOR EACH ROW EXECUTE FUNCTION allocate_team_activity();
