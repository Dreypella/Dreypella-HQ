import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

async function setup(){
  const dataDir=await mkdtemp(path.join(tmpdir(),'dreypella-boardroom-'))
  const previousDataDir=process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR=dataDir
  const database=await import('../server/database/connection.js')
  const boardroom=await import('../server/services/boardroom-service.js')
  const db=await database.initializeDatabase()
  const users=[]
  for(let i=0;i<4;i++){
    const id=randomUUID(),now=new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(id,'boardroom-'+i+'-'+randomUUID()+'@test.local','Director '+(i+1),now,now)
    users.push({id,identity:{user:{id}}})
  }
  return {db,boardroom,users,close:async()=>{
    try{database.closeDatabase()}catch{}
    if(previousDataDir===undefined)delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR=previousDataDir
    await rm(dataDir,{recursive:true,force:true})
  }}
}

test('formal board meetings enforce human attendance, quorum, immutable votes and recorded resolutions',async()=>{
  const ctx=await setup()
  try{
    const {db,boardroom,users}=ctx
    const meeting=boardroom.createBoardroomMeeting({
      roomType:'formal_board',title:'Quarterly board review',meetingAt:new Date(Date.now()+86400000).toISOString(),
      timezone:'Africa/Lagos',quorumRequired:2,agendaSummary:'Review finance and operating performance',
      attendees:[
        {attendeeType:'human',userId:users[0].id,displayName:'Director 1',roleTitle:'Chair',isVotingMember:true},
        {attendeeType:'human',userId:users[1].id,displayName:'Director 2',roleTitle:'Director',isVotingMember:true},
        {attendeeType:'human',userId:users[2].id,displayName:'Director 3',roleTitle:'Director',isVotingMember:true},
        {attendeeType:'ai_employee',displayName:'AI CFO',roleTitle:'Finance adviser'},
      ],
      agendaItems:[{title:'Approve annual budget',description:'Review the proposed annual budget',leadName:'CFO'}],
    },users[0].identity)
    assert.equal(meeting.roomType,'formal_board')
    assert.equal(meeting.quorumRequired,2)
    assert.equal(meeting.attendees.length,4)
    assert.equal(meeting.attendees.find(item=>item.attendeeType==='ai_employee').isVotingMember,0)
    assert.ok(boardroom.listBoardroomEligibleAttendees().some(item=>item.userId===users[0].id))
    const started=boardroom.setBoardroomMeetingStatus(meeting.id,'in_session',users[0].identity)
    const agenda=started.agendaItems[0]
    const agendaUpdate=boardroom.updateBoardroomAgendaStatus(meeting.id,agenda.id,'discussed',users[0].identity)
    assert.equal(agendaUpdate.agendaItems[0].status,'discussed')
    assert.throws(()=>boardroom.updateBoardroomAgendaStatus(meeting.id,agenda.id,'invalid',users[0].identity),/status must be pending/)
    const resolution=boardroom.createBoardroomResolution(meeting.id,{agendaItemId:agenda.id,title:'Annual budget approval',motion:'Approve the budget subject to monthly reporting.'},users[0].identity)
    assert.throws(()=>boardroom.castBoardroomVote(resolution.id,'for',users[0].identity),error=>error.status===403)
    boardroom.updateBoardroomAttendance(meeting.id,meeting.attendees.find(item=>item.userId===users[0].id).id,'present',users[0].identity)
    assert.throws(()=>boardroom.castBoardroomVote(resolution.id,'for',users[0].identity),error=>error.status===409)
    boardroom.updateBoardroomAttendance(meeting.id,meeting.attendees.find(item=>item.userId===users[1].id).id,'present',users[0].identity)
    assert.equal(boardroom.castBoardroomVote(resolution.id,'for',users[0].identity).votesFor,1)
    assert.equal(boardroom.castBoardroomVote(resolution.id,'for',users[1].identity).votesFor,2)
    assert.throws(()=>boardroom.castBoardroomVote(resolution.id,'against',users[1].identity),error=>error.status===409)
    assert.throws(()=>boardroom.castBoardroomVote(resolution.id,'for',users[2].identity),error=>error.status===403)
    const completed=boardroom.finalizeBoardroomMeeting(meeting.id,'The board approved the budget subject to monthly reporting.',users[0].identity)
    assert.equal(completed.status,'completed')
    assert.equal(completed.quorumMet,true)
    assert.equal(completed.resolutions[0].status,'approved')
    assert.equal(completed.resolutions[0].votesFor,2)
    assert.equal(completed.resolutions[0].totalVotes,2)
    assert.ok(completed.events.some(event=>event.actorName==='Director 1'&&event.eventType==='meeting_created'))
    assert.throws(()=>db.prepare('UPDATE boardroom_votes SET vote_choice=? WHERE resolution_id=?').run('against',resolution.id),/immutable/)
    assert.throws(()=>db.prepare('DELETE FROM boardroom_votes WHERE resolution_id=?').run(resolution.id),/cannot be deleted/)
    assert.throws(()=>db.prepare('UPDATE boardroom_attendees SET attendance_status=? WHERE id=?').run('absent',completed.attendees.find(item=>item.userId===users[0].id).id),/immutable/)
    assert.throws(()=>db.prepare('UPDATE boardroom_agenda_items SET status=? WHERE id=?').run('deferred',agenda.id),/immutable/)
    assert.throws(()=>db.prepare('UPDATE boardroom_resolutions SET status=? WHERE id=?').run('deferred',resolution.id),/immutable/)
    assert.throws(()=>db.prepare('DELETE FROM boardroom_attendees WHERE id=?').run(completed.attendees[0].id),/cannot be deleted/)
    assert.throws(()=>db.prepare('DELETE FROM boardroom_agenda_items WHERE id=?').run(agenda.id),/cannot be deleted/)
    assert.throws(()=>db.prepare('DELETE FROM boardroom_resolutions WHERE id=?').run(resolution.id),/cannot be deleted/)
    assert.throws(()=>db.prepare('UPDATE boardroom_meetings SET title=? WHERE id=?').run('Tampered',meeting.id),/immutable/)
    assert.throws(()=>db.prepare('UPDATE boardroom_events SET event_type=? WHERE meeting_id=?').run('tampered',meeting.id),/immutable/)
  }finally{await ctx.close()}
})

