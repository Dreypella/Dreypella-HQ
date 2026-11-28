-- Immutable audit trail for approvals and AI governance changes.
CREATE TABLE hq_governance_events (
  id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL CHECK(subject_type IN ('approval','ai_policy','ai_employee')),
  subject_id TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details_json)),
  occurred_at TEXT NOT NULL
);
CREATE INDEX idx_hq_governance_events_time ON hq_governance_events(occurred_at);
CREATE INDEX idx_hq_governance_events_subject ON hq_governance_events(subject_type,subject_id,occurred_at);
CREATE TRIGGER prevent_hq_governance_event_update BEFORE UPDATE ON hq_governance_events
BEGIN SELECT RAISE(ABORT,'HQ governance events are immutable.'); END;
CREATE TRIGGER prevent_hq_governance_event_delete BEFORE DELETE ON hq_governance_events
BEGIN SELECT RAISE(ABORT,'HQ governance events are immutable.'); END;
