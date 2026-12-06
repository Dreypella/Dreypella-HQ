-- Keep Founder Authority strictly read-only by preventing additional role grants.
CREATE TRIGGER prevent_additional_founder_roles
BEFORE INSERT ON user_roles
WHEN NEW.role_id <> 'founder_authority'
  AND EXISTS (
    SELECT 1 FROM user_roles ur
    WHERE ur.user_id=NEW.user_id AND ur.role_id='founder_authority'
  )
BEGIN SELECT RAISE(ABORT,'Founder Authority cannot receive additional roles.'); END;

-- The protected oversight identity must not inherit execution permissions from a second role.
CREATE TRIGGER prevent_founder_permission_escalation
BEFORE INSERT ON role_permissions
WHEN NEW.role_id='founder_authority'
  AND NEW.permission_id NOT IN (
    'founder.authority.read','dashboard.read','tasks.read','departments.read',
    'workforce.read','workspace.read','hq.approvals.read','hq.notifications.read',
    'hq.audit.read','ai.policies.read','security.audit.read'
  )
BEGIN SELECT RAISE(ABORT,'Founder Authority permissions are restricted to read-only oversight.'); END;

CREATE TRIGGER prevent_founder_permission_update
BEFORE UPDATE ON role_permissions
WHEN OLD.role_id='founder_authority' OR NEW.role_id='founder_authority'
BEGIN SELECT RAISE(ABORT,'Founder Authority permissions are protected.'); END;

CREATE TRIGGER prevent_founder_permission_delete
BEFORE DELETE ON role_permissions
WHEN OLD.role_id='founder_authority'
BEGIN SELECT RAISE(ABORT,'Founder Authority permissions are protected.'); END;