test('AI executive rooms cannot conduct formal board votes and quorum cannot be bypassed',async()=>{
  const ctx=await setup()
  try{
    const {boardroom,users}=ctx
    const meeting=boardroom.createBoardroomMeeting({
      roomType:'ai_executive',title:'AI executive strategy session',meetingAt:new Date(Date.now()+86400000).toISOString(),
      timezone:'Africa/Lagos',quorumRequired:0,
      attendees:[
        {attendeeType:'human',userId:users[0].id,displayName:'CEO',roleTitle:'CEO'},
        {attendeeType:'ai_employee',displayName:'AI CFO',roleTitle:'CFO'},
      ],
      agendaItems:[{title:'Cash runway review'}],
    },users[0].identity)
    boardroom.setBoardroomMeetingStatus(meeting.id,'in_session',users[0].identity)
    const resolution=boardroom.createBoardroomResolution(meeting.id,{title:'Cash runway recommendation',motion:'Prioritise operating cash preservation.'},users[0].identity)
    assert.throws(()=>boardroom.castBoardroomVote(resolution.id,'for',users[0].identity),error=>error.status===409)
    const completed=boardroom.finalizeBoardroomMeeting(meeting.id,'AI advisors provided recommendations for human review.',users[0].identity)
    assert.equal(completed.status,'completed')
    assert.equal(completed.resolutions[0].status,'deferred')
  }finally{await ctx.close()}
})

test('boardroom rejects invalid quorum, duplicate voting attendees and invalid timezones',async()=>{
  const ctx=await setup()
  try{
    const {boardroom,users}=ctx
    const attendee={attendeeType:'human',userId:users[0].id,displayName:'Director',isVotingMember:true}
    const base={roomType:'formal_board',title:'Governance test',meetingAt:new Date(Date.now()+86400000).toISOString(),timezone:'Africa/Lagos',quorumRequired:1,attendees:[attendee],agendaItems:[{title:'Decision'}]}
    assert.throws(()=>boardroom.createBoardroomMeeting({...base,timezone:'Mars/Olympus'},users[0].identity),/timezone/)
    assert.throws(()=>boardroom.createBoardroomMeeting({...base,attendees:[attendee,attendee]},users[0].identity),/more than once/)
    assert.throws(()=>boardroom.createBoardroomMeeting({...base,quorumRequired:2},users[0].identity),/at least equal/)
  }finally{await ctx.close()}
})


