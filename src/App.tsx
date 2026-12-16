import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import type { AuthenticatedUser } from './auth/types'
import WorkspaceModule from './modules/WorkspaceModule'
import AiWorkforceModule from './modules/AiWorkforceModule'
import UserAdministrationModule from './modules/UserAdministrationModule'
import InterventionsModule from './modules/InterventionsModule'
import MyAccountModule from './modules/MyAccountModule'
import StrategicWorkspacesModule from './modules/StrategicWorkspacesModule'
import TradingDeskModule from './modules/TradingDeskModule'
import DpnNetworkModule from './modules/DpnNetworkModule'
import ConnectModule from './modules/ConnectModule'
import './App.css'

type Department = { id: string; code: string; name: string; description: string; departmentType: string; status: string; positionCount: number }
type WorkforcePosition = { id: string; positionCode: string; name: string; title: string; departmentName: string; supervisorTitle: string; divisionScope: string; authority: string; responsibilities: string[]; capabilities: string[]; approvalBoundaries: string[]; status: string; effectiveStatus: string; reviewDecision: string | null; reviewReason: string | null; reviewerName?: string | null; reviewedAt?: string | null }
type OrganizationUnit = { id: string; code: string; name: string; unitType: 'group'|'subsidiary'|'division'|'business_unit'; parentUnitId: string|null; parentName: string|null; status: string }
type WorkforcePost = { id: string; postCode: string; positionId: string; positionTitle: string; departmentName: string; organizationUnitId: string; organizationUnitName: string; status: string; employeeName: string|null; employeeType: string|null }
type WorkforceAppointment = { id: string; employeeName: string|null; postCode: string; positionTitle: string; departmentName: string; organizationUnitName: string; appointmentType: string; status: string; startAt: string; endAt: string|null; reason: string }
type EligibleEmployee = { id: string; displayName: string }
type TaskStatus = 'queued' | 'assigned' | 'running' | 'verifying' | 'completed' | 'awaiting_approval' | 'blocked_human_intervention' | 'failed' | 'cancelled'
type TaskEvent={id:string;action:string;previous_status:string|null;new_status:string;occurred_at:string;details:Record<string,unknown>}
type AiTaskRun={id:string;taskId:string;aiEmployeeId:string;provider:string;model:string;status:string;outputText:string;errorText:string;startedAt:string;finishedAt:string|null}
type Task = { id: string; title: string; description: string; department: string; assigned_employee: string | null; assignment?: {assigneeType:string;assigneeId:string;assigneeName:string;assignedAt:string;reason:string}|null; events?:TaskEvent[]; created_by: string; priority: 'low' | 'normal' | 'high' | 'urgent'; status: TaskStatus; due_at: string | null; created_at: string; updated_at: string }
type AssistantMessage = { id?: string; from: string; text: string; metadata?: { suggestedDepartment?: string | null; priority?: string; requiresHumanReview?: boolean } }
type AssistantProviderStatus={provider:string;model:string;configured:boolean;mode:string;message:string}
type DashboardActivity = { id:string; source:string; eventType:string; reason:string; occurredAt:string; actorId:string }
const taskTransitions: Record<TaskStatus, TaskStatus[]> = { queued: ['assigned', 'cancelled'], assigned: ['queued', 'running', 'awaiting_approval', 'blocked_human_intervention', 'cancelled'], running: ['verifying', 'awaiting_approval', 'blocked_human_intervention', 'failed', 'cancelled'], verifying: ['running', 'completed', 'awaiting_approval', 'blocked_human_intervention', 'failed'], completed: [], awaiting_approval: ['assigned', 'running', 'blocked_human_intervention', 'cancelled'], blocked_human_intervention: [], failed: ['queued', 'cancelled'], cancelled: [] }
const taskStatusLabel = (status: TaskStatus) => status.replaceAll('_', ' ')
function activityDescription(reason:string) {
  if(!reason)return 'A recorded company governance event.'
  try {
    const value=JSON.parse(reason) as Record<string,unknown>
    for(const key of ['reason','message','summary','title','actionDescription','description','outcome']) {
      if(typeof value[key]==='string'&&value[key].trim())return value[key] as string
    }
    const detail=Object.entries(value).filter(([,item])=>['string','number','boolean'].includes(typeof item)).slice(0,3).map(([key,item])=>key.replaceAll('_',' ')+': '+String(item)).join(' · ')
    return detail||'A governance event was recorded.'
  } catch { return reason }
}
const divisions = [
  { name: 'Dreypella Ride', description: 'Mobility and delivery operations; package delivery is the current restart service', icon: '🚘', state: 'Priority operating division' },
  { name: 'Dreypella Campus', description: 'Multi-institution student commerce and campus delivery', icon: '🎓', state: 'Platform development' },
  { name: 'Dreypella Delivery', description: 'Local, interstate and future cross-border logistics', icon: '📦', state: 'Operating capability under Ride' },
  { name: 'Dreypella Marketplace', description: 'Digital commerce and vendor marketplace', icon: '🛍️', state: 'Platform development' },
  { name: 'Dreypella AI', description: 'AI products, workforce systems and automation', icon: '🤖', state: 'Development' },
  { name: 'Dreypella Business', description: 'Enterprise solutions and partnerships', icon: '🏢', state: 'Planned' },
]

const navigation = [
  { group: 'HEADQUARTERS', items: [{ name: 'CEO Dashboard', icon: '▦' }, { name: 'Executive Office', icon: '♙' }, { name: 'Boardroom', icon: '♜' }, { name: 'AI Voice Studio', icon: '◉' }, { name: 'AI Workforce', icon: '◉' }, { name: 'Technology Team', icon: '⌘' }, { name: 'Departments', icon: '♧' }, { name: 'Business Divisions', icon: '▣' }] },
  { group: 'MANAGEMENT', items: [{ name: 'Tasks & Projects', icon: '☷' }, { name: 'Human Interventions', icon: '⚑' }, { name: 'Approvals', icon: '✓' }, { name: 'Finance', icon: '₦' }, { name: 'Sales & CRM', icon: '↗' }, { name: 'Marketing', icon: '◈' }, { name: 'Human Resources', icon: '♙' }, { name: 'Operations', icon: '⚙' }, { name: 'Private Network', icon: '⌁' }, { name: 'Dreypella Connect', icon: '✉' }, { name: 'Customer Relations', icon: '♡' }, { name: 'Notifications', icon: '♧' }] },
  { group: 'INTELLIGENCE', items: [{ name: 'CEO Command Centre', icon: '✳' }, { name: 'Research Centre', icon: '⌕' }, { name: 'Company Reports', icon: '▤' }, { name: 'Company Memory', icon: '◷' }, { name: 'Investment Intelligence', icon: '₦' }, { name: 'Trading Desk', icon: '⇄' }, { name: 'Legal & Compliance', icon: '⚖' }, { name: 'Audit & Governance', icon: '⌑' }] },
  { group: 'MY WORK', items: [{ name: 'Staff Dashboard', icon: '▦' }] },
  { group: 'ADMINISTRATION', items: [{ name: 'User Administration', icon: '♙' }] },
  { group: 'ACCOUNT', items: [{ name: 'My Account', icon: '◎' }] },
]


