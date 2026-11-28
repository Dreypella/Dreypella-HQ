import { useCallback,useEffect,useState } from 'react'
import type { FormEvent } from 'react'
import type { AuthenticatedUser } from '../auth/types'
import './InterventionsModule.css'

type Intervention={id:string;task_id:string;task_title:string;task_department:string;task_status:string;blocker:string;action_required:string;urgency:string;status:string;assigned_to:string|null;assigned_to_name:string|null;deadline:string|null;resolution_note:string|null;created_at:string;resolved_at:string|null}
type TaskOption={id:string;title:string;department:string;status:string}
type Person={id:string;displayName:string}
async function api<T>(url:string,options?:RequestInit):Promise<T>{
 const response=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json',...(options?.headers||{})},...options})
 if(!response.ok){let message='The request could not be completed.';try{message=(await response.json()).error||message}catch{};throw new Error(message)}
 return response.json() as Promise<T>
}
const dateLabel=(value:string|null)=>value?new Date(value).toLocaleString():'Not set'
export default function InterventionsModule({user}:{user:AuthenticatedUser}){
 const [items,setItems]=useState<Intervention[]>([]),[tasks,setTasks]=useState<TaskOption[]>([])
 const [status,setStatus]=useState('open'),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [taskId,setTaskId]=useState(''),[blocker,setBlocker]=useState(''),[actionRequired,setActionRequired]=useState(''),[urgency,setUrgency]=useState('normal'),[deadline,setDeadline]=useState('')
 const [assignees,setAssignees]=useState<Record<string,Person[]>>({}),[selectedAssignee,setSelectedAssignee]=useState<Record<string,string>>({}),[assignReason,setAssignReason]=useState<Record<string,string>>({})
 const [resolutionNotes,setResolutionNotes]=useState<Record<string,string>>({})
 const [cancellationReasons,setCancellationReasons]=useState<Record<string,string>>({})
 const canCreate=user.permissions.includes('interventions.create'),canResolve=user.permissions.includes('interventions.resolve'),canReadTasks=user.permissions.includes('tasks.read')
 const load=useCallback(async()=>{
  try{
   const [i,t]=await Promise.all([
    api<{interventions:Intervention[]}>('/api/interventions?status='+status),
    canReadTasks?api<{tasks:TaskOption[]}>('/api/tasks?limit=100'):Promise.resolve({tasks:[] as TaskOption[]}),
   ])
   setItems(i.interventions);setTasks(t.tasks.filter(task=>['assigned','running'].includes(task.status)))
   if(!taskId&&t.tasks.length)setTaskId(t.tasks.find(task=>['assigned','running'].includes(task.status))?.id||'')
  }catch(e){setError(e instanceof Error?e.message:'Human interventions could not be loaded.')}
  finally{setLoading(false)}
 },[status,canReadTasks,taskId])
 useEffect(()=>{const timer=window.setTimeout(()=>{void load()},0);return()=>window.clearTimeout(timer)},[load])
 async function create(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(!taskId||!blocker.trim()||!actionRequired.trim()||saving)return
  setSaving(true);setError('');setNotice('')
  try{
   await api('/api/interventions',{method:'POST',body:JSON.stringify({taskId,blocker,actionRequired,urgency,deadline:deadline||null})})
   setBlocker('');setActionRequired('');setUrgency('normal');setDeadline('');setStatus('open');await load();setNotice('Human intervention recorded. The task is now blocked pending human action.')
  }catch(e){setError(e instanceof Error?e.message:'Intervention could not be created.')}finally{setSaving(false)}
 }
 async function loadAssignees(id:string){
  setError('')
  try{const data=await api<{assignees:Person[]}>('/api/interventions/'+encodeURIComponent(id)+'/assignees');setAssignees(current=>({...current,[id]:data.assignees}));setSelectedAssignee(current=>({...current,[id]:current[id]||data.assignees[0]?.id||''}))}
  catch(e){setError(e instanceof Error?e.message:'Eligible staff could not be loaded.')}
 }
 async function assign(id:string){
  const assignedTo=selectedAssignee[id],reason=assignReason[id]?.trim();if(!assignedTo||!reason||saving)return
  setSaving(true);setError('');setNotice('')
  try{await api('/api/interventions/'+encodeURIComponent(id)+'/assign',{method:'POST',body:JSON.stringify({assignedTo,reason})});await load();setNotice('Intervention assigned to the selected department member.')}
  catch(e){setError(e instanceof Error?e.message:'Intervention assignment failed.')}finally{setSaving(false)}
 }
 async function cancel(id:string){
  const reason=cancellationReasons[id]?.trim();if(!reason||saving)return
  setSaving(true);setError('');setNotice('')
  try{await api('/api/interventions/'+encodeURIComponent(id)+'/cancel',{method:'POST',body:JSON.stringify({reason})});setCancellationReasons(current=>({...current,[id]:''}));await load();setNotice('The task and intervention were cancelled. The reason is recorded in the audit history.')}
  catch(e){setError(e instanceof Error?e.message:'Intervention could not be cancelled.')}finally{setSaving(false)}
 }
 async function resolve(id:string){
  const resolutionNote=resolutionNotes[id]?.trim();if(!resolutionNote||saving)return
  setSaving(true);setError('');setNotice('')
  try{await api('/api/interventions/'+encodeURIComponent(id)+'/resolve',{method:'POST',body:JSON.stringify({resolutionNote})});setResolutionNotes(current=>({...current,[id]:''}));await load();setNotice('Intervention resolved and the task returned to its previous active state.')}
  catch(e){setError(e instanceof Error?e.message:'Intervention could not be resolved.')}finally{setSaving(false)}
 }
 return <section className="interventions-page">
  <div className="eyebrow">OPERATIONS CONTROL · HUMAN OVERSIGHT</div><h1>Human Interventions</h1>
  <p className="page-subtitle">Record blockers that require human judgement, assign a responsible officer and document the resolution before work resumes.</p>
  {error&&<div className="intervention-error" role="alert">{error}</div>}{notice&&<div className="intervention-notice" role="status">{notice}</div>}
  {canCreate&&<form className="panel intervention-create" onSubmit={create}>
   <div><h2>Raise a human intervention</h2><p>Only tasks currently assigned or running can be blocked for intervention.</p></div>
   <label>Task<select value={taskId} onChange={e=>setTaskId(e.target.value)} required><option value="">Select an active task</option>{tasks.map(task=><option key={task.id} value={task.id}>{task.title} · {task.department}</option>)}</select></label>
   <label>Blocker / issue<textarea value={blocker} onChange={e=>setBlocker(e.target.value)} maxLength={2000} required placeholder="Describe the blocker that needs human attention…"/></label>
   <label>Action required<textarea value={actionRequired} onChange={e=>setActionRequired(e.target.value)} maxLength={2000} required placeholder="Specify the decision, information or action needed…"/></label>
   <div className="intervention-form-row"><label>Urgency<select value={urgency} onChange={e=>setUrgency(e.target.value)}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="critical">Critical</option></select></label><label>Deadline (optional)<input type="datetime-local" value={deadline} onChange={e=>setDeadline(e.target.value)}/></label></div>
   <button disabled={saving||!taskId||!blocker.trim()||!actionRequired.trim()}>{saving?'Recording…':'Record intervention'}</button>
  </form>}
  <div className="intervention-toolbar"><div><h2>Intervention register</h2><p>{items.length} record(s) in this view</p></div><select value={status} onChange={e=>setStatus(e.target.value)}><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option><option value="cancelled">Cancelled</option><option value="all">All records</option></select><button onClick={()=>{setLoading(true);void load()}} disabled={loading}>Refresh</button></div>
  {loading?<div className="panel intervention-empty">Loading interventions…</div>:items.length===0?<div className="panel intervention-empty">No interventions in this view.</div>:<div className="intervention-list">{items.map(item=><article className="panel intervention-card" key={item.id}>
   <div className="intervention-card-top"><span className={'intervention-urgency '+item.urgency}>{item.urgency} urgency</span><span className={'intervention-status '+item.status}>{item.status.replaceAll('_',' ')}</span><small>{dateLabel(item.created_at)}</small></div>
   <h3>{item.blocker}</h3><p className="intervention-action"><strong>Action required:</strong> {item.action_required}</p>
   <div className="intervention-meta"><span>Task: {item.task_title}</span><span>Department: {item.task_department}</span><span>Assigned to: {item.assigned_to_name||'Not assigned'}</span>{item.deadline&&<span>Deadline: {dateLabel(item.deadline)}</span>}</div>
   {canResolve&&['open','in_progress'].includes(item.status)&&<div className="intervention-controls">
    <div className="intervention-assign"><button className="secondary" onClick={()=>void loadAssignees(item.id)}>Choose responsible officer</button>
     {assignees[item.id]&&<><select value={selectedAssignee[item.id]||''} onChange={e=>setSelectedAssignee(current=>({...current,[item.id]:e.target.value}))}><option value="">Select department staff</option>{assignees[item.id].map(person=><option key={person.id} value={person.id}>{person.displayName}</option>)}</select><input value={assignReason[item.id]||''} onChange={e=>setAssignReason(current=>({...current,[item.id]:e.target.value}))} placeholder="Assignment reason"/><button disabled={saving||!selectedAssignee[item.id]||!assignReason[item.id]?.trim()} onClick={()=>void assign(item.id)}>Assign</button></>}
    </div>
    <div className="intervention-resolve"><textarea value={resolutionNotes[item.id]||''} onChange={e=>setResolutionNotes(current=>({...current,[item.id]:e.target.value}))} placeholder="Resolution note (required to resume task)…" maxLength={2000}/><button disabled={saving||!resolutionNotes[item.id]?.trim()} onClick={()=>void resolve(item.id)}>Resolve intervention</button></div>
    <div className="intervention-cancel"><textarea value={cancellationReasons[item.id]||''} onChange={e=>setCancellationReasons(current=>({...current,[item.id]:e.target.value}))} placeholder="Reason for cancelling this task and intervention…" maxLength={2000}/><button className="danger" disabled={saving||!cancellationReasons[item.id]?.trim()} onClick={()=>void cancel(item.id)}>Cancel task and intervention</button></div>
   </div>}
   {item.resolution_note&&<p className="intervention-resolution"><strong>{item.status==='cancelled'?'Cancellation reason:':'Resolution:'}</strong> {item.resolution_note}</p>}
  </article>)}</div>}
  <div className="intervention-boundary">A recorded intervention pauses a task; it does not authorise spending, contracts, legal commitments, external communication or production changes. Those remain subject to separate human approval.</div>
 </section>
}
