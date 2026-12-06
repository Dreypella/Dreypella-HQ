-- Immutable human decisions for proposed workforce positions.
CREATE TABLE workforce_position_reviews (
  id TEXT PRIMARY KEY,
  position_id TEXT NOT NULL UNIQUE
    REFERENCES workforce_positions(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK(decision IN ('approved','rejected')),
  reviewed_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
  decided_at TEXT NOT NULL
);

CREATE INDEX idx_workforce_position_reviews_decision
ON workforce_position_reviews(decision, decided_at);

CREATE TRIGGER prevent_position_review_update
BEFORE UPDATE ON workforce_position_reviews
BEGIN
  SELECT RAISE(ABORT, 'Position reviews are immutable.');
END;

CREATE TRIGGER prevent_position_review_delete
BEFORE DELETE ON workforce_position_reviews
BEGIN
  SELECT RAISE(ABORT, 'Position reviews are immutable.');
END;

INSERT OR IGNORE INTO permissions (id, description)
VALUES (
  'workforce.positions.approve',
  'Approve or reject proposed workforce positions with a recorded reason.'
);

INSERT OR IGNORE INTO role_permissions (role_id, permission_id, granted_at)
SELECT 'ceo', 'workforce.positions.approve', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE EXISTS (SELECT 1 FROM roles WHERE id = 'ceo');

-- Extend the immutable workforce event subject constraint without losing history.
DROP TRIGGER IF EXISTS prevent_workforce_event_update;
DROP TRIGGER IF EXISTS prevent_workforce_event_delete;
DROP INDEX IF EXISTS idx_workforce_events_subject;

CREATE TABLE workforce_events_new (
  id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL
    CHECK(subject_type IN ('organization_unit','post','appointment','position')),
  subject_id TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK(actor_type IN ('human','system')),
  actor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  previous_state_json TEXT
    CHECK(previous_state_json IS NULL OR json_valid(previous_state_json)),
  new_state_json TEXT NOT NULL CHECK(json_valid(new_state_json)),
  reason TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL
);

INSERT INTO workforce_events_new (
  id, subject_type, subject_id, actor_type, actor_id, event_type,
  previous_state_json, new_state_json, reason, occurred_at
)
SELECT
  id, subject_type, subject_id, actor_type, actor_id, event_type,
  previous_state_json, new_state_json, reason, occurred_at
FROM workforce_events;

DROP TABLE workforce_events;
ALTER TABLE workforce_events_new RENAME TO workforce_events;

CREATE INDEX idx_workforce_events_subject
ON workforce_events(subject_type, subject_id, occurred_at);

CREATE TRIGGER prevent_workforce_event_update
BEFORE UPDATE ON workforce_events
BEGIN
  SELECT RAISE(ABORT, 'Workforce events are immutable.');
END;

CREATE TRIGGER prevent_workforce_event_delete
BEFORE DELETE ON workforce_events
BEGIN
  SELECT RAISE(ABORT, 'Workforce events are immutable.');
END;
