-- PostgreSQL migration 0017: secure Dreypella Connect messaging, files and meetings foundations.
-- Binary content belongs in private object storage; this schema stores metadata and access grants only.

CREATE TABLE IF NOT EXISTS connect_conversations (
  id TEXT PRIMARY KEY,
  conversation_type TEXT NOT NULL CHECK(conversation_type IN ('direct','group','department_channel','project_channel')),
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  department_id TEXT REFERENCES departments(id) ON DELETE RESTRICT,
  task_id TEXT REFERENCES tasks(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK((conversation_type<>'department_channel') OR department_id IS NOT NULL),
  CHECK((conversation_type<>'project_channel') OR task_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_connect_conversations_type_updated ON connect_conversations(conversation_type,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_connect_conversations_department ON connect_conversations(department_id,updated_at DESC);

CREATE TABLE IF NOT EXISTS connect_conversation_members (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES connect_conversations(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  member_role TEXT NOT NULL DEFAULT 'member' CHECK(member_role IN ('owner','moderator','member')),
  joined_at TIMESTAMPTZ NOT NULL,
  left_at TIMESTAMPTZ,
  muted_until TIMESTAMPTZ,
  invited_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  UNIQUE(conversation_id,user_id,joined_at),
  CHECK(left_at IS NULL OR left_at>=joined_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_connect_active_conversation_member
 ON connect_conversation_members(conversation_id,user_id) WHERE left_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_connect_member_user ON connect_conversation_members(user_id,left_at,conversation_id);

CREATE TABLE IF NOT EXISTS connect_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES connect_conversations(id) ON DELETE RESTRICT,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  parent_message_id TEXT REFERENCES connect_messages(id) ON DELETE RESTRICT,
  message_type TEXT NOT NULL DEFAULT 'text' CHECK(message_type IN ('text','voice','system')),
  body TEXT NOT NULL DEFAULT '' CHECK(char_length(body)<=20000),
  status TEXT NOT NULL DEFAULT 'sent' CHECK(status IN ('sent','edited','deleted','redacted')),
  sent_at TIMESTAMPTZ NOT NULL,
  edited_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  CHECK((message_type<>'text') OR char_length(btrim(body))>0 OR status IN ('deleted','redacted'))
);
CREATE INDEX IF NOT EXISTS idx_connect_messages_conversation_time ON connect_messages(conversation_id,sent_at DESC,id);
CREATE INDEX IF NOT EXISTS idx_connect_messages_sender_time ON connect_messages(sender_id,sent_at DESC);

CREATE TABLE IF NOT EXISTS connect_message_events (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES connect_messages(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK(event_type IN ('created','edited','deleted','redacted','reaction_added','reaction_removed')),
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details_json)='object'),
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_connect_message_events_message ON connect_message_events(message_id,occurred_at);

CREATE TABLE IF NOT EXISTS connect_files (
  id TEXT PRIMARY KEY,
  object_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL CHECK(char_length(btrim(original_name)) BETWEEN 1 AND 255),
  content_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL CHECK(byte_size>0 AND byte_size<=104857600),
  sha256 CHAR(64) NOT NULL,
  scan_status TEXT NOT NULL DEFAULT 'pending' CHECK(scan_status IN ('pending','clean','rejected','unavailable')),
  uploaded_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  scanned_at TIMESTAMPTZ,
  CHECK(scan_status<>'clean' OR scanned_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_connect_files_uploader ON connect_files(uploaded_by,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_connect_files_scan_status ON connect_files(scan_status,created_at);

CREATE TABLE IF NOT EXISTS connect_message_files (
  message_id TEXT NOT NULL REFERENCES connect_messages(id) ON DELETE RESTRICT,
  file_id TEXT NOT NULL REFERENCES connect_files(id) ON DELETE RESTRICT,
  attached_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  attached_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(message_id,file_id)
);

CREATE TABLE IF NOT EXISTS connect_meetings (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK(char_length(btrim(title)) BETWEEN 1 AND 180),
  description TEXT NOT NULL DEFAULT '',
  organizer_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  conversation_id TEXT REFERENCES connect_conversations(id) ON DELETE RESTRICT,
  scheduled_start TIMESTAMPTZ NOT NULL,
  scheduled_end TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','live','ended','cancelled')),
  provider TEXT NOT NULL DEFAULT 'unconfigured' CHECK(provider IN ('unconfigured','self_hosted','approved_provider')),
  provider_room_reference TEXT,
  participant_limit INTEGER NOT NULL DEFAULT 100 CHECK(participant_limit BETWEEN 2 AND 100),
  recording_status TEXT NOT NULL DEFAULT 'disabled' CHECK(recording_status IN ('disabled','requested','consented','recording','complete','rejected')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK(scheduled_end>scheduled_start),
  CHECK(recording_status NOT IN ('consented','recording','complete') OR provider_room_reference IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_connect_meetings_schedule ON connect_meetings(scheduled_start,status);

CREATE TABLE IF NOT EXISTS connect_meeting_participants (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES connect_meetings(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  participant_role TEXT NOT NULL DEFAULT 'attendee' CHECK(participant_role IN ('host','cohost','attendee')),
  attendance_status TEXT NOT NULL DEFAULT 'invited' CHECK(attendance_status IN ('invited','accepted','declined','joined','left','removed')),
  joined_at TIMESTAMPTZ,
  left_at TIMESTAMPTZ,
  UNIQUE(meeting_id,user_id)
);
CREATE INDEX IF NOT EXISTS idx_connect_meeting_participants_user ON connect_meeting_participants(user_id,attendance_status);

CREATE TABLE IF NOT EXISTS connect_recording_consents (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES connect_meetings(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK(decision IN ('consented','declined','withdrawn')),
  policy_version TEXT NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL,
  UNIQUE(meeting_id,user_id,policy_version)
);

CREATE TABLE IF NOT EXISTS connect_meeting_events (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES connect_meetings(id) ON DELETE RESTRICT,
  actor_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details_json)='object'),
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_connect_meeting_events_meeting ON connect_meeting_events(meeting_id,occurred_at);

CREATE OR REPLACE FUNCTION dreypella_reject_connect_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Dreypella Connect audit events are immutable.' USING ERRCODE='55000';
END;
$$;
DROP TRIGGER IF EXISTS prevent_connect_message_event_update ON connect_message_events;
CREATE TRIGGER prevent_connect_message_event_update BEFORE UPDATE ON connect_message_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_connect_audit_mutation();
DROP TRIGGER IF EXISTS prevent_connect_message_event_delete ON connect_message_events;
CREATE TRIGGER prevent_connect_message_event_delete BEFORE DELETE ON connect_message_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_connect_audit_mutation();
DROP TRIGGER IF EXISTS prevent_connect_meeting_event_update ON connect_meeting_events;
CREATE TRIGGER prevent_connect_meeting_event_update BEFORE UPDATE ON connect_meeting_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_connect_audit_mutation();
DROP TRIGGER IF EXISTS prevent_connect_meeting_event_delete ON connect_meeting_events;
CREATE TRIGGER prevent_connect_meeting_event_delete BEFORE DELETE ON connect_meeting_events
FOR EACH ROW EXECUTE FUNCTION dreypella_reject_connect_audit_mutation();

INSERT INTO permissions(id,description) VALUES
('connect.read','Read conversations, files and meetings the user is authorised to access.'),
('connect.manage','Manage group conversations, channels and membership within authorised scope.'),
('connect.files.manage','Upload and manage company collaboration files.'),
('connect.meetings.manage','Schedule and manage collaboration meetings.')
ON CONFLICT(id) DO NOTHING;

CREATE OR REPLACE FUNCTION dreypella_guard_founder_role_permissions()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.role_id='founder_authority' AND NEW.permission_id NOT IN (
    'founder.authority.read','dashboard.read','tasks.read','departments.read','workforce.read',
    'workspace.read','hq.approvals.read','hq.notifications.read','hq.audit.read','ai.policies.read',
    'security.audit.read','trading.read','trading.risk.manage','trading.live.manage','dpn.read','connect.read',
    'workspace.executive-office.read','workspace.finance.read','workspace.sales-crm.read',
    'workspace.marketing.read','workspace.hr.read','workspace.projects.read','workspace.research.read',
    'workspace.reports.read','workspace.company-memory.read','workspace.investment.read',
    'workspace.legal-compliance.read','workspace.business-divisions.read','workspace.operations.read',
    'workspace.customer-relations.read'
  ) THEN
    RAISE EXCEPTION 'Founder Authority permissions are restricted to read-only oversight.' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END;
$$;

INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'ceo',id,now() FROM permissions
WHERE id IN ('connect.read','connect.manage','connect.files.manage','connect.meetings.manage')
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id,granted_at)
SELECT 'founder_authority','connect.read',now()
WHERE EXISTS(SELECT 1 FROM permissions WHERE id='connect.read')
ON CONFLICT DO NOTHING;
