import { randomUUID } from 'node:crypto'
import { getDatabase } from '../database/connection.js'
import {
  assertCanAssignTask,
  assertCanCreateTask,
  assertCanReadTask,
  assertCanUpdateTask,
  taskReadScope,
} from './task-access-service.js'

const priorities = new Set(['low', 'normal', 'high', 'urgent'])

const transitions = {
  queued: ['assigned', 'cancelled'],
  assigned: ['queued', 'running', 'awaiting_approval', 'blocked_human_intervention', 'cancelled'],
  running: ['verifying', 'awaiting_approval', 'blocked_human_intervention', 'failed', 'cancelled'],
  verifying: ['running', 'completed', 'awaiting_approval', 'blocked_human_intervention', 'failed'],
  awaiting_approval: ['assigned', 'running', 'blocked_human_intervention', 'cancelled'],
  blocked_human_intervention: [],
  failed: ['queued', 'cancelled'],
  completed: [],
  cancelled: [],
}

function requiredText(value, field, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw new TypeError(`${field} must be a non-empty string of at most ${maxLength} characters.`)
  }
  return value.trim()
}

function validateActor(actor) {
  if (!actor || !['system', 'human', 'ai_employee'].includes(actor.type)) {
    throw new TypeError('Actor type must be system, human or ai_employee.')
  }
  return { type: actor.type, id: requiredText(actor.id, 'Actor ID', 120) }
}

