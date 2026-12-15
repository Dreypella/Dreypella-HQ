import { randomUUID } from 'node:crypto'
import { getDatabase } from '../database/connection.js'

function requiredText(value,field,max=500){
  if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw new TypeError(field+' must be between 1 and '+max+' characters.')
  return value.trim()
}
function actorId(identity){
  const id=identity?.user?.id
  if(typeof id!=='string'||!id.trim())throw new TypeError('Authenticated user ID is required.')
  return id
}
function transaction(db,fn){
  db.exec('BEGIN IMMEDIATE')
  try{const result=fn();db.exec('COMMIT');return result}catch(error){db.exec('ROLLBACK');throw error}
}
function recordBoardroomEvent(db,meetingId,actor,eventType,details,occurredAt){
  db.prepare('INSERT INTO boardroom_events(id,meeting_id,actor_id,event_type,details_json,occurred_at) VALUES(?,?,?,?,?,?)')
    .run(randomUUID(),meetingId,actor,eventType,JSON.stringify(details),occurredAt)
}
function meetingCounts(db,meetingId){
  return db.prepare(`SELECT COUNT(*) AS attendeeCount,
    SUM(CASE WHEN a.is_voting_member=1 AND a.attendee_type='human'
      AND a.attendance_status='present' AND u.status='active' THEN 1 ELSE 0 END) AS presentVotingCount
    FROM boardroom_attendees a LEFT JOIN users u ON u.id=a.user_id
    WHERE a.meeting_id=?`).get(meetingId)
}
function mapMeeting(db,row){
  const counts=meetingCounts(db,row.id)
  return {...row,attendeeCount:counts.attendeeCount,presentVotingCount:counts.presentVotingCount||0,
    quorumMet:row.roomType==='ai_executive'||(counts.presentVotingCount||0)>=row.quorumRequired}
}
function voteTally(db,resolutionId){
  return db.prepare(`SELECT
    COALESCE(SUM(CASE WHEN vote_choice='for' THEN 1 ELSE 0 END),0) AS votesFor,
    COALESCE(SUM(CASE WHEN vote_choice='against' THEN 1 ELSE 0 END),0) AS votesAgainst,
    COALESCE(SUM(CASE WHEN vote_choice='abstain' THEN 1 ELSE 0 END),0) AS abstentions,
    COUNT(*) AS totalVotes
    FROM boardroom_votes WHERE resolution_id=?`).get(resolutionId)
}

export function listBoardroomEligibleAttendees(){
  return getDatabase().prepare(`SELECT id AS userId,display_name AS displayName
    FROM users WHERE status='active' ORDER BY display_name COLLATE NOCASE`).all()
}

