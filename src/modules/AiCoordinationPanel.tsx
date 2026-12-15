import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import type { AuthenticatedUser } from '../auth/types'
import './AiCoordinationPanel.css'

type Item={id:string;taskId:string;sequenceNo:number;title:string;department:string;status:string;dueAt:string|null;specialistModule:string;specialistRole:string;assignedAiEmployeeId:string|null;latestRunStatus:string|null;latestOutput:string|null}
type Event={id:string;eventType:string;actorType:string;actorId:string;occurredAt:string;details:Record<string,unknown>}
type Plan={id:string;instruction:string;summary:string;risk_level:string;status:string;merged_output:string;items:Item[];dependencies:{taskId:string;dependsOnTaskId:string}[];events:Event[]}
async function api<T>(url:string,options?:RequestInit):Promise<T>{const response=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json'},...options});if(!response.ok){let message='Request failed.';try{message=(await response.json()).error||message}catch{}throw new Error(message)}return response.json() as Promise<T>}
export default function AiCoordinationPanel({user}:{user:AuthenticatedUser}){
 const [plans,setPlans]=useState<Plan[]>([]),[selectedId,setSelectedId]=useState(''),[instruction,setInstruction]=useState(''),[reason,setReason]=useState(''),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState('')
 const canRead=user.permissions.includes('ai.coordination.read'),canPlan=user.permissions.includes('ai.coordination.plan'),canApprove=user.permissions.includes('ai.coordination.approve'),canRun=user.permissions.includes('ai.coordination.run')
 const load=useCallback(async()=>{if(!canRead){setLoading(false);return}try{const data=await api<{plans:Plan[]}>('/api/ai/coordination/plans');setPlans(data.plans);setSelectedId(current=>data.plans.some(p=>p.id===current)?current:(data.plans[0]?.id||''))}catch(e){setError(e instanceof Error?e.message:'Could not load CEO coordination plans.')}finally{setLoading(false)}},[canRead])
 useEffect(()=>{void load()},[load])
 const selected=plans.find(p=>p.id===selectedId)||null
 const dependencyNames=useMemo(()=>new Map(selected?.items.map(item=>[item.taskId,item.title])||[]),[selected])
 async function createPlan(event:FormEvent){event.preventDefault();if(!instruction.trim()||saving)return;setSaving(true);setError('');try{const data=await api<{plan:Plan}>('/api/ai/coordination/plans',{method:'POST',body:JSON.stringify({instruction})});setInstruction('');await load();setSelectedId(data.plan.id)}catch(e){setError(e instanceof Error?e.message:'CEO planning failed.')}finally{setSaving(false)}}
 async function action(kind:'approval'|'run'|'synthesize',decision?:'approved'|'rejected'){
  if(!selected||saving)return
  if(kind==='approval'&&!reason.trim()){setError('A human review reason is required.');return}
  setSaving(true);setError('')
  try{
   const body=kind==='approval'?{decision,reason}:{}
   await api('/api/ai/coordination/plans/'+encodeURIComponent(selected.id)+'/'+kind,{method:'POST',body:JSON.stringify(body)})
   setReason('');await load()
  }catch(e){setError(e instanceof Error?e.message:'Coordination action failed.')}finally{setSaving(false)}
 }
 if(!canRead)return null
 const isFounderAuthority=user.roles.includes('Founder Authority')
 const canReviewSelected=canApprove&&selected
 const canRunPlan=selected&&['approved','running'].includes(selected.status)
 const canSynthesize=selected&&selected.status==='running'&&selected.items.length>0&&selected.items.every(item=>item.status==='completed'&&Boolean(item.latestOutput))
 return <section className="aic-panel">
  <div className="aic-heading"><div><span className="aic-eyebrow">EXECUTIVE COORDINATION</span><h2>AI CEO planning & delegation</h2><p>Turn an instruction into linked specialist workstreams, monitor delivery, and review a consolidated executive report.</p></div><button type="button" onClick={()=>{setLoading(true);setError('');void load()}} disabled={loading}>Refresh</button></div>
  {error&&<div className="aic-error" role="alert">{error}</div>}
  {canPlan&&<form className="aic-create" onSubmit={createPlan}><label htmlFor="aic-instruction">Instruction for the AI CEO</label><textarea id="aic-instruction" value={instruction} onChange={e=>setInstruction(e.target.value)} maxLength={10000} rows={3} placeholder="Describe the objective, expected outcome and any deadline. The CEO will propose specialist workstreams and dependencies." required/><div><span>Plans require human approval before any specialist draft is run.</span><button disabled={saving||!instruction.trim()}>{saving?'Planning…':'Create coordinated plan'}</button></div></form>}
  <div className="aic-layout">
   <div className="aic-list"><div className="aic-list-head"><strong>Coordination plans</strong><span>{plans.length}</span></div>{loading?<p className="aic-muted">Loading plans…</p>:plans.length===0?<p className="aic-muted">No coordination plans yet.</p>:plans.map(plan=><button type="button" className={'aic-plan '+(plan.id===selectedId?'selected':'')} key={plan.id} onClick={()=>setSelectedId(plan.id)}><strong>{plan.summary||plan.instruction.slice(0,70)}</strong><span><i className={'aic-dot '+plan.status}/>{plan.status.replaceAll('_',' ')} · {plan.items.length} workstreams</span></button>)}</div>
   <div className="aic-detail">{!selected?<div className="aic-empty">Select a coordination plan to inspect assignments, dependencies and reviews.</div>:<>
    <div className="aic-detail-head"><div><span className="aic-risk">Risk: {selected.risk_level}</span><h3>{selected.summary}</h3><p>{selected.instruction}</p></div><span className={'aic-status '+selected.status}>{selected.status.replaceAll('_',' ')}</span></div>
    <div className="aic-workstreams">{selected.items.map(item=>{const prerequisites=selected.dependencies.filter(d=>d.taskId===item.taskId).map(d=>dependencyNames.get(d.dependsOnTaskId)||d.dependsOnTaskId);return <article className="aic-workstream" key={item.taskId}><div className="aic-workstream-top"><span>#{item.sequenceNo+1} · {item.department}</span><b>{item.status.replaceAll('_',' ')}</b></div><strong>{item.title}</strong><p>{item.specialistRole||item.specialistModule} · {item.assignedAiEmployeeId?'AI specialist assigned':'Human assignment needed'}</p>{prerequisites.length>0&&<small>Depends on: {prerequisites.join(', ')}</small>}{item.dueAt&&<small>Deadline: {new Date(item.dueAt).toLocaleString()}</small>}{item.latestRunStatus&&<small>Latest draft run: {item.latestRunStatus.replaceAll('_',' ')}</small>}</article>})}</div>
    {selected.merged_output&&<div className="aic-output"><strong>Consolidated executive report — awaiting human review</strong><pre>{selected.merged_output}</pre></div>}
    {canApprove&&selected&&['high','critical'].includes(selected.risk_level)&&!isFounderAuthority&&['awaiting_approval','awaiting_final_review'].includes(selected.status)&&<p className="aic-founder-note">This high-risk plan requires Founder Authority review. The CEO cannot approve it.</p>}
    {canReviewSelected&&(selected.status==='awaiting_approval'||selected.status==='awaiting_final_review')&&<div className="aic-review"><strong>{selected.status==='awaiting_approval'?'Human plan approval':'Final executive report review'}</strong><textarea value={reason} onChange={e=>setReason(e.target.value)} rows={2} placeholder="Record the human review reason (required)."/><div>{(!['high','critical'].includes(selected.risk_level)||isFounderAuthority)&&<button type="button" disabled={saving||!reason.trim()} onClick={()=>void action('approval','approved')}>{selected.status==='awaiting_approval'?'Approve plan':'Approve final report'}</button>}<button type="button" className="secondary" disabled={saving||!reason.trim()} onClick={()=>void action('approval','rejected')}>Reject</button></div></div>}
    <div className="aic-actions">{canRun&&canRunPlan&&<button type="button" disabled={saving} onClick={()=>void action('run')}>Run eligible specialists</button>}{canRun&&canSynthesize&&<button type="button" disabled={saving} onClick={()=>void action('synthesize')}>Consolidate reviewed outputs</button>}<span>AI specialists cannot approve their own work or execute external actions.</span></div>
    <details className="aic-events"><summary>Immutable audit history ({selected.events.length})</summary>{selected.events.map(event=><div key={event.id}><b>{event.eventType.replaceAll('_',' ')}</b><small>{event.actorType} · {new Date(event.occurredAt).toLocaleString()}</small></div>)}</details>
   </>}</div>
  </div>
 </section>
}
