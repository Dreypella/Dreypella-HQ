import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { AuthenticatedUser } from '../auth/types'
import './BoardroomModule.css'

type EligibleAttendee={userId:string;displayName:string}
type Attendee={id:string;attendeeType:'human'|'ai_employee'|'guest';userId:string|null;displayName:string;roleTitle:string;isVotingMember:number;attendanceStatus:string}
type AgendaItem={id:string;position:number;title:string;description:string;leadName:string;status:string}
type Vote={voterUserId:string;voterName:string;voteChoice:string;castAt:string}
type Resolution={id:string;agendaItemId:string|null;title:string;motion:string;status:string;votesFor:number;votesAgainst:number;abstentions:number;totalVotes:number;votes:Vote[]}
type Meeting={id:string;roomType:'formal_board'|'ai_executive';title:string;agendaSummary:string;meetingAt:string;timezone:string;quorumRequired:number;status:string;minutes:string;attendeeCount:number;presentVotingCount:number;quorumMet:boolean;attendees:Attendee[];agendaItems:AgendaItem[];resolutions:Resolution[];events:{id:string;eventType:string;actorId:string;actorName:string;occurredAt:string;details:Record<string,unknown>}[]}

async function api<T>(url:string,options?:RequestInit):Promise<T>{
  const response=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json',...(options?.headers||{})},...options})
  if(!response.ok){let message='Request failed.';try{message=(await response.json()).error||message}catch{};throw new Error(message)}
  return response.json() as Promise<T>
}
function localDateTime(){
  const date=new Date(Date.now()+3600000),pad=(value:number)=>String(value).padStart(2,'0')
  return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate())+'T'+pad(date.getHours())+':'+pad(date.getMinutes())
}

