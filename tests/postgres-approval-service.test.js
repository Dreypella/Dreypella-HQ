import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { initializePostgresDatabase, getPostgresDatabase, closePostgresDatabase } from '../server/database/postgres-connection.js'
import { requestApprovalWithPostgres, decideApprovalWithPostgres, listApprovalsFromPostgres } from '../server/services/postgres/approval-service.js'

const enabled=Boolean(process.env.DREYPELLA_HQ_DATABASE_URL)

test('PostgreSQL task approval is transactional and only human actors can decide', {skip:!enabled}, async()=>{
  await initializePostgresDatabase({applicationName:'dreypella-hq-postgres-approval-test',maxConnections:3})
  const db=getPostgresDatabase(),taskId=randomUUID(),userId=randomUUID(),now=new Date().toISOString()
  try{
    await db.execute(
      `INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
       VALUES($1,$2,'Approval Test','test-hash','test-salt','scrypt','active',FALSE,$3,$3)`,
      [userId,'approval-'+userId+'@example.invalid',now],
    )
    await db.execute(
      `INSERT INTO tasks(id,title,description,department,created_by,priority,status,created_at,updated_at)
       VALUES($1,'Approval test task','Test task','Executive Office',$2,'normal','assigned',$3,$3)`,
      [taskId,userId,now],
    )
    const actor={type:'human',id:userId}
    const approval=await requestApprovalWithPostgres({
      taskId,actionDescription:'Approve test operation',requestedBy:userId,actor,
    })
    assert.equal(approval.status,'pending')
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[taskId])).status,'awaiting_approval')
    await assert.rejects(
      ()=>decideApprovalWithPostgres(approval.id,'approved',{type:'ai_employee',id:'ai-test'},''),
      /Only an authenticated human authority/,
    )
    const decided=await decideApprovalWithPostgres(approval.id,'approved',actor,'Human approval test')
    assert.equal(decided.status,'approved')
    assert.equal(decided.reviewed_by,userId)
    assert.equal((await db.one('SELECT status FROM tasks WHERE id=$1',[taskId])).status,'assigned')
    const approvals=await listApprovalsFromPostgres('all',100)
    assert.ok(approvals.some(item=>item.id===approval.id))
    const events=await db.many('SELECT action FROM task_events WHERE task_id=$1 ORDER BY occurred_at,id',[taskId])
    assert.deepEqual(events.map(item=>item.action).sort(),['approval_approved','approval_requested'])
  }finally{
    await closePostgresDatabase()
  }
})