export function createBoardroomMeeting(input,identity){
  const actor=actorId(identity),title=requiredText(input.title,'Meeting title',180)
  const roomType=input.roomType
  if(!['ai_executive','formal_board'].includes(roomType))throw new TypeError('Room type must be ai_executive or formal_board.')
  const meetingAt=requiredText(input.meetingAt,'Meeting date and time',50)
  if(!/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(meetingAt)||!Number.isFinite(Date.parse(meetingAt)))
    throw new TypeError('Meeting date and time must be ISO 8601 with a timezone offset.')
  const timezone=requiredText(input.timezone||'Africa/Lagos','Meeting timezone',80)
  try{new Intl.DateTimeFormat('en-US',{timeZone:timezone})}catch{throw new TypeError('Meeting timezone is not recognised.')}
  const agendaSummary=typeof input.agendaSummary==='string'?input.agendaSummary.trim().slice(0,5000):''
  const quorumRequired=roomType==='formal_board'?input.quorumRequired:0
  if(roomType==='formal_board'&&(!Number.isInteger(quorumRequired)||quorumRequired<1||quorumRequired>100))
    throw new TypeError('Formal board meetings require a quorum threshold between 1 and 100.')
  if(roomType==='ai_executive'&&input.quorumRequired!==undefined&&input.quorumRequired!==0)
    throw new TypeError('AI executive meetings do not use a formal board quorum.')
  const attendees=input.attendees
  if(!Array.isArray(attendees)||attendees.length<1||attendees.length>100)throw new TypeError('Provide between 1 and 100 meeting attendees.')
  const agendaItems=input.agendaItems
  if(!Array.isArray(agendaItems)||agendaItems.length<1||agendaItems.length>50)throw new TypeError('Provide between 1 and 50 agenda items.')
  const db=getDatabase(),now=new Date().toISOString(),meetingId=randomUUID()
  const seenParticipants=new Set()
  const normalizedAttendees=attendees.map((item,index)=>{
    if(!item||typeof item!=='object'||Array.isArray(item))throw new TypeError('Attendee '+(index+1)+' must be an object.')
    const attendeeType=item.attendeeType||'human'
    if(!['human','ai_employee','guest'].includes(attendeeType))throw new TypeError('Attendee type is invalid.')
    const suppliedDisplayName=typeof item.displayName==='string'?item.displayName.trim():''
    const roleTitle=typeof item.roleTitle==='string'?item.roleTitle.trim().slice(0,160):''
    const userId=typeof item.userId==='string'&&item.userId.trim()?item.userId.trim():null
    const isVotingMember=item.isVotingMember===true
    if(isVotingMember&&(roomType!=='formal_board'||attendeeType!=='human'||!userId))
      throw new TypeError('Only identified human attendees at a formal board meeting may be voting members.')
    if(attendeeType!=='human'&&userId)throw new TypeError('Only human attendees can be linked to user accounts.')
    let displayName
    if(attendeeType==='human'&&userId){
      const user=db.prepare("SELECT id,display_name AS displayName FROM users WHERE id=? AND status='active'").get(userId)
      if(!user)throw new TypeError('An attendee user account is missing or inactive.')
      displayName=user.displayName
    }else displayName=requiredText(suppliedDisplayName,'Attendee name',160)
    const participantRef=userId?'user:'+userId:attendeeType+':'+randomUUID()
    if(seenParticipants.has(participantRef))throw new TypeError('The same user cannot be added to a meeting more than once.')
    seenParticipants.add(participantRef)
    return {id:randomUUID(),participantRef,attendeeType,userId,displayName,roleTitle,isVotingMember:isVotingMember?1:0}
  })
  const votingCount=normalizedAttendees.filter(item=>item.isVotingMember===1).length
  if(roomType==='formal_board'&&votingCount<quorumRequired)
    throw new TypeError('The invited voting members must be at least equal to the quorum threshold.')
  if(roomType==='ai_executive'&&normalizedAttendees.some(item=>item.isVotingMember))
    throw new TypeError('AI executive meetings cannot create formal voting members.')
  const normalizedAgenda=agendaItems.map((item,index)=>{
    if(!item||typeof item!=='object'||Array.isArray(item))throw new TypeError('Agenda item '+(index+1)+' must be an object.')
    return {id:randomUUID(),position:index+1,title:requiredText(item.title,'Agenda item title',180),
      description:typeof item.description==='string'?item.description.trim().slice(0,3000):'',
      leadName:typeof item.leadName==='string'?item.leadName.trim().slice(0,160):''}
  })
  return transaction(db,()=>{
    db.prepare(`INSERT INTO boardroom_meetings
      (id,room_type,title,agenda_summary,meeting_at,timezone,quorum_required,status,minutes,created_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,'scheduled','',?,?,?)`)
      .run(meetingId,roomType,title,agendaSummary,meetingAt,timezone,quorumRequired,actor,now,now)
    const addAttendee=db.prepare(`INSERT INTO boardroom_attendees
      (id,meeting_id,participant_ref,attendee_type,user_id,display_name,role_title,is_voting_member,attendance_status)
      VALUES(?,?,?,?,?,?,?,?,'invited')`)
    for(const item of normalizedAttendees)addAttendee.run(item.id,meetingId,item.participantRef,item.attendeeType,item.userId,item.displayName,item.roleTitle,item.isVotingMember)
    const addAgenda=db.prepare(`INSERT INTO boardroom_agenda_items(id,meeting_id,position,title,description,lead_name)
      VALUES(?,?,?,?,?,?)`)
    for(const item of normalizedAgenda)addAgenda.run(item.id,meetingId,item.position,item.title,item.description,item.leadName)
    recordBoardroomEvent(db,meetingId,actor,'meeting_created',{roomType,title,meetingAt,attendeeCount:normalizedAttendees.length,agendaCount:normalizedAgenda.length,quorumRequired},now)
    return getBoardroomMeeting(meetingId)
  })
}

export function listBoardroomMeetings(filters={}){
  const clauses=[],values=[]
  if(filters.status){
    if(!['scheduled','in_session','completed','cancelled'].includes(filters.status))throw new TypeError('Meeting status filter is invalid.')
    clauses.push('m.status=?');values.push(filters.status)
  }
  const limit=Number.isInteger(filters.limit)?Math.max(1,Math.min(filters.limit,100)):50
  const rows=getDatabase().prepare(`SELECT m.id,m.room_type AS roomType,m.title,m.agenda_summary AS agendaSummary,
    m.meeting_at AS meetingAt,m.timezone,m.quorum_required AS quorumRequired,m.status,m.created_by AS createdBy,
    m.created_at AS createdAt,m.updated_at AS updatedAt,m.completed_at AS completedAt
    FROM boardroom_meetings m ${clauses.length?'WHERE '+clauses.join(' AND '):''}
    ORDER BY m.meeting_at DESC LIMIT ?`).all(...values,limit)
  const db=getDatabase()
  return rows.map(row=>mapMeeting(db,row))
}

