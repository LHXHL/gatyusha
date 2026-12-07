-- Report writing and independent verification are separate lifecycles. A draft
-- is durable even while its associated finding has not passed verification.
ALTER TABLE finding_report_jobs DROP CONSTRAINT finding_report_jobs_state_check;
ALTER TABLE finding_report_jobs ADD CONSTRAINT finding_report_jobs_state_check
 CHECK(state IN('pending','running','completed','needs_evidence','awaiting_verification','failed','cancelled','superseded'));
CREATE INDEX exploration_report_gap_owner ON exploration_nodes
 ((payload#>>'{report_gap,finding_id}'),(payload#>>'{report_gap,evidence_version}'),(payload#>>'{follow_up,state}'))
 WHERE kind='fact' AND assessment_state='active';

CREATE FUNCTION finding_report_has_pending_gaps(fid bigint,version bigint) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM exploration_nodes n JOIN findings f ON f.id=fid AND n.task_id=f.task_id WHERE n.kind='fact' AND n.assessment_state='active'
  AND n.payload#>>'{report_gap,finding_id}'=fid::text
  AND n.payload#>>'{report_gap,evidence_version}'=version::text
  AND n.payload#>>'{follow_up,state}' IN('pending','dispatched'));
$$;
CREATE FUNCTION finding_report_verification_passed(fid bigint,version bigint) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM finding_verifications v
  WHERE v.finding_id=fid AND v.evidence_version=version AND v.state='verified');
$$;
CREATE FUNCTION guard_finding_report_publication() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE verified boolean; gaps boolean;
BEGIN
 IF NEW.report_status='completed' THEN
  verified:=NEW.verification_status='verified' AND NEW.report_evidence_version=NEW.evidence_version
   AND finding_report_verification_passed(NEW.id,NEW.evidence_version);
  gaps:=finding_report_has_pending_gaps(NEW.id,NEW.evidence_version);
  NEW.report_quality:=COALESCE(NEW.report_quality,'{}'::jsonb)||jsonb_build_object('publication_gate',
   jsonb_build_object('passed',verified AND NOT gaps,'evidence_version',NEW.evidence_version,
    'independently_verified',verified,'unresolved_core_gaps',gaps));
  IF NOT verified OR gaps THEN NEW.report_status:=CASE WHEN gaps THEN 'needs_evidence' ELSE 'awaiting_verification' END; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER finding_report_publication_guard BEFORE INSERT OR UPDATE OF report_status,verification_status,evidence_version,report_evidence_version
 ON findings FOR EACH ROW EXECUTE FUNCTION guard_finding_report_publication();

-- Evidence revisions invalidate report-gap work tied to the previous version.
-- Retain the historical questions and drafts; neither this migration nor these
-- triggers restarts a paused or finished testing task.
CREATE OR REPLACE FUNCTION queue_finding_report() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('gatyusha.finding_report_restore',true)='on' THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' OR NEW.evidence_version<>OLD.evidence_version THEN
  IF TG_OP='UPDATE' THEN
   UPDATE exploration_nodes SET assessment_state='superseded',
    payload=jsonb_set(payload,'{follow_up}',COALESCE(payload->'follow_up','{}'::jsonb)||jsonb_build_object('state','superseded')),
    content_version=content_version+1,updated_at=now()
    WHERE kind='fact' AND assessment_state='active' AND payload#>>'{report_gap,finding_id}'=NEW.id::text
     AND payload#>>'{report_gap,evidence_version}' IS DISTINCT FROM NEW.evidence_version::text;
  END IF;
  INSERT INTO finding_report_jobs(finding_id,evidence_version) VALUES(NEW.id,NEW.evidence_version) ON CONFLICT DO NOTHING;
  UPDATE finding_report_jobs SET state='superseded',updated_at=now(),finished_at=now()
   WHERE finding_id=NEW.id AND evidence_version<>NEW.evidence_version AND state IN('pending','running','awaiting_verification','needs_evidence');
  UPDATE findings SET report_status='pending',verification_status=CASE WHEN TG_OP='UPDATE' THEN 'not_reviewed' ELSE verification_status END WHERE id=NEW.id;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION wake_verified_finding_report() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ready bigint;
BEGIN
 IF NEW.verification_status<>'verified' AND OLD.verification_status IS DISTINCT FROM NEW.verification_status THEN
  UPDATE finding_report_jobs SET state='awaiting_verification',updated_at=now()
   WHERE finding_id=NEW.id AND evidence_version=NEW.evidence_version AND state='completed';
 END IF;
 IF NEW.verification_status='verified' AND OLD.verification_status IS DISTINCT FROM NEW.verification_status
  AND finding_report_verification_passed(NEW.id,NEW.evidence_version)
  AND NOT finding_report_has_pending_gaps(NEW.id,NEW.evidence_version) THEN
  UPDATE finding_report_jobs SET state='pending',attempts=0,next_attempt_at=now(),lease_token=NULL,lease_until=NULL,
   error='',progress='独立复核已通过，等待读取新证据重新整理报告',updated_at=now(),finished_at=NULL
   WHERE finding_id=NEW.id AND evidence_version=NEW.evidence_version AND state='awaiting_verification'
    AND btrim(draft)<>'' RETURNING id INTO ready;
  IF ready IS NOT NULL THEN UPDATE findings SET report_status='pending' WHERE id=NEW.id; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER finding_report_verification_wake AFTER UPDATE OF verification_status ON findings
 FOR EACH ROW EXECUTE FUNCTION wake_verified_finding_report();

-- Keep all historical report bodies and versions. The badge must not imply an
-- independently verified report merely because an earlier writer finished.
UPDATE findings SET report_status='completed' WHERE report_status='completed';
UPDATE finding_report_jobs j SET state=f.report_status,updated_at=now()
 FROM findings f WHERE f.id=j.finding_id AND j.evidence_version=f.evidence_version
  AND j.state='completed' AND f.report_status IN('awaiting_verification','needs_evidence');

-- Extend the installed tool contract without replacing administrator prose.
UPDATE tools SET schema=jsonb_set(schema::jsonb,'{properties,validation_dispositions}',
 '{"type":"array","items":{"type":"object","properties":{"finding_id":{"type":"integer"},"evidence_version":{"type":"integer"},"reason":{"type":"string"},"evidence_ids":{"type":"array","items":{"type":"integer"}}},"required":["finding_id","evidence_version","reason","evidence_ids"]}}'::jsonb)
 WHERE key='confirm_completion_review';
UPDATE tools SET schema=schema||jsonb_build_object('properties',COALESCE(schema->'properties','{}'::jsonb)||
 '{"amendment_after_id":{"type":"integer"},"amendment_id":{"type":"integer"},"offset":{"type":"integer"},"length":{"type":"integer"}}'::jsonb)
 WHERE key='get_report_job_context';
