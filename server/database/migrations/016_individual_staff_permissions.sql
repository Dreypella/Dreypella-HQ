-- Direct, auditable permissions for individual staff accounts.
CREATE TABLE user_permissions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE RESTRICT,
  granted_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  granted_at TEXT NOT NULL,
  PRIMARY KEY(user_id,permission_id)
);
CREATE INDEX idx_user_permissions_user ON user_permissions(user_id,permission_id);

CREATE TABLE user_permission_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK(event_type IN ('permission_granted','permission_revoked')),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
  occurred_at TEXT NOT NULL
);
CREATE INDEX idx_user_permission_events_user ON user_permission_events(user_id,occurred_at);
CREATE TRIGGER prevent_user_permission_event_update BEFORE UPDATE ON user_permission_events
BEGIN SELECT RAISE(ABORT,'User permission events are immutable.'); END;
CREATE TRIGGER prevent_user_permission_event_delete BEFORE DELETE ON user_permission_events
BEGIN SELECT RAISE(ABORT,'User permission events are immutable.'); END;
CREATE TRIGGER prevent_protected_user_permission_grant BEFORE INSERT ON user_permissions
WHEN EXISTS(SELECT 1 FROM user_roles WHERE user_id=NEW.user_id AND role_id IN ('ceo','founder_authority'))
BEGIN SELECT RAISE(ABORT,'Protected CEO and Founder Authority accounts cannot receive direct permission grants.'); END;
CREATE TRIGGER prevent_protected_user_permission_delete BEFORE DELETE ON user_permissions
WHEN EXISTS(SELECT 1 FROM user_roles WHERE user_id=OLD.user_id AND role_id IN ('ceo','founder_authority'))
BEGIN SELECT RAISE(ABORT,'Protected CEO and Founder Authority permissions cannot be altered.'); END;