export function getBoardroomMeeting(meetingId){
  const id=requiredText(meetingId,'Meeting ID',120),db=getDatabase()
  const row=db.prepare(`SELECT m.id,m.room_type AS roomType,m.title,m.agenda_summary AS agendaSummary,
    m.meeting_at AS meetingAt,m.timezone,m.quorum_required AS quorumRequired,m.status,m.minutes,
    m.created_by AS createdBy,m.created_at AS createdAt,m.updated_at AS updatedAt,m.completed_at AS completedAt
    FROM boardroom_meetings m WHERE m.id=?`).get(id)
  if(!row)return null
  const attendees=db.prepare(`SELECT id,participant_ref AS participantRef,attendee_type AS attendeeType,user_id AS userId,
    display_name AS displayName,role_title AS roleTitle,is_voting_member AS isVotingMember,
    attendance_status AS attendanceStatus,checked_in_at AS checkedInAt
    FROM boardroom_attendees WHERE meeting_id=? ORDER BY display_name COLLATE NOCASE`).all(id)
  const agendaItems=db.prepare(`SELECT id,position,title,description,lead_name AS leadName,status
    FROM boardroom_agenda_items WHERE meeting_id=? ORDER BY position`).all(id)
  const resolutions=db.prepare(`SELECT r.id,r.agenda_item_id AS agendaItemId,r.title,r.motion,r.status,
    r.outcome_note AS outcomeNote,r.created_by AS createdBy,r.created_at AS createdAt,r.closed_at AS closedAt
    FROM boardroom_resolutions r WHERE r.meeting_id=? ORDER BY r.created_at`).all(id).map(resolution=>({
      ...resolution,...voteTally(db,resolution.id),
      votes:db.prepare(`SELECT v.voter_user_id AS voterUserId,u.display_name AS voterName,v.vote_choice AS voteChoice,v.cast_at AS castAt
        FROM boardroom_votes v JOIN users u ON u.id=v.voter_user_id WHERE v.resolution_id=? ORDER BY v.cast_at`).all(resolution.id),
    }))
  const events=db.prepare(`SELECT e.id,e.actor_id AS actorId,u.display_name AS actorName,
    e.event_type AS eventType,e.details_json AS detailsJson,e.occurred_at AS occurredAt
    FROM boardroom_events e JOIN users u ON u.id=e.actor_id
    WHERE e.meeting_id=? ORDER BY e.occurred_at,e.id`).all(id).map(event=>({...event,details:JSON.parse(event.detailsJson)}))
  return {...mapMeeting(db,row),attendees,agendaItems,resolutions,events}
}

export function setBoardroomMeetingStatus(meetingId,status,identity){
  const id=requiredText(meetingId,'Meeting ID',120),actor=actorId(identity)
  if(!['in_session','cancelled'].includes(status))throw new TypeError('Meeting status must be in_session or cancelled.')
  const db=getDatabase(),now=new Date().toISOString()
  return transaction(db,()=>{
    const meeting=db.prepare('SELECT id,status FROM boardroom_meetings WHERE id=?').get(id)
    if(!meeting)throw new TypeError('Boardroom meeting not found.')
    if(meeting.status!=='scheduled')throw Object.assign(new Error('Only scheduled meetings can be started or cancelled.'),{status:409})
    db.prepare('UPDATE boardroom_meetings SET status=?,updated_at=? WHERE id=?').run(status,now,id)
    recordBoardroomEvent(db,id,actor,status==='in_session'?'meeting_started':'meeting_cancelled',{},now)
    return getBoardroomMeeting(id)
  })
}

