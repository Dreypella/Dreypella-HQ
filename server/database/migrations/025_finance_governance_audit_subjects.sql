-- Extend the immutable governance audit subject catalogue for finance operations.
DROP TRIGGER IF EXISTS prevent_hq_governance_event_update;
DROP TRIGGER IF EXISTS prevent_hq_governance_event_delete;
DROP INDEX IF EXISTS idx_hq_governance_events_time;
DROP INDEX IF EXISTS idx_hq_governance_events_subject;

ALTER TABLE hq_governance_events RENAME TO hq_governance_events_legacy;

CREATE TABLE hq_governance_events (
  id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL CHECK(subject_type IN ('approval','ai_policy','ai_employee','finance_journal_entry','finance_account')),
  subject_id TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details_json)),
  occurred_at TEXT NOT NULL
);

INSERT INTO hq_governance_events(id,subject_type,subject_id,actor_id,event_type,details_json,occurred_at)
SELECT id,subject_type,subject_id,actor_id,event_type,details_json,occurred_at
FROM hq_governance_events_legacy;

DROP TABLE hq_governance_events_legacy;

CREATE INDEX idx_hq_governance_events_time ON hq_governance_events(occurred_at);
CREATE INDEX idx_hq_governance_events_subject ON hq_governance_events(subject_type,subject_id,occurred_at);

CREATE TRIGGER prevent_hq_governance_event_update BEFORE UPDATE ON hq_governance_events
BEGIN SELECT RAISE(ABORT,'HQ governance events are immutable.'); END;
CREATE TRIGGER prevent_hq_governance_event_delete BEFORE DELETE ON hq_governance_events
BEGIN SELECT RAISE(ABORT,'HQ governance events are immutable.'); END;
