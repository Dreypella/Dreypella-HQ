-- Enforce workspace-by-workspace data access rather than one broad group permission.
INSERT OR IGNORE INTO permissions(id,description) VALUES
  ('workspace.executive-office.read','READ access for the executive-office workspace.'),
  ('workspace.executive-office.create','CREATE access for the executive-office workspace.'),
  ('workspace.executive-office.manage','MANAGE access for the executive-office workspace.'),
  ('workspace.finance.read','READ access for the finance workspace.'),
  ('workspace.finance.create','CREATE access for the finance workspace.'),
  ('workspace.finance.manage','MANAGE access for the finance workspace.'),
  ('workspace.sales-crm.read','READ access for the sales-crm workspace.'),
  ('workspace.sales-crm.create','CREATE access for the sales-crm workspace.'),
  ('workspace.sales-crm.manage','MANAGE access for the sales-crm workspace.'),
  ('workspace.marketing.read','READ access for the marketing workspace.'),
  ('workspace.marketing.create','CREATE access for the marketing workspace.'),
  ('workspace.marketing.manage','MANAGE access for the marketing workspace.'),
  ('workspace.hr.read','READ access for the hr workspace.'),
  ('workspace.hr.create','CREATE access for the hr workspace.'),
  ('workspace.hr.manage','MANAGE access for the hr workspace.'),
  ('workspace.projects.read','READ access for the projects workspace.'),
  ('workspace.projects.create','CREATE access for the projects workspace.'),
  ('workspace.projects.manage','MANAGE access for the projects workspace.'),
  ('workspace.research.read','READ access for the research workspace.'),
  ('workspace.research.create','CREATE access for the research workspace.'),
  ('workspace.research.manage','MANAGE access for the research workspace.'),
  ('workspace.reports.read','READ access for the reports workspace.'),
  ('workspace.reports.create','CREATE access for the reports workspace.'),
  ('workspace.reports.manage','MANAGE access for the reports workspace.'),
  ('workspace.company-memory.read','READ access for the company-memory workspace.'),
  ('workspace.company-memory.create','CREATE access for the company-memory workspace.'),
  ('workspace.company-memory.manage','MANAGE access for the company-memory workspace.'),
  ('workspace.investment.read','READ access for the investment workspace.'),
  ('workspace.investment.create','CREATE access for the investment workspace.'),
  ('workspace.investment.manage','MANAGE access for the investment workspace.'),
  ('workspace.legal-compliance.read','READ access for the legal-compliance workspace.'),
  ('workspace.legal-compliance.create','CREATE access for the legal-compliance workspace.'),
  ('workspace.legal-compliance.manage','MANAGE access for the legal-compliance workspace.'),
  ('workspace.business-divisions.read','READ access for the business-divisions workspace.'),
  ('workspace.business-divisions.create','CREATE access for the business-divisions workspace.'),
  ('workspace.business-divisions.manage','MANAGE access for the business-divisions workspace.'),
  ('workspace.operations.read','READ access for the operations workspace.'),
  ('workspace.operations.create','CREATE access for the operations workspace.'),
  ('workspace.operations.manage','MANAGE access for the operations workspace.'),
  ('workspace.customer-relations.read','READ access for the customer-relations workspace.'),
  ('workspace.customer-relations.create','CREATE access for the customer-relations workspace.'),
  ('workspace.customer-relations.manage','MANAGE access for the customer-relations workspace.');

INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM permissions WHERE id GLOB 'workspace.*.*';

-- Founder Authority receives explicit read-only access to each workspace.
DROP TRIGGER IF EXISTS prevent_founder_permission_escalation;
CREATE TRIGGER prevent_founder_permission_escalation
BEFORE INSERT ON role_permissions
WHEN NEW.role_id='founder_authority'
  AND NEW.permission_id NOT IN (
    'founder.authority.read','dashboard.read','tasks.read','departments.read',
    'workforce.read','workspace.read','hq.approvals.read','hq.notifications.read',
    'hq.audit.read','ai.policies.read','security.audit.read',
    'workspace.executive-office.read',
    'workspace.finance.read',
    'workspace.sales-crm.read',
    'workspace.marketing.read',
    'workspace.hr.read',
    'workspace.projects.read',
    'workspace.research.read',
    'workspace.reports.read',
    'workspace.company-memory.read',
    'workspace.investment.read',
    'workspace.legal-compliance.read',
    'workspace.business-divisions.read',
    'workspace.operations.read',
    'workspace.customer-relations.read'
  )
BEGIN SELECT RAISE(ABORT,'Founder Authority permissions are restricted to read-only oversight.'); END;

INSERT OR IGNORE INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority',id,strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM permissions WHERE id IN (
    'workspace.executive-office.read',
    'workspace.finance.read',
    'workspace.sales-crm.read',
    'workspace.marketing.read',
    'workspace.hr.read',
    'workspace.projects.read',
    'workspace.research.read',
    'workspace.reports.read',
    'workspace.company-memory.read',
    'workspace.investment.read',
    'workspace.legal-compliance.read',
    'workspace.business-divisions.read',
    'workspace.operations.read',
    'workspace.customer-relations.read'
);
