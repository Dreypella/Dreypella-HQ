-- Human-governed boardroom meetings, quorum, agenda, resolutions and immutable votes.
CREATE TABLE IF NOT EXISTS boardroom_meetings (
  id TEXT PRIMARY KEY,
  room_type TEXT NOT NULL CHECK(room_type IN ('ai_executive','formal_board')),
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 180),
  agenda_summary TEXT NOT NULL DEFAULT '' CHECK(length(agenda_summary)<=5000),
  meeting_at TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  quorum_required INTEGER NOT NULL DEFAULT 0 CHECK(quorum_required BETWEEN 0 AND 100),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','in_session','completed','cancelled')),
  minutes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  CHECK((room_type='formal_board' AND quorum_required>=1) OR (room_type='ai_executive' AND quorum_required=0))
);

CREATE TABLE IF NOT EXISTS boardroom_attendees (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES boardroom_meetings(id) ON DELETE RESTRICT,
  participant_ref TEXT NOT NULL,
  attendee_type TEXT NOT NULL CHECK(attendee_type IN ('human','ai_employee','guest')),
  user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 160),
  role_title TEXT NOT NULL DEFAULT '' CHECK(length(role_title)<=160),
  is_voting_member INTEGER NOT NULL DEFAULT 0 CHECK(is_voting_member IN (0,1)),
  attendance_status TEXT NOT NULL DEFAULT 'invited' CHECK(attendance_status IN ('invited','accepted','declined','present','absent')),
  checked_in_at TEXT,
  UNIQUE(meeting_id,participant_ref),
  CHECK(attendee_type='human' OR is_voting_member=0),
  CHECK(is_voting_member=0 OR (attendee_type='human' AND user_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS boardroom_agenda_items (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES boardroom_meetings(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 100),
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 180),
  description TEXT NOT NULL DEFAULT '' CHECK(length(description)<=3000),
  lead_name TEXT NOT NULL DEFAULT '' CHECK(length(lead_name)<=160),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','discussed','deferred')),
  UNIQUE(meeting_id,position)
);

CREATE TABLE IF NOT EXISTS boardroom_resolutions (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES boardroom_meetings(id) ON DELETE RESTRICT,
  agenda_item_id TEXT REFERENCES boardroom_agenda_items(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 180),
  motion TEXT NOT NULL CHECK(length(motion) BETWEEN 1 AND 5000),
  status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','approved','rejected','deferred')),
  outcome_note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE IF NOT EXISTS boardroom_votes (
  id TEXT PRIMARY KEY,
  resolution_id TEXT NOT NULL REFERENCES boardroom_resolutions(id) ON DELETE RESTRICT,
  voter_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  vote_choice TEXT NOT NULL CHECK(vote_choice IN ('for','against','abstain')),
  cast_at TEXT NOT NULL,
  UNIQUE(resolution_id,voter_user_id)
);

CREATE TABLE IF NOT EXISTS boardroom_events (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES boardroom_meetings(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details_json)),
  occurred_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_boardroom_meetings_date ON boardroom_meetings(meeting_at DESC);
CREATE INDEX IF NOT EXISTS idx_boardroom_meetings_status ON boardroom_meetings(status,meeting_at);
CREATE INDEX IF NOT EXISTS idx_boardroom_attendees_meeting ON boardroom_attendees(meeting_id,attendance_status);
CREATE INDEX IF NOT EXISTS idx_boardroom_agenda_meeting ON boardroom_agenda_items(meeting_id,position);
CREATE INDEX IF NOT EXISTS idx_boardroom_resolutions_meeting ON boardroom_resolutions(meeting_id,created_at);
CREATE INDEX IF NOT EXISTS idx_boardroom_votes_resolution ON boardroom_votes(resolution_id,vote_choice);
CREATE INDEX IF NOT EXISTS idx_boardroom_events_meeting ON boardroom_events(meeting_id,occurred_at);

CREATE TRIGGER IF NOT EXISTS prevent_boardroom_event_update BEFORE UPDATE ON boardroom_events
BEGIN SELECT RAISE(ABORT,'Boardroom events are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_boardroom_event_delete BEFORE DELETE ON boardroom_events
BEGIN SELECT RAISE(ABORT,'Boardroom events cannot be deleted.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_boardroom_vote_update BEFORE UPDATE ON boardroom_votes
BEGIN SELECT RAISE(ABORT,'Boardroom votes are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_boardroom_vote_delete BEFORE DELETE ON boardroom_votes
BEGIN SELECT RAISE(ABORT,'Boardroom votes cannot be deleted.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_completed_boardroom_meeting_update
BEFORE UPDATE ON boardroom_meetings WHEN OLD.status='completed'
BEGIN SELECT RAISE(ABORT,'Completed boardroom meetings are immutable.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_boardroom_meeting_delete BEFORE DELETE ON boardroom_meetings
BEGIN SELECT RAISE(ABORT,'Boardroom meetings cannot be deleted.'); END;
