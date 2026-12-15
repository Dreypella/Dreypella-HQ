import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

test('AI employee draft runs require assignment and human approval, then return work for human verification',async()=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'dreypella-ai-task-runtime-'))
  const previousDataDir=process.env.DREYPELLA_DATA_DIR
  const previousSecret=process.env.DREYPELLA_TEST_AI_RUNTIME_KEY
  process.env.DREYPELLA_DATA_DIR=dataDir
  process.env.DREYPELLA_TEST_AI_RUNTIME_KEY='test-secret-not-a-real-provider-key'
  try{
    const database=await import('../server/database/connection.js')
    const workspace=await import('../server/services/workspace-service.js')
    const tasks=await import('../server/services/task-service.js')
    const db=await database.initializeDatabase()
    const userId=randomUUID(),now=new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId,userId+'@ai-runtime.test','AI Runtime Manager',now,now)
    const identity={user:{id:userId,status:'active',permissions:['tasks.create_all','tasks.assign','tasks.scope_all','tasks.read','tasks.update_all']}}
    const employee=workspace.createAiEmployee({employeeCode:'AI-OPS-RUN',displayName:'AI Operations Drafter',department:'Operations',roleTitle:'Operations Analyst'},identity)
    const policy=workspace.saveAiAgentPolicy({employeeId:employee.id,autonomyLevel:'bounded',allowedModules:['operations','finance'],allowedTools:[],providerKeyName:'DREYPELLA_TEST_AI_RUNTIME_KEY'},identity)
    workspace.reviewAiAgentPolicy(policy.id,'active','Approved draft-only scope',identity)
    workspace.setAiEmployeeStatus(employee.id,'active','Provider secret configured',identity)

    const task=tasks.createTask({title:'Prepare a service quality improvement plan',description:'Identify operational bottlenecks and recommend measurable improvements.',department:'Operations',createdBy:userId,actor:{type:'human',id:userId},priority:'normal',identity})
    tasks.assignTaskToAiEmployee(task.id,{aiEmployeeId:employee.id,reason:'Delegate operational research draft'},identity)
    const result=await tasks.runAssignedAiTaskDraft(task.id,identity,async input=>{
      assert.equal(input.employee.id,employee.id)
      assert.ok(input.signal instanceof AbortSignal)
      assert.equal(input.signal.aborted,false)
      assert.match(input.systemPrompt,/no tools/i)
      assert.match(input.userPrompt,/service quality improvement plan/i)
      return {outputText:'Draft: establish service-level measures, track delays and review weekly exceptions.',model:'test-model'}
    })
    assert.equal(result.status,'awaiting_human_review')
    assert.equal(result.outputText.startsWith('Draft:'),true)
    assert.equal(tasks.getTask(task.id,identity).status,'verifying')
    assert.equal(tasks.listAiTaskRuns(task.id,identity)[0].status,'awaiting_human_review')
    assert.throws(()=>db.prepare('UPDATE ai_task_runs SET output_text=? WHERE id=?').run('tampered',result.id),/immutable/)
    const completed=tasks.transitionTask(task.id,'completed',{type:'human',id:userId},identity,{reason:'Reviewed AI draft and accepted the work product.'})
    assert.equal(completed.status,'completed')

    const financeTask=tasks.createTask({title:'Draft monthly finance commentary',department:'Finance & Accounting',createdBy:userId,actor:{type:'human',id:userId},priority:'normal',identity})
    const held=tasks.assignTaskToAiEmployee(financeTask.id,{aiEmployeeId:employee.id,reason:'Prepare commentary for finance manager review'},identity)
    assert.equal(held.status,'awaiting_approval')
    await assert.rejects(()=>tasks.runAssignedAiTaskDraft(financeTask.id,identity,async()=>({outputText:'should not run'})),error=>error.status===409)
    const approved=tasks.transitionTask(financeTask.id,'running',{type:'human',id:userId},identity,{reason:'Finance manager approves draft generation only; no ledger actions.'})
    assert.equal(approved.status,'running')
    assert.ok(approved.events.some(event=>event.action==='ai_task_human_approved'))
    const financeRun=await tasks.runAssignedAiTaskDraft(financeTask.id,identity,async()=>({outputText:'Draft finance commentary for human review.',model:'test-model'}))
    assert.equal(financeRun.status,'awaiting_human_review')
    assert.equal(tasks.getTask(financeTask.id,identity).status,'verifying')

    const failedTask=tasks.createTask({title:'Retry-safe provider failure handling',department:'Operations',createdBy:userId,actor:{type:'human',id:userId},priority:'normal',identity})
    tasks.assignTaskToAiEmployee(failedTask.id,{aiEmployeeId:employee.id,reason:'Verify provider failure is recorded safely'},identity)
    await assert.rejects(
      ()=>tasks.runAssignedAiTaskDraft(failedTask.id,identity,async()=>{throw new Error('Simulated provider outage.')}),
      error=>error.status===502&&/Simulated provider outage/.test(error.message),
    )
    assert.equal(tasks.getTask(failedTask.id,identity).status,'failed')
    assert.equal(tasks.listAiTaskRuns(failedTask.id,identity)[0].status,'failed')
    assert.ok(tasks.getTask(failedTask.id,identity).events.some(event=>event.action==='ai_task_run_failed'))

    const timeoutTask=tasks.createTask({title:'Provider timeout must close the run safely',department:'Operations',createdBy:userId,actor:{type:'human',id:userId},priority:'normal',identity})
    tasks.assignTaskToAiEmployee(timeoutTask.id,{aiEmployeeId:employee.id,reason:'Verify timeout handling and audit trail'},identity)
    const originalTimeout=AbortSignal.timeout
    try{
      AbortSignal.timeout=()=>AbortSignal.abort(new DOMException('The operation timed out.','TimeoutError'))
      await assert.rejects(
        ()=>tasks.runAssignedAiTaskDraft(timeoutTask.id,identity,async input=>{
          assert.equal(input.signal.aborted,true)
          throw input.signal.reason
        }),
        error=>error.status===502&&/timed out/i.test(error.message),
      )
    }finally{
      AbortSignal.timeout=originalTimeout
    }
    assert.equal(tasks.getTask(timeoutTask.id,identity).status,'failed')
    assert.equal(tasks.listAiTaskRuns(timeoutTask.id,identity)[0].status,'failed')
    assert.match(tasks.listAiTaskRuns(timeoutTask.id,identity)[0].errorText,/timed out/i)
    assert.ok(tasks.getTask(timeoutTask.id,identity).events.some(event=>event.action==='ai_task_run_failed'))

    const reassignedTask=tasks.createTask({title:'Reject stale AI output after reassignment',department:'Operations',createdBy:userId,actor:{type:'human',id:userId},priority:'normal',identity})
    tasks.assignTaskToAiEmployee(reassignedTask.id,{aiEmployeeId:employee.id,reason:'Verify output is bound to the active assignment'},identity)
    await assert.rejects(
      ()=>tasks.runAssignedAiTaskDraft(reassignedTask.id,identity,async()=>{
        db.prepare('UPDATE task_assignments SET revoked_at=? WHERE task_id=? AND revoked_at IS NULL')
          .run(new Date().toISOString(),reassignedTask.id)
        return {outputText:'This output must not be accepted after assignment revocation.',model:'test-model'}
      }),
      error=>error.status===502&&/assignment.*changed/i.test(error.message),
    )
    assert.equal(tasks.getTask(reassignedTask.id,identity).status,'failed')
    assert.equal(tasks.listAiTaskRuns(reassignedTask.id,identity)[0].status,'failed')
    assert.match(tasks.listAiTaskRuns(reassignedTask.id,identity)[0].errorText,/assignment.*changed/i)
    assert.ok(tasks.getTask(reassignedTask.id,identity).events.some(event=>event.action==='ai_task_run_failed'))

    const cancelledTask=tasks.createTask({title:'Preserve cancellation during an AI draft',department:'Operations',createdBy:userId,actor:{type:'human',id:userId},priority:'normal',identity})
    tasks.assignTaskToAiEmployee(cancelledTask.id,{aiEmployeeId:employee.id,reason:'Verify cancellation wins over a late AI response'},identity)
    await assert.rejects(
      ()=>tasks.runAssignedAiTaskDraft(cancelledTask.id,identity,async()=>{
        tasks.transitionTask(cancelledTask.id,'cancelled',{type:'human',id:userId},identity,{reason:'Cancel this work while the provider request is still running.'})
        return {outputText:'Late output must not reopen or fail the cancelled task.',model:'test-model'}
      }),
      error=>error.status===502&&/assignment.*changed/i.test(error.message),
    )
    assert.equal(tasks.getTask(cancelledTask.id,identity).status,'cancelled')
    assert.equal(tasks.listAiTaskRuns(cancelledTask.id,identity)[0].status,'failed')
    const rejectedEvent=tasks.getTask(cancelledTask.id,identity).events.find(event=>event.action==='ai_task_output_rejected')
    assert.ok(rejectedEvent)
    assert.equal(rejectedEvent.previous_status,'cancelled')
    assert.equal(rejectedEvent.new_status,'cancelled')
    assert.equal(rejectedEvent.details.taskStatePreserved,true)

    const suspendedEmployeeTask=tasks.createTask({title:'Reject stale AI output after employee suspension',department:'Operations',createdBy:userId,actor:{type:'human',id:userId},priority:'normal',identity})
    tasks.assignTaskToAiEmployee(suspendedEmployeeTask.id,{aiEmployeeId:employee.id,reason:'Verify output is bound to an active employee'},identity)
    await assert.rejects(
      ()=>tasks.runAssignedAiTaskDraft(suspendedEmployeeTask.id,identity,async()=>{
        db.prepare("UPDATE ai_employees SET status='suspended' WHERE id=?").run(employee.id)
        return {outputText:'This output must not be accepted after employee suspension.',model:'test-model'}
      }),
      error=>error.status===502&&/employee activation/i.test(error.message),
    )
    assert.equal(tasks.getTask(suspendedEmployeeTask.id,identity).status,'failed')
    assert.equal(tasks.listAiTaskRuns(suspendedEmployeeTask.id,identity)[0].status,'failed')
    assert.match(tasks.listAiTaskRuns(suspendedEmployeeTask.id,identity)[0].errorText,/employee activation/i)
    assert.ok(tasks.getTask(suspendedEmployeeTask.id,identity).events.some(event=>event.action==='ai_task_run_failed'))
    db.prepare("UPDATE ai_employees SET status='active' WHERE id=?").run(employee.id)

    const suspendedPolicyTask=tasks.createTask({title:'Reject stale AI output after policy suspension',department:'Operations',createdBy:userId,actor:{type:'human',id:userId},priority:'normal',identity})
    tasks.assignTaskToAiEmployee(suspendedPolicyTask.id,{aiEmployeeId:employee.id,reason:'Verify output is bound to an active approved policy'},identity)
    await assert.rejects(
      ()=>tasks.runAssignedAiTaskDraft(suspendedPolicyTask.id,identity,async()=>{
        workspace.reviewAiAgentPolicy(policy.id,'suspended','Policy withdrawn while the draft was running.',identity)
        return {outputText:'This output must not be accepted after policy suspension.',model:'test-model'}
      }),
      error=>error.status===502&&/policy changed/i.test(error.message),
    )
    assert.equal(tasks.getTask(suspendedPolicyTask.id,identity).status,'failed')
    assert.equal(tasks.listAiTaskRuns(suspendedPolicyTask.id,identity)[0].status,'failed')
    assert.match(tasks.listAiTaskRuns(suspendedPolicyTask.id,identity)[0].errorText,/policy changed/i)
    assert.ok(tasks.getTask(suspendedPolicyTask.id,identity).events.some(event=>event.action==='ai_task_run_failed'))
  }finally{
    try{const database=await import('../server/database/connection.js');database.closeDatabase()}catch{}
    if(previousDataDir===undefined)delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR=previousDataDir
    if(previousSecret===undefined)delete process.env.DREYPELLA_TEST_AI_RUNTIME_KEY
    else process.env.DREYPELLA_TEST_AI_RUNTIME_KEY=previousSecret
    await rm(dataDir,{recursive:true,force:true})
  }
})
