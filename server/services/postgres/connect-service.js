import { createHash, randomUUID } from 'node:crypto'
import { getPostgresDatabase } from '../../database/postgres-connection.js'

function actorId(identity) {
  if(!identity?.user?.id)throw new TypeError('Authenticated user identity is required.')
  return identity.user.id
}
function requirePermission(identity,permission) {
  const id=actorId(identity)
  if(!identity.user.permissions?.includes(permission))throw Object.assign(new Error('Permission denied.'),{status:403})
  return id
}
function text(value,label,max) {
  if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw new TypeError(label+' is required and must not exceed '+max+' characters.')
  return value.trim()
}
function ids(value,label,{min=1,max=100}={}) {
  if(!Array.isArray(value)||value.length<min||value.length>max||value.some(item=>typeof item!=='string'||!item.trim()))throw new TypeError(label+' must contain between '+min+' and '+max+' user IDs.')
  return [...new Set(value.map(item=>item.trim()))]
}
async function ensureMember(db,conversationId,userId) {
  const member=await db.one(
    'SELECT id,member_role FROM connect_conversation_members WHERE conversation_id=$1 AND user_id=$2 AND left_at IS NULL',
    [conversationId,userId],
  )
  if(!member)throw Object.assign(new Error('You are not an active member of this conversation.'),{status:403})
  return member
}

export async function listMyConnectConversations(identity) {
  const userId=actorId(identity),db=getPostgresDatabase()
  return db.many(
    `SELECT c.id,c.conversation_type AS "conversationType",c.name,c.description,
      c.department_id AS "departmentId",c.task_id AS "taskId",m.member_role AS "memberRole",
      (SELECT count(*)::int FROM connect_conversation_members cm WHERE cm.conversation_id=c.id AND cm.left_at IS NULL) AS "memberCount",
      (SELECT left(msg.body,240) FROM connect_messages msg WHERE msg.conversation_id=c.id AND msg.status NOT IN ('deleted','redacted') ORDER BY msg.sent_at DESC LIMIT 1) AS "latestMessage",
      (SELECT msg.sent_at FROM connect_messages msg WHERE msg.conversation_id=c.id AND msg.status NOT IN ('deleted','redacted') ORDER BY msg.sent_at DESC LIMIT 1) AS "lastMessageAt",
      c.updated_at AS "updatedAt"
      FROM connect_conversations c
      JOIN connect_conversation_members m ON m.conversation_id=c.id
      WHERE m.user_id=$1 AND m.left_at IS NULL AND c.archived_at IS NULL
      ORDER BY COALESCE((SELECT max(msg.sent_at) FROM connect_messages msg WHERE msg.conversation_id=c.id),c.updated_at) DESC`,
    [userId],
  )
}

export async function createConnectConversation(input,identity) {
  const userId=requirePermission(identity,'connect.manage')
  const conversationType=String(input?.conversationType||'group')
  if(!['direct','group','department_channel','project_channel'].includes(conversationType))throw new TypeError('Unsupported conversation type.')
  const name=text(input?.name,'Conversation name',160)
  const description=typeof input?.description==='string'?input.description.trim().slice(0,2000):''
  const memberIds=ids([userId,...(input?.memberIds||[])],'Conversation members',{max:50})
  const departmentId=conversationType==='department_channel'?text(input?.departmentId,'Department ID',120):null
  const taskId=conversationType==='project_channel'?text(input?.taskId,'Project task ID',120):null
  const db=getPostgresDatabase(),id=randomUUID(),now=new Date().toISOString()
  return db.transaction(async tx=>{
    const users=await tx.many('SELECT id FROM users WHERE id=ANY($1::text[]) AND status=\'active\'', [memberIds])
    if(users.length!==memberIds.length)throw new TypeError('Every conversation participant must be an active company user.')
    if(departmentId&&!await tx.one('SELECT id FROM departments WHERE id=$1',[departmentId]))throw new TypeError('Department not found.')
    if(taskId&&!await tx.one('SELECT id FROM tasks WHERE id=$1',[taskId]))throw new TypeError('Project task not found.')
    await tx.execute(
      `INSERT INTO connect_conversations(id,conversation_type,name,description,department_id,task_id,created_by,created_at,updated_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8)`,
      [id,conversationType,name,description,departmentId,taskId,userId,now],
    )
    for(const memberId of memberIds) {
      await tx.execute(
        `INSERT INTO connect_conversation_members(id,conversation_id,user_id,member_role,joined_at,invited_by)
         VALUES($1,$2,$3,$4,$5,$6)`,
        [randomUUID(),id,memberId,memberId===userId?'owner':'member',now,userId],
      )
    }
    return {id,conversationType,name,description,departmentId,taskId,memberIds,createdAt:now}
  })
}