function recordEvent(db, taskId, actor, action, previousStatus, newStatus, details) {
  db.prepare(`
    INSERT INTO task_events (
      id, task_id, actor_type, actor_id, action,
      previous_status, new_status, details_json, occurred_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(), taskId, actor.type, actor.id, action,
    previousStatus, newStatus, JSON.stringify(details),
    new Date().toISOString(),
  )
}

function readTask(id) {
  const db = getDatabase()
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)
  if (!task) return null

  const events = db.prepare(`
    SELECT id, actor_type, actor_id, action, previous_status,
      new_status, details_json, occurred_at
    FROM task_events
    WHERE task_id = ?
    ORDER BY occurred_at ASC, rowid ASC
  `).all(id).map(event => ({
    ...event,
    details: JSON.parse(event.details_json),
  }))
  const assignment=db.prepare(`
    SELECT a.assignee_type AS assigneeType,a.assignee_id AS assigneeId,
      COALESCE(u.display_name,ai.display_name) AS assigneeName,
      a.assigned_at AS assignedAt,a.reason
    FROM task_assignments a
    LEFT JOIN users u ON a.assignee_type='human' AND u.id=a.assignee_id
    LEFT JOIN ai_employees ai ON a.assignee_type='ai_employee' AND ai.id=a.assignee_id
    WHERE a.task_id=? AND a.revoked_at IS NULL
  `).get(id)||null

  return { ...task, assignment, events }
}

export function createTask(input) {
  if (!input || typeof input !== 'object') {
    throw new TypeError('Task input is required.')
  }

  const title = requiredText(input.title, 'Title', 200)
  const description = typeof input.description === 'string' ? input.description : ''
  if (description.length > 10000) throw new TypeError('Description is too long.')

  const department = requiredText(input.department, 'Department', 120)
  const createdBy = requiredText(input.createdBy, 'Created by', 120)
  const actor = validateActor(input.actor)
  const priority = input.priority ?? 'normal'
  if (!priorities.has(priority)) throw new TypeError('Invalid task priority.')

  if (input.assignedEmployee != null) {
    throw new TypeError('Task assignment must use the authorised assignment workflow.')
  }

  const dueAt = input.dueAt ?? null
  if (dueAt !== null && (typeof dueAt !== 'string' || !Number.isFinite(Date.parse(dueAt)))) {
    throw new TypeError('Due date must be a valid date string.')
  }

  const db = getDatabase()
  const departmentRecord = db.prepare(`
    SELECT id, name, code
    FROM departments
    WHERE lower(id) = lower(?)
      OR lower(code) = lower(?)
      OR lower(name) = lower(?)
    LIMIT 1
  `).get(department, department, department)

  if (!departmentRecord) throw new TypeError('Select a valid registered department.')
  assertCanCreateTask(departmentRecord.id, input.identity)

  const id = randomUUID()
  const now = new Date().toISOString()

  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(`
      INSERT INTO tasks (
        id, title, description, department, department_id,
        assigned_employee, created_by, priority, status,
        due_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 'queued', ?, ?, ?)
    `).run(
      id, title, description, departmentRecord.name, departmentRecord.id,
      createdBy, priority, dueAt, now, now,
    )

    recordEvent(
      db, id, actor, 'task_created', null, 'queued',
      { title, department: departmentRecord.name, departmentId: departmentRecord.id, priority },
    )
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }

  return readTask(id)
}

export function transitionTask(taskId, nextStatus, actorInput, identity, details = {}) {
  const id = requiredText(taskId, 'Task ID', 120)
  const actor = validateActor(actorInput)

  if (!Object.hasOwn(transitions, nextStatus)) {
    throw new TypeError('Invalid task status.')
  }
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    throw new TypeError('Task event details must be an object.')
  }
  const reason=requiredText(details.reason,'Status change reason',1000)

  const db = getDatabase()
  db.exec('BEGIN IMMEDIATE')
  try {
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)
    if (!task) throw new Error('Task not found.')

    assertCanUpdateTask(task, identity)

    if (!transitions[task.status].includes(nextStatus)) {
      throw new Error(`Transition from ${task.status} to ${nextStatus} is not allowed.`)
    }

    const now = new Date().toISOString()
    db.prepare(`
      UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?
    `).run(nextStatus, now, id)

    const assignment=db.prepare('SELECT assignee_type,assignee_id FROM task_assignments WHERE task_id=? AND revoked_at IS NULL').get(id)
    if(assignment&&['queued','completed','failed','cancelled'].includes(nextStatus)){
      db.prepare('UPDATE task_assignments SET revoked_at=? WHERE task_id=? AND revoked_at IS NULL').run(now,id)
      if(assignment.assignee_type==='human'&&assignment.assignee_id!==actor.id){
        const message=nextStatus==='queued'?'The task '+task.title+' has returned to the queue and is no longer assigned to you.':'The task '+task.title+' is now '+nextStatus+' and is no longer assigned to you.'
        db.prepare('INSERT INTO hq_notifications(id,user_id,category,title,message,target_type,target_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
          .run(randomUUID(),assignment.assignee_id,'task_status','Task assignment ended',message,'task',id,now)
      }
    }
    recordEvent(db, id, actor, 'status_changed', task.status, nextStatus, { ...details, reason })
    if(task.status==='awaiting_approval'&&['assigned','running'].includes(nextStatus)&&assignment?.assignee_type==='ai_employee'){
      recordEvent(db,id,actor,'ai_task_human_approved','awaiting_approval',nextStatus,{
        aiEmployeeId:assignment.assignee_id,reason,humanApproval:true,
      })
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }

  return readTask(id)
}

async function callOpenAiTaskDraft({apiKey,model,systemPrompt,userPrompt,signal}){
  const endpoint=process.env.DREYPELLA_OPENAI_RESPONSES_URL||'https://api.openai.com/v1/responses'
  const response=await fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},
    signal,body:JSON.stringify({model,input:[
      {role:'system',content:[{type:'input_text',text:systemPrompt}]},
      {role:'user',content:[{type:'input_text',text:userPrompt}]},
    ],max_output_tokens:1800,store:false})})
  let data
  try{data=await response.json()}catch{data={}}
  if(!response.ok)throw Object.assign(new Error('AI provider request failed with status '+response.status+'.'),{status:502})
  const outputText=data.output_text||data.output?.flatMap(item=>item.content||[]).filter(item=>item.type==='output_text').map(item=>item.text).join('\n')||''
  if(typeof outputText!=='string'||!outputText.trim())throw new Error('AI provider returned no draft output.')
  return {outputText:outputText.trim(),model:data.model||model}
}

function aiTaskNeedsApproval(task,employee){
  return employee.autonomyLevel==='supervised'||['high','urgent'].includes(task.priority)||
    ['finance','hr','legal-compliance','investment'].includes(employee.moduleKey)
}

export async function runAssignedAiTaskDraft(taskId,identity,provider=callOpenAiTaskDraft){
  const requester=requireAssignmentPermission(identity),id=requiredText(taskId,'Task ID',120),db=getDatabase()
  let run,employee,task,apiKey,model,systemPrompt,userPrompt
  db.exec('BEGIN IMMEDIATE')
  try{
    task=db.prepare('SELECT * FROM tasks WHERE id=?').get(id)
    if(!task)throw new Error('Task not found.')
    assertCanAssignTask(task,identity)
    if(!['assigned','running'].includes(task.status))throw Object.assign(new Error('AI draft execution requires an assigned or running task. Complete any required human approval first.'),{status:409})
    const assignment=db.prepare(`SELECT assignee_type AS assigneeType,assignee_id AS assigneeId
      FROM task_assignments WHERE task_id=? AND revoked_at IS NULL`).get(id)
    if(!assignment||assignment.assigneeType!=='ai_employee')throw Object.assign(new Error('This task is not assigned to an active AI employee.'),{status:409})
    employee=readAiTaskAssignees(task,identity).find(item=>item.id===assignment.assigneeId)
    if(!employee)throw Object.assign(new Error('The assigned AI employee or approved provider configuration is no longer active.'),{status:409})
    const policy=db.prepare('SELECT allowed_tools_json AS allowedToolsJson FROM ai_agent_policies WHERE id=? AND status=\'active\'').get(employee.policyId)
    const allowedTools=policy?JSON.parse(policy.allowedToolsJson):[]
    if(allowedTools.length>0)throw Object.assign(new Error('This runtime is draft-only. Remove tool grants until the corresponding audited tool adapters are installed.'),{status:409})
    const needsApproval=aiTaskNeedsApproval(task,employee)
    if(needsApproval){
      const approval=db.prepare(`SELECT details_json AS detailsJson FROM task_events
        WHERE task_id=? AND action='ai_task_human_approved' ORDER BY occurred_at DESC,rowid DESC LIMIT 1`).get(id)
      const approved=approval&&JSON.parse(approval.detailsJson).aiEmployeeId===employee.id
      if(task.status!=='running'||!approved)throw Object.assign(new Error('This task requires an explicit human approval before AI execution.'),{status:409})
    }
    const coordination=db.prepare(`SELECT p.status FROM ai_coordination_items i JOIN ai_coordination_plans p ON p.id=i.plan_id WHERE i.task_id=?`).get(id)
    if(coordination&&!['approved','running'].includes(coordination.status))throw Object.assign(new Error('The AI CEO coordination plan requires human approval before specialist execution.'),{status:409})
    const blockedDependency=db.prepare(`SELECT dependency.title,dependency.status FROM task_dependencies d JOIN tasks dependency ON dependency.id=d.depends_on_task_id WHERE d.task_id=? AND dependency.status<>'completed' LIMIT 1`).get(id)
    if(blockedDependency)throw Object.assign(new Error('A prerequisite task is not completed: '+blockedDependency.title+' ('+blockedDependency.status+').'),{status:409})
    const activeRun=db.prepare("SELECT id FROM ai_task_runs WHERE task_id=? AND status='running' LIMIT 1").get(id)
    if(activeRun)throw Object.assign(new Error('An AI draft run is already in progress for this task.'),{status:409})
    apiKey=process.env[employee.providerKeyName]
    if(!apiKey?.trim())throw Object.assign(new Error('The configured AI provider secret is not available.'),{status:503})
    model=process.env.DREYPELLA_AI_MODEL||'gpt-6.2-astra'
    systemPrompt=[
      'You are an AI employee working inside Dreypella HQ.',
      'Prepare a useful, evidence-conscious draft for the assigned task.',
      'You have no tools and cannot access external systems, company files, accounts or the internet in this run.',
      'Do not claim that you sent messages, changed records, spent money, signed documents, deployed code or completed external actions.',
      'Identify assumptions, missing information, risks and the human decisions needed.',
      'Produce a concise but complete work product that a human reviewer can verify.',
      'Never approve your own work or represent your output as a final company decision.',
    ].join('\n')
    userPrompt=JSON.stringify({
      employee:{name:employee.displayName,role:employee.roleTitle,department:employee.department,autonomyLevel:employee.autonomyLevel},
      task:{title:task.title,description:task.description,department:task.department,priority:task.priority,dueAt:task.due_at},
      approvedModule:employee.moduleKey,
      permittedModules:employee.allowedModules,
      approvalBoundaries:JSON.parse(db.prepare('SELECT approval_boundaries_json AS value FROM ai_agent_policies WHERE id=?').get(employee.policyId).value),
      requiredOutput:['Draft work product','Evidence and assumptions','Risks and limitations','Recommended human review and next steps'],
    },null,2)
    const now=new Date().toISOString(),runId=randomUUID()
    db.prepare(`INSERT INTO ai_task_runs(id,task_id,ai_employee_id,policy_id,requested_by,provider,model,status,request_json,started_at,created_at)
      VALUES(?,?,?,?,?,'openai',?,'running',?,?,?)`).run(runId,id,employee.id,employee.policyId,requester,model,JSON.stringify({systemPrompt,userPrompt}),now,now)
    if(task.status==='assigned'){
      db.prepare("UPDATE tasks SET status='running',updated_at=? WHERE id=?").run(now,id)
      recordEvent(db,id,{type:'ai_employee',id:employee.id},'ai_task_run_started','assigned','running',{runId,aiEmployeeId:employee.id,model})
    }else{
      recordEvent(db,id,{type:'ai_employee',id:employee.id},'ai_task_run_started','running','running',{runId,aiEmployeeId:employee.id,model})
    }
    db.exec('COMMIT')
    run={id:runId,taskId:id,aiEmployeeId:employee.id,policyId:employee.policyId,status:'running',model,startedAt:now}
  }catch(error){db.exec('ROLLBACK');throw error}

  try{
    const signal=AbortSignal.timeout(45_000)
    const result=await provider({apiKey,model,systemPrompt,userPrompt,task,employee,signal})
    const outputText=requiredText(result?.outputText,'AI draft output',50000),usedModel=typeof result.model==='string'&&result.model.trim()?result.model.trim():model
    const now=new Date().toISOString()
    db.exec('BEGIN IMMEDIATE')
    try{
      const activeAssignment=db.prepare(`SELECT a.assignee_id AS assigneeId,e.status AS employeeStatus,p.status AS policyStatus
        FROM task_assignments a
        JOIN ai_employees e ON e.id=a.assignee_id
        JOIN ai_agent_policies p ON p.employee_id=e.id AND p.id=?
        WHERE a.task_id=? AND a.assignee_type='ai_employee' AND a.revoked_at IS NULL`).get(run.policyId,id)
      if(!activeAssignment||activeAssignment.assigneeId!==employee.id||activeAssignment.employeeStatus!=='active'||activeAssignment.policyStatus!=='active'){
        throw new Error('The AI assignment, employee activation or approved policy changed while the draft was running. The result was rejected for human review.')
      }
      const currentTask=db.prepare('SELECT status FROM tasks WHERE id=?').get(id)
      if(currentTask?.status!=='running')throw new Error('The task state changed while the AI draft was running. The result was rejected for human review.')
      db.prepare("UPDATE ai_task_runs SET status='awaiting_human_review',model=?,output_text=?,finished_at=? WHERE id=? AND status='running'")
        .run(usedModel,outputText,now,run.id)
      db.prepare("UPDATE tasks SET status='verifying',updated_at=? WHERE id=? AND status='running'").run(now,id)
      recordEvent(db,id,{type:'ai_employee',id:employee.id},'ai_task_output_ready','running','verifying',{
        runId:run.id,model:usedModel,outputLength:outputText.length,humanReviewRequired:true,
      })
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    return {...run,status:'awaiting_human_review',model:usedModel,outputText,finishedAt:now}
  }catch(error){
    const message=(error instanceof Error?error.message:'AI draft generation failed.').slice(0,2000),now=new Date().toISOString()
    db.exec('BEGIN IMMEDIATE')
    try{
      db.prepare("UPDATE ai_task_runs SET status='failed',error_text=?,finished_at=? WHERE id=? AND status='running'").run(message,now,run.id)
      const currentTask=db.prepare('SELECT status FROM tasks WHERE id=?').get(id)
      const taskStillRunning=currentTask?.status==='running'
      if(taskStillRunning)db.prepare("UPDATE tasks SET status='failed',updated_at=? WHERE id=? AND status='running'").run(now,id)
      recordEvent(db,id,{type:'ai_employee',id:employee.id},
        taskStillRunning?'ai_task_run_failed':'ai_task_output_rejected',
        currentTask?.status||null,taskStillRunning?'failed':currentTask?.status||null,
        {runId:run.id,error:message,taskStatePreserved:!taskStillRunning})
      db.exec('COMMIT')
    }catch(updateError){db.exec('ROLLBACK');throw updateError}
    throw Object.assign(new Error(message),{status:502})
  }
}

export function listAiTaskRuns(taskId,identity){
  const id=requiredText(taskId,'Task ID',120),task=getDatabase().prepare('SELECT * FROM tasks WHERE id=?').get(id)
  if(!task)throw new Error('Task not found.')
  assertCanReadTask(task,identity)
  return getDatabase().prepare(`SELECT id,task_id AS taskId,ai_employee_id AS aiEmployeeId,policy_id AS policyId,
    provider,model,status,output_text AS outputText,error_text AS errorText,started_at AS startedAt,
    finished_at AS finishedAt,created_at AS createdAt
    FROM ai_task_runs WHERE task_id=? ORDER BY created_at DESC LIMIT 50`).all(id)
}

export function getTask(taskId, identity) {
  const id = requiredText(taskId, 'Task ID', 120)
  const task = readTask(id)
  if (!task) return null
  assertCanReadTask(task, identity)
  return task
}

export function listTasks(filters = {}, identity) {
  const db = getDatabase()
  const scope = taskReadScope(identity)
  const conditions = [`(${scope.sql})`]
  const values = [...scope.params]

  for (const [field, column] of [
    ['status', 'tasks.status'],
    ['department', 'tasks.department'],
    ['assignedEmployee', 'tasks.assigned_employee'],
  ]) {
    if (filters[field] !== undefined) {
      conditions.push(`${column} = ?`)
      values.push(requiredText(filters[field], field, 120))
    }
  }

  const limit = Number.isInteger(filters.limit)
    ? Math.max(1, Math.min(filters.limit, 100))
    : 50

  const rows=db.prepare(`
    SELECT tasks.*
    FROM tasks
    WHERE ${conditions.join(' AND ')}
    ORDER BY tasks.created_at DESC
    LIMIT ?
  `).all(...values, limit)
  return rows.map(row=>readTask(row.id))
}

function requireAssignmentPermission(identity) {
  if(!identity?.user?.id||identity.user.status!=='active')throw new Error('Authentication required.')
  if(!identity.user.permissions?.includes('tasks.assign'))throw new Error('Permission denied.')
  return identity.user.id
}
export function listEligibleTaskAssignees(taskId,identity) {
  requireAssignmentPermission(identity)
  const id=requiredText(taskId,'Task ID',120),db=getDatabase()
  const task=db.prepare('SELECT * FROM tasks WHERE id=?').get(id)
  if(!task)throw new Error('Task not found.')
  assertCanAssignTask(task,identity)
  return db.prepare(`
    SELECT u.id,u.display_name AS displayName
    FROM users u
    JOIN user_roles ur ON ur.user_id=u.id AND ur.role_id='staff'
    JOIN user_department_memberships m ON m.user_id=u.id AND m.department_id=? AND m.status='active'
    WHERE u.status='active'
    ORDER BY u.display_name COLLATE NOCASE
  `).all(task.department_id)
}
const AI_TASK_MODULE_BY_DEPARTMENT_CODE={
  EXEC:'executive-office',FIN:'finance',SALES:'sales-crm',MKT:'marketing',HR:'hr',
  OPS:'operations',TECH:'projects',INNOV:'research',BIZDEV:'sales-crm',CX:'customer-relations',LEGAL:'legal-compliance',
  INVEST:'investment',RESEARCH:'research',TRADING:'investment',DIVOPS:'business-divisions',
}

function taskModuleKey(db,task){
  const department=db.prepare('SELECT code FROM departments WHERE id=?').get(task.department_id)
  return department?AI_TASK_MODULE_BY_DEPARTMENT_CODE[department.code]||null:null
}

function readAiTaskAssignees(task,identity){
  const db=getDatabase(),moduleKey=taskModuleKey(db,task)
  if(!moduleKey)return []
  return db.prepare(`SELECT e.id,e.employee_code AS employeeCode,e.display_name AS displayName,
    e.department,e.role_title AS roleTitle,p.id AS policyId,p.autonomy_level AS autonomyLevel,
    p.allowed_modules_json AS allowedModulesJson,p.provider_key_name AS providerKeyName
    FROM ai_employees e JOIN ai_agent_policies p ON p.employee_id=e.id
    WHERE e.status='active' AND p.status='active' ORDER BY e.display_name COLLATE NOCASE`).all()
    .filter(employee=>{
      let modules=[]
      try{modules=JSON.parse(employee.allowedModulesJson)}catch{return false}
      return modules.includes(moduleKey)&&Boolean(employee.providerKeyName&&process.env[employee.providerKeyName]?.trim())
    })
    .map(employee=>({...employee,allowedModules:JSON.parse(employee.allowedModulesJson),moduleKey}))
}

export function listEligibleAiTaskAssignees(taskId,identity){
  requireAssignmentPermission(identity)
  const id=requiredText(taskId,'Task ID',120),db=getDatabase()
  const task=db.prepare('SELECT * FROM tasks WHERE id=?').get(id)
  if(!task)throw new Error('Task not found.')
  assertCanAssignTask(task,identity)
  return readAiTaskAssignees(task,identity).map(({allowedModulesJson,providerKeyName,...employee})=>employee)
}

export function assignTaskToAiEmployee(taskId,input,identity){
  const actorId=requireAssignmentPermission(identity),id=requiredText(taskId,'Task ID',120)
  const aiEmployeeId=requiredText(input.aiEmployeeId,'AI employee ID',120),reason=requiredText(input.reason,'Assignment reason',1000)
  const db=getDatabase(),now=new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  try{
    const task=db.prepare('SELECT * FROM tasks WHERE id=?').get(id)
    if(!task)throw new Error('Task not found.')
    assertCanAssignTask(task,identity)
    if(!['queued','assigned','running'].includes(task.status))throw new TypeError('Only queued, assigned or running tasks can be assigned to an AI employee.')
    const employee=readAiTaskAssignees(task,identity).find(item=>item.id===aiEmployeeId)
    if(!employee)throw Object.assign(new Error('Select an active AI employee with an approved policy, configured provider secret and permission for this department.'),{status:409})
    const current=db.prepare('SELECT assignee_type AS assigneeType,assignee_id AS assigneeId FROM task_assignments WHERE task_id=? AND revoked_at IS NULL').get(id)
    if(current?.assigneeType==='ai_employee'&&current.assigneeId===aiEmployeeId){db.exec('COMMIT');return readTask(id)}
    if(current)db.prepare('UPDATE task_assignments SET revoked_at=? WHERE task_id=? AND revoked_at IS NULL').run(now,id)
    db.prepare(`INSERT INTO task_assignments(id,task_id,assignee_type,assignee_id,assigned_by_type,assigned_by_id,reason,assigned_at)
      VALUES(?,?,'ai_employee',?,'human',?,?,?)`).run(randomUUID(),id,aiEmployeeId,actorId,reason,now)
    const requiresHumanApproval=employee.autonomyLevel==='supervised'||['high','urgent'].includes(task.priority)||
      ['finance','hr','legal-compliance','investment'].includes(employee.moduleKey)
    let nextStatus=task.status
    if(task.status==='queued'){
      db.prepare("UPDATE tasks SET status='assigned',updated_at=? WHERE id=?").run(now,id)
      recordEvent(db,id,{type:'human',id:actorId},'ai_task_assigned','queued','assigned',{
        aiEmployeeId,aiEmployeeName:employee.displayName,autonomyLevel:employee.autonomyLevel,moduleKey:employee.moduleKey,reason,
      })
      nextStatus='assigned'
    }
    if(task.status!=='queued'){
      recordEvent(db,id,{type:'human',id:actorId},'ai_task_assigned',task.status,task.status,{
        aiEmployeeId,aiEmployeeName:employee.displayName,autonomyLevel:employee.autonomyLevel,moduleKey:employee.moduleKey,reason,
      })
    }
    if(requiresHumanApproval&&nextStatus!=='awaiting_approval'){
      db.prepare("UPDATE tasks SET status='awaiting_approval',updated_at=? WHERE id=?").run(now,id)
      recordEvent(db,id,{type:'human',id:actorId},'ai_task_human_approval_required',nextStatus,'awaiting_approval',{
        aiEmployeeId,autonomyLevel:employee.autonomyLevel,moduleKey:employee.moduleKey,reason,
        approvalBoundary:'Human review is required before AI work begins in this risk category.',
      })
      nextStatus='awaiting_approval'
    }
    if(current?.assigneeType==='human'){
      db.prepare('INSERT INTO hq_notifications(id,user_id,category,title,message,target_type,target_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(randomUUID(),current.assigneeId,'task_reassignment','Task reassigned to AI workforce','The task '+task.title+' has been assigned to an authorised AI employee.','task',id,now)
    }
    db.prepare('INSERT INTO hq_notifications(id,user_id,category,title,message,target_type,target_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(randomUUID(),task.created_by,'ai_workforce','AI employee assigned',employee.displayName+' has been assigned to "'+task.title+'".'+(requiresHumanApproval?' Human approval is required before work begins.':''),'task',id,now)
    db.exec('COMMIT')
  }catch(error){db.exec('ROLLBACK');throw error}
  return readTask(id)
}

export function assignTask(taskId,input,identity) {
  const actorId=requireAssignmentPermission(identity),id=requiredText(taskId,'Task ID',120)
  const assigneeId=requiredText(input.assigneeId,'Assignee ID',120),reason=requiredText(input.reason,'Assignment reason',1000)
  const db=getDatabase(),now=new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  try {
    const task=db.prepare('SELECT * FROM tasks WHERE id=?').get(id)
    if(!task)throw new Error('Task not found.')
    assertCanAssignTask(task,identity)
    if(!['queued','assigned','running'].includes(task.status))throw new TypeError('Only queued, assigned or running tasks can be assigned.')
    const assignee=db.prepare(`
      SELECT u.id,u.display_name AS displayName
      FROM users u JOIN user_roles ur ON ur.user_id=u.id AND ur.role_id='staff'
      JOIN user_department_memberships m ON m.user_id=u.id AND m.department_id=? AND m.status='active'
      WHERE u.id=? AND u.status='active'
    `).get(task.department_id,assigneeId)
    if(!assignee)throw new TypeError('Select an active Staff member assigned to this task department.')
    const current=db.prepare('SELECT assignee_type,assignee_id FROM task_assignments WHERE task_id=? AND revoked_at IS NULL').get(id)
    if(current?.assignee_type==='human'&&current.assignee_id===assigneeId){db.exec('COMMIT');return readTask(id)}
    if(current)db.prepare('UPDATE task_assignments SET revoked_at=? WHERE task_id=? AND revoked_at IS NULL').run(now,id)
    db.prepare(`INSERT INTO task_assignments(id,task_id,assignee_type,assignee_id,assigned_by_type,assigned_by_id,reason,assigned_at)
      VALUES(?,?,'human',?,'human',?,?,?)`).run(randomUUID(),id,assigneeId,actorId,reason,now)
    const nextStatus=task.status==='queued'?'assigned':task.status
    if(nextStatus!==task.status)db.prepare('UPDATE tasks SET status=?,updated_at=? WHERE id=?').run(nextStatus,now,id)
    recordEvent(db,id,{type:'human',id:actorId},current?'task_reassigned':'task_assigned',task.status,nextStatus,{assigneeId,assigneeName:assignee.displayName,reason})
    if(current?.assignee_type==='human'&&current.assignee_id!==assigneeId){
      db.prepare('INSERT INTO hq_notifications(id,user_id,category,title,message,target_type,target_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(randomUUID(),current.assignee_id,'task_reassignment','Task reassigned','The task '+task.title+' has been reassigned to another department member.','task',id,now)
    }
    db.prepare('INSERT INTO hq_notifications(id,user_id,category,title,message,target_type,target_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(randomUUID(),assigneeId,'task_assignment','New task assigned',task.title+' has been assigned to you. Review the task and its due date in HQ.','task',id,now)
    db.exec('COMMIT')
  } catch(error) {db.exec('ROLLBACK');throw error}
  return readTask(id)
}