export function updateBoardroomAttendance(meetingId,attendeeId,attendanceStatus,identity){
  const id=requiredText(meetingId,'Meeting ID',120),attendee=requiredText(attendeeId,'Attendee ID',120),actor=actorId(identity)
  if(!['accepted','declined','present','absent'].includes(attendanceStatus))throw new TypeError('Attendance status is invalid.')
  const db=getDatabase(),now=new Date().toISOString()
  return transaction(db,()=>{
    const meeting=db.prepare('SELECT status FROM boardroom_meetings WHERE id=?').get(id)
    if(!meeting)throw new TypeError('Boardroom meeting not found.')
    if(['completed','cancelled'].includes(meeting.status))throw Object.assign(new Error('Attendance cannot change after a meeting is closed.'),{status:409})
    const current=db.prepare('SELECT id,attendance_status AS attendanceStatus FROM boardroom_attendees WHERE id=? AND meeting_id=?').get(attendee,id)
    if(!current)throw new TypeError('Meeting attendee not found.')
    db.prepare('UPDATE boardroom_attendees SET attendance_status=?,checked_in_at=? WHERE id=?')
      .run(attendanceStatus,attendanceStatus==='present'?now:null,attendee)
    recordBoardroomEvent(db,id,actor,'attendance_updated',{attendeeId:attendee,previousStatus:current.attendanceStatus,newStatus:attendanceStatus},now)
    return getBoardroomMeeting(id)
  })
}

export function updateBoardroomAgendaStatus(meetingId,agendaItemId,status,identity){
  const id=requiredText(meetingId,'Meeting ID',120),itemId=requiredText(agendaItemId,'Agenda item ID',120),actor=actorId(identity)
  if(!['pending','discussed','deferred'].includes(status))throw new TypeError('Agenda item status must be pending, discussed or deferred.')
  const db=getDatabase(),now=new Date().toISOString()
  return transaction(db,()=>{
    const meeting=db.prepare('SELECT status FROM boardroom_meetings WHERE id=?').get(id)
    if(!meeting)throw new TypeError('Boardroom meeting not found.')
    if(meeting.status!=='in_session')throw Object.assign(new Error('Agenda items can only be updated during an active meeting.'),{status:409})
    const item=db.prepare('SELECT id,status FROM boardroom_agenda_items WHERE id=? AND meeting_id=?').get(itemId,id)
    if(!item)throw new TypeError('Agenda item does not belong to this meeting.')
    if(item.status===status)return getBoardroomMeeting(id)
    db.prepare('UPDATE boardroom_agenda_items SET status=? WHERE id=?').run(status,itemId)
    recordBoardroomEvent(db,id,actor,'agenda_item_status_updated',{agendaItemId:itemId,previousStatus:item.status,newStatus:status},now)
    return getBoardroomMeeting(id)
  })
}

export function createBoardroomResolution(meetingId,input,identity){
  const id=requiredText(meetingId,'Meeting ID',120),actor=actorId(identity)
  const title=requiredText(input.title,'Resolution title',180),motion=requiredText(input.motion,'Resolution motion',5000)
  const db=getDatabase(),now=new Date().toISOString(),resolutionId=randomUUID()
  return transaction(db,()=>{
    const meeting=db.prepare('SELECT status FROM boardroom_meetings WHERE id=?').get(id)
    if(!meeting)throw new TypeError('Boardroom meeting not found.')
    if(meeting.status!=='in_session')throw Object.assign(new Error('Resolutions can only be created during an active meeting.'),{status:409})
    const agendaItemId=input.agendaItemId?requiredText(input.agendaItemId,'Agenda item ID',120):null
    if(agendaItemId&&!db.prepare('SELECT id FROM boardroom_agenda_items WHERE id=? AND meeting_id=?').get(agendaItemId,id))
      throw new TypeError('Agenda item does not belong to this meeting.')
    db.prepare(`INSERT INTO boardroom_resolutions(id,meeting_id,agenda_item_id,title,motion,status,outcome_note,created_by,created_at)
      VALUES(?,?, ?,?,?,'proposed','',?,?)`).run(resolutionId,id,agendaItemId,title,motion,actor,now)
    recordBoardroomEvent(db,id,actor,'resolution_proposed',{resolutionId,title,agendaItemId},now)
    return {id:resolutionId,meetingId:id,title,motion,status:'proposed',votesFor:0,votesAgainst:0,abstentions:0,totalVotes:0}
  })
}

