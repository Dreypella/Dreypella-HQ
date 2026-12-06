-- Human review of AI employee operating policies. Approval does not activate the AI identity.
CREATE TABLE ai_policy_reviews (
  id TEXT PRIMARY KEY,
  policy_id TEXT NOT NULL REFERENCES ai_agent_policies(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK(decision IN ('active','suspended')),
  reviewed_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
  decided_at TEXT NOT NULL
);
CREATE INDEX idx_ai_policy_reviews_policy ON ai_policy_reviews(policy_id,decided_at);
CREATE TRIGGER prevent_ai_policy_review_update BEFORE UPDATE ON ai_policy_reviews
BEGIN SELECT RAISE(ABORT,'AI policy reviews are immutable.'); END;
CREATE TRIGGER prevent_ai_policy_review_delete BEFORE DELETE ON ai_policy_reviews
BEGIN SELECT RAISE(ABORT,'AI policy reviews are immutable.'); END;

INSERT OR IGNORE INTO permissions(id,description)
VALUES('ai.policies.approve','Review and approve or suspend AI employee operating policies.');

INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo','ai.policies.approve',strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE EXISTS(SELECT 1 FROM roles WHERE id='ceo');
