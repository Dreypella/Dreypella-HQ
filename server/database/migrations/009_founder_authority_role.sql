-- Separate, protected Founder Authority identity and read-only oversight.
INSERT OR IGNORE INTO roles(id,name,description,is_system_role,created_at)
VALUES('founder_authority','Founder Authority','Protected independent founder oversight; separate from the Group CEO.',1,'2026-01-01T00:00:00.000Z');

INSERT OR IGNORE INTO permissions(id,description) VALUES
('founder.authority.read','Read protected Founder Authority oversight information.');

INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
VALUES
('founder_authority','founder.authority.read',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('founder_authority','dashboard.read',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('founder_authority','tasks.read',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('founder_authority','departments.read',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('founder_authority','workforce.read',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('founder_authority','workspace.read',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('founder_authority','hq.approvals.read',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('founder_authority','hq.notifications.read',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('founder_authority','hq.audit.read',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('founder_authority','ai.policies.read',strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('founder_authority','security.audit.read',strftime('%Y-%m-%dT%H:%M:%fZ','now'));

-- CEO and Founder Authority must always be different user identities.
CREATE TRIGGER prevent_ceo_founder_role_collision
BEFORE INSERT ON user_roles
WHEN (NEW.role_id='ceo' AND EXISTS(SELECT 1 FROM user_roles WHERE user_id=NEW.user_id AND role_id='founder_authority'))
  OR (NEW.role_id='founder_authority' AND EXISTS(SELECT 1 FROM user_roles WHERE user_id=NEW.user_id AND role_id='ceo'))
BEGIN SELECT RAISE(ABORT,'CEO and Founder Authority must be separate protected accounts.'); END;

CREATE TRIGGER prevent_protected_role_removal
BEFORE DELETE ON user_roles
WHEN OLD.role_id IN ('ceo','founder_authority')
BEGIN SELECT RAISE(ABORT,'Protected CEO and Founder Authority role assignments cannot be removed.'); END;
