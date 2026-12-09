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
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }

  return readTask(id)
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
