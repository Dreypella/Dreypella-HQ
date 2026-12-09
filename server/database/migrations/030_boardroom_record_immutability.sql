-- Preserve closed meeting records and all child governance records against deletion.
CREATE TRIGGER IF NOT EXISTS prevent_cancelled_boardroom_meeting_update
BEFORE UPDATE ON boardroom_meetings WHEN OLD.status='cancelled'
BEGIN SELECT RAISE(ABORT,'Cancelled boardroom meetings are immutable.'); END;

CREATE TRIGGER IF NOT EXISTS prevent_closed_boardroom_attendee_update
BEFORE UPDATE ON boardroom_attendees
WHEN EXISTS(SELECT 1 FROM boardroom_meetings m WHERE m.id=OLD.meeting_id AND m.status IN ('completed','cancelled'))
BEGIN SELECT RAISE(ABORT,'Attendance is immutable after a meeting is closed.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_boardroom_attendee_delete
BEFORE DELETE ON boardroom_attendees
BEGIN SELECT RAISE(ABORT,'Boardroom attendee records cannot be deleted.'); END;

CREATE TRIGGER IF NOT EXISTS prevent_closed_boardroom_agenda_update
BEFORE UPDATE ON boardroom_agenda_items
WHEN EXISTS(SELECT 1 FROM boardroom_meetings m WHERE m.id=OLD.meeting_id AND m.status IN ('completed','cancelled'))
BEGIN SELECT RAISE(ABORT,'Meeting agenda is immutable after a meeting is closed.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_boardroom_agenda_delete
BEFORE DELETE ON boardroom_agenda_items
BEGIN SELECT RAISE(ABORT,'Boardroom agenda records cannot be deleted.'); END;

CREATE TRIGGER IF NOT EXISTS prevent_closed_boardroom_resolution_update
BEFORE UPDATE ON boardroom_resolutions
WHEN EXISTS(SELECT 1 FROM boardroom_meetings m WHERE m.id=OLD.meeting_id AND m.status IN ('completed','cancelled'))
BEGIN SELECT RAISE(ABORT,'Boardroom resolutions are immutable after a meeting is closed.'); END;
CREATE TRIGGER IF NOT EXISTS prevent_boardroom_resolution_delete
BEFORE DELETE ON boardroom_resolutions
BEGIN SELECT RAISE(ABORT,'Boardroom resolution records cannot be deleted.'); END;
