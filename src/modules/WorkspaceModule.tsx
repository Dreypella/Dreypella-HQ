import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import type { AuthenticatedUser } from '../auth/types'
import './WorkspaceModule.css'
import FinanceLedgerPanel from './FinanceLedgerPanel'

const localDateKey=(date:Date)=>date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0')
const TODAY_LOCAL=localDateKey(new Date())
const THIRTY_DAYS_AHEAD_LOCAL=localDateKey(new Date(Date.now()+30*86400000))

type ModuleKey = 'executive-office'|'finance'|'sales-crm'|'marketing'|'hr'|'projects'|'research'|'reports'|'company-memory'|'investment'|'legal-compliance'|'business-divisions'|'operations'|'customer-relations'
type RecordItem = { id:string; title:string; summary:string; status:string; priority:string; ownerId:string|null; createdAt:string; updatedAt:string; payload:Record<string,unknown> }
type Approval = { id:string; moduleKey:string; actionDescription:string; riskLevel:string; requestedBy:string; requesterName:string; status:string; decisionReason:string; createdAt:string; reviewedAt:string|null; reviewerName:string|null }
type Notification = { id:string; title:string; message:string; category:string; targetType:string|null; targetId:string|null; createdAt:string; readAt:string|null }
type AuditEvent = { id:string; source:string; subjectId:string; actorId:string; eventType:string; reason:string; occurredAt:string }
type RecordEvent = { id:string; actorId:string; eventType:string; reason:string; occurredAt:string; previousState:Record<string,unknown>|null; newState:Record<string,unknown> }