export function castBoardroomVote(resolutionId,voteChoice,identity){
  const id=requiredText(resolutionId,'Resolution ID',120),actor=actorId(identity)
  if(!['for','against','abstain'].includes(voteChoice))throw new TypeError('Vote must be for, against or abstain.')
  const db=getDatabase(),now=new Date().toISOString()
  return transaction(db,()=>{
    const resolution=db.prepare(`SELECT r.id,r.meeting_id AS meetingId,m.room_type AS roomType,m.status AS meetingStatus,
      m.quorum_required AS quorumRequired
      FROM boardroom_resolutions r JOIN boardroom_meetings m ON m.id=r.meeting_id WHERE r.id=?`).get(id)
    if(!resolution)throw new TypeError('Boardroom resolution not found.')
    if(resolution.roomType!=='formal_board')throw Object.assign(new Error('AI executive management recommendations are not formal board votes.'),{status:409})
    if(resolution.meetingStatus!=='in_session')throw Object.assign(new Error('Formal board voting requires an active meeting.'),{status:409})
    const attendee=db.prepare(`SELECT a.id FROM boardroom_attendees a
      JOIN users u ON u.id=a.user_id AND u.status='active'
      WHERE a.meeting_id=? AND a.user_id=? AND a.attendee_type='human'
      AND a.is_voting_member=1 AND a.attendance_status='present'`).get(resolution.meetingId,actor)
    if(!attendee)throw Object.assign(new Error('Only an attending human voting member may vote on this resolution.'),{status:403})
    const counts=meetingCounts(db,resolution.meetingId)
    if((counts.presentVotingCount||0)<resolution.quorumRequired)
      throw Object.assign(new Error('Formal board quorum has not been met.'),{status:409})
    const existing=db.prepare('SELECT vote_choice AS voteChoice FROM boardroom_votes WHERE resolution_id=? AND voter_user_id=?').get(id,actor)
    if(existing){
      if(existing.voteChoice!==voteChoice)throw Object.assign(new Error('A submitted board vote is immutable and cannot be changed.'),{status:409})
      return {...voteTally(db,id),voteChoice:existing.voteChoice}
    }
    db.prepare('INSERT INTO boardroom_votes(id,resolution_id,voter_user_id,vote_choice,cast_at) VALUES(?,?,?,?,?)')
      .run(randomUUID(),id,actor,voteChoice,now)
    recordBoardroomEvent(db,resolution.meetingId,actor,'resolution_vote_cast',{resolutionId:id,voteChoice},now)
    return {...voteTally(db,id),voteChoice}
  })
}

export function finalizeBoardroomMeeting(meetingId,minutes,identity){
  const id=requiredText(meetingId,'Meeting ID',120),note=requiredText(minutes,'Meeting minutes',10000),actor=actorId(identity)
  const db=getDatabase(),now=new Date().toISOString()
  return transaction(db,()=>{
    const meeting=db.prepare('SELECT id,status,room_type AS roomType,quorum_required AS quorumRequired FROM boardroom_meetings WHERE id=?').get(id)
    if(!meeting)throw new TypeError('Boardroom meeting not found.')
    if(meeting.status!=='in_session')throw Object.assign(new Error('Only an active meeting can be completed.'),{status:409})
    const counts=meetingCounts(db,id)
    if(meeting.roomType==='formal_board'&&(counts.presentVotingCount||0)<meeting.quorumRequired)
      throw Object.assign(new Error('A formal board meeting cannot be completed without quorum.'),{status:409})
    const resolutions=db.prepare('SELECT id FROM boardroom_resolutions WHERE meeting_id=? AND status=?').all(id,'proposed')
    for(const resolution of resolutions){
      const tally=voteTally(db,resolution.id)
      let status='deferred'
      if(tally.votesFor>tally.votesAgainst)status='approved'
      else if(tally.votesAgainst>tally.votesFor)status='rejected'
      db.prepare('UPDATE boardroom_resolutions SET status=?,closed_at=? WHERE id=?').run(status,now,resolution.id)
      recordBoardroomEvent(db,id,actor,'resolution_finalized',{resolutionId:resolution.id,status,...tally},now)
    }
    db.prepare(`UPDATE boardroom_meetings SET status='completed',minutes=?,completed_at=?,updated_at=? WHERE id=?`)
      .run(note,now,now,id)
    recordBoardroomEvent(db,id,actor,'meeting_completed',{minutesLength:note.length,resolutionCount:resolutions.length},now)
    return getBoardroomMeeting(id)
  })
}

export function listBoardroomEvents(meetingId){
  const id=requiredText(meetingId,'Meeting ID',120)
  const meeting=getDatabase().prepare('SELECT id FROM boardroom_meetings WHERE id=?').get(id)
  if(!meeting)throw new TypeError('Boardroom meeting not found.')
  return getDatabase().prepare(`SELECT e.id,e.actor_id AS actorId,u.display_name AS actorName,
    e.event_type AS eventType,e.details_json AS detailsJson,e.occurred_at AS occurredAt
    FROM boardroom_events e JOIN users u ON u.id=e.actor_id
    WHERE e.meeting_id=? ORDER BY e.occurred_at,e.id`).all(id).map(event=>({...event,details:JSON.parse(event.detailsJson)}))
}