export async function listConnectMessages(conversationId,identity) {
  const userId=actorId(identity),id=text(conversationId,'Conversation ID',120),db=getPostgresDatabase()
  await ensureMember(db,id,userId)
  return db.many(
    `SELECT m.id,m.conversation_id AS "conversationId",m.sender_id AS "senderId",
      u.display_name AS "senderName",m.parent_message_id AS "parentMessageId",
      m.message_type AS "messageType",m.body,m.status,m.sent_at AS "sentAt",m.edited_at AS "editedAt"
      FROM (SELECT * FROM connect_messages WHERE conversation_id=$1 AND status NOT IN ('deleted','redacted')
       ORDER BY sent_at DESC LIMIT 100) m
      JOIN users u ON u.id=m.sender_id ORDER BY m.sent_at ASC`,
    [id],
  )
}

export async function sendConnectMessage(input,identity) {
  const userId=actorId(identity),conversationId=text(input?.conversationId,'Conversation ID',120)
  const body=text(input?.body,'Message',20000)
  const parentMessageId=typeof input?.parentMessageId==='string'&&input.parentMessageId.trim()?input.parentMessageId.trim():null
  const db=getPostgresDatabase(),id=randomUUID(),now=new Date().toISOString()
  return db.transaction(async tx=>{
    await ensureMember(tx,conversationId,userId)
    if(parentMessageId&&!await tx.one('SELECT id FROM connect_messages WHERE id=$1 AND conversation_id=$2',[parentMessageId,conversationId]))throw new TypeError('Reply target does not belong to this conversation.')
    await tx.execute(
      `INSERT INTO connect_messages(id,conversation_id,sender_id,parent_message_id,message_type,body,status,sent_at)
       VALUES($1,$2,$3,$4,'text',$5,'sent',$6)`,
      [id,conversationId,userId,parentMessageId,body,now],
    )
    await tx.execute(
      `INSERT INTO connect_message_events(id,message_id,actor_id,event_type,details_json,occurred_at)
       VALUES($1,$2,$3,'created',$4,$5)`,
      [randomUUID(),id,userId,tx.json({bodyLength:body.length,parentMessageId}),now],
    )
    await tx.execute('UPDATE connect_conversations SET updated_at=$1 WHERE id=$2',[now,conversationId])
    return {id,conversationId,senderId:userId,body,status:'sent',sentAt:now}
  })
}

export async function editConnectMessage(input,identity) {
  const userId=actorId(identity),messageId=text(input?.messageId,'Message ID',120),body=text(input?.body,'Message',20000)
  const db=getPostgresDatabase(),now=new Date().toISOString()
  return db.transaction(async tx=>{
    const message=await tx.one('SELECT id,conversation_id,sender_id,body,status FROM connect_messages WHERE id=$1 FOR UPDATE',[messageId])
    if(!message)throw new TypeError('Message not found.')
    const member=await ensureMember(tx,message.conversation_id,userId)
    const manager=identity.user.permissions?.includes('connect.manage')===true
    if(message.sender_id!==userId&&!['owner','moderator'].includes(member.member_role)&&!manager)throw Object.assign(new Error('Only the sender or a conversation moderator may edit this message.'),{status:403})
    if(['deleted','redacted'].includes(message.status))throw new TypeError('Deleted or redacted messages cannot be edited.')
    const previousBodyHash=createHash('sha256').update(message.body).digest('hex')
    await tx.execute("UPDATE connect_messages SET body=$1,status='edited',edited_at=$2 WHERE id=$3",[body,now,messageId])
    await tx.execute(
      `INSERT INTO connect_message_events(id,message_id,actor_id,event_type,details_json,occurred_at)
       VALUES($1,$2,$3,'edited',$4,$5)`,
      [randomUUID(),messageId,userId,tx.json({previousBodyHash,newBodyLength:body.length}),now],
    )
    return {id:messageId,conversationId:message.conversation_id,body,status:'edited',editedAt:now}
  })
}

