import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

test('AI CEO creates, delegates, dependency-gates, consolidates and audits a multi-specialist plan', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'dreypella-ai-coordination-'))
  const previousDataDir = process.env.DREYPELLA_DATA_DIR
  const previousOpsKey = process.env.DREYPELLA_TEST_COORD_OPS
  const previousResearchKey = process.env.DREYPELLA_TEST_COORD_RESEARCH
  process.env.DREYPELLA_DATA_DIR = dataDir
  process.env.DREYPELLA_TEST_COORD_OPS = 'test-operations-provider-secret'
  process.env.DREYPELLA_TEST_COORD_RESEARCH = 'test-research-provider-secret'
  let database
  try {
    database = await import('../server/database/connection.js')
    const workspace = await import('../server/services/workspace-service.js')
    const tasks = await import('../server/services/task-service.js')
    const coordination = await import('../server/services/ai-coordination-service.js')
    const db = await database.initializeDatabase()
    const userId = randomUUID(), now = new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId, userId + '@ai-coordination.test', 'AI CEO Coordinator', now, now)
    const identity = { user: { id: userId, status: 'active', roles: ['CEO'], permissions: [
      'tasks.create_all','tasks.assign','tasks.scope_all','tasks.read','tasks.update_all',
      'ai.policies.manage','ai.policies.approve','ai.coordination.read','ai.coordination.plan',
      'ai.coordination.approve','ai.coordination.run','hq.audit.read',
    ] } }

    const createSpecialist = (code, name, department, role, module, secret) => {
      const employee = workspace.createAiEmployee({ employeeCode: code, displayName: name, department, roleTitle: role }, identity)
      const policy = workspace.saveAiAgentPolicy({ employeeId: employee.id, autonomyLevel: 'bounded',
        allowedModules: [module], allowedTools: [], providerKeyName: secret }, identity)
      workspace.reviewAiAgentPolicy(policy.id, 'active', 'Approved scoped specialist draft work.', identity)
      workspace.setAiEmployeeStatus(employee.id, 'active', 'Provider secret configured and scope reviewed.', identity)
      return employee
    }
    const operations = createSpecialist('AI-COORD-OPS', 'Operations Specialist', 'Operations', 'Operations Analyst', 'operations', 'DREYPELLA_TEST_COORD_OPS')
    const research = createSpecialist('AI-COORD-RESEARCH', 'Research Specialist', 'Research & Intelligence', 'Research Analyst', 'research', 'DREYPELLA_TEST_COORD_RESEARCH')

    const plan = await coordination.createAiCoordinationPlan({ instruction: 'Prepare a coordinated operations review and research evidence brief.' }, identity,
      async () => ({ model: 'test-planner', text: JSON.stringify({
        summary: 'Operations first, followed by independent research evidence.',
        tasks: [
          { title: 'Prepare operations baseline', description: 'Create a verifiable operations baseline.', department: 'Operations', specialistRole: 'Operations Analyst', priority: 'normal', dueAt: new Date(Date.now() - 60_000).toISOString(), dependencies: [] },
          { title: 'Prepare research evidence brief', description: 'Compile a research evidence brief after the baseline.', department: 'Research & Intelligence', specialistRole: 'Research Analyst', priority: 'normal', dueAt: null, dependencies: [0] },
        ],
      }) }))
    assert.equal(plan.status, 'awaiting_approval')
    assert.equal(plan.items.length, 2)
    assert.equal(plan.items[0].assignedAiEmployeeId, operations.id)
    assert.equal(plan.items[1].assignedAiEmployeeId, research.id)
    assert.equal(plan.dependencies.length, 1)
    assert.equal(coordination.sweepAiCoordinationEscalations().scanned,1)
    assert.ok(coordination.getAiCoordinationPlan(plan.id,identity).events.some(event=>event.eventType==='deadline_escalated'))
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM hq_notifications WHERE category='ai_coordination_escalation' AND target_id=?").get(plan.id).count,1)

    await assert.rejects(() => coordination.runAiCoordinationPlan(plan.id, identity), error => error.status === 409)
    const approved = coordination.reviewAiCoordinationPlan(plan.id, 'approved', 'Approved the scoped two-specialist plan.', identity)
    assert.equal(approved.status, 'approved')

    const provider = async ({ task }) => ({ outputText: 'Verified draft for ' + task.title, model: 'test-specialist' })
    const runner = (taskId, actor) => tasks.runAssignedAiTaskDraft(taskId, actor, provider)
    const firstWave = await coordination.runAiCoordinationPlan(plan.id, identity, runner)
    assert.equal(firstWave.launched.length, 1)
    assert.equal(firstWave.launched[0].taskId, plan.items[0].taskId)
    assert.equal(firstWave.waitingCount, 1)
    assert.equal(tasks.getTask(plan.items[0].taskId, identity).status, 'verifying')
    assert.equal(tasks.getTask(plan.items[1].taskId, identity).status, 'assigned')

    tasks.transitionTask(plan.items[0].taskId, 'completed', { type: 'human', id: userId }, identity, { reason: 'Reviewed and accepted the operations specialist output.' })
    const secondWave = await coordination.runAiCoordinationPlan(plan.id, identity, runner)
    assert.equal(secondWave.launched.length, 1)
    assert.equal(secondWave.launched[0].taskId, plan.items[1].taskId)
    tasks.transitionTask(plan.items[1].taskId, 'completed', { type: 'human', id: userId }, identity, { reason: 'Reviewed and accepted the research specialist output.' })

    const consolidated = await coordination.synthesizeAiCoordinationPlan(plan.id, identity,
      async (_instructions, input) => {
        const request = JSON.parse(input)
        assert.equal(request.workstreams.length, 2)
        return { model: 'test-ceo-synthesizer', text: 'Consolidated executive report with evidence and outstanding decisions.' }
      })
    assert.equal(consolidated.status, 'awaiting_final_review')
    assert.match(consolidated.merged_output, /Consolidated executive report/)
    const final = coordination.reviewAiCoordinationPlan(plan.id, 'approved', 'Final report reviewed and accepted.', identity)
    assert.equal(final.status, 'completed')
    assert.ok(final.events.some(event => event.eventType === 'specialist_outputs_consolidated'))
    assert.ok(final.events.some(event => event.eventType === 'final_output_approved'))
    assert.throws(() => db.prepare('UPDATE ai_coordination_events SET event_type=? WHERE plan_id=?').run('tampered', plan.id), /immutable/)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ai_coordination_reviews WHERE plan_id=?').get(plan.id).count, 2)

    const highRiskPlan = await coordination.createAiCoordinationPlan({ instruction:'Prepare a high-risk financial trading controls assessment.' },identity,
      async () => ({ model:'test-planner', text:JSON.stringify({
        summary:'Financial trading control review with an operations checklist.',
        tasks:[
          {title:'Review trading control risks',description:'Prepare an evidence-based control review.',department:'Financial Trading',specialistRole:'Trading Risk Analyst',priority:'high',dueAt:null,dependencies:[]},
          {title:'Prepare operations escalation checklist',description:'Prepare a checklist for operational escalation.',department:'Operations',specialistRole:'Operations Analyst',priority:'normal',dueAt:null,dependencies:[0]},
        ],
      }) }))
    assert.equal(highRiskPlan.risk_level,'high')
    assert.throws(() => coordination.reviewAiCoordinationPlan(highRiskPlan.id,'approved','CEO approval attempt.',identity),/Founder Authority approval/)
    const founderIdentity = {user:{...identity.user,roles:['Founder Authority']}}
    assert.equal(coordination.reviewAiCoordinationPlan(highRiskPlan.id,'approved','Founder approved the high-risk review plan.',founderIdentity).status,'approved')
  } finally {
    try { database?.closeDatabase() } catch {}
    if (previousDataDir === undefined) delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR = previousDataDir
    if (previousOpsKey === undefined) delete process.env.DREYPELLA_TEST_COORD_OPS
    else process.env.DREYPELLA_TEST_COORD_OPS = previousOpsKey
    if (previousResearchKey === undefined) delete process.env.DREYPELLA_TEST_COORD_RESEARCH
    else process.env.DREYPELLA_TEST_COORD_RESEARCH = previousResearchKey
    await rm(dataDir, { recursive: true, force: true })
  }
})
