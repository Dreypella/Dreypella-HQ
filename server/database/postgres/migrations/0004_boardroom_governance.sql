-- PostgreSQL migration 0004: human-governed Boardroom, quorum and immutable voting records.
-- Mirrors SQLite migrations 029-030.

CREATE TABLE IF NOT EXISTS boardroom_meetings (
  id TEXT PRIMARY KEY,
  room_type TEXT NOT NULL CHECK(room_type IN ('ai_executive','formal_board')),
  title TEXT NOT NULL CHECK(char_length(title) BETWEEN 1 AND 180),
  agenda_summary TEXT NOT NULL DEFAULT '' CHECK(char_length(agenda_summary)<=5000),
  meeting_at TIMESTAMPTZ NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  quorum_required INTEGER NOT NULL DEFAULT 0 CHECK(quorum_required BETWEEN 0 AND 100),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','in_session','completed','cancelled')),
  minutes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  CHECK((room_type='formal_board' AND quorum_required>=1) OR (room_type='ai_executive' AND quorum_required=0))
);
CREATE TABLE IF NOT EXISTS boardroom_attendees (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES boardroom_meetings(id) ON DELETE RESTRICT,
  participant_ref TEXT NOT NULL,
  attendee_type TEXT NOT NULL CHECK(attendee_type IN ('human','ai_employee','guest')),
  user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  display_name TEXT NOT NULL CHECK(char_length(display_name) BETWEEN 1 AND 160),
  role_title TEXT NOT NULL DEFAULT '' CHECK(char_length(role_title)<=160),
  is_voting_member BOOLEAN NOT NULL DEFAULT FALSE,
  attendance_status TEXT NOT NULL DEFAULT 'invited' CHECK(attendance_status IN ('invited','accepted','declined','present','absent')),
  checked_in_at TIMESTAMPTZ,
  UNIQUE(meeting_id,participant_ref),
  CHECK(attendee_type='human' OR is_voting_member=FALSE),
  CHECK(is_voting_member=FALSE OR (attendee_type='human' AND user_id IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS boardroom_agenda_items (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES boardroom_meetings(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 100),
  title TEXT NOT NULL CHECK(char_length(title) BETWEEN 1 AND 180),
  description TEXT NOT NULL DEFAULT '' CHECK(char_length(description)<=3000),
  lead_name TEXT NOT NULL DEFAULT '' CHECK(char_length(lead_name)<=160),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','discussed','deferred')),
  UNIQUE(meeting_id,position)
);
CREATE TABLE IF NOT EXISTS boardroom_resolutions (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES boardroom_meetings(id) ON DELETE RESTRICT,
  agenda_item_id TEXT REFERENCES boardroom_agenda_items(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK(char_length(title) BETWEEN 1 AND 180),
  motion TEXT NOT NULL CHECK(char_length(motion) BETWEEN 1 AND 5000),
  status TEXT NOT NULL DEFAULT 'proposed' CHECK(status IN ('proposed','approved','rejected','deferred')),
  outcome_note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS boardroom_votes (
  id TEXT PRIMARY KEY,
  resolution_id TEXT NOT NULL REFERENCES boardroom_resolutions(id) ON DELETE RESTRICT,
  voter_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  vote_choice TEXT NOT NULL CHECK(vote_choice IN ('for','against','abstain')),
  cast_at TIMESTAMPTZ NOT NULL,
  UNIQUE(resolution_id,voter_user_id)
);
CREATE TABLE IF NOT EXISTS boardroom_events (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES boardroom_meetings(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_boardroom_meetings_date ON boardroom_meetings(meeting_at DESC);
CREATE INDEX IF NOT EXISTS idx_boardroom_meetings_status ON boardroom_meetings(status,meeting_at);
CREATE INDEX IF NOT EXISTS idx_boardroom_attendees_meeting ON boardroom_attendees(meeting_id,attendance_status);
CREATE INDEX IF NOT EXISTS idx_boardroom_agenda_meeting ON boardroom_agenda_items(meeting_id,position);
CREATE INDEX IF NOT EXISTS idx_boardroom_resolutions_meeting ON boardroom_resolutions(meeting_id,created_at);
CREATE INDEX IF NOT EXISTS idx_boardroom_votes_resolution ON boardroom_votes(resolution_id,vote_choice);
CREATE INDEX IF NOT EXISTS idx_boardroom_events_meeting ON boardroom_events(meeting_id,occurred_at);

CREATE OR REPLACE FUNCTION dreypella_reject_boardroom_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Boardroom governance records are immutable.' USING ERRCODE='55000'; END;
$$;
DROP TRIGGER IF EXISTS prevent_boardroom_event_update ON boardroom_events;
CREATE TRIGGER prevent_boardroom_event_update BEFORE UPDATE ON boardroom_events FOR EACH ROW EXECUTE FUNCTION dreypella_reject_boardroom_mutation();
DROP TRIGGER IF EXISTS prevent_boardroom_event_delete ON boardroom_events;
CREATE TRIGGER prevent_boardroom_event_delete BEFORE DELETE ON boardroom_events FOR EACH ROW EXECUTE FUNCTION dreypella_reject_boardroom_mutation();
DROP TRIGGER IF EXISTS prevent_boardroom_vote_update ON boardroom_votes;
CREATE TRIGGER prevent_boardroom_vote_update BEFORE UPDATE ON boardroom_votes FOR EACH ROW EXECUTE FUNCTION dreypella_reject_boardroom_mutation();
DROP TRIGGER IF EXISTS prevent_boardroom_vote_delete ON boardroom_votes;
CREATE TRIGGER prevent_boardroom_vote_delete BEFORE DELETE ON boardroom_votes FOR EACH ROW EXECUTE FUNCTION dreypella_reject_boardroom_mutation();

CREATE OR REPLACE FUNCTION dreypella_reject_closed_boardroom_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE meeting_status TEXT;
BEGIN
  IF TG_TABLE_NAME='boardroom_meetings' THEN
    IF OLD.status IN ('completed','cancelled') THEN RAISE EXCEPTION 'Closed boardroom meetings are immutable.' USING ERRCODE='55000'; END IF;
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Boardroom meetings cannot be deleted.' USING ERRCODE='55000'; END IF;
    RETURN NEW;
  END IF;
  SELECT status INTO meeting_status FROM boardroom_meetings WHERE id=OLD.meeting_id;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Boardroom child records cannot be deleted.' USING ERRCODE='55000'; END IF;
  IF meeting_status IN ('completed','cancelled') THEN RAISE EXCEPTION 'Boardroom child records are immutable after meeting close.' USING ERRCODE='55000'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS prevent_closed_boardroom_meeting_update ON boardroom_meetings;
CREATE TRIGGER prevent_closed_boardroom_meeting_update BEFORE UPDATE ON boardroom_meetings FOR EACH ROW EXECUTE FUNCTION dreypella_reject_closed_boardroom_mutation();
DROP TRIGGER IF EXISTS prevent_boardroom_meeting_delete ON boardroom_meetings;
CREATE TRIGGER prevent_boardroom_meeting_delete BEFORE DELETE ON boardroom_meetings FOR EACH ROW EXECUTE FUNCTION dreypella_reject_closed_boardroom_mutation();

DROP TRIGGER IF EXISTS prevent_closed_boardroom_attendee_update ON boardroom_attendees;
CREATE TRIGGER prevent_closed_boardroom_attendee_update BEFORE UPDATE ON boardroom_attendees FOR EACH ROW EXECUTE FUNCTION dreypella_reject_closed_boardroom_mutation();
DROP TRIGGER IF EXISTS prevent_boardroom_attendee_delete ON boardroom_attendees;
CREATE TRIGGER prevent_boardroom_attendee_delete BEFORE DELETE ON boardroom_attendees FOR EACH ROW EXECUTE FUNCTION dreypella_reject_closed_boardroom_mutation();

DROP TRIGGER IF EXISTS prevent_closed_boardroom_agenda_update ON boardroom_agenda_items;
CREATE TRIGGER prevent_closed_boardroom_agenda_update BEFORE UPDATE ON boardroom_agenda_items FOR EACH ROW EXECUTE FUNCTION dreypella_reject_closed_boardroom_mutation();
DROP TRIGGER IF EXISTS prevent_boardroom_agenda_delete ON boardroom_agenda_items;
CREATE TRIGGER prevent_boardroom_agenda_delete BEFORE DELETE ON boardroom_agenda_items FOR EACH ROW EXECUTE FUNCTION dreypella_reject_closed_boardroom_mutation();

DROP TRIGGER IF EXISTS prevent_closed_boardroom_resolution_update ON boardroom_resolutions;
CREATE TRIGGER prevent_closed_boardroom_resolution_update BEFORE UPDATE ON boardroom_resolutions FOR EACH ROW EXECUTE FUNCTION dreypella_reject_closed_boardroom_mutation();
DROP TRIGGER IF EXISTS prevent_boardroom_resolution_delete ON boardroom_resolutions;
CREATE TRIGGER prevent_boardroom_resolution_delete BEFORE DELETE ON boardroom_resolutions FOR EACH ROW EXECUTE FUNCTION dreypella_reject_closed_boardroom_mutation();
