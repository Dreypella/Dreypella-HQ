import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

test('AI employees activate only after human policy approval and configured provider secret',async()=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'dreypella-ai-activation-'))
  const previousDataDir=process.env.DREYPELLA_DATA_DIR
  const previousSecret=process.env.DREYPELLA_TEST_AI_PROVIDER_KEY
  process.env.DREYPELLA_DATA_DIR=dataDir
  delete process.env.DREYPELLA_TEST_AI_PROVIDER_KEY
  try{
    const database=await import('../server/database/connection.js')
    const workspace=await import('../server/services/workspace-service.js')
    const db=await database.initializeDatabase()
    const userId=randomUUID(),now=new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId,userId+'@ai-activation.test','AI Policy Approver',now,now)
    const identity={user:{id:userId}}
    const employee=workspace.createAiEmployee({employeeCode:'AI-OPS-01',displayName:'AI Operations Analyst',department:'Operations',roleTitle:'Operations Analyst'},identity)
    const policy=workspace.saveAiAgentPolicy({employeeId:employee.id,autonomyLevel:'assisted',allowedModules:['operations'],allowedTools:[],providerKeyName:'DREYPELLA_TEST_AI_PROVIDER_KEY'},identity)
    assert.equal(workspace.listAiEmployees().find(item=>item.id===employee.id).status,'inactive')
    const approved=workspace.reviewAiAgentPolicy(policy.id,'active','Reviewed least-privilege operating policy',identity)
    assert.equal(approved.employeeRemainsInactive,true)
    assert.throws(()=>workspace.setAiEmployeeStatus(employee.id,'active','Activate approved employee',identity),error=>error.status===503)
    process.env.DREYPELLA_TEST_AI_PROVIDER_KEY='test-secret-not-a-real-provider-key'
    const activated=workspace.setAiEmployeeStatus(employee.id,'active','Provider credentials configured and policy approved',identity)
    assert.equal(activated.status,'active')
    assert.equal(workspace.listAiEmployees().find(item=>item.id===employee.id).status,'active')
    const suspended=workspace.setAiEmployeeStatus(employee.id,'suspended','Temporary security review',identity)
    assert.equal(suspended.status,'suspended')
    assert.equal(db.prepare('SELECT status FROM ai_agent_policies WHERE employee_id=?').get(employee.id).status,'suspended')
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ai_policy_reviews WHERE policy_id=?').get(policy.id).count,2)
    assert.throws(()=>workspace.setAiEmployeeStatus(employee.id,'active','Try without renewed approval',identity),/human-approved active policy/)
    workspace.reviewAiAgentPolicy(policy.id,'active','Security review completed',identity)
    assert.equal(workspace.setAiEmployeeStatus(employee.id,'active','Reactivated after renewed review',identity).status,'active')
    assert.throws(()=>db.prepare('UPDATE ai_policy_reviews SET reason=? WHERE policy_id=?').run('tamper',policy.id),/immutable/)
  }finally{
    try{const database=await import('../server/database/connection.js');database.closeDatabase()}catch{}
    if(previousDataDir===undefined)delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR=previousDataDir
    if(previousSecret===undefined)delete process.env.DREYPELLA_TEST_AI_PROVIDER_KEY
    else process.env.DREYPELLA_TEST_AI_PROVIDER_KEY=previousSecret
    await rm(dataDir,{recursive:true,force:true})
  }
})
