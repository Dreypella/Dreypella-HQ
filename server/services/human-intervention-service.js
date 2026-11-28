import { randomUUID } from 'node:crypto'
import { getDatabase } from '../database/connection.js'
import { assertCanReadTask, assertCanUpdateTask, taskReadScope } from './task-access-service.js'

const urgencies = new Set(['low', 'normal', 'high', 'critical'])

function requiredText(value, field, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new TypeError(`${field} must be a non-empty string of at most ${max} characters.`)
  }
  return value.trim()
}

function validateActor(actor, humanOnly = false) {
  const allowed = humanOnly ? ['human'] : ['human', 'ai_employee', 'system']
  if (!actor || !allowed.includes(actor.type)) {
    throw new Error(humanOnly
      ? 'Only an authenticated human authority may perform this intervention action.'
      : 'Invalid intervention actor.')
  }

  return {
    type: actor.type,
    id: requiredText(actor.id, 'Actor ID', 120),
  }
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

function getPreviousTaskStatus(db, taskId, interventionId) {
  const event = db.prepare(`
    SELECT details_json FROM task_events
    WHERE task_id = ? AND action = 'human_intervention_requested'
    ORDER BY rowid DESC
  `).all(taskId).find(item => {
    return JSON.parse(item.details_json).interventionId === interventionId
  })

  const previousStatus = event
    ? JSON.parse(event.details_json).resumeStatus
    : null

  if (!['assigned', 'running'].includes(previousStatus)) {
    throw new Error('The original task state cannot safely be restored.')
  }

  return previousStatus
}

export function createIntervention({
  taskId,
  blocker,
  actionRequired,
  urgency = 'normal',
  assignedTo = null,
  deadline = null,
  actor,
  identity,
}) {
  const id = requiredText(taskId, 'Task ID', 120)
  const blockerText = requiredText(blocker, 'Blocker', 2000)
  const actionText = requiredText(actionRequired, 'Action required', 2000)
  const verifiedActor = validateActor(actor)

  if (!urgencies.has(urgency)) throw new TypeError('Invalid intervention urgency.')

  if(assignedTo!==null)throw new TypeError('Create the intervention first, then assign an officer through the controlled assignment workflow.')
  const assignee = null

  if (deadline !== null && (typeof deadline !== 'string' || !Number.isFinite(Date.parse(deadline)))) {
    throw new TypeError('Deadline must be a valid date string.')
  }

  const db = getDatabase()
  const interventionId = randomUUID()
  const now = new Date().toISOString()

  db.exec('BEGIN IMMEDIATE')
  try {
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)
    if (!task) throw new Error('Task not found.')
    assertCanUpdateTask(task,identity)
    if (!['assigned', 'running'].includes(task.status)) {
      throw new Error('Intervention can only block an assigned or running task.')
    }

    const existing = db.prepare(`
      SELECT id FROM human_interventions
      WHERE task_id = ? AND status IN ('open', 'in_progress')
    `).get(id)
    if (existing) throw new Error('This task already has an unresolved intervention.')

    db.prepare(`
      INSERT INTO human_interventions (
        id, task_id, blocker, action_required, urgency, status,
        assigned_to, deadline, created_at
      ) VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?)
    `).run(
      interventionId, id, blockerText, actionText,
      urgency, assignee, deadline, now,
    )

    db.prepare(`
      UPDATE tasks SET status = 'blocked_human_intervention', updated_at = ?
      WHERE id = ?
    `).run(now, id)

    recordEvent(db, id, verifiedActor, 'human_intervention_requested',
      task.status, 'blocked_human_intervention', {
        interventionId,
        blocker: blockerText,
        actionRequired: actionText,
        urgency,
        assignedTo: assignee,
        resumeStatus: task.status,
      })

    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }

  return readIntervention(interventionId)
}

