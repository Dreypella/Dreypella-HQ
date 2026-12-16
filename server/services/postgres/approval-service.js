import { randomUUID } from 'node:crypto'
import { getPostgresDatabase } from '../../database/postgres-connection.js'

function requiredText(value, field, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new TypeError(field + ' must be a non-empty string of at most ' + max + ' characters.')
  }
  return value.trim()
}

function validateActor(actor, humanOnly = false) {
  const allowed = humanOnly ? ['human'] : ['human','ai_employee','system']
  if (!actor || !allowed.includes(actor.type)) {
    throw new Error(humanOnly
      ? 'Only an authenticated human authority may decide an approval.'
      : 'Invalid approval request actor.')
  }
  return { type: actor.type, id: requiredText(actor.id,'Actor ID',120) }
}

async function recordEvent(db,taskId,actor,action,previousStatus,newStatus,details,occurredAt) {
  await db.execute(
    `INSERT INTO task_events(id,task_id,actor_type,actor_id,action,previous_status,new_status,details_json,occurred_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)`,
    [randomUUID(),taskId,actor.type,actor.id,action,previousStatus,newStatus,JSON.stringify(details),occurredAt],
  )
}

async function getApprovalFrom(db,id) {
  return db.one('SELECT * FROM task_approvals WHERE id=$1',[id])
}

export async function requestApprovalWithPostgres({taskId,actionDescription,requestedBy,actor}) {
  const id=requiredText(taskId,'Task ID',120)
  const description=requiredText(actionDescription,'Action description',2000)
  const requester=requiredText(requestedBy,'Requester',120)
  const verifiedActor=validateActor(actor)
  const db=getPostgresDatabase(),approvalId=randomUUID(),now=new Date().toISOString()
  const result=await db.transaction(async tx=>{
    const task=await tx.one('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])
    if(!task)throw new Error('Task not found.')
    if(!['assigned','running'].includes(task.status))throw new Error('Approval can only be requested for an assigned or running task.')
    const pending=await tx.one("SELECT id FROM task_approvals WHERE task_id=$1 AND status='pending' FOR UPDATE",[id])
    if(pending)throw new Error('This task already has a pending approval.')
    await tx.execute(
      `INSERT INTO task_approvals(id,task_id,action_description,requested_by,status,created_at)
       VALUES($1,$2,$3,$4,'pending',$5)`,
      [approvalId,id,description,requester,now],
    )
    await tx.execute("UPDATE tasks SET status='awaiting_approval',updated_at=$1 WHERE id=$2",[now,id])
    await recordEvent(tx,id,verifiedActor,'approval_requested',task.status,'awaiting_approval',{
      approvalId,actionDescription:description,resumeStatus:task.status,
    },now)
    return getApprovalFrom(tx,approvalId)
  })
  return result
}

export async function decideApprovalWithPostgres(approvalId,decision,actor,decisionNote='') {
  const id=requiredText(approvalId,'Approval ID',120)
  const reviewer=validateActor(actor,true)
  if(!['approved','rejected'].includes(decision))throw new TypeError('Decision must be approved or rejected.')
  if(typeof decisionNote!=='string'||decisionNote.length>2000)throw new TypeError('Decision note must be text of at most 2000 characters.')
  const db=getPostgresDatabase(),now=new Date().toISOString()
  return db.transaction(async tx=>{
    const approval=await tx.one('SELECT * FROM task_approvals WHERE id=$1 FOR UPDATE',[id])
    if(!approval)throw new Error('Approval request not found.')
    if(approval.status!=='pending')throw new Error('Approval request is no longer pending.')
    const task=await tx.one('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[approval.task_id])
    if(!task||task.status!=='awaiting_approval')throw new Error('The task is not awaiting approval.')
    const requestEvent=await tx.one(
      `SELECT details_json FROM task_events WHERE task_id=$1 AND action='approval_requested'
       ORDER BY occurred_at DESC,id DESC LIMIT 1`,
      [task.id],
    )
    const requestDetails=typeof requestEvent?.details_json==='string'
      ? JSON.parse(requestEvent.details_json)
      : (requestEvent?.details_json??{})
    if(requestDetails.approvalId!==id)throw new Error('Approval request does not match the task pending state.')
    const nextStatus=requestDetails.resumeStatus
    if(!['assigned','running'].includes(nextStatus))throw new Error('The original task state cannot safely be restored.')
    const updated=await tx.one(
      `UPDATE task_approvals SET status=$1,reviewed_by=$2,decision_note=$3,reviewed_at=$4
       WHERE id=$5 AND status='pending' RETURNING id`,
      [decision,reviewer.id,decisionNote.trim(),now,id],
    )
    if(!updated)throw new Error('Approval request is no longer pending.')
    await tx.execute('UPDATE tasks SET status=$1,updated_at=$2 WHERE id=$3',[nextStatus,now,task.id])
    await recordEvent(tx,task.id,reviewer,'approval_'+decision,task.status,nextStatus,{
      approvalId:id,decision,decisionNote:decisionNote.trim(),
    },now)
    return getApprovalFrom(tx,id)
  })
}

export async function getApprovalFromPostgres(approvalId) {
  const id=requiredText(approvalId,'Approval ID',120)
  return getApprovalFrom(getPostgresDatabase(),id)
}

export async function listApprovalsFromPostgres(status='pending',limit=50) {
  if(!['pending','approved','rejected','cancelled','all'].includes(status))throw new TypeError('Invalid approval status filter.')
  const safeLimit=Number.isInteger(limit)?Math.max(1,Math.min(limit,100)):50
  const db=getPostgresDatabase()
  return status==='all'
    ? db.many('SELECT * FROM task_approvals ORDER BY created_at DESC LIMIT $1',[safeLimit])
    : db.many('SELECT * FROM task_approvals WHERE status=$1 ORDER BY created_at DESC LIMIT $2',[status,safeLimit])
}
