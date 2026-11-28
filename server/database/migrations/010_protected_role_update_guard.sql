-- Protected CEO and Founder Authority role bindings cannot be rewritten.
CREATE TRIGGER prevent_protected_role_update
BEFORE UPDATE OF user_id, role_id ON user_roles
WHEN OLD.role_id IN ('ceo','founder_authority')
  OR NEW.role_id IN ('ceo','founder_authority')
BEGIN SELECT RAISE(ABORT,'Protected CEO and Founder Authority role assignments cannot be changed.'); END;
