import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import type { AuthenticatedUser } from '../auth/types'
import './WorkspaceModule.css'

type ModuleKey = 'executive-office'|'finance'|'sales-crm'|'marketing'|'hr'|'projects'|'research'|'reports'|'company-memory'|'investment'|'legal-compliance'|'business-divisions'|'operations'|'customer-relations'
type RecordItem = { id:string; title:string; summary:string; status:string; priority:string; ownerId:string|null; createdAt:string; updatedAt:string; payload:Record<string,unknown> }
type Approval = { id:string; moduleKey:string; actionDescription:string; riskLevel:string; requestedBy:string; requesterName:string; status:string; decisionReason:string; createdAt:string; reviewedAt:string|null; reviewerName:string|null }
type Notification = { id:string; title:string; message:string; category:string; createdAt:string; readAt:string|null }
type AuditEvent = { id:string; source:string; subjectId:string; actorId:string; eventType:string; reason:string; occurredAt:string }

const modules: Record<string,ModuleKey> = {
  'Executive Office':'executive-office','Finance':'finance','Sales & CRM':'sales-crm','Marketing':'marketing','Human Resources':'hr',
  'Tasks & Projects':'projects','Research Centre':'research','Company Reports':'reports','Company Memory':'company-memory',
  'Investment Intelligence':'investment','Legal & Compliance':'legal-compliance','Business Divisions':'business-divisions',
  'Operations':'operations','Customer Relations':'customer-relations',
}
const label = (value:string) => value.replaceAll('_',' ').replaceAll('-',' ')
const dateLabel = (value:string) => new Date(value).toLocaleString()
async function api<T>(url:string, options?:RequestInit):Promise<T> {
  const response=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json',...(options?.headers||{})},...options})
  if(!response.ok){let message='The request could not be completed.';try{message=(await response.json()).error||message}catch{};throw new Error(message)}
  return response.json() as Promise<T>
}

