import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

test('AI task delegation requires active policy and secret, applies risk approval gates, and suspends safely',async()=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'dreypella-ai-task-delegation-'))
  const previousDataDir=process.env.DREYPELLA_DATA_DIR
  const previousSecret=process.env.DREYPELLA_TEST_AI_TASK_KEY
  process.env.DREYPELLA_DATA_DIR=dataDir
  process.env.DREYPELLA_TEST_AI_TASK_KEY='test-secret-not-a-real-provider-key'
  try{
    const database=await import('../server/database/connection.js')
    const workspace=await import('../server/services/workspace-service.js')
    const tasks=await import('../server/services/task-service.js')
    const db=await database.initializeDatabase()
    const userId=randomUUID(),now=new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId,userId+'@ai-task-delegation.test','AI Task Manager',now,now)
    const identity={user:{id:userId,status:'active',permissions:['tasks.create_all','tasks.assign','tasks.scope_all','tasks.read','tasks.update_all']}}
    const employee=workspace.createAiEmployee({employeeCode:'AI-OPS-DELEGATE',displayName:'AI Operations Delegate',department:'Operations',roleTitle:'Operations Analyst'},identity)
    const policy=workspace.saveAiAgentPolicy({employeeId:employee.id,autonomyLevel:'bounded',allowedModules:['operations','finance'],allowedTools:[],providerKeyName:'DREYPELLA_TEST_AI_TASK_KEY'},identity)
    workspace.reviewAiAgentPolicy(policy.id,'active','Approved operations and finance scope',identity)
    const preActivationTask=tasks.createTask({title:'Provider not activated',department:'Operations',createdBy:userId,actor:{type:'human',id:userId},identity})
    assert.equal(tasks.listEligibleAiTaskAssignees(preActivationTask.id,identity).length,0)
    workspace.setAiEmployeeStatus(employee.id,'active','Approved policy and provider secret verified',identity)

    const normalTask=tasks.createTask({title:'Prepare operations checklist',department:'Operations',createdBy:userId,actor:{type:'human',id:userId},priority:'normal',identity})
    const eligible=tasks.listEligibleAiTaskAssignees(normalTask.id,identity)
    assert.equal(eligible.length,1)
    assert.equal(eligible[0].id,employee.id)
    const assigned=tasks.assignTaskToAiEmployee(normalTask.id,{aiEmployeeId:employee.id,reason:'Delegate first draft to operations AI'},identity)
    assert.equal(assigned.status,'assigned')
    assert.equal(assigned.assignment.assigneeType,'ai_employee')
    assert.equal(assigned.assignment.assigneeName,'AI Operations Delegate')

    const highPriority=tasks.createTask({title:'Urgent operations incident review',department:'Operations',createdBy:userId,actor:{type:'human',id:userId},priority:'urgent',identity})
    const held=tasks.assignTaskToAiEmployee(highPriority.id,{aiEmployeeId:employee.id,reason:'AI may prepare a draft, human must approve'},identity)
    assert.equal(held.status,'awaiting_approval')
    assert.ok(held.events.some(event=>event.action==='ai_task_human_approval_required'))

    const financeTask=tasks.createTask({title:'Review finance controls',department:'Finance & Accounting',createdBy:userId,actor:{type:'human',id:userId},priority:'normal',identity})
    const financeHeld=tasks.assignTaskToAiEmployee(financeTask.id,{aiEmployeeId:employee.id,reason:'Finance review requires human approval'},identity)
    assert.equal(financeHeld.status,'awaiting_approval')

    workspace.setAiEmployeeStatus(employee.id,'suspended','Security review initiated',identity)
    const blocked=tasks.getTask(normalTask.id,identity)
    assert.equal(blocked.status,'blocked_human_intervention')
    assert.equal(blocked.assignment,null)
    assert.equal(tasks.listEligibleAiTaskAssignees(normalTask.id,identity).length,0)
    const postSuspensionTask=tasks.createTask({title:'Post-suspension operations task',department:'Operations',createdBy:userId,actor:{type:'human',id:userId},priority:'normal',identity})
    assert.throws(()=>tasks.assignTaskToAiEmployee(postSuspensionTask.id,{aiEmployeeId:employee.id,reason:'Attempt suspended employee assignment'},identity),error=>error.status===409)
  }finally{
    try{const database=await import('../server/database/connection.js');database.closeDatabase()}catch{}
    if(previousDataDir===undefined)delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR=previousDataDir
    if(previousSecret===undefined)delete process.env.DREYPELLA_TEST_AI_TASK_KEY
    else process.env.DREYPELLA_TEST_AI_TASK_KEY=previousSecret
    await rm(dataDir,{recursive:true,force:true})
  }
})
