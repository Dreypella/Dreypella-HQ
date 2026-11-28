-- Approval requests are append-only records with a single terminal decision.
CREATE TRIGGER prevent_hq_approval_delete
BEFORE DELETE ON hq_approval_requests
BEGIN SELECT RAISE(ABORT,'HQ approval requests cannot be deleted.'); END;

CREATE TRIGGER validate_hq_approval_update
BEFORE UPDATE ON hq_approval_requests
WHEN OLD.status <> 'pending'
  OR NEW.id <> OLD.id
  OR NEW.module_key <> OLD.module_key
  OR COALESCE(NEW.work_item_id,'') <> COALESCE(OLD.work_item_id,'')
  OR NEW.action_description <> OLD.action_description
  OR NEW.risk_level <> OLD.risk_level
  OR NEW.requested_by <> OLD.requested_by
  OR NEW.created_at <> OLD.created_at
  OR NEW.status NOT IN ('approved','rejected')
  OR NEW.reviewed_by IS NULL
  OR NEW.reviewed_at IS NULL
  OR length(trim(NEW.decision_reason)) = 0
BEGIN SELECT RAISE(ABORT,'HQ approval decisions are immutable and must be final.'); END;