function App({ user, onLogout }: { user: AuthenticatedUser; onLogout: () => void }) {
  const isFounderAuthority = user.roles.includes('Founder Authority')
  const isGroupCeo = user.roles.includes('Group CEO')
  const initials = user.displayName.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? '').join('') || 'HQ'
  const firstName = user.displayName.trim().split(/\s+/)[0] || 'there'
  const [active, setActive] = useState(isFounderAuthority ? 'Founder Oversight' : isGroupCeo ? 'CEO Dashboard' : 'Staff Dashboard')
  const [tasks, setTasks] = useState<Task[]>([])
  const [tasksLoading, setTasksLoading] = useState(true)
  const [tasksError, setTasksError] = useState('')
  const [taskSaving, setTaskSaving] = useState(false)
  const [taskAssignees,setTaskAssignees]=useState<Record<string,EligibleEmployee[]>>({})
  const [taskAssigneeSelections,setTaskAssigneeSelections]=useState<Record<string,string>>({})
  const [taskAssignmentReasons,setTaskAssignmentReasons]=useState<Record<string,string>>({})
  const [taskAssignmentLoading,setTaskAssignmentLoading]=useState<Record<string,boolean>>({})
  const [taskAssignmentSaving,setTaskAssignmentSaving]=useState(false)
  const [aiTaskAssignees,setAiTaskAssignees]=useState<Record<string,EligibleEmployee[]>>({})
  const [aiTaskAssigneeSelections,setAiTaskAssigneeSelections]=useState<Record<string,string>>({})
  const [aiTaskAssignmentReasons,setAiTaskAssignmentReasons]=useState<Record<string,string>>({})
  const [aiTaskAssignmentLoading,setAiTaskAssignmentLoading]=useState<Record<string,boolean>>({})
  const [aiTaskAssignmentSaving,setAiTaskAssignmentSaving]=useState(false)
  const [aiTaskRuns,setAiTaskRuns]=useState<Record<string,AiTaskRun[]>>({})
  const [aiTaskRunLoading,setAiTaskRunLoading]=useState<Record<string,boolean>>({})
  const [aiTaskRunSaving,setAiTaskRunSaving]=useState(false)
  const [taskStatusReasons,setTaskStatusReasons]=useState<Record<string,string>>({})
  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [newTaskDepartment, setNewTaskDepartment] = useState('')
  const [newTaskDescription, setNewTaskDescription] = useState('')
  const [newTaskPriority, setNewTaskPriority] = useState<Task['priority']>('normal')
  const [newTaskDueAt,setNewTaskDueAt]=useState('')
  const [taskStatusFilter,setTaskStatusFilter]=useState<TaskStatus|'all'>('all')
  const [expandedTaskHistory,setExpandedTaskHistory]=useState<Record<string,boolean>>({})
  const [query, setQuery] = useState('')
  const [command, setCommand] = useState('')
  const [messages, setMessages] = useState<AssistantMessage[]>([
    { from: 'AI Personal Assistant', text: 'Welcome to Dreypella HQ. I am your executive coordination point. Messages are saved securely. The live AI provider will be shown here when configured.' },
  ])
  const [assistantSaving, setAssistantSaving] = useState(false)
  const [assistantError, setAssistantError] = useState('')
  const [assistantProviderStatus,setAssistantProviderStatus]=useState<AssistantProviderStatus|null>(null)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [departments, setDepartments] = useState<Department[]>([])
  const [organizationUnits, setOrganizationUnits] = useState<OrganizationUnit[]>([])
  const [workforcePosts, setWorkforcePosts] = useState<WorkforcePost[]>([])
  const [workforceAppointments, setWorkforceAppointments] = useState<WorkforceAppointment[]>([])
  const [eligibleEmployees, setEligibleEmployees] = useState<EligibleEmployee[]>([])
  const [postCode, setPostCode] = useState('')
  const [postPositionId, setPostPositionId] = useState('')
  const [postUnitId, setPostUnitId] = useState('')
  const [postReportsToId, setPostReportsToId] = useState('')
  const [postReason, setPostReason] = useState('')
  const [appointmentEmployeeId, setAppointmentEmployeeId] = useState('')
  const [appointmentPostId, setAppointmentPostId] = useState('')
  const [appointmentType, setAppointmentType] = useState('primary')
  const [appointmentReason, setAppointmentReason] = useState('')
  const [appointmentEndReasons, setAppointmentEndReasons] = useState<Record<string,string>>({})
  const [workforceAdminSaving, setWorkforceAdminSaving] = useState(false)
  const [workforceAdminError, setWorkforceAdminError] = useState('')
  const [unitCode, setUnitCode] = useState('')
  const [unitName, setUnitName] = useState('')
  const [unitType, setUnitType] = useState<OrganizationUnit['unitType']>('subsidiary')
  const [unitParent, setUnitParent] = useState('')
  const [unitReason, setUnitReason] = useState('')
  const [unitSaving, setUnitSaving] = useState(false)
  const [unitError, setUnitError] = useState('')
  const [workforce, setWorkforce] = useState<WorkforcePosition[]>([])
  const [positionReviewReasons, setPositionReviewReasons] = useState<Record<string,string>>({})
  const [positionReviewSaving, setPositionReviewSaving] = useState(false)
  const [positionReviewError, setPositionReviewError] = useState('')
  const [registryLoading, setRegistryLoading] = useState(true)
  const [registryError, setRegistryError] = useState('')
  const [pendingApprovals, setPendingApprovals] = useState(0)
  const [unreadNotifications, setUnreadNotifications] = useState(0)
  const [recentActivity, setRecentActivity] = useState<DashboardActivity[]>([])
  const [activityUnavailable, setActivityUnavailable] = useState(false)

  useEffect(() => {
    let activeRequest = true
    async function loadGovernanceCounts() {
      try {
        const canReadApprovals=user.permissions.some(permission=>['hq.approvals.read','hq.approvals.decide'].includes(permission))
        const canReadNotifications=user.permissions.includes('hq.notifications.read')
        const canReadAudit=user.permissions.includes('hq.audit.read')
        const [approvalResponse, notificationResponse, auditResponse] = await Promise.all([
          canReadApprovals?fetch('/api/hq/approvals?status=pending',{credentials:'same-origin',headers:{Accept:'application/json'}}):Promise.resolve(null),
          canReadNotifications?fetch('/api/hq/notifications?unread=true',{credentials:'same-origin',headers:{Accept:'application/json'}}):Promise.resolve(null),
          canReadAudit?fetch('/api/hq/audit?limit=8',{credentials:'same-origin',headers:{Accept:'application/json'}}):Promise.resolve(null),
        ])
        const approvalData=approvalResponse?.ok?await approvalResponse.json() as {approvals:unknown[]}:null
        const notificationData=notificationResponse?.ok?await notificationResponse.json() as {notifications:unknown[]}:null
        const auditData=auditResponse?.ok?await auditResponse.json() as {events:DashboardActivity[]}:null
        if(activeRequest){
          setPendingApprovals(approvalData?.approvals.length||0)
          setUnreadNotifications(notificationData?.notifications.length||0)
          setRecentActivity(auditData?.events.slice(0,6)||[])
          setActivityUnavailable(Boolean(canReadAudit&&auditResponse&&!auditResponse.ok))
        }
      } catch {
        // Dashboard counts remain unavailable rather than displaying invented values.
      }
    }
    void loadGovernanceCounts()
    const refreshInterval = window.setInterval(() => { void loadGovernanceCounts() }, 30_000)
    return () => { activeRequest = false; window.clearInterval(refreshInterval) }
  }, [active,user.permissions])

  useEffect(() => {
    if (active !== 'CEO Command Centre' || !user.permissions.includes('assistant.use')) return
    let activeRequest = true
    async function loadAssistantMessages() {
      try {
        const response = await fetch('/api/assistant/messages', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
        if (!response.ok) throw new Error(response.status === 401 ? 'Your session has expired.' : response.status === 403 ? 'The executive assistant is restricted to the Group CEO account.' : 'Assistant history could not be loaded.')
        const data = await response.json() as { messages: { id: string; senderType: string; senderName: string; body: string; metadata: AssistantMessage['metadata'] }[]; providerStatus?:AssistantProviderStatus }
        if (activeRequest) {setAssistantProviderStatus(data.providerStatus||null);setMessages(data.messages.length ? data.messages.map(message => ({ id: message.id, from: message.senderName, text: message.body, metadata: message.metadata })) : [{ from: 'AI Personal Assistant', text: 'Your executive coordination workspace is ready. Submit an instruction to save it and receive a response.' }])}
      } catch (error) {
        if (activeRequest) setAssistantError(error instanceof Error ? error.message : 'Assistant history could not be loaded.')
      }
    }
    void loadAssistantMessages()
    return () => { activeRequest = false }
  }, [active, user.permissions])

  useEffect(() => {
    let activeRequest = true
    async function loadTasks() {
      if(!user.permissions.includes('tasks.read')){setTasks([]);setTasksLoading(false);setTasksError('');return}
      try {
        const response = await fetch('/api/tasks', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
        if (response.ok === false) throw new Error(response.status === 401 ? 'Your session has expired. Sign in again to view tasks.' : response.status === 403 ? 'Your account is not authorised to view tasks.' : 'Tasks could not be loaded. Please try again.')
        const data = await response.json() as { tasks: Task[] }
        if (activeRequest) { setTasks(data.tasks); setTasksError('') }
      } catch (error) { if (activeRequest) setTasksError(error instanceof Error ? error.message : 'Tasks could not be loaded.') }
      finally { if (activeRequest) setTasksLoading(false) }
    }
    void loadTasks()
    return () => { activeRequest = false }
  }, [user.permissions])

  useEffect(() => {
    let activeRequest = true
    async function loadRegistry() {
      const canReadDepartments=user.permissions.includes('departments.read')
      const canReadWorkforce=user.permissions.includes('workforce.read')
      if(!canReadDepartments&&!canReadWorkforce){setRegistryLoading(false);setRegistryError('');return}
      try {
        const [departmentResponse,workforceResponse,unitResponse,postResponse,appointmentResponse,employeeResponse]=await Promise.all([
          canReadDepartments?fetch('/api/departments',{credentials:'same-origin',headers:{Accept:'application/json'}}):Promise.resolve(null),
          canReadWorkforce?fetch('/api/workforce/positions',{credentials:'same-origin',headers:{Accept:'application/json'}}):Promise.resolve(null),
          canReadWorkforce?fetch('/api/workforce/units',{credentials:'same-origin',headers:{Accept:'application/json'}}):Promise.resolve(null),
          canReadWorkforce?fetch('/api/workforce/posts',{credentials:'same-origin',headers:{Accept:'application/json'}}):Promise.resolve(null),
          canReadWorkforce?fetch('/api/workforce/appointments',{credentials:'same-origin',headers:{Accept:'application/json'}}):Promise.resolve(null),
          canReadWorkforce?fetch('/api/workforce/eligible-employees',{credentials:'same-origin',headers:{Accept:'application/json'}}):Promise.resolve(null),
        ])
        const responses=[departmentResponse,workforceResponse,unitResponse,postResponse,appointmentResponse,employeeResponse].filter((response):response is Response=>response!==null)
        const failed=responses.find(response=>!response.ok)
        if(failed)throw new Error(failed.status===401?'Your session has expired. Sign in again to view the organisation registry.':failed.status===403?'Your account is not authorised to view the organisation registry.':'The organisation registry could not be loaded. Please try again.')
        const departmentData=departmentResponse?.ok?await departmentResponse.json() as {departments:Department[]}:null
        const workforceData=workforceResponse?.ok?await workforceResponse.json() as {positions:WorkforcePosition[]}:null
        const unitData=unitResponse?.ok?await unitResponse.json() as {units:OrganizationUnit[]}:null
        const postData=postResponse?.ok?await postResponse.json() as {posts:WorkforcePost[]}:null
        const appointmentData=appointmentResponse?.ok?await appointmentResponse.json() as {appointments:WorkforceAppointment[]}:null
        const employeeData=employeeResponse?.ok?await employeeResponse.json() as {employees:EligibleEmployee[]}:null
        if(activeRequest){
          if(departmentData)setDepartments(departmentData.departments)
          if(workforceData)setWorkforce(workforceData.positions)
          if(unitData)setOrganizationUnits(unitData.units)
          if(postData)setWorkforcePosts(postData.posts)
          if(appointmentData)setWorkforceAppointments(appointmentData.appointments)
          if(employeeData)setEligibleEmployees(employeeData.employees)
          setRegistryError('')
        }
      } catch(error) {
        if(activeRequest)setRegistryError(error instanceof Error?error.message:'The organisation registry could not be loaded.')
      } finally {if(activeRequest)setRegistryLoading(false)}
    }
    void loadRegistry()
    return()=>{activeRequest=false}
  },[user.permissions])

  const completed = tasks.filter(task => task.status === 'completed').length
  const taskProgress = tasks.length ? Math.round(completed / tasks.length * 100) : 0
  const filteredTasks = useMemo(
    () => tasks.filter(task => `${task.title} ${task.department} ${task.description}`.toLowerCase().includes(query.toLowerCase())&&(taskStatusFilter==='all'||task.status===taskStatusFilter)),
    [tasks, query, taskStatusFilter],
  )

  async function refreshWorkforceOperations() {
    const [postResponse, appointmentResponse] = await Promise.all([
      fetch('/api/workforce/posts', { credentials: 'same-origin', headers: { Accept: 'application/json' } }),
      fetch('/api/workforce/appointments', { credentials: 'same-origin', headers: { Accept: 'application/json' } }),
    ])
    if (!postResponse.ok || !appointmentResponse.ok) throw new Error('Workforce operations could not be refreshed.')
    const postData = await postResponse.json() as { posts: WorkforcePost[] }
    const appointmentData = await appointmentResponse.json() as { appointments: WorkforceAppointment[] }
    setWorkforcePosts(postData.posts)
    setWorkforceAppointments(appointmentData.appointments)
  }

  async function createWorkforcePost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (workforceAdminSaving || !postCode.trim() || !postPositionId || !postUnitId || !postReason.trim()) return
    setWorkforceAdminSaving(true); setWorkforceAdminError('')
    try {
      const response = await fetch('/api/workforce/posts', { method:'POST', credentials:'same-origin', headers:{Accept:'application/json','Content-Type':'application/json'}, body:JSON.stringify({postCode,positionId:postPositionId,organizationUnitId:postUnitId,reportsToPostId:postReportsToId||null,reason:postReason}) })
      if (!response.ok) { let message='The workforce post could not be created.'; try{message=(await response.json()).error||message}catch{}; throw new Error(message) }
      await refreshWorkforceOperations()
      setPostCode('');setPostPositionId('');setPostUnitId('');setPostReportsToId('');setPostReason('')
    } catch(error) { setWorkforceAdminError(error instanceof Error?error.message:'The workforce post could not be created.') }
    finally { setWorkforceAdminSaving(false) }
  }

  async function endWorkforceAppointment(appointmentId: string) {
    const reason = appointmentEndReasons[appointmentId]?.trim()
    if (!reason || workforceAdminSaving) return
    setWorkforceAdminSaving(true); setWorkforceAdminError('')
    try {
      const response = await fetch('/api/workforce/appointments/' + encodeURIComponent(appointmentId) + '/end', {
        method:'POST', credentials:'same-origin',
        headers:{Accept:'application/json','Content-Type':'application/json'},
        body:JSON.stringify({reason}),
      })
      if (!response.ok) { let message='The appointment could not be ended.'; try{message=(await response.json()).error||message}catch{}; throw new Error(message) }
      await refreshWorkforceOperations()
      setAppointmentEndReasons(current=>({...current,[appointmentId]:''}))
    } catch(error) {
      setWorkforceAdminError(error instanceof Error?error.message:'The appointment could not be ended.')
    } finally { setWorkforceAdminSaving(false) }
  }

  async function createWorkforceAppointment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (workforceAdminSaving || !appointmentEmployeeId || !appointmentPostId || !appointmentReason.trim()) return
    setWorkforceAdminSaving(true); setWorkforceAdminError('')
    try {
      const response = await fetch('/api/workforce/appointments', { method:'POST', credentials:'same-origin', headers:{Accept:'application/json','Content-Type':'application/json'}, body:JSON.stringify({employeeType:'human',employeeId:appointmentEmployeeId,postId:appointmentPostId,appointmentType,reason:appointmentReason}) })
      if (!response.ok) { let message='The employee appointment could not be created.'; try{message=(await response.json()).error||message}catch{}; throw new Error(message) }
      await refreshWorkforceOperations()
      setAppointmentEmployeeId('');setAppointmentPostId('');setAppointmentType('primary');setAppointmentReason('')
    } catch(error) { setWorkforceAdminError(error instanceof Error?error.message:'The employee appointment could not be created.') }
    finally { setWorkforceAdminSaving(false) }
  }

  async function createOrganizationUnit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (unitSaving || !unitCode.trim() || !unitName.trim()) return
    const parentUnitId = unitType === 'group' ? null : unitParent
    if (unitType !== 'group' && !parentUnitId) { setUnitError('Select the required parent organisation unit.'); return }
    setUnitSaving(true)
    setUnitError('')
    try {
      const response = await fetch('/api/workforce/units', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: unitCode, name: unitName, unitType, parentUnitId, reason: unitReason }),
      })
      if (!response.ok) {
        let message = 'The organisation unit could not be created.'
        try { message = (await response.json()).error || message } catch { /* Keep the safe default message. */ }
        throw new Error(message)
      }
      const refreshed = await fetch('/api/workforce/units', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      if (!refreshed.ok) throw new Error('The unit was created, but the organisation structure could not be refreshed.')
      const data = await refreshed.json() as { units: OrganizationUnit[] }
      setOrganizationUnits(data.units)
      setUnitCode(''); setUnitName(''); setUnitReason(''); setUnitParent('')
    } catch (error) {
      setUnitError(error instanceof Error ? error.message : 'The organisation unit could not be created.')
    } finally {
      setUnitSaving(false)
    }
  }

  async function reviewPosition(positionId: string, decision: 'approved' | 'rejected') {
    const reason = positionReviewReasons[positionId]?.trim()
    if (!reason || positionReviewSaving) return
    setPositionReviewSaving(true)
    setPositionReviewError('')
    try {
      const response = await fetch('/api/workforce/positions/' + encodeURIComponent(positionId) + '/review', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reason }),
      })
      if (!response.ok) {
        let message = 'The workforce position review could not be saved.'
        try { message = (await response.json()).error || message } catch { /* Keep the safe default message. */ }
        throw new Error(message)
      }
      const refreshed = await fetch('/api/workforce/positions', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      if (!refreshed.ok) throw new Error('The review was saved, but the position registry could not be refreshed.')
      const data = await refreshed.json() as { positions: WorkforcePosition[] }
      setWorkforce(data.positions)
      setPositionReviewReasons(current => ({ ...current, [positionId]: '' }))
    } catch (error) {
      setPositionReviewError(error instanceof Error ? error.message : 'The workforce position review could not be saved.')
    } finally {
      setPositionReviewSaving(false)
    }
  }

  async function sendCommand() {
    if (!command.trim() || assistantSaving) return
    setAssistantSaving(true); setAssistantError('')
    try {
      const response = await fetch('/api/assistant/messages', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ message: command.trim() }) })
      if (!response.ok) throw new Error(response.status === 401 ? 'Your session has expired.' : response.status === 403 ? 'The executive assistant is restricted to the Group CEO account.' : 'Your instruction could not be saved.')
      const data = await response.json() as { messages: { id: string; senderType: string; senderName: string; body: string; metadata: AssistantMessage['metadata'] }[]; providerStatus?:AssistantProviderStatus }
      setAssistantProviderStatus(data.providerStatus||null)
      setMessages(data.messages.map(message => ({ id: message.id, from: message.senderName, text: message.body, metadata: message.metadata })))
      setCommand('')
    } catch (error) {
      setAssistantError(error instanceof Error ? error.message : 'Your instruction could not be saved.')
    } finally { setAssistantSaving(false) }
  }

  async function createTask() {
    if (!newTaskTitle.trim() || !newTaskDepartment.trim() || taskSaving) return
    setTaskSaving(true); setTasksError('')
    try {
      const response = await fetch('/api/tasks', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ title: newTaskTitle.trim(), department: newTaskDepartment.trim(), description: newTaskDescription.trim(), priority: newTaskPriority, dueAt: newTaskDueAt ? new Date(newTaskDueAt).toISOString() : null }) })
      if (response.ok === false) throw new Error(response.status === 401 ? 'Your session has expired. Sign in again.' : response.status === 403 ? 'You are not authorised to create tasks.' : 'The task could not be created.')
      const data = await response.json() as { task: Task }; setTasks(previous => [data.task, ...previous]); setNewTaskTitle(''); setNewTaskDepartment(''); setNewTaskDescription(''); setNewTaskPriority('normal'); setNewTaskDueAt('')
    } catch (error) { setTasksError(error instanceof Error ? error.message : 'The task could not be created.') }
    finally { setTaskSaving(false) }
  }

  async function loadTaskAssignees(id:string) {
    setTaskAssignmentLoading(current=>({...current,[id]:true}));setTasksError('')
    try{
      const response=await fetch('/api/tasks/'+encodeURIComponent(id)+'/assignees',{credentials:'same-origin',headers:{Accept:'application/json'}})
      if(!response.ok)throw new Error(response.status===401?'Your session has expired.':response.status===403?'You are not authorised to assign tasks.':'Eligible staff could not be loaded.')
      const data=await response.json() as {assignees:EligibleEmployee[]}
      setTaskAssignees(current=>({...current,[id]:data.assignees}))
      setTaskAssigneeSelections(current=>({...current,[id]:current[id]||data.assignees[0]?.id||''}))
    }catch(error){setTasksError(error instanceof Error?error.message:'Eligible staff could not be loaded.')}
    finally{setTaskAssignmentLoading(current=>({...current,[id]:false}))}
  }

  async function assignTaskToStaff(id:string) {
    const assigneeId=taskAssigneeSelections[id],reason=taskAssignmentReasons[id]?.trim()
    if(!assigneeId||!reason||taskAssignmentSaving)return
    setTaskAssignmentSaving(true);setTasksError('')
    try{
      const response=await fetch('/api/tasks/'+encodeURIComponent(id)+'/assignment',{method:'POST',credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({assigneeId,reason})})
      if(!response.ok)throw new Error(response.status===401?'Your session has expired.':response.status===403?'You are not authorised to assign this task.':response.status===400?'Select an eligible staff member and provide a valid reason.':'Task assignment could not be completed.')
      const data=await response.json() as {task:Task}
      setTasks(current=>current.map(task=>task.id===id?data.task:task))
      setTaskAssignmentReasons(current=>({...current,[id]:''}))
    }catch(error){setTasksError(error instanceof Error?error.message:'Task assignment could not be completed.')}
    finally{setTaskAssignmentSaving(false)}
  }

  async function loadAiTaskAssignees(id:string) {
    setAiTaskAssignmentLoading(current=>({...current,[id]:true}));setTasksError('')
    try{
      const response=await fetch('/api/tasks/'+encodeURIComponent(id)+'/ai-assignees',{credentials:'same-origin',headers:{Accept:'application/json'}})
      if(!response.ok)throw new Error(response.status===401?'Your session has expired.':response.status===403?'You are not authorised to delegate tasks.':'Eligible AI employees could not be loaded.')
      const data=await response.json() as {assignees:EligibleEmployee[]}
      setAiTaskAssignees(current=>({...current,[id]:data.assignees}))
      setAiTaskAssigneeSelections(current=>({...current,[id]:current[id]||data.assignees[0]?.id||''}))
    }catch(error){setTasksError(error instanceof Error?error.message:'Eligible AI employees could not be loaded.')}
    finally{setAiTaskAssignmentLoading(current=>({...current,[id]:false}))}
  }

  async function assignTaskToAi(id:string) {
    const aiEmployeeId=aiTaskAssigneeSelections[id],reason=aiTaskAssignmentReasons[id]?.trim()
    if(!aiEmployeeId||!reason||aiTaskAssignmentSaving)return
    setAiTaskAssignmentSaving(true);setTasksError('')
    try{
      const response=await fetch('/api/tasks/'+encodeURIComponent(id)+'/ai-assignment',{method:'POST',credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({aiEmployeeId,reason})})
      if(!response.ok)throw new Error(response.status===401?'Your session has expired.':response.status===403?'You are not authorised to delegate tasks.':response.status===409?'This AI employee is not authorised or configured for the task department.':'AI task assignment could not be completed.')
      const data=await response.json() as {task:Task}
      setTasks(current=>current.map(task=>task.id===id?data.task:task))
      setAiTaskAssignmentReasons(current=>({...current,[id]:''}))
    }catch(error){setTasksError(error instanceof Error?error.message:'AI task assignment could not be completed.')}
    finally{setAiTaskAssignmentSaving(false)}
  }

  async function loadAiTaskRuns(id:string){
    setAiTaskRunLoading(current=>({...current,[id]:true}));setTasksError('')
    try{
      const response=await fetch('/api/tasks/'+encodeURIComponent(id)+'/ai-runs',{credentials:'same-origin',headers:{Accept:'application/json'}})
      if(!response.ok)throw new Error(response.status===401?'Your session has expired.':'AI run history could not be loaded.')
      const data=await response.json() as {runs:AiTaskRun[]}
      setAiTaskRuns(current=>({...current,[id]:data.runs}))
    }catch(error){setTasksError(error instanceof Error?error.message:'AI run history could not be loaded.')}
    finally{setAiTaskRunLoading(current=>({...current,[id]:false}))}
  }

  async function runAiTaskDraft(id:string){
    if(aiTaskRunSaving)return
    setAiTaskRunSaving(true);setTasksError('')
    try{
      const response=await fetch('/api/tasks/'+encodeURIComponent(id)+'/ai-run',{method:'POST',credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json'},body:'{}'})
      const data=await response.json() as {run?:AiTaskRun;error?:string}
      if(!response.ok)throw new Error(data.error||'AI draft execution could not be completed.')
      if(data.run)setAiTaskRuns(current=>({...current,[id]:[data.run as AiTaskRun,...(current[id]||[]).filter(item=>item.id!==data.run?.id)]}))
      const taskResponse=await fetch('/api/tasks/'+encodeURIComponent(id),{credentials:'same-origin',headers:{Accept:'application/json'}})
      if(taskResponse.ok){const taskData=await taskResponse.json() as {task:Task};setTasks(current=>current.map(task=>task.id===id?taskData.task:task))}
    }catch(error){setTasksError(error instanceof Error?error.message:'AI draft execution failed.')}
    finally{setAiTaskRunSaving(false)}
  }

  async function updateTaskStatus(id: string, status: TaskStatus) {
    const reason=taskStatusReasons[id]?.trim()
    if(!reason){setTasksError('Enter a reason before changing the task status.');return}
    if (taskSaving) return
    setTaskSaving(true); setTasksError('')
    try {
      const response = await fetch("/api/tasks/" + encodeURIComponent(id) + "/status", { method: 'PATCH', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ status, reason }) })
      if (response.ok === false) throw new Error(response.status === 401 ? 'Your session has expired. Sign in again.' : response.status === 403 ? 'You are not authorised to update this task.' : response.status === 409 ? 'That status change is not allowed.' : 'The task status could not be updated.')
      const data = await response.json() as { task: Task }; setTasks(previous => previous.map(task => task.id === id ? data.task : task)); setTaskStatusReasons(current=>({...current,[id]:''}))
    } catch (error) { setTasksError(error instanceof Error ? error.message : 'The task status could not be updated.') }
    finally { setTaskSaving(false) }
  }

  function pageTitle() {
    return active
  }

  return (
    <div className="hq-shell">
      <aside className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-identity"><img src="/dreypella-ride-logo.svg" alt="Dreypella Ride" className="brand-logo"/><span>GROUP HEADQUARTERS</span></div>
          <button className="close-menu" onClick={() => setMobileMenu(false)}>×</button>
        </div>

        <div className="profile">
          <div className="avatar">{initials}</div>
          <div className="profile-copy"><strong>{user.displayName}</strong><span>{user.roles.join(" · ")}</span></div>
          <span className="online-dot" />
        </div>

        <nav>
          {(isFounderAuthority ? navigation.map(group => ({ ...group, items: group.items.filter(item => !['CEO Dashboard', 'CEO Command Centre', 'Executive Office', 'Boardroom', 'AI Voice Studio', 'Technology Team', 'Staff Dashboard', 'User Administration', 'Human Interventions'].includes(item.name)) })).concat([{ group: 'OVERSIGHT', items: [{ name: 'Founder Oversight', icon: '◇' }] }]) : isGroupCeo ? navigation.map(group => ({ ...group, items: group.items.filter(item => item.name !== 'Staff Dashboard') })) : navigation.map(group => ({ ...group, items: group.items.filter(item => {
            if (['CEO Dashboard','CEO Command Centre','Executive Office','Boardroom','AI Voice Studio','Technology Team'].includes(item.name)) return false
            if (item.name === 'User Administration') return user.permissions.includes('users.manage')
            if (item.name === 'My Account') return true
            if (item.name === 'Private Network' || item.name === 'Dreypella Connect') return true
            if (item.name === 'Staff Dashboard') return true
            const access:Record<string,string[]> = {
              'AI Workforce':['ai_employees.manage','ai.policies.read','ai.policies.manage','ai.coordination.read','ai.coordination.plan'],
              'Technology Team':['workspace.projects.read','workspace.projects.create','workspace.projects.manage'],
              'Boardroom':['workspace.executive-office.read','workspace.executive-office.create','workspace.executive-office.manage'],
              'AI Voice Studio':['workspace.executive-office.read','workspace.executive-office.create','workspace.executive-office.manage'],
              'Trading Desk':['trading.read','trading.risk.manage','trading.reconcile','trading.orders.create'],
              'Departments':['departments.read','workforce.read','workforce.positions.approve','workforce.structure.manage'],
              'Business Divisions':['workforce.read','workforce.structure.manage','workspace.business-divisions.read','workspace.business-divisions.manage'],
              'Tasks & Projects':['tasks.read','workspace.projects.read','workspace.projects.manage'],
              'Human Interventions':['interventions.read','interventions.create','interventions.resolve'],
              'Approvals':['hq.approvals.read','hq.approvals.decide','approvals.read','approvals.decide'],
              'Notifications':['hq.notifications.read'],
              'Audit & Governance':['hq.audit.read','security.audit.read'],
              'Finance':['workspace.finance.read','workspace.finance.manage'],'Sales & CRM':['workspace.sales-crm.read','workspace.sales-crm.manage'],
              'Marketing':['workspace.marketing.read','workspace.marketing.manage'],'Human Resources':['workspace.hr.read','workspace.hr.manage'],
              'Operations':['workspace.operations.read','workspace.operations.manage'],'Customer Relations':['workspace.customer-relations.read','workspace.customer-relations.manage'],
              'Research Centre':['workspace.research.read','workspace.research.manage'],'Company Reports':['workspace.reports.read','workspace.reports.manage'],
              'Company Memory':['workspace.company-memory.read','workspace.company-memory.manage'],'Investment Intelligence':['workspace.investment.read','workspace.investment.manage'],
              'Legal & Compliance':['workspace.legal-compliance.read','workspace.legal-compliance.manage'],
            }
            return (access[item.name]||[]).some(permission=>user.permissions.includes(permission))
          })}))).filter(group => group.items.length > 0).map(group => (
            <div className="nav-group" key={group.group}>
              <p>{group.group}</p>
              {group.items.map(item => (
                <button key={item.name} className={`nav-link ${active === item.name ? 'active' : ''}`}
                  onClick={() => { setActive(item.name); setMobileMenu(false) }}>
                  <span className="nav-icon">{item.icon}</span>{item.name}
                  {item.name === 'Approvals' && pendingApprovals > 0 && <span className="nav-count">{pendingApprovals > 99 ? '99+' : pendingApprovals}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
      <button className="logout-button" onClick={onLogout}>Sign out</button>
          <div className="system-status"><span className="status-dot" /> HQ interface online <small>AI engine pending</small></div>
          <div className="version">DREYPELLA HQ · DEVELOPMENT BUILD</div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button className="menu-button" onClick={() => setMobileMenu(true)}>☰</button>
          <div className="breadcrumb">Dreypella Group <span>/</span> <strong>{pageTitle()}</strong></div>
          <div className="top-actions">
            <span className="environment"><i /> DEVELOPMENT</span>
            <button className="notification" title="Notifications" onClick={() => setActive("Notifications")}>♧{unreadNotifications > 0 && <span className="notification-count">{unreadNotifications > 99 ? "99+" : unreadNotifications}</span>}</button>
            <div className="top-avatar">{initials}</div>
          </div>
        </header>

        <div className="workspace">
          {active === 'Founder Oversight' && isFounderAuthority && (
            <div className="page-content">
              <div className="eyebrow">PROTECTED FOUNDER AUTHORITY</div>
              <h1>Founder Oversight</h1>
              <p className="page-subtitle">Independent, read-only visibility across Dreypella Group governance and operations.</p>
              <div className="founder-oversight-banner"><strong>Protected oversight identity · Read only</strong><span>This account is separate from the Group CEO. It can inspect authorised company records, approvals, AI policies and audit history, but it cannot direct staff, approve its own requests, manage accounts or execute operational changes.</span></div>
              <div className="founder-oversight-grid">
                <button className="panel" onClick={() => setActive('Audit & Governance')}><span>⌑</span><strong>Audit & Governance</strong><small>Inspect immutable activity and security history</small></button>
                <button className="panel" onClick={() => setActive('Approvals')}><span>✓</span><strong>Approval Oversight</strong><small>Review pending, approved and rejected decisions</small></button>
                <button className="panel" onClick={() => setActive('AI Workforce')}><span>◉</span><strong>AI Workforce</strong><small>Inspect registered AI identities and policy status</small></button>
                <button className="panel" onClick={() => setActive('Notifications')}><span>♧</span><strong>Notifications</strong><small>Read governance and company alerts</small></button>
              </div>
              <div className="panel founder-oversight-note"><strong>Separation of authority</strong><p>The Group CEO retains executive management authority. Founder Authority is an independent oversight identity and cannot be used to impersonate, replace or remove the CEO.</p></div>
            </div>
          )}

          {active === 'Staff Dashboard' && !isFounderAuthority && !isGroupCeo && (
            <div className="page-content">
              <div className="eyebrow">MY DREYPELLA WORKSPACE</div><h1>Good day, {firstName}.</h1>
              <p className="page-subtitle">Your assigned headquarters workspace. Available tools depend on the permissions granted to your account.</p>
              <div className="stats-grid">
                <div className="stat-card"><div className="stat-top"><span>Tasks in your scope</span><b>☷</b></div><strong>{user.permissions.includes('tasks.read')&&!tasksLoading&&!tasksError?tasks.length:'—'}</strong><small>{user.permissions.includes('tasks.read')?'Tasks available to your account':'Task access not assigned'}</small></div>
                <div className="stat-card"><div className="stat-top"><span>Active tasks</span><b>↗</b></div><strong>{user.permissions.includes('tasks.read')&&!tasksLoading&&!tasksError?tasks.filter(task=>!['completed','cancelled'].includes(task.status)).length:'—'}</strong><small>Not completed or cancelled</small></div>
                <div className="stat-card"><div className="stat-top"><span>Unread notifications</span><b>♧</b></div><strong>{user.permissions.includes('hq.notifications.read')?unreadNotifications:'—'}</strong><small>Personal headquarters alerts</small></div>
                <div className="stat-card"><div className="stat-top"><span>Pending approvals</span><b>✓</b></div><strong>{user.permissions.some(permission=>['hq.approvals.read','hq.approvals.decide'].includes(permission))?pendingApprovals:'—'}</strong><small>Awaiting authorised review</small></div>
              </div>
              <div className="section-heading"><div><h3>Available workspaces</h3><p>Open a workspace you have permission to access.</p></div></div>
              <div className="founder-oversight-grid">
                {[
                  {name:'Tasks & Projects',permission:'tasks.read',description:'View tasks in your authorised scope'},
                  {name:'Human Interventions',permission:'interventions.read',description:'Review blockers that require human action'},
                  {name:'Departments',permission:'departments.read',description:'View department structure and positions',also:'workforce.read'},
                  {name:'Approvals',permission:'hq.approvals.read',description:'Review approval requests assigned to your access',also:'hq.approvals.decide'},
                  {name:'Notifications',permission:'hq.notifications.read',description:'Read your personal company alerts'},
                  {name:'Finance',permission:'workspace.finance.read',description:'Open authorised finance records'},
                  {name:'Sales & CRM',permission:'workspace.sales-crm.read',description:'Open authorised customer and sales records'},
                  {name:'User Administration',permission:'users.manage',description:'Manage staff accounts and permissions'},
                ].filter(item=>user.permissions.includes(item.permission)||(item.also&&user.permissions.includes(item.also))).map(item=><button className="panel" key={item.name} onClick={()=>setActive(item.name)}><strong>{item.name}</strong><small>{item.description}</small></button>)}
              </div>
              {tasksError&&user.permissions.includes('tasks.read')&&<p className="task-error">{tasksError}</p>}
              {!user.permissions.some(permission=>['tasks.read','departments.read','workforce.read','hq.notifications.read','users.manage'].includes(permission)||permission.startsWith('workspace.')&&permission.endsWith('.read'))&&<div className="panel founder-oversight-note"><strong>No workspace permissions assigned</strong><p>Contact the Group CEO or authorised administrator to request access to the tools required for your role.</p></div>}
            </div>
          )}

          {active === 'CEO Dashboard' && !isFounderAuthority && (
            <>
              <div className="welcome-row">
                <div><div className="eyebrow">EXECUTIVE OVERVIEW</div><h1>Good day, {firstName}.</h1>
                  <p>Welcome to the command centre of the Dreypella Group.</p></div>
                <div className="date-chip">✦ &nbsp; GROUP HEADQUARTERS</div>
              </div>

              <section className="hero-banner">
                <div className="hero-content">
                  <div className="hero-label"><span /> YOUR CORPORATE OPERATING SYSTEM</div>
                  <h2>One vision.<br /><em>One intelligent</em> workforce.</h2>
                  <p>Manage your businesses, coordinate your departments and build the future of Dreypella from one headquarters.</p>
                  <button className="hero-button" onClick={() => setActive('AI Workforce')}>Explore AI workforce <span>→</span></button>
                </div>
                <div className="hero-art">
                  <div className="orbit orbit-one" /><div className="orbit orbit-two" />
                  <div className="core">D<span>✦</span></div>
                  <div className="orbit-tag tag-one">STRATEGY</div>
                  <div className="orbit-tag tag-two">INTELLIGENCE</div>
                  <div className="orbit-tag tag-three">EXECUTION</div>
                </div>
                <div className="hero-watermark">D</div>
              </section>

              <div className="section-heading"><div><h3>Company overview</h3><p>Your group-wide management snapshot.</p></div><span className="demo-label">FOUNDATION STAGE</span></div>

              <div className="stats-grid">
                <div className="stat-card"><div className="stat-top"><span>Business divisions</span><b>▣</b></div><strong>{divisions.length.toString().padStart(2, '0')}</strong><small>Defined divisions</small></div>
                <div className="stat-card"><div className="stat-top"><span>AI executive roles</span><b>✳</b></div><strong>{workforce.length.toString().padStart(2, '0')}</strong><small>Proposed positions</small></div>
                <div className="stat-card"><div className="stat-top"><span>Project tasks</span><b>☷</b></div><strong>{tasks.length.toString().padStart(2, '0')}</strong><small>{completed} completed in this prototype</small></div>
                <div className="stat-card"><div className="stat-top"><span>Pending approvals</span><b>✓</b></div><strong>{pendingApprovals.toString().padStart(2, '0')}</strong><small>Awaiting human decision</small></div>
              </div>

              <div className="dashboard-grid">
                <section className="panel tasks-panel">
                  <div className="panel-heading"><div><h3>Priority tasks</h3><p>Track your headquarters development.</p></div><button className="text-button" onClick={() => setActive('Tasks & Projects')}>View all →</button></div>
                  <div className="task-progress"><div><span>Project progress</span><strong>{taskProgress}%</strong></div><div className="progress-track"><div style={{ width: `${taskProgress}%` }} /></div></div>
                  {tasksLoading ? <p>Loading tasks...</p> : tasksError ? <p className="task-error">{tasksError}</p> : tasks.length === 0 ? <p>No tasks yet. Create a task to get started.</p> : tasks.slice(0, 4).map(task => (
                    <div className="task-row" key={task.id}>
                      <div className="task-info"><strong>{task.title}</strong>{task.description&&<p className="task-description">{task.description}</p>}<span>{task.department}</span></div>
                      <span className="task-status">{taskStatusLabel(task.status)}</span>
                    </div>
                  ))}
                </section>

                <section className="panel activity-panel">
                  <div className="panel-heading"><div><h3>Executive activity</h3><p>Headquarters activity monitor.</p></div><span className="live-indicator">● LOCAL</span></div>
                  {activityUnavailable ? <p className="activity-note">Governance activity is not available to this account.</p> : recentActivity.length === 0 ? <p className="activity-note">No recorded governance activity is available yet. New approvals, workforce changes and executive instructions will appear here.</p> : recentActivity.map((event, index) => (
                    <div className="activity-item" key={event.id}>
                      <div className={'activity-icon '+(index%3===0?'blue':index%3===1?'red':'gold')}>{event.source==='assistant'?'✳':event.source==='workforce'?'♙':'⌑'}</div>
                      <div><strong>{event.eventType.replaceAll('_',' ')}</strong><p>{activityDescription(event.reason)}</p><small>{event.source.replaceAll('_',' ')} · {new Date(event.occurredAt).toLocaleString()}</small></div>
                    </div>
                  ))}
                  <div className="activity-note">Live feed of records returned by the headquarters audit service. This is not a feed of external company transactions.</div>
                </section>
              </div>

              <div className="section-heading divisions-heading"><div><h3>Your business divisions</h3><p>One group. Multiple business opportunities.</p></div><button className="text-button" onClick={() => setActive('Business Divisions')}>Manage divisions →</button></div>
              <div className="division-grid">
                {divisions.map(division => <button className="division-card" key={division.name} onClick={() => setActive('Business Divisions')}>
                  <span className="division-icon">{division.icon}</span><strong>{division.name}</strong><p>{division.description}</p><span className="division-state">{division.state} <b>→</b></span>
                </button>)}
              </div>
            </>
          )}

          {active === 'CEO Command Centre' && !isFounderAuthority && (
            <div className="page-content">
              <div className="eyebrow">EXECUTIVE INTELLIGENCE</div><h1>CEO Command Centre</h1><p className="page-subtitle">Your communication interface with the Dreypella AI Personal Assistant.</p>
              <div className="command-layout">
                <div className="panel chat-panel">
                  <div className="chat-header"><div className="coo-avatar">✳</div><div><strong>AI Personal Assistant</strong><span>Persistent executive conversation · {assistantProviderStatus?.configured?'OpenAI '+assistantProviderStatus.model:'AI provider not configured'}</span></div><span className="status-dot" /></div>
                  <div className="chat-messages">{messages.map((message, index) => <div className={`message ${message.from === user.displayName ? 'ceo-message' : ''}`} key={message.id||index}><small>{message.from}</small><p>{message.text}</p>{message.metadata?.suggestedDepartment&&<><span className="assistant-suggestion">Suggested department: {message.metadata.suggestedDepartment} · {message.metadata.priority} priority · human review required</span>{user.permissions.some(permission=>permission==='tasks.create_all'||permission==='tasks.create')&&<button className="assistant-task-draft" onClick={()=>{const source=messages[index-1];const department=departments.find(item=>item.name===message.metadata?.suggestedDepartment);setNewTaskTitle((source?.text||'Executive task').slice(0,200));setNewTaskDescription(source?.text||'');setNewTaskDepartment(department?.id||'');setNewTaskPriority((message.metadata?.priority||'normal') as Task['priority']);setActive('Tasks & Projects')}}>Prepare task draft →</button>}</>}</div>)}</div>
                  {assistantError&&<p className="task-error" role="alert">{assistantError}</p>}<div className="chat-input"><textarea value={command} disabled={assistantSaving} onChange={e => setCommand(e.target.value)} placeholder="Give your executive team an instruction..." onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendCommand() } }} /><button disabled={assistantSaving||!command.trim()} onClick={()=>void sendCommand()}>{assistantSaving?'Saving…':'Send ↑'}</button></div>
                  <small className="chat-disclaimer">{assistantProviderStatus?.message||'Checking AI provider configuration…'} No external task, financial, legal, HR or company action is executed automatically; human approval remains required.</small>
                </div>
                <div className="panel command-side"><h3>CEO command examples</h3>{['Prepare a growth strategy for Dreypella Campus.','Identify new revenue opportunities.','Review our marketing priorities.','Prepare a weekly executive report.'].map(example => <button key={example} onClick={() => setCommand(example)}>{example} <span>↗</span></button>)}</div>
              </div>
            </div>
          )}


          {active === 'Executive Office' && !isFounderAuthority && (
            <div className="page-content">
              <div className="eyebrow">GROUP CEO SUPPORT</div>
              <h1>Executive Office</h1>
              <p className="page-subtitle">Your central coordination office for executive priorities, instructions and departmental follow-ups.</p>

              <div className="workforce-notice">
                <strong>AI Personal Assistant · Foundation Available</strong>
                <span>The CEO has a persistent executive conversation, saved instructions and transparent department-routing suggestions. Live AI reasoning, automated task routing, reminders and external integrations are not connected yet.</span>
              </div>

              <section className="panel employee-detail">
                <div className="employee-detail-top">
                  <div>
                    <div className="eyebrow">DIRECT REPORT TO GROUP CEO</div>
                    <h2>AI Personal Assistant</h2>
                    <p>Group CEO Executive Assistant · Executive Office</p>
                  </div>
                  <span className="planned-badge">FOUNDATION AVAILABLE</span>
                </div>

                <div className="employee-detail-columns">
                  <div>
                    <h3>Executive support</h3>
                    <ul>
                      <li>Schedule and priority management</li>
                      <li>Daily and weekly briefings</li>
                      <li>Meeting agendas and decision briefs</li>
                      <li>Organised executive records</li>
                    </ul>
                  </div>
                  <div>
                    <h3>Workforce coordination</h3>
                    <ul>
                      <li>Receive CEO instructions</li>
                      <li>Identify the responsible department</li>
                      <li>Coordinate authorised assignments</li>
                      <li>Track progress and request updates</li>
                      <li>Compile departmental responses</li>
                    </ul>
                  </div>
                  <div>
                    <h3>Authority boundaries</h3>
                    <p>Cannot approve spending, sign agreements, change permissions, send sensitive external communications or deploy live systems without the required human approval.</p>
                  </div>
                </div>
              </section>

              <div className="panel advisor-note">
                <h3>Current coordination capability</h3>
                <p>You can submit instructions in the CEO Command Centre. The system saves the conversation and may suggest a department using transparent keyword rules. You can review the suggestion and prepare a task draft; a human must confirm and create the task. Live AI reasoning, automatic routing and progress monitoring are not connected yet.</p>
                <span className="planned-badge">LIVE AI COORDINATION PENDING</span>
              </div>
            <WorkspaceModule key="executive-office" active="Executive Office" user={user} />
            </div>
          )}

          {active === 'AI Workforce' && <AiWorkforceModule user={user} />}
          {active === 'Trading Desk' && <TradingDeskModule user={user} />}
          {active === 'Private Network' && <DpnNetworkModule user={user} />}
          {active === 'Dreypella Connect' && <ConnectModule user={user} />}
          {(['Technology Team','Boardroom','AI Voice Studio'] as const).includes(active as 'Technology Team'|'Boardroom'|'AI Voice Studio') && <StrategicWorkspacesModule active={active as 'Technology Team'|'Boardroom'|'AI Voice Studio'} user={user} />}
          {active === 'User Administration' && user.permissions.includes('users.manage') && <UserAdministrationModule />}
          {active === 'Human Interventions' && <InterventionsModule user={user} />}
          {active === 'My Account' && <MyAccountModule user={user} />}

          {active === 'Departments' && (
            <div className="page-content">
              <div className="eyebrow">ORGANISATIONAL STRUCTURE</div>
              <h1>Departments & Position Catalogue</h1>
              <p className="page-subtitle">Review the group structure, position responsibilities and approval status. An approved position is still a catalogue authorisation; it does not appoint a person.</p>
              {registryLoading && <div className="panel workforce-empty">Loading department registry...</div>}
              {registryError && <div className="workforce-notice"><strong>Registry unavailable</strong><span>{registryError}</span></div>}
              <div className="employee-grid">{departments.map(d => <div className="employee-card" key={d.id}><div className="employee-icon">♧</div><span className="planned-badge">{d.status.toUpperCase()}</span><h3>{d.name}</h3><p>{d.description}</p><small>{d.positionCount} workforce positions · {d.departmentType}</small></div>)}</div>
              <section className="position-catalogue">
                <div className="position-catalogue-heading"><div><h2>Workforce positions</h2><p>{workforce.length} proposed or approved positions across the organisation</p></div><span className="planned-badge">HUMAN REVIEW REQUIRED</span></div>
                {positionReviewError && <div className="workforce-notice"><strong>Review not completed</strong><span>{positionReviewError}</span></div>}
                {workforce.length === 0 && !registryLoading ? <div className="panel workforce-empty">No workforce positions are available.</div> : <div className="position-review-grid">
                  {workforce.map(position => (
                    <article className="position-review-card" key={position.id}>
                      <div className="position-review-top"><span>{position.positionCode}</span><span className={'position-review-status '+position.effectiveStatus}>{position.effectiveStatus.replaceAll('_',' ')}</span></div>
                      <h3>{position.title}</h3>
                      <p className="position-review-department">{position.departmentName} · Reports to {position.supervisorTitle}</p>
                      <p>{position.name}</p>
                      <details><summary>Responsibilities, authority & boundaries</summary>
                        <strong>Responsibilities</strong><ul>{position.responsibilities.map(item=><li key={item}>{item}</li>)}</ul>
                        <strong>Capabilities</strong><ul>{position.capabilities.map(item=><li key={item}>{item}</li>)}</ul>
                        <strong>Authority</strong><p>{position.authority}</p>
                        <strong>Approval boundaries</strong><ul>{position.approvalBoundaries.map(item=><li key={item}>{item}</li>)}</ul>
                      </details>
                      {position.reviewDecision ? <div className="position-review-outcome"><strong>{position.reviewDecision === 'approved' ? 'Approved' : 'Rejected'} by {position.reviewerName || 'authorised reviewer'}</strong><p>{position.reviewReason}</p></div> : user.permissions.includes('workforce.positions.approve') ? <div className="position-review-actions">
                        <textarea value={positionReviewReasons[position.id]||''} onChange={event=>setPositionReviewReasons(current=>({...current,[position.id]:event.target.value}))} placeholder="Record the reason for this position review..." maxLength={1000} aria-label={'Review reason for '+position.title}/>
                        <div><button disabled={positionReviewSaving||!positionReviewReasons[position.id]?.trim()} onClick={()=>void reviewPosition(position.id,'approved')}>Approve position</button><button className="position-reject" disabled={positionReviewSaving||!positionReviewReasons[position.id]?.trim()} onClick={()=>void reviewPosition(position.id,'rejected')}>Reject position</button></div>
                      </div> : <p className="position-review-readonly">Pending authorised human review.</p>}
                    </article>
                  ))}
                </div>}
              </section>
              <section className="workforce-operations-panel">
                <div className="position-catalogue-heading"><div><h2>Workforce posts & appointments</h2><p>Create approved posts, appoint active human employees and review current assignments.</p></div></div>
                {workforceAdminError&&<div className="workforce-notice"><strong>Workforce action not completed</strong><span>{workforceAdminError}</span></div>}
                {user.permissions.includes('workforce.structure.manage')&&<form className="workforce-operation-form" onSubmit={createWorkforcePost}>
                  <h3>Create an authorised workforce post</h3>
                  <input value={postCode} onChange={e=>setPostCode(e.target.value.toUpperCase())} placeholder="Post code" maxLength={60} required/>
                  <select value={postPositionId} onChange={e=>setPostPositionId(e.target.value)} required><option value="">Select an approved position</option>{workforce.filter(position=>position.effectiveStatus==='approved').map(position=><option key={position.id} value={position.id}>{position.title} · {position.departmentName}</option>)}</select>
                  <select value={postUnitId} onChange={e=>setPostUnitId(e.target.value)} required><option value="">Select organisation unit</option>{organizationUnits.filter(unit=>unit.status==='active').map(unit=><option key={unit.id} value={unit.id}>{unit.name} · {unit.code}</option>)}</select>
                  <select value={postReportsToId} onChange={e=>setPostReportsToId(e.target.value)}><option value="">No reporting post selected</option>{workforcePosts.filter(post=>post.status!=='retired').map(post=><option key={post.id} value={post.id}>{post.postCode} · {post.positionTitle}</option>)}</select>
                  <textarea value={postReason} onChange={e=>setPostReason(e.target.value)} placeholder="Reason for establishing this post (required)" maxLength={1000} required/>
                  <button disabled={workforceAdminSaving||workforce.filter(position=>position.effectiveStatus==='approved').length===0||organizationUnits.filter(unit=>unit.status==='active').length===0}>{workforceAdminSaving?'Saving…':'Create vacant post'}</button>
                </form>}
                {user.permissions.includes('workforce.appointments.manage')&&<form className="workforce-operation-form" onSubmit={createWorkforceAppointment}>
                  <h3>Appoint an active human employee</h3>
                  <select value={appointmentEmployeeId} onChange={e=>setAppointmentEmployeeId(e.target.value)} required><option value="">Select active employee</option>{eligibleEmployees.map(employee=><option key={employee.id} value={employee.id}>{employee.displayName}</option>)}</select>
                  <select value={appointmentPostId} onChange={e=>setAppointmentPostId(e.target.value)} required><option value="">Select vacant approved post</option>{workforcePosts.filter(post=>post.status==='vacant').map(post=><option key={post.id} value={post.id}>{post.postCode} · {post.positionTitle} · {post.organizationUnitName}</option>)}</select>
                  <select value={appointmentType} onChange={e=>setAppointmentType(e.target.value)}><option value="primary">Primary appointment</option><option value="secondary">Secondary appointment</option><option value="acting">Acting appointment</option><option value="temporary">Temporary appointment</option></select>
                  <textarea value={appointmentReason} onChange={e=>setAppointmentReason(e.target.value)} placeholder="Reason and appointment authority (required)" maxLength={1000} required/>
                  <button disabled={workforceAdminSaving||eligibleEmployees.length===0||workforcePosts.filter(post=>post.status==='vacant').length===0}>{workforceAdminSaving?'Saving…':'Confirm appointment'}</button>
                </form>}
                <div className="workforce-operation-columns">
                  <div><h3>Workforce posts</h3>{workforcePosts.length===0?<p className="position-review-readonly">No posts created yet.</p>:workforcePosts.map(post=><article key={post.id}><strong>{post.postCode} · {post.positionTitle}</strong><small>{post.departmentName} · {post.organizationUnitName}</small><span>{post.status.replaceAll('_',' ')}</span>{post.employeeName&&<p>Current appointee: {post.employeeName}</p>}</article>)}</div>
                  <div><h3>Appointment register</h3>{workforceAppointments.length===0?<p className="position-review-readonly">No appointments recorded yet.</p>:workforceAppointments.map(appointment=><article key={appointment.id}><strong>{appointment.employeeName||'Employee'} · {appointment.positionTitle}</strong><small>{appointment.postCode} · {appointment.departmentName} · {appointment.organizationUnitName}</small><span>{appointment.appointmentType} · {appointment.status}</span>{appointment.reason&&<p>{appointment.reason}</p>}{appointment.status==='active'&&user.permissions.includes('workforce.appointments.manage')&&<div className="appointment-end-control"><input value={appointmentEndReasons[appointment.id]||''} onChange={e=>setAppointmentEndReasons(current=>({...current,[appointment.id]:e.target.value}))} placeholder="Reason for ending appointment" maxLength={1000}/><button disabled={workforceAdminSaving||!appointmentEndReasons[appointment.id]?.trim()} onClick={()=>void endWorkforceAppointment(appointment.id)}>End appointment</button></div>}</article>)}</div>
                </div>
              </section>
            </div>
          )}

          {active === 'Business Divisions' && (
            <div className="page-content">
              <div className="eyebrow">GROUP PORTFOLIO</div><h1>Business Divisions</h1><p className="page-subtitle">Manage the group portfolio and maintain the formal organisation hierarchy.</p>
              <div className="division-grid large">{divisions.map(d => <div className="division-card" key={d.name}><span className="division-icon">{d.icon}</span><strong>{d.name}</strong><p>{d.description}</p><span className="division-state">{d.state}</span></div>)}</div>
              <section className="org-unit-panel">
                <div><h2>Organisation structure</h2><p>Group, subsidiary, division and business-unit records. Parent-child rules are enforced by the server.</p></div>
                {unitError&&<div className="workforce-notice"><strong>Structure update not completed</strong><span>{unitError}</span></div>}
                {user.permissions.includes('workforce.structure.manage')&&<form className="org-unit-form" onSubmit={createOrganizationUnit}>
                  <input value={unitCode} onChange={e=>setUnitCode(e.target.value.toUpperCase())} placeholder="Unit code" maxLength={60} required/>
                  <input value={unitName} onChange={e=>setUnitName(e.target.value)} placeholder="Organisation unit name" maxLength={180} required/>
                  <select value={unitType} onChange={e=>{setUnitType(e.target.value as OrganizationUnit['unitType']);setUnitParent('')}}><option value="subsidiary">Subsidiary</option><option value="division">Division</option><option value="business_unit">Business unit</option><option value="group">Group (root)</option></select>
                  {unitType!=='group'&&<select value={unitParent} onChange={e=>setUnitParent(e.target.value)} required><option value="">Select parent unit</option>{organizationUnits.filter(unit=>unit.status==='active'&&unit.unitType===({subsidiary:'group',division:'subsidiary',business_unit:'division'} as Record<string,string>)[unitType]).map(unit=><option key={unit.id} value={unit.id}>{unit.name} · {unit.code}</option>)}</select>}
                  <textarea value={unitReason} onChange={e=>setUnitReason(e.target.value)} placeholder="Reason for creating this unit (optional)" maxLength={1000}/>
                  <button disabled={unitSaving}>{unitSaving?'Saving…':'Create organisation unit'}</button>
                </form>}
                <div className="org-unit-list">{organizationUnits.map(unit=><article key={unit.id}><div><strong>{unit.name}</strong><small>{unit.code} · {unit.unitType.replaceAll('_',' ')}</small></div><span>{unit.status}</span><p>{unit.parentName?'Under '+unit.parentName:'Top-level group'}</p></article>)}</div>
              </section>
              {user.permissions.some(permission=>['workspace.business-divisions.read','workspace.business-divisions.create','workspace.business-divisions.manage'].includes(permission))&&<WorkspaceModule key="business-divisions" active="Business Divisions" user={user} />}
            </div>
          )}

          {active === "Tasks & Projects" && (
            <div className="page-content">
              <div className="eyebrow">WORK MANAGEMENT</div>
              <h1>Tasks & Projects</h1>
              <p className="page-subtitle">Create, monitor and update headquarters tasks.</p>
              <div className="panel full-panel">
                <div className="panel-heading"><div><h3>HQ development tasks</h3><p>{completed} of {tasks.length} completed</p></div></div>
                {user.permissions.some(permission => permission === "tasks.create" || permission === "tasks.create_all") && (
                  <form className="task-create-form" onSubmit={event => { event.preventDefault(); void createTask() }}>
                    <input value={newTaskTitle} onChange={event => setNewTaskTitle(event.target.value)} placeholder="Task title" required />
                    <select value={newTaskDepartment} onChange={event => setNewTaskDepartment(event.target.value)} required aria-label="Department" disabled={registryLoading || departments.length === 0}><option value="">Select department</option>{departments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}</select>
                    <textarea value={newTaskDescription} onChange={event => setNewTaskDescription(event.target.value)} placeholder="Description (optional)" />
                    <label className="task-due-field">Due date and time<input type="datetime-local" value={newTaskDueAt} onChange={event=>setNewTaskDueAt(event.target.value)}/></label>
                    <div className="task-create-actions">
                      <select value={newTaskPriority} onChange={event => setNewTaskPriority(event.target.value as Task["priority"])}>
                        <option value="low">Low priority</option><option value="normal">Normal priority</option><option value="high">High priority</option><option value="urgent">Urgent priority</option>
                      </select>
                      <button type="submit" disabled={taskSaving}>{taskSaving ? "Saving..." : "Create task"}</button>
                    </div>
                  </form>
                )}
                <div className="task-list-filters"><input className="search-input" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search tasks or departments..." /><select value={taskStatusFilter} onChange={event=>setTaskStatusFilter(event.target.value as TaskStatus|'all')} aria-label="Filter tasks by status"><option value="all">All statuses</option>{Object.keys(taskTransitions).map(status=><option key={status} value={status}>{taskStatusLabel(status as TaskStatus)}</option>)}</select></div>
                {tasksError && <p className="task-error">{tasksError}</p>}
                {tasksLoading ? <p>Loading tasks...</p> : filteredTasks.length === 0 ? <p>No matching tasks.</p> : filteredTasks.map(task => (
                  <div className="task-row" key={task.id}>
                    <div className="task-info"><strong>{task.title}</strong><span>{task.department} · {task.priority} · {taskStatusLabel(task.status)}{task.assignment?.assigneeName ? ' · Assigned to '+task.assignment.assigneeName : ''}{task.due_at ? ' · Due '+new Date(task.due_at).toLocaleDateString() : ''}</span></div>
                    {task.events&&task.events.length>0&&<div className="task-event-summary">{(expandedTaskHistory[task.id]?task.events:task.events.slice(-2)).map(event=><small key={event.id}>{event.action.replaceAll('_',' ')} · {new Date(event.occurred_at).toLocaleString()}{typeof event.details.reason==='string'?' · '+event.details.reason:''}</small>)}{task.events.length>2&&<button type="button" className="task-history-toggle" aria-expanded={Boolean(expandedTaskHistory[task.id])} onClick={()=>setExpandedTaskHistory(current=>({...current,[task.id]:!current[task.id]}))}>{expandedTaskHistory[task.id]?'Show recent history':`View all ${task.events.length} events`}</button>}</div>}
                    {user.permissions.some(permission => ["tasks.update_assigned", "tasks.update_department", "tasks.update_all"].includes(permission)) && taskTransitions[task.status].length > 0 && (
                      <div className="task-status-controls"><input className="task-status-reason" value={taskStatusReasons[task.id]||''} onChange={event=>setTaskStatusReasons(current=>({...current,[task.id]:event.target.value}))} placeholder="Reason for status change" maxLength={1000} aria-label="Reason for task status change"/><select className="task-status-select" value={task.status} disabled={taskSaving} onChange={event => void updateTaskStatus(task.id, event.target.value as TaskStatus)}>
                        <option value={task.status}>{taskStatusLabel(task.status)}</option>
                        {taskTransitions[task.status].map(status => <option key={status} value={status}>{taskStatusLabel(status)}</option>)}
                      </select></div>
                    )}
                    {user.permissions.includes('tasks.assign')&&['queued','assigned','running'].includes(task.status)&&(
                      <div className="task-assignment-controls">
                        <small>Assigned to: {task.assignment?.assigneeName||'Unassigned'}</small>
                        <button className="task-assignment-toggle" disabled={taskAssignmentLoading[task.id]} onClick={()=>void loadTaskAssignees(task.id)}>{taskAssignmentLoading[task.id]?'Loading staff…':'Assign / reassign'}</button>
                        {taskAssignees[task.id]&&<div className="task-assignment-form">
                          <select value={taskAssigneeSelections[task.id]||''} onChange={event=>setTaskAssigneeSelections(current=>({...current,[task.id]:event.target.value}))}><option value="">Select eligible staff</option>{taskAssignees[task.id].map(person=><option key={person.id} value={person.id}>{person.displayName}</option>)}</select>
                          <input value={taskAssignmentReasons[task.id]||''} onChange={event=>setTaskAssignmentReasons(current=>({...current,[task.id]:event.target.value}))} placeholder="Reason for assignment" maxLength={1000}/>
                          <button disabled={taskAssignmentSaving||!taskAssigneeSelections[task.id]||!taskAssignmentReasons[task.id]?.trim()} onClick={()=>void assignTaskToStaff(task.id)}>{taskAssignmentSaving?'Assigning…':'Confirm assignment'}</button>
                        </div>}
                        <button className="task-assignment-toggle" disabled={aiTaskAssignmentLoading[task.id]} onClick={()=>void loadAiTaskAssignees(task.id)}>{aiTaskAssignmentLoading[task.id]?'Loading AI workforce…':'Delegate to AI employee'}</button>
                        {aiTaskAssignees[task.id]&&<div className="task-assignment-form">
                          {aiTaskAssignees[task.id].length===0?<small>No active AI employee has an approved policy, configured provider secret and permission for this department.</small>:<>
                            <select value={aiTaskAssigneeSelections[task.id]||''} onChange={event=>setAiTaskAssigneeSelections(current=>({...current,[task.id]:event.target.value}))}><option value="">Select eligible AI employee</option>{aiTaskAssignees[task.id].map(person=><option key={person.id} value={person.id}>{person.displayName}</option>)}</select>
                            <input value={aiTaskAssignmentReasons[task.id]||''} onChange={event=>setAiTaskAssignmentReasons(current=>({...current,[task.id]:event.target.value}))} placeholder="Reason for AI delegation" maxLength={1000}/>
                            <button disabled={aiTaskAssignmentSaving||!aiTaskAssigneeSelections[task.id]||!aiTaskAssignmentReasons[task.id]?.trim()} onClick={()=>void assignTaskToAi(task.id)}>{aiTaskAssignmentSaving?'Assigning…':'Confirm AI assignment'}</button>
                            <small>Supervised, high-priority and sensitive-department tasks are held for human approval. Assignment is recorded; provider execution remains separately gated.</small>
                          </>}
                        </div>}
                      </div>
                    )}
                    {(task.assignment?.assigneeType==='ai_employee'||task.events?.some(event=>['ai_task_run_started','ai_task_output_ready','ai_task_run_failed'].includes(event.action)))&&<div className="task-ai-run-controls">
                      <div><strong>AI work execution</strong><small>{task.assignment?.assigneeName||'AI employee'} · draft-only runtime · human review required before completion</small></div>
                      {task.assignment?.assigneeType==='ai_employee'&&['assigned','running'].includes(task.status)&&<button disabled={aiTaskRunSaving} onClick={()=>void runAiTaskDraft(task.id)}>{aiTaskRunSaving?'Running AI draft…':'Run AI draft'}</button>}
                      {task.assignment?.assigneeType==='ai_employee'&&task.status==='awaiting_approval'&&<small className="task-ai-approval-note">Human approval required. Move this task to Running only after reviewing its scope and approving draft generation.</small>}
                      <button className="task-assignment-toggle" disabled={aiTaskRunLoading[task.id]} onClick={()=>void loadAiTaskRuns(task.id)}>{aiTaskRunLoading[task.id]?'Loading run history…':'View AI run history'}</button>
                      {aiTaskRuns[task.id]?.map(run=><details key={run.id} className="task-ai-run"><summary>{run.status.replaceAll('_',' ')} · {run.model} · {new Date(run.startedAt).toLocaleString()}</summary>{run.outputText&&<pre>{run.outputText}</pre>}{run.errorText&&<small>{run.errorText}</small>}</details>)}
                    </div>}
                  </div>
                ))}
              </div>
              {user.permissions.some(permission=>['workspace.projects.read','workspace.projects.create','workspace.projects.manage'].includes(permission))&&<WorkspaceModule key="projects" active="Tasks & Projects" user={user} />}
            </div>
          )}{active === 'Investment Intelligence' && (
            <div className="page-content">
              <div className="eyebrow">FINANCIAL RESEARCH & INTELLIGENCE</div>
              <h1>AI Investment Finder & Advisor</h1>
              <p className="page-subtitle">Research investment opportunities, compare risks and prepare evidence-based reports for the CEO.</p>
              <div className="advisor-status"><span className="status-dot" /> PLANNED OFFICE · LIVE MARKET DATA NOT CONNECTED</div>
              <div className="advisor-grid">
                <section className="panel advisor-card"><div className="employee-icon">⌕</div><h3>Opportunity Finder</h3><p>Research Nigerian and international investment opportunities across different asset classes.</p><ul><li>Stocks and ETFs</li><li>Government and corporate bonds</li><li>Treasury bills and fixed income</li><li>Mutual funds and real estate</li><li>Legitimate business opportunities</li></ul></section>
                <section className="panel advisor-card"><div className="employee-icon">◈</div><h3>Investment Analysis</h3><p>Prepare structured comparisons using verified and dated information.</p><ul><li>Current prices and entry costs</li><li>Historical performance</li><li>Fees, taxes and liquidity</li><li>Risk and time horizon</li><li>Optimistic, base and pessimistic scenarios</li></ul></section>
                <section className="panel advisor-card"><div className="employee-icon">▤</div><h3>Investment Reports</h3><p>Every report should explain the evidence behind its conclusions.</p><ul><li>Source links and publication dates</li><li>Potential returns and assumptions</li><li>Risk comparisons and alternatives</li><li>Regulatory and fraud checks</li><li>Clear recommendations and limitations</li></ul></section>
                <section className="panel advisor-card"><div className="employee-icon">◷</div><h3>Portfolio Monitoring</h3><p>Planned monitoring of CEO-approved watchlists and investments.</p><ul><li>Price and market developments</li><li>Material company announcements</li><li>Risk alerts and review reminders</li><li>Performance summaries</li><li>Human approval before transactions</li></ul></section>
              </div>
              <div className="panel advisor-note"><h3>Accuracy and investment safety</h3><p>No investment return is guaranteed. The advisor must distinguish verified facts from estimates, show the date of every time-sensitive figure, cite credible sources, disclose uncertainty and never invent market data. No trades or movement of company funds without your explicit approval.</p><span className="planned-badge">AI AND MARKET DATA INTEGRATION PENDING</span></div>
            <WorkspaceModule key="investment" active="Investment Intelligence" user={user} />
            </div>
          )}

          {active === 'Legal & Compliance' && (
            <div className="page-content">
              <div className="eyebrow">CORPORATE LEGAL INTELLIGENCE</div>
              <h1>AI Legal Advisor</h1>
              <p className="page-subtitle">Support Dreypella with legal research, contract review, governance and regulatory compliance.</p>
              <div className="advisor-status"><span className="status-dot" /> PLANNED OFFICE · LEGAL RESEARCH CONNECTION PENDING</div>
              <div className="advisor-grid">
                <section className="panel advisor-card"><div className="employee-icon">⚖</div><h3>Legal Research</h3><p>Research applicable laws and regulations, starting with Nigeria.</p><ul><li>Business and company law</li><li>Employment and labour matters</li><li>Consumer and data protection</li><li>Commercial and contract law</li><li>Relevant international jurisdictions</li></ul></section>
                <section className="panel advisor-card"><div className="employee-icon">▤</div><h3>Contract & Document Review</h3><p>Review documents and identify clauses that may require professional attention.</p><ul><li>Partnership agreements</li><li>Vendor and service contracts</li><li>Employment agreements</li><li>Terms of service and policies</li><li>Drafting support for lawyer review</li></ul></section>
                <section className="panel advisor-card"><div className="employee-icon">✓</div><h3>Compliance Management</h3><p>Organise regulatory obligations and help the company track compliance work.</p><ul><li>Registration and licensing checks</li><li>Regulatory obligation checklists</li><li>Filing and renewal deadlines</li><li>Corporate governance records</li><li>Compliance risk reports</li></ul></section>
                <section className="panel advisor-card"><div className="employee-icon">◈</div><h3>Legal Risk & Disputes</h3><p>Identify potential legal exposure and prepare organised summaries for counsel.</p><ul><li>Contractual risk assessments</li><li>Dispute and evidence summaries</li><li>Potential liability identification</li><li>Legal deadline alerts</li><li>Escalation to qualified lawyers</li></ul></section>
              </div>
              <div className="panel advisor-note"><h3>Legal accuracy and human oversight</h3><p>Every legal report must identify its jurisdiction, cite authoritative legislation or court decisions, show source dates and flag uncertainty. The AI is a research assistant, not a substitute for a qualified lawyer. It cannot sign agreements, file legal documents or make legal commitments on behalf of Dreypella.</p><span className="planned-badge">LEGAL DATABASE AND LAWYER WORKFLOW PENDING</span></div>
            <WorkspaceModule key="legal-compliance" active="Legal & Compliance" user={user} />
            </div>
          )}

          {(['Finance','Sales & CRM','Marketing','Human Resources','Research Centre','Company Reports','Company Memory','Operations','Customer Relations','Investment Intelligence','Legal & Compliance','Approvals','Notifications','Audit & Governance'].includes(active)) && (
            <WorkspaceModule key={active} active={active} user={user} />
          )}

          {active !== 'CEO Dashboard' && !['Founder Oversight', 'CEO Command Centre', 'Executive Office', 'AI Workforce', 'Departments', 'Business Divisions', 'Tasks & Projects', 'Human Interventions', 'Staff Dashboard', 'User Administration', 'My Account', 'Investment Intelligence', 'Legal & Compliance', 'Finance', 'Sales & CRM', 'Marketing', 'Human Resources', 'Research Centre', 'Company Reports', 'Company Memory', 'Operations', 'Customer Relations', 'Approvals', 'Notifications', 'Audit & Governance'].includes(active) && (
            <div className="page-content"><div className="eyebrow">HEADQUARTERS MODULE</div><h1>{active}</h1><p className="page-subtitle">This module is part of the Dreypella HQ development roadmap.</p><div className="panel coming-soon"><div className="coming-icon">✳</div><h2>Module under development</h2><p>We are establishing the secure data layer and business integrations required to make this module operational.</p><span className="planned-badge">NOT YET CONNECTED</span></div></div>
          )}

          <footer className="footer"><span>© 2026 DREYPELLA GROUP</span><span>MOVE. DELIVER. SHOP. EARN.</span><span>HQ DEVELOPMENT EDITION</span></footer>
        </div>
      </main>
      {mobileMenu && <button className="mobile-overlay" onClick={() => setMobileMenu(false)} aria-label="Close menu" />}
    </div>
  )
}

export default App
