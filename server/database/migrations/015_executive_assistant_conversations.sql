-- Persistent CEO command-centre conversations and deterministic routing suggestions.
CREATE TABLE hq_assistant_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  title TEXT NOT NULL DEFAULT 'Executive coordination',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE hq_assistant_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES hq_assistant_conversations(id) ON DELETE RESTRICT,
  sender_type TEXT NOT NULL CHECK(sender_type IN ('human','assistant')),
  actor_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 10000),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_hq_assistant_messages_conversation ON hq_assistant_messages(conversation_id,created_at);
CREATE TRIGGER prevent_hq_assistant_message_update BEFORE UPDATE ON hq_assistant_messages
BEGIN SELECT RAISE(ABORT,'Executive assistant messages are immutable.'); END;
CREATE TRIGGER prevent_hq_assistant_message_delete BEFORE DELETE ON hq_assistant_messages
BEGIN SELECT RAISE(ABORT,'Executive assistant messages are immutable.'); END;

CREATE TABLE hq_assistant_events (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES hq_assistant_conversations(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details_json)),
  occurred_at TEXT NOT NULL
);
CREATE INDEX idx_hq_assistant_events_time ON hq_assistant_events(occurred_at);
CREATE TRIGGER prevent_hq_assistant_event_update BEFORE UPDATE ON hq_assistant_events
BEGIN SELECT RAISE(ABORT,'Executive assistant events are immutable.'); END;
CREATE TRIGGER prevent_hq_assistant_event_delete BEFORE DELETE ON hq_assistant_events
BEGIN SELECT RAISE(ABORT,'Executive assistant events are immutable.'); END;

INSERT OR IGNORE INTO permissions(id,description)
VALUES('assistant.use','Use the persistent CEO executive coordination assistant.');

INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo','assistant.use',strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE EXISTS(SELECT 1 FROM roles WHERE id='ceo');
