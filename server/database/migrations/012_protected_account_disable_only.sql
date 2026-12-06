-- Preserve authentication lockout protections while preventing administrative disablement.
DROP TRIGGER IF EXISTS prevent_protected_account_disable;
CREATE TRIGGER prevent_protected_account_disable
BEFORE UPDATE OF status ON users
WHEN NEW.status = 'disabled'
  AND EXISTS (
    SELECT 1 FROM user_roles ur
    WHERE ur.user_id=OLD.id AND ur.role_id IN ('ceo','founder_authority')
  )
BEGIN SELECT RAISE(ABORT,'Protected CEO and Founder Authority accounts cannot be disabled.'); END;
