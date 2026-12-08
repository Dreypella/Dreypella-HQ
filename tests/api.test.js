import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createServer } from 'node:net'
import { randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { hashPassword } from '../server/auth/crypto.js'
import { getClientAddress } from '../server/middleware/client-address.js'

test('trusted proxy address handling',()=>{
  const previous=process.env.DREYPELLA_TRUST_PROXY
  delete process.env.DREYPELLA_TRUST_PROXY
  assert.equal(getClientAddress({headers:{'x-forwarded-for':'203.0.113.8'},socket:{remoteAddress:'127.0.0.1'}}),'127.0.0.1','Forwarded addresses must be ignored unless the proxy is explicitly trusted')
  process.env.DREYPELLA_TRUST_PROXY='true'
  assert.equal(getClientAddress({headers:{'x-forwarded-for':'203.0.113.8, 10.0.0.2'},socket:{remoteAddress:'127.0.0.1'}}),'203.0.113.8')
  assert.equal(getClientAddress({headers:{'x-forwarded-for':'not-an-ip'},socket:{remoteAddress:'127.0.0.1'}}),'127.0.0.1','Invalid forwarded values must fall back to the socket address')
  if(previous===undefined)delete process.env.DREYPELLA_TRUST_PROXY
  else process.env.DREYPELLA_TRUST_PROXY=previous
})

test('isolated task API integration', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'dreypella-api-'))
  let child
  let db
  let output = ''

  try {
    const probe = createServer()
    await new Promise((resolve, reject) => {
      probe.once('error', reject)
      probe.listen(0, '127.0.0.1', resolve)
    })
    const port = probe.address().port
    await new Promise(resolve => probe.close(resolve))

    child = spawn(process.execPath, ['server/index.js'], {
      cwd: process.cwd(),
      env: { ...process.env, PORT: String(port), DREYPELLA_DATA_DIR: dataDir, DREYPELLA_COOKIE_SECURE: 'true', OPENAI_API_KEY: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })

    const base = `http://127.0.0.1:${port}`
    let ready = false
    for (let i = 0; i < 60; i++) {
      if (child.exitCode !== null) break
      try {
        const response = await fetch(`${base}/api/health`)
        if (response.ok) { ready = true; break }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    assert.equal(ready, true, `API did not start: ${output}`)

    const userId = randomUUID()
    const email = `api-test-${randomUUID()}@example.test`
    const password = randomBytes(18).toString('base64url')
    const credentials = hashPassword(password)
    const now = new Date().toISOString()

    db = new DatabaseSync(path.join(dataDir, 'dreypella-hq.sqlite'))
    db.prepare(`
      INSERT INTO users (
        id,email,display_name,password_hash,password_salt,
        password_algorithm,status,must_change_password,
        created_at,updated_at
      ) VALUES (?,?,?,?,?,?,'active',0,?,?)
    `).run(
      userId, email, 'Temporary API Test CEO',
      credentials.hash, credentials.salt, credentials.algorithm, now, now
    )
    db.prepare(`
      INSERT INTO user_roles (user_id,role_id,granted_at)
      VALUES (?,'ceo',?)
    `).run(userId, now)

    const founderId = randomUUID()
    const founderEmail = `founder-${randomUUID()}@example.test`
    const founderPassword = randomBytes(18).toString('base64url')
    const founderSecret = hashPassword(founderPassword)
    db.prepare('INSERT INTO users (id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at) VALUES (?,?,?,?,?,?,\'active\',0,?,?)')
      .run(founderId, founderEmail, 'Protected Founder Authority', founderSecret.hash, founderSecret.salt, founderSecret.algorithm, now, now)
    db.prepare("INSERT INTO user_roles (user_id,role_id,granted_at) VALUES (?,'founder_authority',?)").run(founderId, now)
    assert.throws(() => db.prepare("INSERT INTO user_roles (user_id,role_id,granted_at) VALUES (?,'founder_authority',?)").run(userId, now), /separate protected accounts/)
    assert.throws(() => db.prepare("DELETE FROM user_roles WHERE user_id=? AND role_id='founder_authority'").run(founderId), /cannot be removed/)
    assert.throws(() => db.prepare("UPDATE user_roles SET role_id='staff' WHERE user_id=? AND role_id='founder_authority'").run(founderId), /cannot be changed/)
    assert.throws(() => db.prepare("UPDATE user_roles SET role_id='founder_authority' WHERE user_id=? AND role_id='ceo'").run(userId), /cannot be changed/)
    assert.throws(() => db.prepare("UPDATE users SET status='disabled' WHERE id=?").run(userId), /cannot be disabled/)
    assert.throws(() => db.prepare("UPDATE users SET status='disabled' WHERE id=?").run(founderId), /cannot be disabled/)
    assert.doesNotThrow(() => db.prepare("UPDATE users SET status='locked' WHERE id=?").run(founderId), 'Authentication lockouts must remain available for protected accounts.')
    db.prepare("UPDATE users SET status='active' WHERE id=?").run(founderId)
    assert.equal(db.prepare("SELECT 1 FROM role_permissions WHERE role_id='founder_authority' AND permission_id='users.manage'").get(), undefined)
    assert.equal(db.prepare("SELECT 1 FROM role_permissions WHERE role_id='founder_authority' AND permission_id='workspace.manage'").get(), undefined)
    assert.throws(() => db.prepare("INSERT INTO user_roles (user_id,role_id,granted_at) VALUES (?,'staff',?)").run(founderId, now), /cannot receive additional roles/)
    assert.throws(() => db.prepare("INSERT INTO role_permissions (role_id,permission_id,granted_at) VALUES ('founder_authority','users.manage',?)").run(now), /governance and approved trading oversight/)
    assert.throws(() => db.prepare("DELETE FROM role_permissions WHERE role_id='founder_authority' AND permission_id='tasks.read'").run(), /permissions are protected/)
    db.close()
    db = null

    const origin = base
    const request = (url, options = {}) => fetch(`${base}${url}`, options)
    let staticResponse
    const builtFrontendAvailable=await access(path.join(process.cwd(),'dist','index.html')).then(()=>true).catch(()=>false)
    if(builtFrontendAvailable){
      staticResponse=await request('/')
      assert.equal(staticResponse.status,200,'Production server must serve the built frontend')
      assert.match(staticResponse.headers.get('content-type')||'',/text\/html/)
      assert.equal(staticResponse.headers.get('x-frame-options'),'DENY')
      assert.match(staticResponse.headers.get('content-security-policy')||'',/default-src 'self'/)
      const html=await staticResponse.text()
      assert.match(html,/<html lang="en">/,'The frontend document must declare English as its language')
      const scriptPath=html.match(/src="([^"]+\.js)"/)?.[1]
      assert.ok(scriptPath,'Built frontend must reference a bundled JavaScript entry')
      staticResponse=await request(scriptPath)
      assert.equal(staticResponse.status,200,'Production server must serve bundled frontend assets')
      assert.match(staticResponse.headers.get('content-type')||'',/javascript/)
      assert.match(staticResponse.headers.get('cache-control')||'',/immutable/,'Hashed frontend assets may use immutable caching')
      staticResponse=await request('/hq/test-route')
      assert.equal(staticResponse.status,200,'Client-side routes must fall back to the SPA entry point')
      assert.match(staticResponse.headers.get('content-type')||'',/text\/html/)
      staticResponse=await request('/assets/missing-file.js')
      assert.equal(staticResponse.status,404,'Missing static assets must not receive the SPA HTML fallback')
    }

    const json = (method, body, cookie, requestOrigin = origin) => ({
      method,
      headers: {
        'Content-Type': 'application/json',
        Origin: requestOrigin,
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(body),
    })

    let response = await request('/api/tasks')
    assert.equal(response.status, 401, 'Unauthenticated task listing must be blocked')

    response = await request('/api/tasks', json('POST', { title: 'Blocked cross-origin task', department: 'Executive Office' }, null, 'https://untrusted.example'))
    assert.equal(response.status, 403, 'Cross-origin task creation must be blocked')

    response = await request('/api/auth/login', json('POST', { email, password }))
    assert.equal(response.status, 200, 'Temporary test account login must succeed')
    const setCookie = response.headers.get('set-cookie')
    assert.ok(setCookie, 'Login must issue a session cookie')
    assert.match(setCookie, /;\s*Secure(?:;|$)/i, 'Secure cookies must be available when production TLS is configured')
    const cookie = setCookie.split(';')[0]

    response = await request('/api/auth/session', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).authenticated, true)

    response = await request('/api/auth/login', json('POST', { email: founderEmail, password: founderPassword }))
    assert.equal(response.status, 200, 'Protected Founder Authority must be able to authenticate separately')
    const founderCookie = response.headers.get('set-cookie').split(';')[0]
    response = await request('/api/auth/session', { headers: { Cookie: founderCookie } })
    assert.equal(response.status, 200)
    const founderSession = (await response.json()).user
    assert.ok(founderSession.roles.includes('Founder Authority'))
    assert.ok(!founderSession.roles.includes('Group CEO'))
    response = await request('/api/hq/audit', { headers: { Cookie: founderCookie } })
    assert.equal(response.status, 200, 'Founder Authority must have read-only governance oversight')
    response = await request('/api/workspaces/finance/records',{headers:{Cookie:founderCookie}})
    assert.equal(response.status,200,'Founder Authority must retain read-only access to workspace records')
    response = await request('/api/workspaces/finance/records', json('POST', { title: 'Founder must not create operational records.' }, founderCookie))
    assert.equal(response.status, 403, 'Founder Authority must not receive operational write permissions')
    response = await request('/api/assistant/messages', { headers: { Cookie: founderCookie } })
    assert.equal(response.status, 403, 'Founder Authority must not impersonate the CEO command centre')
    response = await request('/api/auth/logout', json('POST', {}, founderCookie))
    assert.equal(response.status, 200)

    response = await request('/api/tasks', json('POST', {
      title: 'Isolated API integration task',
      department: 'Executive Office',
      createdBy: 'spoofed-user',
      actor: { type: 'system', id: 'spoofed-actor' },
    }, cookie))
    assert.equal(response.status, 201, 'Valid task creation must succeed')
    const created = (await response.json()).task
    assert.equal(created.created_by, userId, 'Creator must come from authenticated identity')
    assert.equal(created.status, 'queued')
    assert.equal(created.events[0].actor_id, userId)
    assert.equal(created.events[0].actor_type, 'human')

    response = await request('/api/tasks', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    assert.ok((await response.json()).tasks.some(task => task.id === created.id))

    response = await request(`/api/tasks/${created.id}`, { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).task.id, created.id)

    response = await request('/api/tasks/nonexistent-test-id', { headers: { Cookie: cookie } })
    assert.equal(response.status, 404)

    response = await request(`/api/tasks/${created.id}/status`, json('PATCH', { status: 'assigned', reason: 'Validate task event payload.', details: [] }, cookie))
    assert.equal(response.status,400,'Task event details must be a JSON object')
    response = await request(`/api/tasks/${created.id}/status`, json('PATCH', { status: 'assigned' }, cookie))
    assert.equal(response.status,400,'Task status changes must require an auditable reason')
    response = await request(`/api/tasks/${created.id}/status`, json('PATCH', { status: 'running', reason: 'Attempt to skip the required assignment step.' }, cookie))
    assert.equal(response.status, 409, 'Invalid queued-to-running transition must be rejected')

    response = await request(`/api/tasks/${created.id}/status`, json('PATCH', { status: 'assigned', reason: 'Assign the task to begin work.' }, cookie))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).task.status, 'assigned')

    response = await request(`/api/tasks/${created.id}/status`, json('PATCH', { status: 'running', reason: 'The assigned work is ready to begin.' }, cookie))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).task.status, 'running')

    response = await request('/api/tasks', json('POST', { department: 'Executive Office' }, cookie))
    assert.equal(response.status, 400, 'Missing task title must return validation error')

    response = await request('/api/tasks', { method: 'DELETE', headers: { Origin: origin, Cookie: cookie } })
    assert.equal(response.status, 405, 'Unsupported task method must be rejected')

    // Create isolated staff roles with deliberately limited permissions.
    db = new DatabaseSync(path.join(dataDir, 'dreypella-hq.sqlite'))
    const roles = [
      ['test-reader', ['tasks.read', 'tasks.create']],
      ['test-assignee', ['tasks.read', 'tasks.update_assigned']],
      ['test-global-creator', ['tasks.create_all']],
      ['test-workforce-reader', ['workforce.read']],
      ['test-hq-approver', ['hq.approvals.decide', 'hq.notifications.read', 'hq.notifications.manage']],
    ]
    for (const [roleId, permissions] of roles) {
      db.prepare('INSERT INTO roles (id,name,description,is_system_role,created_at) VALUES (?,?,?,0,?)').run(roleId, roleId, 'Isolated API test role', now)
      for (const permission of permissions) {
        db.prepare('INSERT INTO role_permissions (role_id,permission_id,granted_at) VALUES (?,?,?)').run(roleId, permission, now)
      }
    }
    const makeStaff = (roleId, label) => {
      const id = randomUUID()
      const staffEmail = `staff-${randomUUID()}@example.test`
      const staffPassword = randomBytes(18).toString('base64url')
      const secret = hashPassword(staffPassword)
      db.prepare('INSERT INTO users (id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at) VALUES (?,?,?,?,?,?,\x27active\x27,0,?,?)').run(id, staffEmail, label, secret.hash, secret.salt, secret.algorithm, now, now)
      db.prepare('INSERT INTO user_roles (user_id,role_id,granted_at) VALUES (?,?,?)').run(id, roleId, now)
      return { id, email: staffEmail, password: staffPassword }
    }
    const reader = makeStaff('test-reader', 'Finance Reader')
    const assignee = makeStaff('test-assignee', 'Task Assignee')
    const globalCreator = makeStaff('test-global-creator', 'Global Task Creator')
    const workforceReader = makeStaff('test-workforce-reader', 'Workforce Reader')
    const hqApprover = makeStaff('test-hq-approver', 'HQ Approval Officer')
    db.prepare('INSERT INTO user_department_memberships (id,user_id,department_id,membership_role,status,granted_by,created_at,updated_at) VALUES (?,?,\x27finance-accounting\x27,\x27member\x27,\x27active\x27,?,?,?)').run(randomUUID(), reader.id, userId, now, now)
    db.close()
    db = null

    const loginStaff = async account => {
      const result = await request('/api/auth/login', json('POST', { email: account.email, password: account.password }))
      assert.equal(result.status, 200, `Staff login failed for ${account.email}`)
      return result.headers.get('set-cookie').split(';')[0]
    }
    const managedStaffEmail=`managed-staff-${randomUUID()}@example.test`
    let managedStaffPassword=randomBytes(18).toString('base64url')
    response=await request('/api/admin/users',json('POST',{displayName:'Managed Staff Member',email:managedStaffEmail,temporaryPassword:managedStaffPassword,permissions:['tasks.create','tasks.assign'],reason:'The employee is joining the Finance team as a task coordinator.'},cookie))
    assert.equal(response.status,201,'CEO must be able to create a staff account')
    const managedStaff=(await response.json()).user
    assert.equal(managedStaff.mustChangePassword,true)
    assert.ok(managedStaff.roles.includes('Staff'))
    response=await request('/api/admin/users',json('POST',{displayName:'Duplicate Staff',email:managedStaffEmail,temporaryPassword:managedStaffPassword,permissions:[],reason:'Duplicate test account.'},cookie))
    assert.equal(response.status,400,'Duplicate staff email addresses must be rejected cleanly')
    let managedStaffCookie=await loginStaff({email:managedStaffEmail,password:managedStaffPassword})
    response=await request('/api/auth/session',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,200)
    const managedStaffSession=(await response.json()).user
    assert.equal(managedStaffSession.mustChangePassword,true)
    assert.ok(managedStaffSession.permissions.includes('tasks.read'),'Direct user permissions must be loaded into the authenticated session')
    assert.ok(managedStaffSession.permissions.includes('departments.read'),'Task creation must include department lookup access')
    const replacementStaffPassword='NewStaffPassword-2026-Strong'
    response=await request('/api/auth/change-password',json('POST',{currentPassword:managedStaffPassword,newPassword:replacementStaffPassword},managedStaffCookie))
    assert.equal(response.status,200,'New staff members must be able to replace their temporary password')
    managedStaffPassword=replacementStaffPassword
    response=await request('/api/auth/session',{headers:{Cookie:managedStaffCookie}})
    assert.equal((await response.json()).user.mustChangePassword,false)
    response=await request('/api/admin/users',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,403,'Staff must not access user administration')
    response=await request('/api/workspaces/finance/records',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,403,'Staff must not access workspaces without an explicit grant')
    response=await request('/api/admin/users/'+managedStaff.id+'/permissions',json('PUT',{permissions:['tasks.create','tasks.assign','workspace.finance.create','hq.notifications.read','interventions.read'],reason:'Assigned finance and task visibility for the staff member.'},cookie))
    assert.equal(response.status,200)
    assert.ok((await request('/api/admin/users',{headers:{Cookie:cookie}}).then(result=>result.json())).users.find(item=>item.id===managedStaff.id).directPermissions.includes('workspace.finance.read'),'Workspace creation access must automatically include read access')
    response=await request('/api/auth/session',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,401,'Permission changes must revoke existing staff sessions')
    managedStaffCookie=await loginStaff({email:managedStaffEmail,password:managedStaffPassword})
    response=await request('/api/workspaces/finance/records',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,200,'Individual permission grants must be enforced by the API after re-authentication')
    response=await request('/api/workspaces/hr/records',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,403,'Finance access must not grant access to Human Resources records')
    response=await request('/api/admin/users/'+managedStaff.id+'/departments',json('PUT',{memberships:[{departmentId:'finance-accounting',membershipRole:'member'}],reason:'Assign the employee to the Finance and Accounting department.'},cookie))
    const departmentAssignmentResult=await response.json()
    assert.equal(response.status,200,'CEO must be able to assign a staff member to a department: '+JSON.stringify(departmentAssignmentResult))
    response=await request('/api/auth/session',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,401,'Department scope changes must revoke existing staff sessions')
    managedStaffCookie=await loginStaff({email:managedStaffEmail,password:managedStaffPassword})
    response=await request('/api/tasks',json('POST',{title:'Staff-created finance task',department:'finance-accounting'},managedStaffCookie))
    assert.equal(response.status,201,'A staff member with tasks.create must be able to create tasks in an assigned department')
    assert.equal((await response.json()).task.created_by,managedStaff.id)
    response=await request('/api/admin/users/'+userId+'/status',json('PATCH',{status:'disabled',reason:'Protected CEO must not be disabled.'},cookie))
    assert.equal(response.status,400,'Protected CEO account must not be changed through staff administration')
    response=await request('/api/admin/users/'+managedStaff.id+'/status',json('PATCH',{status:'disabled',reason:'Employment access is being suspended pending review.'},cookie))
    assert.equal(response.status,200)
    response=await request('/api/auth/session',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,401,'Disabling a staff account must revoke active sessions')
    response=await request('/api/admin/users/'+managedStaff.id+'/status',json('PATCH',{status:'active',reason:'Access restored after review.'},cookie))
    assert.equal(response.status,200)
    managedStaffCookie=await loginStaff({email:managedStaffEmail,password:managedStaffPassword})
    const createAsCeo = async (title, department) => {
      const result = await request('/api/tasks', json('POST', { title, department }, cookie))
      assert.equal(result.status, 201)
      return (await result.json()).task
    }
    const financeTask = await createAsCeo('Finance-only task', 'finance-accounting')
    const executiveTask = await createAsCeo('Executive-only task', 'executive-office')
    const assignmentTask = await createAsCeo('Finance staff assignment task', 'finance-accounting')
    const managerAssignedTask=await createAsCeo('Department manager assignment scope test','finance-accounting')
    response=await request('/api/tasks/'+managerAssignedTask.id+'/assignees',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,200,'A department manager with assignment and update permissions may select staff in their scope')
    response=await request('/api/tasks/'+executiveTask.id+'/assignees',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,404,'A department manager must not enumerate assignees for another department')
    response=await request('/api/tasks/'+managerAssignedTask.id+'/assignment',json('POST',{assigneeId:managedStaff.id,reason:'The department coordinator is taking responsibility for this task.'},managedStaffCookie))
    assert.equal(response.status,200,'A department coordinator must be able to assign tasks within their own department')
    response=await request('/api/tasks/'+managerAssignedTask.id+'/status',json('PATCH',{status:'running',reason:'Attempt to update a task without status authority.'},managedStaffCookie))
    assert.equal(response.status,403,'Assignment authority alone must not grant task status-update authority')
    response=await request('/api/tasks/'+assignmentTask.id+'/assignees',{headers:{Cookie:cookie}})
    assert.equal(response.status,200)
    assert.ok((await response.json()).assignees.some(item=>item.id===managedStaff.id),'Only active department staff should be eligible assignees')
    response=await request('/api/tasks/'+assignmentTask.id+'/assignment',json('POST',{assigneeId:managedStaff.id,reason:'Assign this finance review to the department member.'},cookie))
    assert.equal(response.status,200)
    const assignedTask=(await response.json()).task
    assert.equal(assignedTask.status,'assigned')
    assert.equal(assignedTask.assignment.assigneeId,managedStaff.id)
    const taskReturnedToQueue=await createAsCeo('Assigned task returned to queue','finance-accounting')
    response=await request('/api/tasks/'+taskReturnedToQueue.id+'/assignment',json('POST',{assigneeId:managedStaff.id,reason:'Assign this task to the Finance coordinator.'},cookie))
    assert.equal(response.status,200)
    response=await request('/api/tasks/'+taskReturnedToQueue.id+'/status',json('PATCH',{status:'queued',reason:'Return the task to the unassigned queue.'},cookie))
    assert.equal(response.status,200)
    assert.equal((await response.json()).task.assignment,null,'Returning a task to the queue must revoke its active assignment')
    response=await request('/api/hq/notifications',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,200)
    assert.ok((await response.json()).notifications.some(item=>item.category==='task_assignment'&&item.targetId===assignmentTask.id),'Task assignment must notify the assignee')
    assert.ok((await request('/api/hq/notifications',{headers:{Cookie:managedStaffCookie}}).then(result=>result.json())).notifications.some(item=>item.category==='task_status'&&item.targetId===taskReturnedToQueue.id),'Returning an assigned task to the queue must notify its previous assignee')
    response=await request('/api/tasks',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,200)
    const scopedStaffTasks=(await response.json()).tasks
    assert.ok(scopedStaffTasks.some(task=>task.id===financeTask.id),'Department member must see tasks in the assigned department')
    assert.ok(!scopedStaffTasks.some(task=>task.id===executiveTask.id),'Department member must not see tasks from other departments')
    response=await request('/api/interventions',json('POST',{taskId:assignmentTask.id,blocker:'A required financial approval is missing.',actionRequired:'A human officer must review and confirm the supporting approval.',urgency:'high',assignedTo:managedStaff.id},cookie))
    assert.equal(response.status,400,'Intervention creation must not bypass the controlled assignee workflow')
    response=await request('/api/interventions',json('POST',{taskId:assignmentTask.id,blocker:'A required financial approval is missing.',actionRequired:'A human officer must review and confirm the supporting approval.',urgency:'high'},cookie))
    assert.equal(response.status,201,'CEO must be able to raise a human intervention')
    const intervention=(await response.json()).intervention
    assert.equal(intervention.status,'open')
    response=await request('/api/tasks/'+assignmentTask.id+'/status',json('PATCH',{status:'running',reason:'Attempt to resume a task while a human intervention is open.'},cookie))
    assert.equal(response.status,409,'A blocked task cannot resume through a direct status transition')
    response=await request('/api/tasks/'+assignmentTask.id+'/assignment',json('POST',{assigneeId:managedStaff.id,reason:'Attempt to reassign a task while it is blocked.'},cookie))
    assert.equal(response.status,400,'Blocked tasks must not be reassigned before intervention resolution')
    response=await request('/api/interventions?status=open',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,200)
    assert.ok((await response.json()).interventions.some(item=>item.id===intervention.id),'Department staff should only see interventions in their task scope')
    response=await request('/api/interventions/'+intervention.id+'/assignees',{headers:{Cookie:cookie}})
    assert.equal(response.status,200)
    assert.ok((await response.json()).assignees.some(person=>person.id===managedStaff.id))
    response=await request('/api/interventions/'+intervention.id+'/assign',json('POST',{assignedTo:managedStaff.id,reason:'The officer is responsible for obtaining the missing finance approval.'},cookie))
    assert.equal(response.status,200)
    assert.equal((await response.json()).intervention.assigned_to,managedStaff.id)
    response=await request('/api/hq/notifications',{headers:{Cookie:managedStaffCookie}})
    assert.ok((await response.json()).notifications.some(item=>item.category==='human_intervention'&&item.targetId===intervention.id),'Intervention assignment must notify the responsible officer')
    response=await request('/api/interventions/'+intervention.id+'/resolve',json('POST',{resolutionNote:'The approval was reviewed and confirmed by the responsible officer.'},cookie))
    const interventionResolutionResult=await response.json()
    assert.equal(response.status,200,'Intervention resolution failed: '+JSON.stringify(interventionResolutionResult))
    assert.equal(interventionResolutionResult.intervention.status,'resolved')
    response=await request('/api/hq/notifications',{headers:{Cookie:managedStaffCookie}})
    assert.ok((await response.json()).notifications.some(item=>item.category==='human_intervention'&&item.message.includes('has been resolved')),'Intervention resolution must notify the responsible officer')
    response=await request('/api/tasks/'+assignmentTask.id,{headers:{Cookie:cookie}})
    assert.equal((await response.json()).task.status,'assigned','Resolving the intervention must restore the task to its prior state')
    const taskToCancel=await createAsCeo('Task cancelled through human intervention','finance-accounting')
    response=await request('/api/tasks/'+taskToCancel.id+'/status',json('PATCH',{status:'assigned',reason:'Move the task into the assigned state before raising an intervention.'},cookie))
    assert.equal(response.status,200)
    response=await request('/api/interventions',json('POST',{taskId:taskToCancel.id,blocker:'The underlying request is no longer required.',actionRequired:'Confirm whether the task should be withdrawn.',urgency:'normal'},cookie))
    assert.equal(response.status,201)
    const cancelledIntervention=(await response.json()).intervention
    response=await request('/api/interventions/'+cancelledIntervention.id+'/cancel',json('POST',{reason:'The business request was withdrawn by its owner and no further work is required.'},cookie))
    assert.equal(response.status,200,'An authorised officer must be able to cancel a blocked task with a reason')
    assert.equal((await response.json()).intervention.status,'cancelled')
    response=await request('/api/tasks/'+taskToCancel.id,{headers:{Cookie:cookie}})
    assert.equal((await response.json()).task.status,'cancelled','Cancelling an intervention must cancel its blocked task')
    response=await request('/api/admin/users/'+managedStaff.id+'/departments',json('PUT',{memberships:[],reason:'The staff member has transferred out of Finance and no longer needs access to its tasks.'},cookie))
    assert.equal(response.status,200,'Removing department membership must succeed')
    response=await request('/api/auth/session',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,401,'Department membership removal must revoke the staff session')
    managedStaffCookie=await loginStaff({email:managedStaffEmail,password:managedStaffPassword})
    response=await request('/api/tasks',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,200)
    assert.ok(!(await response.json()).tasks.some(task=>task.id===assignmentTask.id),'Staff must lose access to department tasks when membership is removed')
    response=await request('/api/tasks/'+assignmentTask.id,{headers:{Cookie:cookie}})
    const unassignedTask=(await response.json()).task
    assert.equal(unassignedTask.status,'queued','Tasks must return to the queue when their assignee loses department access')
    assert.equal(unassignedTask.assignment,null,'Out-of-scope task assignments must be revoked')
    response=await request('/api/admin/users/'+managedStaff.id+'/departments',json('PUT',{memberships:[{departmentId:'finance-accounting',membershipRole:'member'}],reason:'Temporarily restore the Finance membership for account disablement testing.'},cookie))
    assert.equal(response.status,200)
    managedStaffCookie=await loginStaff({email:managedStaffEmail,password:managedStaffPassword})
    const accountDisableTask=await createAsCeo('Task assigned before account suspension','finance-accounting')
    response=await request('/api/tasks/'+accountDisableTask.id+'/assignment',json('POST',{assigneeId:managedStaff.id,reason:'Assign this finance task to the staff member before account suspension.'},cookie))
    assert.equal(response.status,200)
    response=await request('/api/admin/users/'+managedStaff.id+'/status',json('PATCH',{status:'disabled',reason:'Temporarily suspend this account for access-control verification.'},cookie))
    assert.equal(response.status,200)
    response=await request('/api/tasks/'+accountDisableTask.id,{headers:{Cookie:cookie}})
    const disabledAccountTask=(await response.json()).task
    assert.equal(disabledAccountTask.status,'queued','Disabling an assigned employee must return the task to the queue')
    assert.equal(disabledAccountTask.assignment,null,'Disabling an employee must revoke their active task assignment')
    response=await request('/api/admin/users/'+managedStaff.id+'/status',json('PATCH',{status:'active',reason:'Restore the staff account after access-control verification.'},cookie))
    assert.equal(response.status,200)
    managedStaffCookie=await loginStaff({email:managedStaffEmail,password:managedStaffPassword})
    const resetTemporaryPassword='ResetStaffPassword-2026-Strong'
    response=await request('/api/admin/users/'+managedStaff.id+'/password',json('POST',{temporaryPassword:resetTemporaryPassword,reason:'The employee requested a credential reset after losing access to the previous password.'},cookie))
    assert.equal(response.status,200,'CEO must be able to reset an ordinary staff password')
    response=await request('/api/auth/session',{headers:{Cookie:managedStaffCookie}})
    assert.equal(response.status,401,'Password reset must revoke active staff sessions')
    response=await request('/api/auth/login',json('POST',{email:managedStaffEmail,password:managedStaffPassword}))
    assert.equal(response.status,401,'The previous password must no longer authenticate')
    const resetLogin=await request('/api/auth/login',json('POST',{email:managedStaffEmail,password:resetTemporaryPassword}))
    assert.equal(resetLogin.status,200,'The new temporary password must authenticate')
    const resetCookie=resetLogin.headers.get('set-cookie').split(';')[0]
    response=await request('/api/auth/session',{headers:{Cookie:resetCookie}})
    assert.equal((await response.json()).user.mustChangePassword,true,'A reset password must require a first-login password change')

    db = new DatabaseSync(path.join(dataDir, 'dreypella-hq.sqlite'))
    db.prepare('INSERT INTO task_assignments (id,task_id,assignee_type,assignee_id,assigned_by_type,assigned_by_id,reason,assigned_at) VALUES (?,?,\x27human\x27,?,\x27human\x27,?,\x27API access test\x27,?)').run(randomUUID(), financeTask.id, assignee.id, userId, now)
    db.close()
    db = null

    const readerCookie = await loginStaff(reader)
    response = await request('/api/tasks', { headers: { Cookie: readerCookie } })
    assert.equal(response.status, 200)
    let visibleTasks = (await response.json()).tasks
    assert.ok(visibleTasks.some(task => task.id === financeTask.id), 'Department member must see Finance tasks')
    assert.ok(!visibleTasks.some(task => task.id === executiveTask.id), 'Department member must not see Executive tasks')
    response = await request(`/api/tasks?department=Executive%20Office`, { headers: { Cookie: readerCookie } })
    assert.equal(response.status, 200)
    assert.ok(!(await response.json()).tasks.some(task => task.id === executiveTask.id), 'Filters must not widen department scope')
    response = await request(`/api/tasks/${executiveTask.id}`, { headers: { Cookie: readerCookie } })
    assert.equal(response.status, 404, 'Out-of-scope task detail must be hidden')
    response = await request(`/api/tasks/${financeTask.id}/status`, json('PATCH', { status: 'assigned', reason: 'Attempt an unauthorised status update.' }, readerCookie))
    assert.equal(response.status, 403, 'Read and department membership alone must not grant update permission')

    const assigneeCookie = await loginStaff(assignee)
    response = await request(`/api/tasks/${financeTask.id}`, { headers: { Cookie: assigneeCookie } })
    assert.equal(response.status, 200, 'Assigned staff member must read their assigned task')
    response = await request(`/api/tasks/${financeTask.id}/status`, json('PATCH', { status: 'assigned', reason: 'Record the assignee accepting responsibility for the task.' }, assigneeCookie))
    assert.equal(response.status, 200, 'Assigned staff member with update permission may update assigned task')
    response = await request(`/api/tasks/${executiveTask.id}/status`, json('PATCH', { status: 'assigned', reason: 'Attempt to update a task outside the assignee scope.' }, assigneeCookie))
    assert.equal(response.status, 404, 'Assigned-task permission must not update unrelated tasks')

    const creatorCookie = await loginStaff(globalCreator)
    response = await request('/api/tasks', json('POST', { title: 'Cross-department authorised task', department: 'executive-office' }, creatorCookie))
    assert.equal(response.status, 201, 'tasks.create_all must permit creation without department membership')


    // Position approvals require the dedicated permission and an immutable reasoned decision.
    const workforceReaderCookie = await loginStaff(workforceReader)
    response = await request('/api/workforce/positions/coo/review', json('POST', {
      decision: 'approved',
      reason: 'Unauthorised approval attempt.',
    }, workforceReaderCookie))
    assert.equal(response.status, 403, 'workforce.read must not grant position approval')

    response = await request('/api/workforce/positions/coo/review', json('POST', {
      decision: 'approved',
    }, cookie))
    assert.equal(response.status, 400, 'A human review reason is mandatory')

    response = await request('/api/workforce/positions/personal-assistant/review', json('POST', {
      decision: 'rejected',
      reason: 'The role boundaries need revision before it can be authorised.',
    }, cookie))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).review.decision, 'rejected')

    response = await request('/api/workforce/positions/coo/review', json('POST', {
      decision: 'approved',
      reason: 'The role scope and approval boundaries have been reviewed and accepted.',
    }, cookie))
    assert.equal(response.status, 200)
    const cooReview = (await response.json()).review
    assert.equal(cooReview.decision, 'approved')
    assert.equal(cooReview.reviewedBy, userId)

    response = await request('/api/workforce/positions/coo/review', json('POST', {
      decision: 'rejected',
      reason: 'A second decision must not overwrite the first.',
    }, cookie))
    assert.equal(response.status, 409, 'A position may receive only one immutable review')

    response = await request('/api/workforce/eligible-employees', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200, 'Authorised workforce readers may load the minimal active employee directory')
    const eligibleEmployees = (await response.json()).employees
    assert.ok(eligibleEmployees.some(employee => employee.id === userId), 'The active CEO account must be available for a valid appointment')
    assert.ok(eligibleEmployees.every(employee => typeof employee.displayName === 'string' && !('email' in employee)), 'The directory must expose only the minimum employee fields')

    response = await request('/api/workforce/positions', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    const positionRows = (await response.json()).positions
    assert.equal(positionRows.find(position => position.id === 'coo').effectiveStatus, 'approved')
    assert.equal(positionRows.find(position => position.id === 'personal-assistant').effectiveStatus, 'rejected')
    assert.equal(positionRows.find(position => position.id === 'ai-educator').effectiveStatus, 'pending_approval')

    response = await request('/api/workforce/posts', json('POST', {
      postCode: 'TEST-REJECTED-001',
      positionId: 'personal-assistant',
      organizationUnitId: 'dreypella-group',
      reason: 'Rejected positions cannot receive posts.',
    }, cookie))
    assert.equal(response.status, 400, 'A rejected position must not receive a post')

    response = await request('/api/workforce/posts', json('POST', {
      postCode: 'TEST-COO-001',
      positionId: 'coo',
      organizationUnitId: 'dreypella-group',
      reason: 'Create the first authorised COO post.',
    }, cookie))
    assert.equal(response.status, 201, 'A reviewed and approved position may receive a post')
    const cooPost = (await response.json()).post

    response = await request('/api/workforce/posts', json('POST', {
      postCode: 'TEST-EDU-001',
      positionId: 'ai-educator',
      organizationUnitId: 'dreypella-group',
      reason: 'This must be blocked until review.',
    }, cookie))
    assert.equal(response.status, 400, 'An unreviewed position must not receive a post')

    db = new DatabaseSync(path.join(dataDir, 'dreypella-hq.sqlite'))
    const aiEmployeeId = randomUUID()
    db.prepare(`
      INSERT INTO ai_employees
        (id,employee_code,display_name,department,role_title,role_id,status,created_at,updated_at)
      VALUES (?,?,?,?,?,'ai_employee','inactive',?,?)
    `).run(aiEmployeeId, `TEST-AI-${randomUUID().slice(0,8)}`, 'Inactive Test AI', 'Executive Office', 'Group COO', now, now)
    db.close()
    db = null

    response = await request('/api/workforce/appointments', json('POST', {
      employeeType: 'ai_employee',
      employeeId: aiEmployeeId,
      postId: cooPost.id,
      appointmentType: 'primary',
      reason: 'Inactive AI must be blocked.',
    }, cookie))
    assert.equal(response.status, 400, 'Inactive AI employees must not receive appointments')

    db = new DatabaseSync(path.join(dataDir, 'dreypella-hq.sqlite'))
    db.prepare("UPDATE ai_employees SET status = 'active', updated_at = ? WHERE id = ?").run(now, aiEmployeeId)
    db.close()
    db = null

    response = await request('/api/workforce/appointments', json('POST', {
      employeeType: 'ai_employee',
      employeeId: aiEmployeeId,
      postId: cooPost.id,
      appointmentType: 'primary',
      reason: 'Active AI appointment test.',
    }, cookie))
    assert.equal(response.status, 201, 'An active AI employee may receive an approved post')

    const activeAppointment = (await response.json()).appointment
    response = await request('/api/workforce/appointments/' + activeAppointment.id + '/end', json('POST', {
      reason: 'The temporary test appointment has concluded.',
    }, cookie))
    assert.equal(response.status, 200, 'An authorised officer may end an active appointment with a reason')
    assert.equal((await response.json()).appointment.status, 'ended')
    response = await request('/api/hq/audit', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    const workforceAudit = (await response.json()).events
    assert.ok(workforceAudit.some(event => event.source === 'workforce' && event.eventType === 'appointment_ended'), 'Appointment termination must appear in the central audit history')
    assert.ok(workforceAudit.some(event => event.source === 'workforce' && event.eventType === 'post_vacated'), 'Post vacancy restoration must appear in the central audit history')
    response = await request('/api/workforce/posts', { headers: { Cookie: cookie } })
    assert.equal((await response.json()).posts.find(post => post.id === cooPost.id).status, 'vacant', 'Ending an appointment must return the post to vacancy')
    response = await request('/api/workforce/appointments/' + activeAppointment.id + '/end', json('POST', {
      reason: 'A second end operation must be blocked.',
    }, cookie))
    assert.equal(response.status, 400, 'An ended appointment cannot be ended again')

    db = new DatabaseSync(path.join(dataDir, 'dreypella-hq.sqlite'))
    const approvalEvent = db.prepare(`
      SELECT actor_id, reason, subject_type, event_type
      FROM workforce_events
      WHERE subject_type = 'position' AND subject_id = 'coo'
    `).get()
    assert.equal(approvalEvent.actor_id, userId)
    assert.equal(approvalEvent.subject_type, 'position')
    assert.equal(approvalEvent.event_type, 'position_approved')
    assert.match(approvalEvent.reason, /reviewed and accepted/)
    assert.throws(() => db.prepare("UPDATE workforce_events SET reason = 'tampered' WHERE subject_type = 'position'").run(), /immutable/)
    assert.throws(() => db.prepare("DELETE FROM workforce_events WHERE subject_type = 'position'").run(), /immutable/)
    db.close()
    db = null

    // HQ workspaces, human approval gates, notifications and AI policy governance.
    response = await request('/api/workspaces/finance/records', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200, 'HQ CEO must be able to read the Finance workspace')
    assert.deepEqual((await response.json()).records, [])

    response = await request('/api/workspaces/finance/records', json('POST', {
      title: 'Invalid financial amount',
      payload: { amount: 'not-a-number', currency: 'NGN' },
    }, cookie))
    assert.equal(response.status, 400, 'Finance workspace must reject invalid amount metadata')

    response = await request('/api/workspaces/sales-crm/records', json('POST', {
      title: 'Invalid CRM contact',
      payload: { email: 'not-an-email' },
    }, cookie))
    assert.equal(response.status, 400, 'CRM workspace must reject invalid contact email metadata')
    response = await request('/api/workspaces/sales-crm/records', json('POST', {
      title: 'Invalid sales stage',
      payload: { stage: 'maybe' },
    }, cookie))
    assert.equal(response.status,400,'CRM stages must use the controlled pipeline')
    response = await request('/api/workspaces/sales-crm/records', json('POST', {
      title: 'Deal value without currency',
      payload: { stage: 'lead', dealValue: '50000' },
    }, cookie))
    assert.equal(response.status,400,'CRM deal values must include a currency code')
    response = await request('/api/workspaces/marketing/records', json('POST', {
      title: 'Campaign budget without currency',
      payload: { campaignType: 'lead_generation', budget: '50000' },
    }, cookie))
    assert.equal(response.status,400,'Marketing budgets must include a currency code')
    response = await request('/api/workspaces/hr/records', json('POST', {
      title: 'Invalid HR record',
      payload: { recordType: 'medical_details' },
    }, cookie))
    assert.equal(response.status,400,'HR record types must use the controlled list')
    response = await request('/api/workspaces/legal-compliance/records', json('POST', {
      title: 'Invalid legal document type',
      payload: { documentType: 'unapproved_type' },
    }, cookie))
    assert.equal(response.status,400,'Legal document types must use the controlled list')
    response = await request('/api/workspaces/projects/records', json('POST', {
      title: 'Invalid project dates',
      payload: { startDate: '2026-02-30', targetDate: '2026-03-01' },
    }, cookie))
    assert.equal(response.status,400,'Workspace dates must be valid calendar dates')
    response = await request('/api/workspaces/projects/records', json('POST', {
      title: 'Reversed project dates',
      payload: { startDate: '2026-12-01', targetDate: '2026-11-30' },
    }, cookie))
    assert.equal(response.status,400,'Project target dates cannot precede their start dates')

    response = await request('/api/workspaces/finance/records', json('POST', {
      title: 'Quarterly finance review',
      summary: 'Review cash flow, liabilities and runway.',
      priority: 'high',
      payload: { entryType: 'income', amount: '15000.50', currency: 'NGN', reference: 'FIN-REV-2026-001' },
    }, cookie))
    assert.equal(response.status, 201, 'CEO must be able to create a workspace record')
    const financeRecord = (await response.json()).record
    assert.equal(financeRecord.status, 'open')
    assert.equal(financeRecord.createdBy, userId)
    assert.equal(financeRecord.payload.amount, '15000.50')
    assert.equal(financeRecord.payload.currency, 'NGN')
    assert.equal(financeRecord.payload.entryType, 'income')
    response = await request('/api/workspaces/finance/records', json('POST', {
      title: 'Office operating expense',
      payload: { entryType: 'expense', amount: '2500.00', currency: 'NGN' },
    }, cookie))
    assert.equal(response.status,201,'Finance expense records must accept a standard entry type and currency')
    const expenseRecord=(await response.json()).record
    assert.equal(expenseRecord.payload.entryType,'expense')
    response = await request('/api/workspaces/finance/records', json('POST', {
      title: 'Expense without currency',
      payload: { entryType: 'expense', amount: '500.00' },
    }, cookie))
    assert.equal(response.status,400,'Financial amounts must include a currency code')
    response = await request('/api/workspaces/finance/records', json('POST', {
      title: 'Invalid finance entry type',
      payload: { entryType: 'unclassified', amount: '500.00', currency: 'NGN' },
    }, cookie))
    assert.equal(response.status,400,'Finance entry types must use the controlled list')
    response = await request('/api/workspaces/finance/records/' + financeRecord.id + '/events', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    assert.ok((await response.json()).events.some(event => event.eventType === 'record_created'), 'Record history must include its creation event')
    response = await request('/api/workspaces/finance/records/' + financeRecord.id + '/events', { headers: { Cookie: readerCookie } })
    assert.equal(response.status, 403, 'Task read access must not grant HQ record history access')

    response = await request('/api/workspaces/finance/records/' + financeRecord.id, json('PATCH', {
      status: 'in_progress',
      reason: 'Review commenced.',
    }, cookie))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).record.status, 'in_progress')

    response = await request('/api/workspaces/finance/records/' + financeRecord.id, json('PATCH', {
      status: 'completed',
      reason: 'All review checks have been completed.',
    }, cookie))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).record.status, 'completed')

    response = await request('/api/workspaces/finance/records/' + financeRecord.id, json('PATCH', {
      status: 'open',
      reason: 'This reverse transition is not allowed.',
    }, cookie))
    assert.equal(response.status, 400, 'Invalid workspace status transitions must be rejected')

    response = await request('/api/hq/approvals', json('POST', {
      moduleKey: 'finance',
      actionDescription: 'Approve the proposed vendor payment after invoice verification.',
      riskLevel: 'high',
    }, cookie))
    assert.equal(response.status, 201, 'CEO may create an approval request')
    const approval = (await response.json()).approval

    response = await request('/api/workspaces/finance/records', json('POST', {
      title: 'Vendor contract review',
      summary: 'Confirm scope, terms and authorised signatory.',
    }, cookie))
    assert.equal(response.status, 201)
    const contractRecord = (await response.json()).record
    response = await request('/api/workspaces/finance/records/' + contractRecord.id, json('PATCH', {
      status: 'awaiting_approval',
      reason: 'Approval must be requested through the approval workflow.',
    }, cookie))
    assert.equal(response.status, 400, 'Awaiting approval must only be entered through a linked approval request')

    response = await request('/api/hq/approvals', json('POST', {
      moduleKey: 'finance',
      workItemId: contractRecord.id,
      actionDescription: 'Approve the vendor contract after legal review.',
      riskLevel: 'critical',
    }, cookie))
    assert.equal(response.status, 201)
    const linkedApproval = (await response.json()).approval
    assert.ok(linkedApproval.id)
    response = await request('/api/workspaces/finance/records/' + contractRecord.id, { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).record.status, 'awaiting_approval', 'Linked approval must lock the work item')
    response = await request('/api/workspaces/finance/records/' + contractRecord.id, json('PATCH', {
      status: 'in_progress',
      reason: 'Attempted manual override.',
    }, cookie))
    assert.equal(response.status, 400, 'A record awaiting approval cannot be moved manually')

    response = await request('/api/hq/approvals', json('POST', {
      moduleKey: 'finance',
      workItemId: contractRecord.id,
      actionDescription: 'Duplicate request must be blocked.',
      riskLevel: 'high',
    }, cookie))
    assert.equal(response.status, 400, 'Only one pending approval may exist per work item')

    response = await request('/api/hq/approvals/' + approval.id + '/decision', json('POST', {
      decision: 'approved',
      reason: 'Self-approval must be blocked.',
    }, cookie))
    assert.equal(response.status, 400, 'Approval requester cannot decide their own request')

    const hqApproverCookie = await loginStaff(hqApprover)
    response = await request('/api/hq/approvals/' + linkedApproval.id + '/decision', json('POST', {
      decision: 'approved',
      reason: 'Invoice, beneficiary and supporting documents were independently reviewed.',
    }, hqApproverCookie))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).approval.status, 'approved')
    response = await request('/api/workspaces/finance/records/' + contractRecord.id, { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).record.status, 'in_progress', 'Approved linked record returns to controlled work status')

    response = await request('/api/hq/approvals/' + linkedApproval.id + '/decision', json('POST', {
      decision: 'rejected',
      reason: 'A second decision must not overwrite the first.',
    }, hqApproverCookie))
    assert.equal(response.status, 400, 'An approval decision must be immutable')

    response = await request('/api/hq/notifications', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    const hqNotifications = (await response.json()).notifications
    assert.ok(hqNotifications.some(item => item.category === 'approval_decision'), 'Requester must receive the approval outcome notification')

    response = await request('/api/hq/audit', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    const auditEvents = (await response.json()).events
    assert.ok(auditEvents.some(item => item.eventType === 'approval_requested'), 'Approval request must be included in immutable governance audit')
    assert.ok(auditEvents.some(item => item.eventType === 'approval_approved'), 'Approval decision must be included in immutable governance audit')

    response = await request('/api/ai/employees', json('POST', {
      employeeCode: 'HQ-AI-' + randomUUID().slice(0, 8),
      displayName: 'Finance Intelligence Assistant',
      department: 'Finance & Accounting',
      roleTitle: 'Finance Analyst',
    }, cookie))
    assert.equal(response.status, 201)
    const aiEmployee = (await response.json()).employee
    assert.equal(aiEmployee.status, 'inactive', 'New AI identities must remain inactive by default')

    response = await request('/api/ai/agent-policies', json('POST', {
      employeeId: aiEmployee.id,
      autonomyLevel: 'supervised',
      allowedModules: ['finance', 'reports'],
      allowedTools: ['read_finance_records'],
      providerKeyName: 'DREYPELLA_AI_PROVIDER_KEY',
    }, cookie))
    assert.equal(response.status, 201)
    const aiPolicy = (await response.json()).policy
    assert.equal(aiPolicy.status, 'draft', 'AI policies must require separate review before activation')

    response = await request('/api/ai/agent-policies/' + aiPolicy.id + '/review', json('POST', {
      decision: 'active',
      reason: 'The policy scope and human approval boundaries were reviewed.',
    }, hqApproverCookie))
    assert.equal(response.status, 403, 'A generic approval officer must not approve AI operating policies')
    response = await request('/api/ai/agent-policies/' + aiPolicy.id + '/review', json('POST', {
      decision: 'active',
      reason: 'The permitted modules, tools and human approval boundaries were reviewed.',
    }, cookie))
    assert.equal(response.status, 200)
    const policyReview = (await response.json()).review
    assert.equal(policyReview.status, 'active')
    assert.equal(policyReview.employeeRemainsInactive, true)
    response = await request('/api/ai/employees', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).employees.find(employee => employee.id === aiEmployee.id).status, 'inactive', 'Policy approval must not activate an AI identity')

    response = await request('/api/ai/agent-policies', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    assert.ok((await response.json()).policies.some(policy => policy.employeeId === aiEmployee.id))

    response = await request('/api/assistant/messages', { headers: { Cookie: hqApproverCookie } })
    assert.equal(response.status, 403, 'The persistent executive assistant must be restricted to the CEO')
    response = await request('/api/assistant/messages', json('POST', {
      message: 'Prepare an urgent finance budget review for the next executive meeting.',
    }, cookie))
    assert.equal(response.status, 201)
    const assistantResult = await response.json()
    assert.equal(assistantResult.suggestion.suggestedDepartment, 'Finance & Accounting')
    assert.equal(assistantResult.suggestion.priority, 'urgent')
    assert.equal(assistantResult.messages.length, 2)
    assert.match(assistantResult.messages[1].body, /nothing has been assigned or executed/)
    response = await request('/api/assistant/messages', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    assert.equal((await response.json()).messages.length, 2, 'Assistant messages must persist across requests')

    response = await request('/api/assistant/status',{headers:{Cookie:cookie}})
    assert.equal(response.status,200,'CEO must be able to inspect assistant provider readiness')
    const providerStatus=(await response.json()).providerStatus
    assert.equal(providerStatus.provider,'OpenAI')
    assert.equal(providerStatus.configured,false,'No API key must leave the provider inactive')
    for(let index=0;index<9;index++){
      response=await request('/api/assistant/messages',json('POST',{message:'Prepare an executive planning note '+index},cookie))
      assert.equal(response.status,201,'Assistant must persist instructions and return a safe fallback without a provider key')
      const assistantResult=await response.json()
      assert.equal(assistantResult.providerStatus.configured,false)
      assert.ok(assistantResult.messages.some(message=>message.senderType==='assistant'&&message.body.includes('I have recorded your instruction')))
    }
    response=await request('/api/assistant/messages',json('POST',{message:'This request should be rate limited.'},cookie))
    assert.equal(response.status,429,'Assistant requests must enforce per-user usage limits')
    response=await request('/api/assistant/messages',{headers:{Cookie:cookie}})
    assert.equal(response.status,200)
    assert.equal((await response.json()).messages.length,20,'Assistant messages must persist both human and fallback replies')

    db = new DatabaseSync(path.join(dataDir, 'dreypella-hq.sqlite'))
    assert.throws(() => db.prepare("UPDATE hq_assistant_messages SET body='tampered'").run(), /immutable/)
    assert.throws(() => db.prepare("DELETE FROM hq_assistant_messages").run(), /immutable/)
    assert.throws(() => db.prepare("UPDATE user_permission_events SET reason='tampered'").run(), /immutable/)
    assert.throws(() => db.prepare("DELETE FROM user_permission_events").run(), /immutable/)
    assert.throws(() => db.prepare("UPDATE department_membership_events SET reason='tampered'").run(), /immutable/)
    assert.throws(() => db.prepare("DELETE FROM department_membership_events").run(), /immutable/)
    db.close()
    db = null

    response = await request('/api/hq/audit', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    assert.ok((await response.json()).events.some(event => event.source === 'assistant' && event.eventType === 'instruction_recorded'), 'Assistant instructions must appear in the audit trail')
    assert.ok((await request('/api/hq/audit',{headers:{Cookie:cookie}}).then(result=>result.json())).events.some(event=>event.source==='user_admin'&&event.eventType==='permission_granted'),'Staff permission grants must appear in the central audit trail')
    assert.ok((await request('/api/hq/audit',{headers:{Cookie:cookie}}).then(result=>result.json())).events.some(event=>event.source==='department_membership'&&event.eventType==='membership_created'),'Department membership changes must appear in the central audit trail')
    assert.ok((await request('/api/hq/audit',{headers:{Cookie:cookie}}).then(result=>result.json())).events.some(event=>event.source==='task'&&event.eventType==='human_intervention_resolved'),'Human intervention resolutions must appear in the central audit trail')

    response = await request('/api/auth/change-password', json('POST', {
      currentPassword: 'incorrect-current-password',
      newPassword: 'NewSecureTestPassword-2026',
    }, cookie))
    assert.equal(response.status, 400, 'Password change must verify the current password')
    response = await request('/api/auth/change-password', json('POST', {
      currentPassword: password,
      newPassword: 'NewSecureTestPassword-2026',
    }, cookie))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).success, true)
    response = await request('/api/auth/session', { headers: { Cookie: cookie } })
    assert.equal(response.status, 200, 'The current session must remain active after a password change')
    response = await request('/api/auth/login', json('POST', { email, password }))
    assert.equal(response.status, 401, 'The old password must stop authenticating after a password change')
    response = await request('/api/auth/login', json('POST', { email, password: 'NewSecureTestPassword-2026' }))
    assert.equal(response.status, 200, 'The new password must authenticate successfully')

    response = await request('/api/auth/logout', json('POST', {}, cookie))
    assert.equal(response.status, 200)

    response = await request('/api/auth/session', { headers: { Cookie: cookie } })
    assert.equal(response.status, 401, 'Revoked session must no longer authenticate')

    const backupDirectory=path.join(dataDir,'backups')
    const backupChild=spawn(process.execPath,['scripts/backup-database.js'],{env:{...process.env,DREYPELLA_DATA_DIR:dataDir,DREYPELLA_BACKUP_DIR:backupDirectory},stdio:['ignore','pipe','pipe']})
    let backupStdout='',backupStderr=''
    backupChild.stdout.setEncoding('utf8');backupChild.stderr.setEncoding('utf8')
    backupChild.stdout.on('data',chunk=>{backupStdout+=chunk});backupChild.stderr.on('data',chunk=>{backupStderr+=chunk})
    const backupExit=await new Promise(resolve=>backupChild.once('close',(code,signal)=>resolve({code,signal})))
    assert.equal(backupExit.code,0,'Database backup command must succeed: '+backupStderr)
    const backupFiles=await readdir(backupDirectory)
    assert.equal(backupFiles.length,1,'Backup command must create one snapshot')
    const backupPath=path.join(backupDirectory,backupFiles[0])
    const backupInfo=await stat(backupPath)
    assert.equal(backupInfo.mode&0o777,0o600,'Database backup must have private file permissions')
    const backupDb=new DatabaseSync(backupPath)
    assert.equal(backupDb.prepare('PRAGMA integrity_check').get().integrity_check,'ok','Database backup must pass SQLite integrity check')
    assert.ok(backupDb.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get().count>=17,'Backup must include all applied database migrations')
    backupDb.close()

    console.log('PASS: secure SQLite snapshot backup and integrity verification.')
    console.log('PASS: staff department isolation, assigned-task access, restricted updates and global task creation.')
    console.log('PASS: isolated API authentication, origin protection, task CRUD reads, transitions, validation and logout.')
    console.log('PASS: HQ workspace CRUD, immutable approvals, personal notifications, governance audit and inactive-by-default AI policies.')
  } finally {
    if (db) db.close()
    if (child && child.exitCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve))
      child.kill('SIGTERM')
      await Promise.race([
        exited,
        new Promise(resolve => setTimeout(resolve, 3000)),
      ])
      if (child.exitCode === null) child.kill('SIGKILL')
    }
    await rm(dataDir, { recursive: true, force: true })
  }
})