export default function WorkspaceModule({active,user}:{active:string;user:AuthenticatedUser}) {
  const [records,setRecords]=useState<RecordItem[]>([])
  const [approvals,setApprovals]=useState<Approval[]>([])
  const [notifications,setNotifications]=useState<Notification[]>([])
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [title,setTitle]=useState('')
  const [summary,setSummary]=useState('')
  const [priority,setPriority]=useState('normal')
  const [filter,setFilter]=useState('pending')
  const [approvalText,setApprovalText]=useState('')
  const [risk,setRisk]=useState('high')
  const [decisionReason,setDecisionReason]=useState<Record<string,string>>({})
  const [query,setQuery]=useState('')
  const [reference,setReference]=useState('')
  const [counterparty,setCounterparty]=useState('')
  const [approvalWorkItemId,setApprovalWorkItemId]=useState('')
  const key=modules[active]
  const canCreate=user.permissions.includes('workspace.create')||user.permissions.includes('workspace.manage')
  const canManage=user.permissions.includes('workspace.manage')
  const canRequest=user.permissions.includes('hq.approvals.request')
  const canDecide=user.permissions.includes('hq.approvals.decide')
  const isApprovals=active==='Approvals'
  const isNotifications=active==='Notifications'
  const isAudit=active==='Audit & Governance'
  const [audit,setAudit]=useState<AuditEvent[]>([])
  const visibleRecords=useMemo(()=>records.filter(record=>(record.title+' '+record.summary+' '+record.status+' '+record.priority).toLowerCase().includes(query.toLowerCase())),[records,query])

  const load=useCallback(async()=>{
    setLoading(true);setError('')
    try{
      if(isApprovals){const data=await api<{approvals:Approval[]}>('/api/hq/approvals?status='+filter);setApprovals(data.approvals)}
      else if(isNotifications){const data=await api<{notifications:Notification[]}>('/api/hq/notifications');setNotifications(data.notifications)}
      else if(isAudit){const data=await api<{events:AuditEvent[]}>('/api/hq/audit');setAudit(data.events)}
      else if(key){const data=await api<{records:RecordItem[]}>('/api/workspaces/'+key+'/records');setRecords(data.records)}
    }catch(e){setError(e instanceof Error?e.message:'Unable to load this workspace.')}
    finally{setLoading(false)}
  },[key,isApprovals,isNotifications,isAudit,filter])
  useEffect(()=>{void load()},[load])

  async function createRecord(event:FormEvent){
    event.preventDefault();if(!key||!title.trim()||saving)return
    setSaving(true);setError('')
    try{await api('/api/workspaces/'+key+'/records',{method:'POST',body:JSON.stringify({title,summary,priority,payload:{reference:reference.trim(),counterparty:counterparty.trim()}})});setTitle('');setSummary('');setPriority('normal');setReference('');setCounterparty('');await load()}
    catch(e){setError(e instanceof Error?e.message:'Record creation failed.')}finally{setSaving(false)}
  }
  async function changeStatus(record:RecordItem,status:string){
    setSaving(true);setError('')
    try{await api('/api/workspaces/'+key+'/'+ 'records/'+encodeURIComponent(record.id),{method:'PATCH',body:JSON.stringify({status,reason:'Updated by authorised HQ user.'})});await load()}
    catch(e){setError(e instanceof Error?e.message:'Status update failed.')}finally{setSaving(false)}
  }
  async function requestApproval(event:FormEvent){
    event.preventDefault();if(!key||!approvalText.trim()||saving)return
    setSaving(true);setError('')
    try{await api('/api/hq/approvals',{method:'POST',body:JSON.stringify({moduleKey:key,actionDescription:approvalText,riskLevel:risk,workItemId:approvalWorkItemId||undefined})});setApprovalText('');setApprovalWorkItemId('');setFilter('pending');await load()}
    catch(e){setError(e instanceof Error?e.message:'Approval request failed.')}finally{setSaving(false)}
  }
  async function decide(id:string,decision:'approved'|'rejected'){
    const reason=decisionReason[id]?.trim();if(!reason){setError('A reason is required for every approval decision.');return}
    setSaving(true);setError('')
    try{await api('/api/hq/approvals/'+encodeURIComponent(id)+'/decision',{method:'POST',body:JSON.stringify({decision,reason})});await load()}
    catch(e){setError(e instanceof Error?e.message:'Decision failed.')}finally{setSaving(false)}
  }
  async function markRead(id:string){
    try{await api('/api/hq/notifications/'+encodeURIComponent(id)+'/read',{method:'POST',body:'{}'});await load()}
    catch(e){setError(e instanceof Error?e.message:'Could not mark notification read.')}
  }

  return <section className="hq-module">
    <div className="hq-module-heading"><div><span className="eyebrow">DREYPELLA GROUP · OPERATING WORKSPACE</span><h1>{active}</h1><p>Structured records, accountable ownership and traceable decisions across the group.</p></div><button className="hq-refresh" onClick={()=>void load()} disabled={loading}>↻ Refresh</button></div>
    {error&&<div className="hq-module-error" role="alert">{error}</div>}
    {isAudit?<><div className="hq-module-toolbar"><div><strong>Immutable activity history</strong><p>Workspace changes, approval decisions, AI governance and security events.</p></div></div>{loading?<p className="hq-empty">Loading audit events…</p>:audit.length===0?<div className="hq-empty">No audit events recorded yet.</div>:<div className="hq-record-list">{audit.map(event=><article className="hq-record" key={event.id}><div className="hq-record-top"><span className="hq-state">{label(event.source)}</span><small>{dateLabel(event.occurredAt)}</small></div><h3>{label(event.eventType)}</h3><p>Subject: {event.subjectId} · Actor: {event.actorId||'System'}</p>{event.reason&&<small>{event.reason}</small>}</article>)}</div>}</>:isApprovals?<>
      <div className="hq-module-toolbar"><div><strong>Human approval queue</strong><p>High-impact actions remain blocked until an authorised human decides.</p></div><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="pending">Pending</option><option value="all">All requests</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></div>
      {loading?<p className="hq-empty">Loading approval requests…</p>:approvals.length===0?<div className="hq-empty">No approval requests in this view.</div>:<div className="hq-record-list">{approvals.map(item=><article className="hq-record" key={item.id}><div className="hq-record-top"><span className={'hq-risk risk-'+item.riskLevel}>{item.riskLevel} risk</span><span className={'hq-state state-'+item.status}>{label(item.status)}</span></div><h3>{item.actionDescription}</h3><p>Module: {label(item.moduleKey)} · Requested by {item.requesterName||'HQ user'} · {dateLabel(item.createdAt)}</p>{item.status==='pending'&&canDecide?<div className="hq-decision"><input value={decisionReason[item.id]||''} onChange={e=>setDecisionReason(v=>({...v,[item.id]:e.target.value}))} placeholder="Decision reason (required)"/><button disabled={saving} onClick={()=>void decide(item.id,'approved')}>Approve</button><button className="danger" disabled={saving} onClick={()=>void decide(item.id,'rejected')}>Reject</button></div>:item.decisionReason&&<small>Decision: {item.decisionReason}</small>}</article>)}</div>}
    </>:isNotifications?<><div className="hq-module-toolbar"><div><strong>Your notifications</strong><p>Personal alerts and approval outcomes.</p></div></div>{loading?<p className="hq-empty">Loading notifications…</p>:notifications.length===0?<div className="hq-empty">No notifications yet.</div>:<div className="hq-record-list">{notifications.map(n=><article className={'hq-record '+(!n.readAt?'unread':'')} key={n.id}><div className="hq-record-top"><span>{label(n.category)}</span><small>{dateLabel(n.createdAt)}</small></div><h3>{n.title}</h3><p>{n.message}</p>{!n.readAt&&user.permissions.includes('hq.notifications.manage')&&<button className="hq-secondary" onClick={()=>void markRead(n.id)}>Mark as read</button>}</article>)}</div>}</>
    :<>{canCreate&&<form className="hq-create-form" onSubmit={createRecord}><div><strong>Create a {label(key||'HQ')} record</strong><p>Capture a decision, activity, opportunity, risk or work item for the permanent HQ record.</p></div><input value={title} onChange={e=>setTitle(e.target.value)} maxLength={180} placeholder="Record title" required/><textarea value={summary} onChange={e=>setSummary(e.target.value)} maxLength={5000} placeholder="Summary, context, next steps or supporting notes"/><div className="hq-form-grid"><input value={reference} onChange={e=>setReference(e.target.value)} maxLength={160} placeholder="Reference ID / document number (optional)"/><input value={counterparty} onChange={e=>setCounterparty(e.target.value)} maxLength={160} placeholder="Related person, customer or organisation (optional)"/></div><div className="hq-form-actions"><select value={priority} onChange={e=>setPriority(e.target.value)}><option value="low">Low priority</option><option value="normal">Normal priority</option><option value="high">High priority</option><option value="urgent">Urgent</option></select><button disabled={saving||!title.trim()}>{saving?'Saving…':'Save record'}</button></div></form>}
      {canRequest&&<form className="hq-create-form hq-approval-form" onSubmit={requestApproval}><div><strong>Request human approval</strong><p>Use for spending, contracts, legal commitments, external communications or production/security changes.</p></div>{approvalWorkItemId&&<p className="hq-linked-approval">Linked to a selected workspace record. <button type="button" onClick={()=>setApprovalWorkItemId('')}>Remove link</button></p>}<textarea value={approvalText} onChange={e=>setApprovalText(e.target.value)} placeholder="Describe the exact action requiring approval…" required/><div className="hq-form-actions"><select value={risk} onChange={e=>setRisk(e.target.value)}><option value="medium">Medium risk</option><option value="high">High risk</option><option value="critical">Critical risk</option></select><button disabled={saving||!approvalText.trim()}>Submit for approval</button></div></form>}
      <div className="hq-module-toolbar"><div><strong>Workspace records</strong><p>{visibleRecords.length} of {records.length} record(s) · Status and priority are tracked with an audit trail.</p></div><input className="hq-record-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search records…" aria-label="Search workspace records" /></div>
      {loading?<p className="hq-empty">Loading records…</p>:records.length===0?<div className="hq-empty">No records yet. Create the first record above when you have the appropriate permission.</div>:visibleRecords.length===0?<div className="hq-empty">No records match this search.</div>:<div className="hq-record-list">{visibleRecords.map(record=><article className="hq-record" key={record.id}><div className="hq-record-top"><span className={'hq-state state-'+record.status}>{label(record.status)}</span><span className={'hq-priority priority-'+record.priority}>{record.priority} priority</span></div><h3>{record.title}</h3>{record.summary&&<p>{record.summary}</p>}{(record.payload.reference||record.payload.counterparty)&&<p className="hq-record-meta">{record.payload.reference&&<span>Reference: {String(record.payload.reference)}</span>}{record.payload.counterparty&&<span>Related party: {String(record.payload.counterparty)}</span>}</p>}<small>Created {dateLabel(record.createdAt)} · Updated {dateLabel(record.updatedAt)}</small>{canRequest&&<button className="hq-secondary" onClick={()=>{setApprovalWorkItemId(record.id);setApprovalText('Approval requested for: '+record.title+'. ');window.scrollTo({top:0,behavior:'smooth'})}}>Request approval for this record</button>}{canManage&&<div className="hq-record-actions"><select value={record.status} disabled={saving||record.status==='archived'} onChange={e=>void changeStatus(record,e.target.value)}>{['open','in_progress','blocked','awaiting_approval','completed','archived'].map(s=><option key={s} value={s}>{label(s)}</option>)}</select></div>}</article>)}</div>}
    </>}
    <div className="hq-governance-note"><strong>Governance boundary</strong><span>Recording work does not execute it. This workspace does not move funds, sign contracts, make legal filings, publish externally or alter production systems. Those actions require separate, explicit human authorisation and properly connected integrations.</span></div>
  </section>
}
