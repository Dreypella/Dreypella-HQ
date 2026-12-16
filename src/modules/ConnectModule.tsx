import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { AuthenticatedUser } from '../auth/types'
import './ConnectModule.css'

type Conversation={id:string;conversationType:string;name:string;description:string;memberRole:string;memberCount:number;latestMessage:string|null;lastMessageAt:string|null}
type Message={id:string;conversationId:string;senderId:string;senderName:string;body:string;status:string;sentAt:string;editedAt:string|null}
type Meeting={id:string;title:string;description:string;organizerId:string;organizerName:string;scheduledStart:string;scheduledEnd:string;status:string;provider:string;recordingStatus:string;participantRole:string;attendanceStatus:string}
async function request<T>(path:string,init?:RequestInit):Promise<T>{
  const response=await fetch(path,{credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json',...(init?.headers||{})},...init})
  if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error(body.error||'Connect request failed.')}
  return response.json() as Promise<T>
}
const dateValue=(value:string)=>new Date(value).toLocaleString()

export default function ConnectModule({user}:{user:AuthenticatedUser}){
  const canManage=user.permissions.includes('connect.manage')
  const canSchedule=user.permissions.includes('connect.meetings.manage')
  const [conversations,setConversations]=useState<Conversation[]>([])
  const [meetings,setMeetings]=useState<Meeting[]>([])
  const [messages,setMessages]=useState<Message[]>([])
  const [activeId,setActiveId]=useState('')
  const [message,setMessage]=useState('')
  const [groupName,setGroupName]=useState('')
  const [memberIds,setMemberIds]=useState('')
  const [meetingTitle,setMeetingTitle]=useState('')
  const [meetingStart,setMeetingStart]=useState('')
  const [meetingEnd,setMeetingEnd]=useState('')
  const [meetingParticipants,setMeetingParticipants]=useState('')
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')

  const refresh=useCallback(async()=>{
    const [conversationData,meetingData]=await Promise.all([
      request<{conversations:Conversation[]}>('/api/connect/my-conversations'),
      request<{meetings:Meeting[]}>('/api/connect/my-meetings'),
    ])
    setConversations(conversationData.conversations)
    setMeetings(meetingData.meetings)
    if(!activeId&&conversationData.conversations.length)setActiveId(conversationData.conversations[0].id)
    if(activeId&&!conversationData.conversations.some(item=>item.id===activeId))setActiveId(conversationData.conversations[0]?.id||'')
  },[activeId])

  const refreshMessages=useCallback(async()=>{
    if(!activeId){setMessages([]);return}
    const data=await request<{messages:Message[]}>('/api/connect/conversations/'+encodeURIComponent(activeId)+'/messages')
    setMessages(data.messages)
  },[activeId])

  useEffect(()=>{
    let alive=true
    setLoading(true);setError('')
    refresh().catch(cause=>{if(alive)setError(cause instanceof Error?cause.message:'Unable to load Connect.')})
      .finally(()=>{if(alive)setLoading(false)})
    return()=>{alive=false}
  },[refresh])

  useEffect(()=>{
    let alive=true
    if(activeId)refreshMessages().catch(cause=>{if(alive)setError(cause instanceof Error?cause.message:'Unable to load messages.')})
    else setMessages([])
    return()=>{alive=false}
  },[activeId,refreshMessages])

  async function run(action:()=>Promise<unknown>,success:string){
    setSaving(true);setError('');setNotice('')
    try{await action();await refresh();if(activeId)await refreshMessages();setNotice(success)}
    catch(cause){setError(cause instanceof Error?cause.message:'Connect action failed.')}
    finally{setSaving(false)}
  }
  async function sendMessage(event:FormEvent){
    event.preventDefault()
    if(!activeId||!message.trim())return
    const body=message.trim()
    await run(async()=>{await request('/api/connect/conversations/'+encodeURIComponent(activeId)+'/messages',{method:'POST',body:JSON.stringify({body})});setMessage('')},'Message sent.')
  }
  async function createGroup(event:FormEvent){
    event.preventDefault()
    const ids=memberIds.split(',').map(value=>value.trim()).filter(Boolean)
    await run(async()=>{const result=await request<Conversation>('/api/connect/conversations',{method:'POST',body:JSON.stringify({conversationType:'group',name:groupName,memberIds:ids})});setGroupName('');setMemberIds('');setActiveId(result.id)},'Conversation created.')
  }
  async function createMeeting(event:FormEvent){
    event.preventDefault()
    const participants=meetingParticipants.split(',').map(value=>value.trim()).filter(Boolean)
    await run(async()=>{await request('/api/connect/meetings',{method:'POST',body:JSON.stringify({title:meetingTitle,scheduledStart:new Date(meetingStart).toISOString(),scheduledEnd:new Date(meetingEnd).toISOString(),participantIds:participants,conversationId:activeId||null})});setMeetingTitle('');setMeetingStart('');setMeetingEnd('');setMeetingParticipants('')},'Meeting scheduled. No video provider or recording is enabled.')
  }
  async function respond(meetingId:string,attendanceStatus:'accepted'|'declined'){
    await run(()=>request('/api/connect/meetings/'+encodeURIComponent(meetingId)+'/respond',{method:'POST',body:JSON.stringify({attendanceStatus})}),'Meeting response saved.')
  }

  const activeConversation=conversations.find(item=>item.id===activeId)
  return <section className="connect-module">
    <header className="connect-heading"><div><span className="connect-eyebrow">DREYPELLA CONNECT</span><h1>Internal collaboration</h1><p>Company conversations and scheduled meetings with access-controlled membership.</p></div><button onClick={()=>void Promise.all([refresh(),refreshMessages()])} disabled={loading||saving}>Refresh</button></header>
    <div className="connect-boundary"><strong>Current capability:</strong> authenticated text messaging and meeting scheduling. Messages refresh on demand; live presence, voice/video calls, file storage and recording are not enabled yet.</div>
    {error&&<div className="connect-alert error" role="alert">{error}</div>}
    {notice&&<div className="connect-alert success" role="status">{notice}</div>}
    {loading?<div className="connect-panel">Loading conversations…</div>:<div className="connect-layout">
      <aside className="connect-panel connect-sidebar"><div className="connect-panel-title"><h2>Conversations</h2><span>{conversations.length}</span></div>
        {conversations.length===0?<p className="connect-muted">You have not joined any conversations.</p>:conversations.map(item=><button key={item.id} className={'connect-conversation '+(activeId===item.id?'active':'')} onClick={()=>setActiveId(item.id)}><strong>{item.name||item.conversationType}</strong><small>{item.memberCount} members · {item.latestMessage||'No messages yet'}</small></button>)}
        {canManage&&<form className="connect-create" onSubmit={createGroup}><h3>Create group</h3><label>Group name<input required value={groupName} onChange={e=>setGroupName(e.target.value)} placeholder="Operations team"/></label><label>Member user IDs<input value={memberIds} onChange={e=>setMemberIds(e.target.value)} placeholder="Comma-separated user IDs"/></label><button disabled={saving||!groupName.trim()}>Create conversation</button></form>}
      </aside>
      <section className="connect-panel connect-chat">
        <div className="connect-panel-title"><div><h2>{activeConversation?.name||'Select a conversation'}</h2><p>{activeConversation?activeConversation.memberCount+' members · '+activeConversation.conversationType:'Messages are visible only to active members.'}</p></div></div>
        <div className="connect-messages">{messages.length===0?<p className="connect-muted">No messages in this conversation yet.</p>:messages.map(item=><article key={item.id} className={'connect-message '+(item.senderId===user.id?'mine':'')}><div><strong>{item.senderName}</strong><time>{dateValue(item.sentAt)}</time></div><p>{item.body}</p>{item.status==='edited'&&<small>Edited</small>}</article>)}</div>
        <form className="connect-send" onSubmit={sendMessage}><textarea value={message} onChange={e=>setMessage(e.target.value)} placeholder={activeId?'Write a message…':'Select a conversation first'} disabled={!activeId||saving} maxLength={20000}/><button disabled={!activeId||saving||!message.trim()}>{saving?'Sending…':'Send message'}</button></form>
      </section>
      <aside className="connect-panel connect-meetings"><div className="connect-panel-title"><h2>Meetings</h2><span>{meetings.length}</span></div>
        {meetings.length===0?<p className="connect-muted">No meetings scheduled for you.</p>:meetings.map(meeting=><article className="connect-meeting" key={meeting.id}><strong>{meeting.title}</strong><small>{dateValue(meeting.scheduledStart)}</small><small>Organizer: {meeting.organizerName}</small><span className="connect-tag">{meeting.attendanceStatus} · {meeting.status}</span><small>Provider: {meeting.provider} · Recording: {meeting.recordingStatus}</small>{meeting.attendanceStatus==='invited'&&<div className="connect-actions"><button onClick={()=>void respond(meeting.id,'accepted')} disabled={saving}>Accept</button><button className="secondary" onClick={()=>void respond(meeting.id,'declined')} disabled={saving}>Decline</button></div>}</article>)}
        {canSchedule&&<form className="connect-create" onSubmit={createMeeting}><h3>Schedule meeting</h3><label>Title<input required value={meetingTitle} onChange={e=>setMeetingTitle(e.target.value)}/></label><label>Start<input type="datetime-local" required value={meetingStart} onChange={e=>setMeetingStart(e.target.value)}/></label><label>End<input type="datetime-local" required value={meetingEnd} onChange={e=>setMeetingEnd(e.target.value)}/></label><label>Participant user IDs<input value={meetingParticipants} onChange={e=>setMeetingParticipants(e.target.value)} placeholder="Comma-separated user IDs"/></label><button disabled={saving||!meetingTitle.trim()}>Schedule meeting</button></form>}
      </aside>
    </div>}
  </section>
}