export async function listMyConnectMeetings(identity) {
  const userId=actorId(identity),db=getPostgresDatabase()
  return db.many(
    `SELECT m.id,m.title,m.description,m.organizer_id AS "organizerId",u.display_name AS "organizerName",
      m.conversation_id AS "conversationId",m.scheduled_start AS "scheduledStart",m.scheduled_end AS "scheduledEnd",
      m.status,m.provider,m.recording_status AS "recordingStatus",p.participant_role AS "participantRole",
      p.attendance_status AS "attendanceStatus"
      FROM connect_meetings m
      JOIN connect_meeting_participants p ON p.meeting_id=m.id
      JOIN users u ON u.id=m.organizer_id
      WHERE p.user_id=$1 ORDER BY m.scheduled_start DESC LIMIT 100`,
    [userId],
  )
}

export async function createConnectMeeting(input,identity) {
  const organizerId=requirePermission(identity,'connect.meetings.manage')
  const title=text(input?.title,'Meeting title',180)
  const description=typeof input?.description==='string'?input.description.trim().slice(0,5000):''
  const start=new Date(input?.scheduledStart),end=new Date(input?.scheduledEnd),now=new Date()
  if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||start<=now||end<=start||end-start>8*60*60*1000)throw new TypeError('Meeting times must be valid, future-dated and no longer than eight hours.')
  const participantIds=ids([organizerId,...(input?.participantIds||[])],'Meeting participants',{max:100})
  const conversationId=typeof input?.conversationId==='string'&&input.conversationId.trim()?input.conversationId.trim():null
  const db=getPostgresDatabase(),id=randomUUID(),createdAt=now.toISOString()
  return db.transaction(async tx=>{
    const users=await tx.many('SELECT id FROM users WHERE id=ANY($1::text[]) AND status=\'active\'', [participantIds])
    if(users.length!==participantIds.length)throw new TypeError('Every meeting participant must be an active company user.')
    if(conversationId)await ensureMember(tx,conversationId,organizerId)
    await tx.execute(
      `INSERT INTO connect_meetings(id,title,description,organizer_id,conversation_id,scheduled_start,scheduled_end,status,provider,participant_limit,recording_status,created_at,updated_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,'scheduled','unconfigured',100,'disabled',$8,$8)`,
      [id,title,description,organizerId,conversationId,start.toISOString(),end.toISOString(),createdAt],
    )
    for(const participantId of participantIds) {
      await tx.execute(
        `INSERT INTO connect_meeting_participants(id,meeting_id,user_id,participant_role,attendance_status)
         VALUES($1,$2,$3,$4,$5)`,
        [randomUUID(),id,participantId,participantId===organizerId?'host':'attendee',participantId===organizerId?'accepted':'invited'],
      )
    }
    await tx.execute(
      `INSERT INTO connect_meeting_events(id,meeting_id,actor_id,event_type,details_json,occurred_at)
       VALUES($1,$2,$3,'meeting_scheduled',$4,$5)`,
      [randomUUID(),id,organizerId,tx.json({participantCount:participantIds.length,recordingStatus:'disabled',provider:'unconfigured'}),createdAt],
    )
    return {id,title,description,organizerId,conversationId,scheduledStart:start.toISOString(),scheduledEnd:end.toISOString(),status:'scheduled',provider:'unconfigured',recordingStatus:'disabled',participantIds}
  })
}

export async function respondToConnectMeeting(input,identity) {
  const userId=actorId(identity),meetingId=text(input?.meetingId,'Meeting ID',120)
  const attendanceStatus=String(input?.attendanceStatus||'')
  if(!['accepted','declined'].includes(attendanceStatus))throw new TypeError('Meeting response must be accepted or declined.')
  const db=getPostgresDatabase(),now=new Date().toISOString()
  return db.transaction(async tx=>{
    const participant=await tx.one(
      'SELECT id,meeting_id FROM connect_meeting_participants WHERE meeting_id=$1 AND user_id=$2 FOR UPDATE',
      [meetingId,userId],
    )
    if(!participant)throw Object.assign(new Error('You are not invited to this meeting.'),{status:403})
    const meeting=await tx.one("SELECT id,status FROM connect_meetings WHERE id=$1 FOR UPDATE",[meetingId])
    if(!meeting||meeting.status!=='scheduled')throw new TypeError('Only scheduled meetings can receive attendance responses.')
    await tx.execute('UPDATE connect_meeting_participants SET attendance_status=$1 WHERE id=$2',[attendanceStatus,participant.id])
    await tx.execute(
      `INSERT INTO connect_meeting_events(id,meeting_id,actor_id,event_type,details_json,occurred_at)
       VALUES($1,$2,$3,'participant_response',$4,$5)`,
      [randomUUID(),meetingId,userId,tx.json({attendanceStatus}),now],
    )
    return {meetingId,attendanceStatus,updatedAt:now}
  })
}