const modules: Record<string,ModuleKey> = {
  'Executive Office':'executive-office','Finance':'finance','Sales & CRM':'sales-crm','Marketing':'marketing','Human Resources':'hr',
  'Tasks & Projects':'projects','Research Centre':'research','Company Reports':'reports','Company Memory':'company-memory',
  'Investment Intelligence':'investment','Legal & Compliance':'legal-compliance','Business Divisions':'business-divisions',
  'Operations':'operations','Customer Relations':'customer-relations',
}
const label = (value:string) => value.replaceAll('_',' ').replaceAll('-',' ')
const statusTransitions:Record<string,string[]>={open:['in_progress','blocked','archived'],in_progress:['open','blocked','completed','archived'],blocked:['open','in_progress','archived'],completed:['archived'],awaiting_approval:[],archived:[]}
type DetailField={key:string;label:string;placeholder?:string;type?:string;options?:{value:string;label:string}[]}
const detailFields:Record<ModuleKey,DetailField[]> = {
 'executive-office':[{key:'priorityArea',label:'Priority area',placeholder:'Strategic, operational, people…'},{key:'stakeholders',label:'Stakeholders',placeholder:'Teams or people involved'},{key:'decisionRequiredBy',label:'Decision deadline',type:'date'}],
 finance:[{key:'entryType',label:'Entry type',options:[{value:'income',label:'Income'},{value:'expense',label:'Expense'},{value:'budget',label:'Budget allocation'},{value:'payable',label:'Payable'},{value:'receivable',label:'Receivable'},{value:'transfer',label:'Transfer'},{value:'journal_entry',label:'Journal entry'}]},{key:'amount',label:'Amount',type:'number',placeholder:'0.00'},{key:'currency',label:'Currency',placeholder:'NGN, USD…'},{key:'dueDate',label:'Due date',type:'date'}],
 'sales-crm':[{key:'contactName',label:'Contact name'},{key:'organisation',label:'Organisation'},{key:'email',label:'Email',type:'email'},{key:'phone',label:'Phone'},{key:'stage',label:'Sales stage',options:[{value:'lead',label:'Lead'},{value:'qualified',label:'Qualified'},{value:'proposal',label:'Proposal'},{value:'negotiation',label:'Negotiation'},{value:'won',label:'Won'},{value:'lost',label:'Lost'}]},{key:'dealValue',label:'Deal value',type:'number',placeholder:'0.00'},{key:'currency',label:'Currency',placeholder:'NGN, USD…'},{key:'nextFollowUp',label:'Next follow-up',type:'date'}],
 marketing:[{key:'channel',label:'Channel',options:[{value:'social_media',label:'Social media'},{value:'email',label:'Email'},{value:'events',label:'Events'},{value:'search',label:'Search'},{value:'partnerships',label:'Partnerships'},{value:'other',label:'Other'}]},{key:'campaignType',label:'Campaign type',options:[{value:'brand_awareness',label:'Brand awareness'},{value:'lead_generation',label:'Lead generation'},{value:'product_launch',label:'Product launch'},{value:'retention',label:'Customer retention'},{value:'community',label:'Community engagement'}]},{key:'targetAudience',label:'Target audience'},{key:'budget',label:'Planned budget',type:'number'},{key:'currency',label:'Currency',placeholder:'NGN, USD…'},{key:'launchDate',label:'Launch date',type:'date'},{key:'endDate',label:'End date',type:'date'}],
 hr:[{key:'recordType',label:'HR record type',options:[{value:'recruitment',label:'Recruitment'},{value:'onboarding',label:'Onboarding'},{value:'performance_review',label:'Performance review'},{value:'leave_request',label:'Leave request'},{value:'training',label:'Training'},{value:'disciplinary_review',label:'Disciplinary review'},{value:'offboarding',label:'Offboarding'}]},{key:'staffName',label:'Staff member'},{key:'position',label:'Position'},{key:'department',label:'Department'},{key:'effectiveDate',label:'Effective date',type:'date'},{key:'reviewDate',label:'Next review date',type:'date'}],
 projects:[{key:'projectCode',label:'Project code'},{key:'sponsor',label:'Project sponsor'},{key:'startDate',label:'Start date',type:'date'},{key:'targetDate',label:'Target date',type:'date'},{key:'outcome',label:'Expected outcome'}],
 research:[{key:'subject',label:'Research subject'},{key:'sources',label:'Key sources'},{key:'confidence',label:'Confidence / evidence level'},{key:'reviewDate',label:'Review date',type:'date'}],
 reports:[{key:'reportingPeriod',label:'Reporting period'},{key:'audience',label:'Intended audience'},{key:'preparedBy',label:'Prepared by'},{key:'dueDate',label:'Due date',type:'date'}],
 'company-memory':[{key:'memoryType',label:'Memory type',placeholder:'Decision, policy, milestone…'},{key:'source',label:'Source / reference'},{key:'owner',label:'Record owner'},{key:'reviewDate',label:'Review date',type:'date'}],
 investment:[{key:'asset',label:'Asset / opportunity'},{key:'thesis',label:'Investment thesis'},{key:'amount',label:'Proposed exposure',type:'number'},{key:'currency',label:'Currency'},{key:'riskLevel',label:'Risk level',options:[{value:'low',label:'Low'},{value:'moderate',label:'Moderate'},{value:'high',label:'High'},{value:'critical',label:'Critical'}]},{key:'investmentStage',label:'Investment stage',options:[{value:'idea',label:'Idea'},{value:'research',label:'Research'},{value:'due_diligence',label:'Due diligence'},{value:'approval',label:'Awaiting approval'},{value:'monitoring',label:'Monitoring'},{value:'exited',label:'Exited'}]},{key:'horizon',label:'Time horizon'}],
 'legal-compliance':[{key:'jurisdiction',label:'Jurisdiction'},{key:'documentType',label:'Document / obligation type',options:[{value:'contract',label:'Contract'},{value:'policy',label:'Policy'},{value:'regulatory_filing',label:'Regulatory filing'},{value:'license',label:'Licence / permit'},{value:'tax',label:'Tax obligation'},{value:'other',label:'Other'}]},{key:'counterparty',label:'Counterparty'},{key:'deadline',label:'Deadline',type:'date'},{key:'counsel',label:'Reviewing counsel'}],
 'business-divisions':[{key:'division',label:'Business division'},{key:'owner',label:'Division owner'},{key:'businessStage',label:'Business stage'},{key:'targetLaunch',label:'Target launch',type:'date'}],
 operations:[{key:'process',label:'Process / procedure'},{key:'service',label:'Service area'},{key:'location',label:'Location'},{key:'owner',label:'Responsible owner'},{key:'startDate',label:'Start date',type:'date'},{key:'targetDate',label:'Target date',type:'date'},{key:'sla',label:'Service level target'}],
 'customer-relations':[{key:'customer',label:'Customer / account'},{key:'channel',label:'Contact channel',options:[{value:'email',label:'Email'},{value:'phone',label:'Phone'},{value:'chat',label:'Chat'},{value:'social_media',label:'Social media'},{value:'in_person',label:'In person'}]},{key:'caseType',label:'Case type',options:[{value:'complaint',label:'Complaint'},{value:'inquiry',label:'Inquiry'},{value:'refund',label:'Refund request'},{value:'technical',label:'Technical issue'},{value:'support',label:'Support'},{value:'feedback',label:'Feedback'}]},{key:'responseDue',label:'Response due',type:'date'}],
}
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
  const [approvalQuery,setApprovalQuery]=useState('')
  const [auditQuery,setAuditQuery]=useState('')
  const [auditSource,setAuditSource]=useState('all')
  const [notificationFilter,setNotificationFilter]=useState('all')
  const [reference,setReference]=useState('')
  const [counterparty,setCounterparty]=useState('')
  const [details,setDetails]=useState<Record<string,string>>({})
  const [approvalWorkItemId,setApprovalWorkItemId]=useState('')
  const key=modules[active]
  const fields=key?detailFields[key]:[]
  const canCreate=Boolean(key&&(user.permissions.includes('workspace.'+key+'.create')||user.permissions.includes('workspace.'+key+'.manage')))
  const canManage=Boolean(key&&user.permissions.includes('workspace.'+key+'.manage'))
  const canRequest=user.permissions.includes('hq.approvals.request')
  const canDecide=user.permissions.includes('hq.approvals.decide')
  const isApprovals=active==='Approvals'
  const isNotifications=active==='Notifications'
  const isAudit=active==='Audit & Governance'
  const [audit,setAudit]=useState<AuditEvent[]>([])
  const [expandedRecordId,setExpandedRecordId]=useState('')
  const [statusReasons,setStatusReasons]=useState<Record<string,string>>({})
  const [recordEvents,setRecordEvents]=useState<RecordEvent[]>([])
  const [eventsLoading,setEventsLoading]=useState(false)
  const visibleRecords=useMemo(()=>records.filter(record=>(record.title+' '+record.summary+' '+record.status+' '+record.priority+' '+JSON.stringify(record.payload)).toLowerCase().includes(query.toLowerCase())),[records,query])
  const visibleAudit=useMemo(()=>audit.filter(event=>(auditSource==='all'||event.source===auditSource)&&(event.eventType+' '+event.subjectId+' '+event.actorId+' '+event.reason).toLowerCase().includes(auditQuery.toLowerCase())),[audit,auditSource,auditQuery])
  const visibleApprovals=useMemo(()=>approvals.filter(item=>(item.actionDescription+' '+item.moduleKey+' '+item.requesterName+' '+item.status+' '+item.riskLevel).toLowerCase().includes(approvalQuery.toLowerCase())),[approvals,approvalQuery])
  const crmMetrics=useMemo(()=>{
    if(key!=='sales-crm')return null
    const open=records.filter(record=>!['won','lost'].includes(String(record.payload.stage||'').toLowerCase()))
    const won=records.filter(record=>String(record.payload.stage||'').toLowerCase()==='won')
    const today=TODAY_LOCAL
    const overdue=records.filter(record=>{const due=String(record.payload.nextFollowUp||'');return due&&due<today&&!['won','lost'].includes(String(record.payload.stage||'').toLowerCase())})
    return {total:records.length,open:open.length,won:won.length,overdue:overdue.length}
  },[key,records])
  const moduleInsights=useMemo(()=>{
    if(!key)return []
    const today=TODAY_LOCAL,future=THIRTY_DAYS_AHEAD_LOCAL
    const open=records.filter(record=>!['completed','archived'].includes(record.status))
    const overdue=(field:string)=>records.filter(record=>{const due=String(record.payload[field]||'');return due&&due<today&&!['completed','archived'].includes(record.status)})
    const dueSoon=(field:string)=>records.filter(record=>{const due=String(record.payload[field]||'');return due>=today&&due<=future&&!['completed','archived'].includes(record.status)})
    const count=(label:string,value:number)=>({label,value,detail:'Based on current filtered records'})
    if(key==='hr')return [count('HR records',records.length),count('Open HR actions',open.length),count('Reviews overdue',records.filter(record=>record.payload.recordType==='performance_review'&&Boolean(record.payload.reviewDate)&&String(record.payload.reviewDate)<today&&record.status!=='completed').length),count('Onboarding records',records.filter(record=>record.payload.recordType==='onboarding').length)]
    if(key==='marketing')return [count('Campaign records',records.length),count('Upcoming launches',dueSoon('launchDate').length),count('Active campaigns',records.filter(record=>record.status==='in_progress').length),count('Completed campaigns',records.filter(record=>record.status==='completed').length)]
    if(key==='legal-compliance')return [count('Obligations tracked',records.length),count('Overdue deadlines',overdue('deadline').length),count('Due in 30 days',dueSoon('deadline').length),count('Awaiting approval',records.filter(record=>record.status==='awaiting_approval').length)]
    if(key==='customer-relations')return [count('Customer cases',records.length),count('Open cases',open.length),count('Overdue responses',overdue('responseDue').length),count('Resolved cases',records.filter(record=>record.status==='completed').length)]
    if(key==='operations')return [count('Operational records',records.length),count('Active processes',open.length),count('Overdue targets',overdue('targetDate').length),count('Awaiting approval',records.filter(record=>record.status==='awaiting_approval').length)]
    if(key==='projects')return [count('Projects tracked',records.length),count('Active projects',open.length),count('Overdue targets',overdue('targetDate').length),count('Completed projects',records.filter(record=>record.status==='completed').length)]
    if(key==='investment')return [count('Opportunities tracked',records.length),count('High / critical risk',records.filter(record=>['high','critical'].includes(String(record.payload.riskLevel||''))).length),count('Awaiting approval',records.filter(record=>record.payload.investmentStage==='approval'||record.status==='awaiting_approval').length),count('Under monitoring',records.filter(record=>record.payload.investmentStage==='monitoring').length)]
    return []
  },[key,records])
  const financeTotals=useMemo(()=>{
    if(key!=='finance')return []
    const totals=new Map<string,{currency:string;income:number;expense:number;incomeCount:number;expenseCount:number}>()
    for(const record of records){
      const currency=String(record.payload.currency||'').trim().toUpperCase()
      const type=String(record.payload.entryType||'').trim().toLowerCase()
      const amount=Number(record.payload.amount)
      if(!/^[A-Z]{3}$/.test(currency)||!Number.isFinite(amount)||amount<=0)continue
      if(!['income','expense'].includes(type))continue
      const row=totals.get(currency)||{currency,income:0,expense:0,incomeCount:0,expenseCount:0}
      if(type==='income'){row.income+=amount;row.incomeCount++}else{row.expense+=amount;row.expenseCount++}
      totals.set(currency,row)
    }
    return [...totals.values()].sort((a,b)=>a.currency.localeCompare(b.currency))
  },[key,records])
  const workspaceMetrics=useMemo(()=>[
    {label:'Total records',value:records.length,detail:'Saved in this workspace'},
    {label:'Active',value:records.filter(record=>!['completed','archived'].includes(record.status)).length,detail:'Open, progressing or blocked'},
    {label:'Urgent priority',value:records.filter(record=>record.priority==='urgent').length,detail:'Requires priority attention'},
    {label:'Awaiting approval',value:records.filter(record=>record.status==='awaiting_approval').length,detail:'Held for a human decision'},
  ],[records])


  const load=useCallback(async()=>{
    try{
      if(isApprovals){const data=await api<{approvals:Approval[]}>('/api/hq/approvals?status='+filter);setApprovals(data.approvals)}
      else if(isNotifications){const data=await api<{notifications:Notification[]}>('/api/hq/notifications'+(notificationFilter==='unread'?'?unread=true':''));setNotifications(data.notifications)}
      else if(isAudit){const data=await api<{events:AuditEvent[]}>('/api/hq/audit');setAudit(data.events)}
      else if(key){const data=await api<{records:RecordItem[]}>('/api/workspaces/'+key+'/records');setRecords(data.records)}
    }catch(e){setError(e instanceof Error?e.message:'Unable to load this workspace.')}
    finally{setLoading(false)}
  },[key,isApprovals,isNotifications,isAudit,filter,notificationFilter])
  useEffect(()=>{const timer=window.setTimeout(()=>{void load()},0);return()=>window.clearTimeout(timer)},[load])

  async function createRecord(event:FormEvent){
    event.preventDefault();if(!key||!title.trim()||saving)return
    setSaving(true);setError('')
    try{await api('/api/workspaces/'+key+'/records',{method:'POST',body:JSON.stringify({title,summary,priority,payload:{reference:reference.trim(),counterparty:counterparty.trim(),...Object.fromEntries(Object.entries(details).filter(([,value])=>value.trim()))}})});setTitle('');setSummary('');setPriority('normal');setReference('');setCounterparty('');setDetails({});await load()}
    catch(e){setError(e instanceof Error?e.message:'Record creation failed.')}finally{setSaving(false)}
  }
  async function changeStatus(record:RecordItem,status:string){
    const reason=statusReasons[record.id]?.trim()
    if(!reason){setError('Enter a specific reason before changing a record status.');return}
    setSaving(true);setError('')
    try{
      await api('/api/workspaces/'+key+'/records/'+encodeURIComponent(record.id),{method:'PATCH',body:JSON.stringify({status,reason})})
      setStatusReasons(v=>({...v,[record.id]:''}))
      await load()
    }catch(e){setError(e instanceof Error?e.message:'Status update failed.')}finally{setSaving(false)}
  }
  function exportRecords(){
    if(!key||visibleRecords.length===0)return
    const columns=['id','title','summary','status','priority','ownerId','reference','counterparty','payload','createdAt','updatedAt']
    const rows=visibleRecords.map(record=>columns.map(column=>{
      const value=column==='payload'?JSON.stringify(record.payload):column==='reference'||column==='counterparty'?record.payload[column]:record[column as keyof RecordItem]
      return '"'+String(value??'').replaceAll('"','""')+'"'
    }))
    const csv=[columns.join(','),...rows.map(row=>row.join(','))].join('\r\n')
    const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}))
    const link=document.createElement('a')
    link.href=url;link.download='dreypella-'+key+'-records.csv';link.click()
    window.setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  async function toggleRecordHistory(record:RecordItem){
    if(expandedRecordId===record.id){setExpandedRecordId('');setRecordEvents([]);return}
    setExpandedRecordId(record.id);setEventsLoading(true);setRecordEvents([]);setError('')
    try{const data=await api<{events:RecordEvent[]}>('/api/workspaces/'+key+'/records/'+encodeURIComponent(record.id)+'/events');setRecordEvents(data.events)}
    catch(e){setError(e instanceof Error?e.message:'Record history could not be loaded.')}
    finally{setEventsLoading(false)}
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
    <div className="hq-module-heading"><div><span className="eyebrow">DREYPELLA GROUP · OPERATING WORKSPACE</span><h1>{active}</h1><p>Structured records, accountable ownership and traceable decisions across the group.</p></div><button className="hq-refresh" onClick={()=>{setLoading(true);setError('');void load()}} disabled={loading}>↻ Refresh</button></div>
    {error&&<div className="hq-module-error" role="alert">{error}</div>}
    {key&&!loading&&<div className="hq-metrics" aria-label={active+' summary'}>{(moduleInsights.length?moduleInsights:workspaceMetrics).map(metric=><article className="hq-metric" key={metric.label}><span>{metric.label}</span><strong>{metric.value.toLocaleString()}</strong><small>{metric.detail}</small></article>)}</div>}
    {crmMetrics&&<div className="hq-metrics hq-crm-metrics" aria-label="Sales pipeline summary">{[{label:'Total opportunities',value:crmMetrics.total},{label:'Open pipeline',value:crmMetrics.open},{label:'Won',value:crmMetrics.won},{label:'Overdue follow-ups',value:crmMetrics.overdue}].map(metric=><article className="hq-metric" key={metric.label}><span>{metric.label}</span><strong>{metric.value.toLocaleString()}</strong><small>Based on CRM records in this workspace</small></article>)}</div>}
    {key==='finance'&&financeTotals.length>0&&<section className="hq-finance-summary"><div><strong>Workspace finance notes</strong><small>Planning records only. Official posted balances and reconciliations are shown in the general ledger below; no currency conversion is applied here.</small></div><div className="hq-finance-currencies">{financeTotals.map(item=><article key={item.currency}><strong>{item.currency}</strong><span>Income: {item.income.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})} ({item.incomeCount})</span><span>Expense: {item.expense.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})} ({item.expenseCount})</span><b>Net recorded: {(item.income-item.expense).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</b></article>)}</div></section>}
    {key==='finance'&&<FinanceLedgerPanel canManage={canManage}/> }
    {isAudit?<><div className="hq-module-toolbar"><div><strong>Immutable activity history</strong><p>{visibleAudit.length} of {audit.length} event(s) · Workspace changes, approval decisions, AI governance and security events.</p></div><input className="hq-record-search" value={auditQuery} onChange={e=>setAuditQuery(e.target.value)} placeholder="Search audit history…"/><select value={auditSource} onChange={e=>setAuditSource(e.target.value)}><option value="all">All sources</option><option value="work_item">Workspace</option><option value="task">Tasks & interventions</option><option value="governance">Governance</option><option value="security">Security</option><option value="workforce">Workforce</option><option value="user_admin">User administration</option><option value="department_membership">Department membership</option></select></div>{loading?<p className="hq-empty">Loading audit events…</p>:audit.length===0?<div className="hq-empty">No audit events recorded yet.</div>:visibleAudit.length===0?<div className="hq-empty">No audit events match this filter.</div>:<div className="hq-record-list">{visibleAudit.map(event=><article className="hq-record" key={event.id}><div className="hq-record-top"><span className="hq-state">{label(event.source)}</span><small>{dateLabel(event.occurredAt)}</small></div><h3>{label(event.eventType)}</h3><p>Subject: {event.subjectId} · Actor: {event.actorId||'System'}</p>{event.reason&&<small>{event.reason}</small>}</article>)}</div>}</>:isApprovals?<>
      <div className="hq-module-toolbar"><div><strong>Human approval queue</strong><p>{visibleApprovals.length} of {approvals.length} request(s) · High-impact actions remain blocked until an authorised human decides.</p></div><input className="hq-record-search" value={approvalQuery} onChange={e=>setApprovalQuery(e.target.value)} placeholder="Search approval requests…"/><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="pending">Pending</option><option value="all">All requests</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></div>
      {loading?<p className="hq-empty">Loading approval requests…</p>:approvals.length===0?<div className="hq-empty">No approval requests in this view.</div>:visibleApprovals.length===0?<div className="hq-empty">No approval requests match this search.</div>:<div className="hq-record-list">{visibleApprovals.map(item=><article className="hq-record" key={item.id}><div className="hq-record-top"><span className={'hq-risk risk-'+item.riskLevel}>{item.riskLevel} risk</span><span className={'hq-state state-'+item.status}>{label(item.status)}</span></div><h3>{item.actionDescription}</h3><p>Module: {label(item.moduleKey)} · Requested by {item.requesterName||'HQ user'} · {dateLabel(item.createdAt)}</p>{item.status==='pending'&&canDecide?<div className="hq-decision"><input value={decisionReason[item.id]||''} onChange={e=>setDecisionReason(v=>({...v,[item.id]:e.target.value}))} placeholder="Decision reason (required)"/><button disabled={saving} onClick={()=>void decide(item.id,'approved')}>Approve</button><button className="danger" disabled={saving} onClick={()=>void decide(item.id,'rejected')}>Reject</button></div>:item.decisionReason&&<small>Decision: {item.decisionReason}</small>}</article>)}</div>}
    </>:isNotifications?<><div className="hq-module-toolbar"><div><strong>Your notifications</strong><p>{notifications.length} notification(s) · Personal alerts and approval outcomes.</p></div><select value={notificationFilter} onChange={e=>setNotificationFilter(e.target.value)}><option value="all">All notifications</option><option value="unread">Unread only</option></select></div>{loading?<p className="hq-empty">Loading notifications…</p>:notifications.length===0?<div className="hq-empty">No notifications in this view.</div>:<div className="hq-record-list">{notifications.map(n=><article className={'hq-record '+(!n.readAt?'unread':'')} key={n.id}><div className="hq-record-top"><span>{label(n.category)}</span><small>{dateLabel(n.createdAt)}</small></div><h3>{n.title}</h3><p>{n.message}</p>{n.targetType&&n.targetId&&<small>Related item: {label(n.targetType)} · {n.targetId}</small>}{!n.readAt&&user.permissions.includes('hq.notifications.manage')&&<button className="hq-secondary" onClick={()=>void markRead(n.id)}>Mark as read</button>}</article>)}</div>}</>
    :<>{canCreate&&<form className="hq-create-form" onSubmit={createRecord}><div><strong>Create a {label(key||'HQ')} record</strong><p>Capture a decision, activity, opportunity, risk or work item for the permanent HQ record.</p></div><input value={title} onChange={e=>setTitle(e.target.value)} maxLength={180} placeholder="Record title" required/><textarea value={summary} onChange={e=>setSummary(e.target.value)} maxLength={5000} placeholder="Summary, context, next steps or supporting notes"/><div className="hq-form-grid"><input value={reference} onChange={e=>setReference(e.target.value)} maxLength={160} placeholder="Reference ID / document number (optional)"/><input value={counterparty} onChange={e=>setCounterparty(e.target.value)} maxLength={160} placeholder="Related person, customer or organisation (optional)"/>{fields.map(field=><label className="hq-detail-field" key={field.key}><span>{field.label}</span>{field.options?<select value={details[field.key]||''} onChange={e=>setDetails(v=>({...v,[field.key]:e.target.value}))}><option value="">Select {field.label.toLowerCase()}</option>{field.options.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select>:<input type={field.type||'text'} value={details[field.key]||''} onChange={e=>setDetails(v=>({...v,[field.key]:e.target.value}))} placeholder={field.placeholder||field.label} maxLength={180}/>}</label>)}</div><div className="hq-form-actions"><select value={priority} onChange={e=>setPriority(e.target.value)}><option value="low">Low priority</option><option value="normal">Normal priority</option><option value="high">High priority</option><option value="urgent">Urgent</option></select><button disabled={saving||!title.trim()}>{saving?'Saving…':'Save record'}</button></div></form>}
      {canRequest&&<form className="hq-create-form hq-approval-form" onSubmit={requestApproval}><div><strong>Request human approval</strong><p>Use for spending, contracts, legal commitments, external communications or production/security changes.</p></div>{approvalWorkItemId&&<p className="hq-linked-approval">Linked to a selected workspace record. <button type="button" onClick={()=>setApprovalWorkItemId('')}>Remove link</button></p>}<textarea value={approvalText} onChange={e=>setApprovalText(e.target.value)} placeholder="Describe the exact action requiring approval…" required/><div className="hq-form-actions"><select value={risk} onChange={e=>setRisk(e.target.value)}><option value="medium">Medium risk</option><option value="high">High risk</option><option value="critical">Critical risk</option></select><button disabled={saving||!approvalText.trim()}>Submit for approval</button></div></form>}
      <div className="hq-module-toolbar"><div><strong>Workspace records</strong><p>{visibleRecords.length} of {records.length} record(s) · Status and priority are tracked with an audit trail.</p></div><input className="hq-record-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search records…" aria-label="Search workspace records" /><button className="hq-secondary" onClick={exportRecords} disabled={visibleRecords.length===0}>Export CSV</button></div>
      {loading ? <p className="hq-empty">Loading records…</p> : records.length === 0 ? <div className="hq-empty">No records yet. Create the first record above when you have the appropriate permission.</div> : visibleRecords.length === 0 ? <div className="hq-empty">No records match this search.</div> : (
        <div className="hq-record-list">
          {visibleRecords.map(record => (
            <article className="hq-record" key={record.id}>
              <div className="hq-record-top"><span className={'hq-state state-' + record.status}>{label(record.status)}</span><span className={'hq-priority priority-' + record.priority}>{record.priority} priority</span></div>
              <h3>{record.title}</h3>
              {record.summary && <p>{record.summary}</p>}
              {Object.entries(record.payload).some(([, value]) => value !== '' && value !== null && value !== undefined) && <p className="hq-record-meta">{Object.entries(record.payload).filter(([, value]) => value !== '' && value !== null && value !== undefined).map(([field, value]) => <span key={field}>{label(field)}: {String(value)}</span>)}</p>}
              <small>Created {dateLabel(record.createdAt)} · Updated {dateLabel(record.updatedAt)}</small>
              <div className="hq-record-actions">
                <button className="hq-secondary" onClick={() => void toggleRecordHistory(record)}>{expandedRecordId === record.id ? 'Hide history' : 'View history'}</button>
                {canRequest && <button className="hq-secondary" onClick={() => { setApprovalWorkItemId(record.id); setApprovalText('Approval requested for: ' + record.title + '. '); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>Request approval</button>}
                {canManage && record.status !== 'archived' && record.status !== 'awaiting_approval' && <><input className="hq-status-reason" aria-label={'Reason for changing '+record.title} value={statusReasons[record.id]||''} onChange={e=>setStatusReasons(v=>({...v,[record.id]:e.target.value}))} placeholder="Reason required for status change" maxLength={1000}/><select value={record.status} disabled={saving || !statusReasons[record.id]?.trim()} onChange={e => void changeStatus(record, e.target.value)} aria-label={'Change status for '+record.title}><option value={record.status}>{label(record.status)}</option>{(statusTransitions[record.status]||[]).map(status => <option key={status} value={status}>{label(status)}</option>)}</select></>}
              </div>
              {expandedRecordId === record.id ? (
                <div className="hq-record-history">
                  {eventsLoading ? <small>Loading history…</small> : recordEvents.length === 0 ? <small>No history events recorded.</small> : (
                    recordEvents.map(event => (
                      <div key={event.id}>
                        <strong>{label(event.eventType)}</strong>
                        <small>{dateLabel(event.occurredAt)} · {event.actorId}</small>
                        {event.previousState?.status && event.newState.status && <small>{label(String(event.previousState.status))} → {label(String(event.newState.status))}</small>}
                        {event.reason && <p>{event.reason}</p>}
                      </div>
                    ))
                  )}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </>}
    <div className="hq-governance-note"><strong>Governance boundary</strong><span>Recording work does not execute it. This workspace does not move funds, sign contracts, make legal filings, publish externally or alter production systems. Those actions require separate, explicit human authorisation and properly connected integrations.</span></div>
  </section>
}