test('linked human attendee identity always uses the verified account display name',async()=>{
  const ctx=await setup()
  try{
    const {boardroom,users}=ctx
    const meeting=boardroom.createBoardroomMeeting({
      roomType:'formal_board',title:'Verified attendee identity',meetingAt:new Date(Date.now()+86400000).toISOString(),
      timezone:'Africa/Lagos',quorumRequired:1,
      attendees:[{attendeeType:'human',userId:users[0].id,displayName:'Forged Director Name',roleTitle:'Director',isVotingMember:true}],
      agendaItems:[{title:'Confirm attendee register'}],
    },users[0].identity)
    assert.equal(meeting.attendees[0].displayName,'Director 1')
  }finally{await ctx.close()}
})

test('formal board voting and finalization re-check quorum after an attendee leaves',async()=>{
  const ctx=await setup()
  try{
    const {boardroom,users}=ctx
    const meeting=boardroom.createBoardroomMeeting({
      roomType:'formal_board',title:'Quorum loss regression',meetingAt:new Date(Date.now()+86400000).toISOString(),
      timezone:'Africa/Lagos',quorumRequired:2,
      attendees:[
        {attendeeType:'human',userId:users[0].id,displayName:'Director 1',isVotingMember:true},
        {attendeeType:'human',userId:users[1].id,displayName:'Director 2',isVotingMember:true},
        {attendeeType:'human',userId:users[2].id,displayName:'Director 3',isVotingMember:true},
      ],
      agendaItems:[{title:'Approve control changes'}],
    },users[0].identity)
    boardroom.setBoardroomMeetingStatus(meeting.id,'in_session',users[0].identity)
    for(const user of users.slice(0,2)){
      const attendee=meeting.attendees.find(item=>item.userId===user.id)
      boardroom.updateBoardroomAttendance(meeting.id,attendee.id,'present',users[0].identity)
    }
    const resolution=boardroom.createBoardroomResolution(meeting.id,{
      title:'Approve control changes',motion:'Approve the proposed control changes.',
    },users[0].identity)
    assert.equal(boardroom.getBoardroomMeeting(meeting.id).quorumMet,true)
    const secondAttendee=meeting.attendees.find(item=>item.userId===users[1].id)
    boardroom.updateBoardroomAttendance(meeting.id,secondAttendee.id,'absent',users[0].identity)
    assert.equal(boardroom.getBoardroomMeeting(meeting.id).quorumMet,false)
    assert.throws(()=>boardroom.castBoardroomVote(resolution.id,'for',users[0].identity),error=>error.status===409)
    assert.throws(()=>boardroom.finalizeBoardroomMeeting(meeting.id,'Quorum was lost before the vote.',users[0].identity),error=>error.status===409)
    const stillOpen=boardroom.getBoardroomMeeting(meeting.id)
    assert.equal(stillOpen.status,'in_session')
    assert.equal(stillOpen.resolutions[0].status,'proposed')
  }finally{await ctx.close()}
})

test('inactive human accounts cannot cast board votes after being invited',async()=>{
  const ctx=await setup()
  try{
    const {db,boardroom,users}=ctx
    const meeting=boardroom.createBoardroomMeeting({
      roomType:'formal_board',title:'Inactive voter regression',meetingAt:new Date(Date.now()+86400000).toISOString(),
      timezone:'Africa/Lagos',quorumRequired:1,
      attendees:[{attendeeType:'human',userId:users[0].id,displayName:'Director 1',isVotingMember:true}],
      agendaItems:[{title:'Review governance controls'}],
    },users[0].identity)
    boardroom.setBoardroomMeetingStatus(meeting.id,'in_session',users[0].identity)
    const attendee=meeting.attendees[0]
    boardroom.updateBoardroomAttendance(meeting.id,attendee.id,'present',users[0].identity)
    const resolution=boardroom.createBoardroomResolution(meeting.id,{
      title:'Governance controls',motion:'Approve the updated governance controls.',
    },users[0].identity)
    db.prepare("UPDATE users SET status='disabled' WHERE id=?").run(users[0].id)
    assert.equal(boardroom.getBoardroomMeeting(meeting.id).quorumMet,false)
    assert.throws(()=>boardroom.castBoardroomVote(resolution.id,'for',users[0].identity),error=>error.status===403)
    assert.throws(()=>boardroom.finalizeBoardroomMeeting(meeting.id,'The only voting member was disabled.',users[0].identity),error=>error.status===409)
    const unchanged=boardroom.getBoardroomMeeting(meeting.id)
    assert.equal(unchanged.resolutions[0].totalVotes,0)
    assert.equal(unchanged.status,'in_session')
  }finally{await ctx.close()}
})