export default function BoardroomModule({user}:{user:AuthenticatedUser}){
  const canRead=user.permissions.some(permission=>permission==='workspace.executive-office.read'||permission==='workspace.executive-office.manage')
  const canManage=user.permissions.includes('workspace.executive-office.manage')
  const [eligible,setEligible]=useState<EligibleAttendee[]>([])
  const [meetings,setMeetings]=useState<Meeting[]>([])
  const [selectedId,setSelectedId]=useState('')
  const [meeting,setMeeting]=useState<Meeting|null>(null)
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [title,setTitle]=useState('')
  const [roomType,setRoomType]=useState<'formal_board'|'ai_executive'>('formal_board')
  const [meetingAt,setMeetingAt]=useState(localDateTime)
  const [timezone,setTimezone]=useState('Africa/Lagos')
  const [quorum,setQuorum]=useState(2)
  const [agendaSummary,setAgendaSummary]=useState('')
  const [agendaDraft,setAgendaDraft]=useState('Opening and confirmation of agenda\nManagement report\nResolutions and action items')
  const [aiAdvisers,setAiAdvisers]=useState('AI CFO, AI CTO')
  const [selectedUsers,setSelectedUsers]=useState<Record<string,boolean>>({[user.id]:true})
  const [votingUsers,setVotingUsers]=useState<Record<string,boolean>>({})
  const [resolutionTitle,setResolutionTitle]=useState('')
  const [resolutionMotion,setResolutionMotion]=useState('')
  const [resolutionAgenda,setResolutionAgenda]=useState('')
  const [minutes,setMinutes]=useState('')

  const load=useCallback(async()=>{
    setError('')
    try{
      const [meetingData,attendeeData]=await Promise.all([
        api<{meetings:Meeting[]}>('/api/boardroom/meetings?limit=100'),
        api<{attendees:EligibleAttendee[]}>('/api/boardroom/eligible-attendees'),
      ])
      setMeetings(meetingData.meetings);setEligible(attendeeData.attendees)
      setSelectedId(current=>current&&meetingData.meetings.some(item=>item.id===current)?current:meetingData.meetings[0]?.id||'')
    }catch(e){setError(e instanceof Error?e.message:'Boardroom records could not be loaded.')}
    finally{setLoading(false)}
  },[])
  useEffect(()=>{if(canRead)void load();else setLoading(false)},[canRead,load])
  useEffect(()=>{
    if(!selectedId){setMeeting(null);return}
    let active=true
    api<{meeting:Meeting}>('/api/boardroom/meetings/'+encodeURIComponent(selectedId))
      .then(data=>{if(active)setMeeting(data.meeting)})
      .catch(e=>{if(active)setError(e instanceof Error?e.message:'Meeting details could not be loaded.')})
    return()=>{active=false}
  },[selectedId,meetings])

  async function createMeeting(event:FormEvent){
    event.preventDefault();if(!canManage||saving)return
    setSaving(true);setError('');setNotice('')
    try{
      const chosen=eligible.filter(item=>selectedUsers[item.userId]).map(item=>({
        attendeeType:'human',userId:item.userId,displayName:item.displayName,roleTitle:'Human participant',
        isVotingMember:roomType==='formal_board'&&Boolean(votingUsers[item.userId]),
      }))
      if(!chosen.some(item=>item.userId===user.id))chosen.push({attendeeType:'human',userId:user.id,displayName:user.displayName,roleTitle:'Meeting organiser',isVotingMember:false})
      const ai=aiAdvisers.split(',').map(value=>value.trim()).filter(Boolean).map(displayName=>({attendeeType:'ai_employee',displayName,roleTitle:'AI adviser',isVotingMember:false}))
      const agendaItems=agendaDraft.split(/\r?\n/).map(value=>value.trim()).filter(Boolean).map(title=>({title}))
      const body={
        roomType,title,meetingAt:new Date(meetingAt).toISOString(),timezone,quorumRequired:roomType==='formal_board'?quorum:0,
        agendaSummary,attendees:[...chosen,...ai],agendaItems,
      }
      const result=await api<{meeting:Meeting}>('/api/boardroom/meetings',{method:'POST',body:JSON.stringify(body)})
      setNotice('Meeting scheduled. Formal voting is restricted to identified human voting members who are marked present.')
      setTitle('');setAgendaSummary('');setSelectedId(result.meeting.id);await load()
    }catch(e){setError(e instanceof Error?e.message:'Meeting could not be scheduled.')}
    finally{setSaving(false)}
  }

  async function mutate(url:string,body:Record<string,unknown>,success:string){
    if(saving)return
    setSaving(true);setError('');setNotice('')
    try{await api(url,{method:url.endsWith('/status')||url.endsWith('/attendance')?'PATCH':'POST',body:JSON.stringify(body)});setNotice(success);await load()}
    catch(e){setError(e instanceof Error?e.message:'Boardroom action failed.')}
    finally{setSaving(false)}
  }

  async function proposeResolution(event:FormEvent){
    event.preventDefault()
    if(!meeting||!resolutionTitle.trim()||!resolutionMotion.trim())return
    await mutate('/api/boardroom/meetings/'+meeting.id+'/resolutions',{title:resolutionTitle,motion:resolutionMotion,agendaItemId:resolutionAgenda||undefined},'Resolution added to the meeting.')
    setResolutionTitle('');setResolutionMotion('');setResolutionAgenda('')
  }

  async function finishMeeting(event:FormEvent){
    event.preventDefault();if(!meeting||!minutes.trim())return
    await mutate('/api/boardroom/meetings/'+meeting.id+'/complete',{minutes},'Meeting completed and minutes archived.')
    setMinutes('')
  }

  const myAttendee=meeting?.attendees.find(item=>item.userId===user.id)
  const canVote=Boolean(meeting?.roomType==='formal_board'&&meeting.status==='in_session'&&myAttendee?.isVotingMember===1&&myAttendee.attendanceStatus==='present')

  if(!canRead)return <section className="boardroom-module"><h1>Boardroom</h1><p>Your account does not have permission to access Boardroom records.</p></section>
  return <section className="boardroom-module">
    <header className="boardroom-heading"><div><span>GOVERNANCE · HUMAN OVERSIGHT · AI ADVISORY</span><h1>Boardroom</h1><p>Run AI executive sessions and formal human board meetings with controlled attendance, quorum, resolutions and immutable votes.</p></div><button type="button" onClick={()=>{setLoading(true);void load()}} disabled={loading}>Refresh</button></header>
    {error&&<div className="boardroom-error" role="alert">{error}</div>}
    {notice&&<div className="boardroom-notice" role="status">{notice}</div>}
    <div className="boardroom-grid">
      <aside className="boardroom-sidebar">
        {canManage&&<form className="boardroom-create" onSubmit={createMeeting}>
          <h2>Schedule a meeting</h2>
          <label>Meeting title<input value={title} onChange={event=>setTitle(event.target.value)} required maxLength={180}/></label>
          <label>Meeting type<select value={roomType} onChange={event=>setRoomType(event.target.value as 'formal_board'|'ai_executive')}><option value="formal_board">Formal Board of Directors</option><option value="ai_executive">AI Executive Management</option></select></label>
          <label>Date and time<input type="datetime-local" value={meetingAt} onChange={event=>setMeetingAt(event.target.value)} required/></label>
          <label>Timezone<input value={timezone} onChange={event=>setTimezone(event.target.value)} required/></label>
          {roomType==='formal_board'&&<label>Quorum required<input type="number" min={1} max={100} value={quorum} onChange={event=>setQuorum(Number(event.target.value))}/></label>}
          <label>Agenda summary<textarea value={agendaSummary} onChange={event=>setAgendaSummary(event.target.value)} rows={2}/></label>
          <label>Agenda items <small>One item per line</small><textarea value={agendaDraft} onChange={event=>setAgendaDraft(event.target.value)} rows={4} required/></label>
          <label>AI advisers <small>Comma-separated names; advisory only</small><input value={aiAdvisers} onChange={event=>setAiAdvisers(event.target.value)}/></label>
          <div className="boardroom-invitees"><strong>Human attendees</strong>{eligible.map(item=><div key={item.userId}><label><input type="checkbox" checked={Boolean(selectedUsers[item.userId])} onChange={event=>setSelectedUsers(current=>({...current,[item.userId]:event.target.checked}))}/>{item.displayName}</label>
            {roomType==='formal_board'&&selectedUsers[item.userId]&&<label className="boardroom-voting"><input type="checkbox" checked={Boolean(votingUsers[item.userId])} onChange={event=>setVotingUsers(current=>({...current,[item.userId]:event.target.checked}))}/>Voting member</label>}
          </div>)}</div>
          <button type="submit" disabled={saving||!title.trim()}>{saving?'Saving…':'Schedule meeting'}</button>
        </form>}
        <div className="boardroom-meeting-list"><h2>Meeting archive</h2>{loading?<p>Loading meetings…</p>:meetings.length===0?<p>No meetings scheduled yet.</p>:meetings.map(item=><button key={item.id} className={selectedId===item.id?'selected':''} onClick={()=>setSelectedId(item.id)}><strong>{item.title}</strong><small>{item.roomType==='formal_board'?'Formal Board':'AI Executive'} · {new Date(item.meetingAt).toLocaleString()}</small><span>{item.status.replaceAll('_',' ')} · {item.roomType==='formal_board'?(item.quorumMet?'Quorum met':'Quorum pending'):'Advisory session'}</span></button>)}</div>
      </aside>
      <main className="boardroom-detail">
        {!meeting?<div className="boardroom-empty">{loading?'Loading selected meeting…':'Select a meeting to review its agenda and governance record.'}</div>:<>
          <div className="boardroom-detail-head"><div><span className="boardroom-kind">{meeting.roomType==='formal_board'?'FORMAL HUMAN BOARD':'AI EXECUTIVE SESSION'}</span><h2>{meeting.title}</h2><p>{new Date(meeting.meetingAt).toLocaleString()} · {meeting.timezone}</p></div><span className={'boardroom-status status-'+meeting.status}>{meeting.status.replaceAll('_',' ')}</span></div>
          {meeting.agendaSummary&&<p className="boardroom-agenda-summary">{meeting.agendaSummary}</p>}
          <div className="boardroom-metrics"><article><small>Attendees</small><strong>{meeting.attendeeCount}</strong></article><article><small>Voting members present</small><strong>{meeting.presentVotingCount}</strong></article><article><small>Quorum</small><strong>{meeting.roomType==='formal_board'?meeting.presentVotingCount+'/'+meeting.quorumRequired:'Not applicable'}</strong></article></div>
          {canManage&&meeting.status==='scheduled'&&<button type="button" onClick={()=>void mutate('/api/boardroom/meetings/'+meeting.id+'/status',{status:'in_session'},'Meeting is now in session.')}>Start meeting</button>}
          <section className="boardroom-section"><h3>Attendance register</h3>{meeting.attendees.map(item=><article key={item.id}><div><strong>{item.displayName}</strong><small>{item.roleTitle||item.attendeeType.replaceAll('_',' ')} · {item.attendeeType==='ai_employee'?'AI adviser':item.isVotingMember?'Human voting member':'Human participant'}</small></div><span className={'boardroom-attendance attendance-'+item.attendanceStatus}>{item.attendanceStatus}</span>{canManage&&meeting.status!=='completed'&&meeting.status!=='cancelled'&&<select value={item.attendanceStatus} onChange={event=>void mutate('/api/boardroom/meetings/'+meeting.id+'/attendees/'+item.id+'/attendance',{attendanceStatus:event.target.value},'Attendance updated.')}><option value="invited">Invited</option><option value="accepted">Accepted</option><option value="present">Present</option><option value="absent">Absent</option><option value="declined">Declined</option></select>}</article>)}</section>
          <section className="boardroom-section"><h3>Agenda</h3>{meeting.agendaItems.map(item=><article key={item.id}><div><strong>{item.position}. {item.title}</strong>{item.description&&<small>{item.description}</small>}</div>{canManage&&meeting.status==='in_session'?<select aria-label={'Agenda status for '+item.title} value={item.status} disabled={saving} onChange={event=>void mutate('/api/boardroom/meetings/'+meeting.id+'/agenda/'+item.id+'/status',{status:event.target.value},'Agenda item status updated.') }><option value="pending">Pending</option><option value="discussed">Discussed</option><option value="deferred">Deferred</option></select>:<span>{item.status}</span>}</article>)}</section>
          <section className="boardroom-section"><h3>Resolutions and decisions</h3>{meeting.resolutions.map(item=><article key={item.id} className="boardroom-resolution"><div><strong>{item.title}</strong><p>{item.motion}</p><small>{item.votesFor} for · {item.votesAgainst} against · {item.abstentions} abstain · {item.totalVotes} vote(s)</small><span className={'boardroom-status status-'+item.status}>{item.status}</span></div>
            {canVote&&item.status==='proposed'&&<div className="boardroom-vote-actions">{(['for','against','abstain'] as const).map(choice=><button key={choice} type="button" disabled={saving} onClick={()=>void mutate('/api/boardroom/resolutions/'+item.id+'/votes',{voteChoice:choice},'Your human board vote was recorded.')}>{choice}</button>)}</div>}
            {item.votes.map(vote=><small key={vote.voterUserId}>{vote.voterName}: {vote.voteChoice}</small>)}
          </article>)}{meeting.resolutions.length===0&&<p>No resolutions have been proposed.</p>}
          {canManage&&meeting.status==='in_session'&&<form className="boardroom-inline-form" onSubmit={proposeResolution}><h4>Propose a resolution</h4><input value={resolutionTitle} onChange={event=>setResolutionTitle(event.target.value)} placeholder="Resolution title" required/><textarea value={resolutionMotion} onChange={event=>setResolutionMotion(event.target.value)} placeholder="Exact motion for decision" required/><select value={resolutionAgenda} onChange={event=>setResolutionAgenda(event.target.value)}><option value="">No linked agenda item</option>{meeting.agendaItems.map(item=><option key={item.id} value={item.id}>{item.position}. {item.title}</option>)}</select><button disabled={saving}>Add resolution</button></form>}
          </section>
          {meeting.status==='in_session'&&canManage&&<form className="boardroom-inline-form" onSubmit={finishMeeting}><h3>Complete meeting and archive minutes</h3><textarea value={minutes} onChange={event=>setMinutes(event.target.value)} rows={5} placeholder="Record minutes, key discussion points, decisions and action owners…" required/><button disabled={saving||!minutes.trim()}>Complete meeting</button></form>}
          {meeting.status==='completed'&&<section className="boardroom-section"><h3>Approved meeting minutes</h3><p className="boardroom-minutes">{meeting.minutes}</p></section>}
          <section className="boardroom-section"><h3>Immutable governance event history</h3>{meeting.events.map(event=><article key={event.id}><div><strong>{event.eventType.replaceAll('_',' ')}</strong><small>By {event.actorName} · {new Date(event.occurredAt).toLocaleString()}</small></div></article>)}</section>
        </>}
      </main>
    </div>
  </section>
}