export function listEligibleInterventionAssignees(interventionId,identity) {
  const id=requiredText(interventionId,'Intervention ID',120),item=readIntervention(id)
  if(!item)throw new Error('Intervention not found.')
  const task=getDatabase().prepare('SELECT * FROM tasks WHERE id=?').get(item.task_id)
  assertCanUpdateTask(task,identity)
  return getDatabase().prepare(`SELECT u.id,u.display_name AS displayName
    FROM users u JOIN user_roles ur ON ur.user_id=u.id AND ur.role_id='staff'
    JOIN user_department_memberships m ON m.user_id=u.id AND m.department_id=? AND m.status='active'
    WHERE u.status='active' ORDER BY u.display_name COLLATE NOCASE`).all(task.department_id)
}
export function assignIntervention(interventionId, assignedTo, actor, identity, assignmentReason) {
  const id = requiredText(interventionId, 'Intervention ID', 120)
  const assignee = requiredText(assignedTo, 'Assignee', 120)
  const human = validateActor(actor, true)
  const reason = requiredText(assignmentReason, 'Assignment reason', 1000)
  const db = getDatabase()

  db.exec('BEGIN IMMEDIATE')
  try {
    const intervention = db.prepare(
      'SELECT * FROM human_interventions WHERE id = ?'
    ).get(id)

    if (!intervention) throw new Error('Intervention not found.')
    const task=db.prepare('SELECT * FROM tasks WHERE id=?').get(intervention.task_id)
    if(!task)throw new Error('Task not found.')
    assertCanUpdateTask(task,identity)
    const eligible=db.prepare(`SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id=u.id AND ur.role_id='staff'
      JOIN user_department_memberships m ON m.user_id=u.id AND m.department_id=? AND m.status='active'
      WHERE u.id=? AND u.status='active'`).get(task.department_id,assignee)
    if(!eligible)throw new TypeError('Select an active Staff member in the task department.')
    if (!['open', 'in_progress'].includes(intervention.status)) {
      throw new Error('Only open interventions can be assigned.')
    }

    db.prepare(`
      UPDATE human_interventions
      SET assigned_to = ?, status = 'in_progress'
      WHERE id = ?
    `).run(assignee, id)

    recordEvent(db, intervention.task_id, human, 'human_intervention_assigned',
      'blocked_human_intervention', 'blocked_human_intervention', {
        interventionId: id,
        assignedTo: assignee,
        reason,
      })
    db.prepare('INSERT INTO hq_notifications(id,user_id,category,title,message,target_type,target_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(randomUUID(),assignee,'human_intervention','Human intervention assigned','You have been assigned to resolve a blocker on task: '+task.title+'. Review the intervention register in HQ.','intervention',id,new Date().toISOString())

    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }

  return readIntervention(id)
}

export function resolveIntervention(interventionId, resolutionNote, actor, identity) {
  const id = requiredText(interventionId, 'Intervention ID', 120)
  const note = requiredText(resolutionNote, 'Resolution note', 2000)
  const human = validateActor(actor, true)
  const db = getDatabase()

  db.exec('BEGIN IMMEDIATE')
  try {
    const intervention = db.prepare(
      'SELECT * FROM human_interventions WHERE id = ?'
    ).get(id)

    if (!intervention) throw new Error('Intervention not found.')
    if (!['open', 'in_progress'].includes(intervention.status)) {
      throw new Error('Intervention is no longer open.')
    }

    const task = db.prepare(
      'SELECT * FROM tasks WHERE id = ?'
    ).get(intervention.task_id)

    if (!task || task.status !== 'blocked_human_intervention') {
      throw new Error('The associated task is not blocked by human intervention.')
    }
    assertCanUpdateTask(task,identity)

    const previousStatus = getPreviousTaskStatus(db, task.id, id)
    const now = new Date().toISOString()

    db.prepare(`
      UPDATE human_interventions
      SET status = 'resolved', resolution_note = ?, resolved_at = ?
      WHERE id = ?
    `).run(note, now, id)

    db.prepare(`
      UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?
    `).run(previousStatus, now, task.id)

    recordEvent(db, task.id, human, 'human_intervention_resolved',
      task.status, previousStatus, {
        interventionId: id,
        resolutionNote: note,
      })
    for(const recipient of new Set([task.created_by,intervention.assigned_to].filter(userId=>userId&&userId!==human.id))){
      db.prepare('INSERT INTO hq_notifications(id,user_id,category,title,message,target_type,target_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(randomUUID(),recipient,'human_intervention','Human intervention resolved','The blocker on task '+task.title+' has been resolved. Resolution: '+note,'intervention',id,now)
    }

    db.exec('COMMIT')
  } catch (error) {
    try { db.exec('ROLLBACK') } catch (rollbackError) { console.error('[human-intervention] rollback failed', rollbackError) }
    console.error('[human-intervention] resolution failed', error)
    throw error
  }

  return readIntervention(id)
}

export function cancelIntervention(interventionId,cancellationReason,actor,identity) {
  const id=requiredText(interventionId,'Intervention ID',120)
  const reason=requiredText(cancellationReason,'Cancellation reason',2000)
  const human=validateActor(actor,true),db=getDatabase(),now=new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  try {
    const intervention=db.prepare('SELECT * FROM human_interventions WHERE id=?').get(id)
    if(!intervention)throw new Error('Intervention not found.')
    if(!['open','in_progress'].includes(intervention.status))throw new Error('Only an open intervention can be cancelled.')
    const task=db.prepare('SELECT * FROM tasks WHERE id=?').get(intervention.task_id)
    if(!task||task.status!=='blocked_human_intervention')throw new Error('The associated task is not blocked by human intervention.')
    assertCanUpdateTask(task,identity)
    db.prepare("UPDATE human_interventions SET status='cancelled',resolution_note=? WHERE id=?").run(reason,id)
    db.prepare("UPDATE tasks SET status='cancelled',updated_at=? WHERE id=?").run(now,task.id)
    recordEvent(db,task.id,human,'human_intervention_cancelled',task.status,'cancelled',{interventionId:id,cancellationReason:reason})
    for(const recipient of new Set([task.created_by,intervention.assigned_to].filter(userId=>userId&&userId!==human.id))){
      db.prepare('INSERT INTO hq_notifications(id,user_id,category,title,message,target_type,target_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(randomUUID(),recipient,'human_intervention','Intervention cancelled','The task '+task.title+' and its human intervention were cancelled. Reason: '+reason,'intervention',id,now)
    }
    db.exec('COMMIT')
  } catch(error) {
    try { db.exec('ROLLBACK') } catch(rollbackError) { console.error('[human-intervention] cancellation rollback failed',rollbackError) }
    throw error
  }
  return getIntervention(id,identity)
}

function readIntervention(id) {
  return getDatabase().prepare(`SELECT i.*,t.title AS task_title,t.department AS task_department,t.status AS task_status,assigned_user.display_name AS assigned_to_name
    FROM human_interventions i JOIN tasks t ON t.id=i.task_id LEFT JOIN users assigned_user ON assigned_user.id=i.assigned_to WHERE i.id=?`).get(id)??null
}
export function getIntervention(interventionId,identity) {
  const id=requiredText(interventionId,'Intervention ID',120),item=readIntervention(id)
  if(!item)return null
  const task=getDatabase().prepare('SELECT * FROM tasks WHERE id=?').get(item.task_id)
  assertCanReadTask(task,identity)
  return item
}
export function listInterventions(status='open',limit=50,identity) {
  if(!['open','in_progress','resolved','cancelled','all'].includes(status))throw new TypeError('Invalid intervention status filter.')
  const safeLimit=Number.isInteger(limit)?Math.max(1,Math.min(limit,100)):50
  const db=getDatabase(),scope=taskReadScope(identity)
  const conditions=[scope.sql],params=[...scope.params]
  if(status!=='all'){conditions.push('i.status=?');params.push(status)}
  return db.prepare(`SELECT i.*,tasks.title AS task_title,tasks.department AS task_department,tasks.status AS task_status,assigned_user.display_name AS assigned_to_name
    FROM human_interventions i JOIN tasks ON tasks.id=i.task_id LEFT JOIN users assigned_user ON assigned_user.id=i.assigned_to
    WHERE ${conditions.map(value=>'('+value+')').join(' AND ')}
    ORDER BY i.created_at DESC LIMIT ?`).all(...params,safeLimit)
}
