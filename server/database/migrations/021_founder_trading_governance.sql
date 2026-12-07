-- Founder Authority controls live trading mandates; CEO retains operational trading
-- capabilities but cannot independently authorise or activate real-money trading.
DROP TRIGGER IF EXISTS prevent_founder_permission_escalation;
CREATE TRIGGER prevent_founder_permission_escalation
BEFORE INSERT ON role_permissions
WHEN NEW.role_id='founder_authority'
 AND NEW.permission_id NOT IN (
  'founder.authority.read','dashboard.read','tasks.read','departments.read',
  'workforce.read','workspace.read','hq.approvals.read','hq.notifications.read',
  'hq.audit.read','ai.policies.read','security.audit.read',
  'workspace.executive-office.read','workspace.finance.read','workspace.sales-crm.read',
  'workspace.marketing.read','workspace.hr.read','workspace.projects.read',
  'workspace.research.read','workspace.reports.read','workspace.company-memory.read',
  'workspace.investment.read','workspace.legal-compliance.read',
  'workspace.business-divisions.read','workspace.operations.read',
  'workspace.customer-relations.read','trading.read','trading.risk.manage',
  'trading.live.manage'
 )
BEGIN SELECT RAISE(ABORT,'Founder Authority permissions are restricted to governance and approved trading oversight.'); END;

INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority',id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM permissions WHERE id IN ('trading.risk.manage','trading.live.manage');

DELETE FROM role_permissions
WHERE role_id='ceo' AND permission_id IN ('trading.live.manage','trading.orders.approve');
