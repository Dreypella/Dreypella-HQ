import { randomUUID } from 'node:crypto'
import { getDatabase } from '../database/connection.js'
import { hashPassword } from '../auth/crypto.js'

const WORKSPACE_MODULES=['executive-office','finance','sales-crm','marketing','hr','projects','research','reports','company-memory','investment','legal-compliance','business-divisions','operations','customer-relations']
const ASSIGNABLE_PERMISSIONS = new Set([
  'dashboard.read','tasks.read','tasks.create','tasks.update_assigned','tasks.update_department','tasks.assign',
  'approvals.read','approvals.request','approvals.decide',
  'interventions.read','interventions.create','interventions.resolve',
  'departments.read','workforce.read',
  'hq.approvals.read','hq.approvals.request','hq.approvals.decide',
  'hq.notifications.read','hq.notifications.manage','hq.audit.read','ai.policies.read',
  ...WORKSPACE_MODULES.flatMap(moduleKey=>['read','create','manage'].map(action=>'workspace.'+moduleKey+'.'+action)),
])
function required(value,label,max=500) {
  if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw new TypeError(label+' is required and must not exceed '+max+' characters.')
  return value.trim()
}
function actor(identity) { return required(identity?.user?.id,'Authenticated actor ID',120) }
function normalisePermissions(permissions) {
  const result=new Set(permissions)
  for(const permission of [...result]){
    if(permission.startsWith('workspace.')&&permission.endsWith('.create'))result.add(permission.replace(/\.create$/,'.read'))
    if(['tasks.create','tasks.update_assigned','tasks.update_department','tasks.assign','workforce.read','interventions.read','interventions.create','interventions.resolve'].includes(permission))result.add('tasks.read')
    if(['interventions.create','interventions.resolve'].includes(permission))result.add('interventions.read')
    if(['tasks.create','tasks.update_department','workforce.read'].includes(permission))result.add('departments.read')
    if(permission==='hq.notifications.manage')result.add('hq.notifications.read')
    if(permission==='hq.approvals.decide')result.add('hq.approvals.read')
    if(permission==='ai.policies.manage')result.add('ai.policies.read')
  }
  return [...result]
}
function assertStaff(db,userId) {
  const user=db.prepare(`SELECT u.id,u.email,u.display_name AS displayName,u.status,u.must_change_password AS mustChangePassword,
    EXISTS(SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id AND ur.role_id IN ('ceo','founder_authority')) AS protected,
    EXISTS(SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id AND ur.role_id='staff') AS isStaff
    FROM users u WHERE u.id=?`).get(userId)
  if(!user)throw new Error('Staff account not found.')
  if(user.protected||!user.isStaff)throw new TypeError('Only ordinary Staff accounts can be changed here.')
  return user
}
function auditPermission(db,userId,permissionId,actorId,eventType,reason,now) {
  db.prepare('INSERT INTO user_permission_events(id,user_id,permission_id,actor_id,event_type,reason,occurred_at) VALUES(?,?,?,?,?,?,?)')
    .run(randomUUID(),userId,permissionId,actorId,eventType,reason,now)
}
export function listManagedUsers() {
  const db=getDatabase()
  const users=db.prepare(`SELECT u.id,u.email,u.display_name AS displayName,u.status,u.must_change_password AS mustChangePassword,
    GROUP_CONCAT(DISTINCT r.name) AS roles
    FROM users u LEFT JOIN user_roles ur ON ur.user_id=u.id LEFT JOIN roles r ON r.id=ur.role_id
    GROUP BY u.id ORDER BY CASE WHEN EXISTS(SELECT 1 FROM user_roles x WHERE x.user_id=u.id AND x.role_id='ceo') THEN 0
      WHEN EXISTS(SELECT 1 FROM user_roles x WHERE x.user_id=u.id AND x.role_id='founder_authority') THEN 1 ELSE 2 END,u.display_name COLLATE NOCASE`).all()
  return users.map(user=>({
    ...user,mustChangePassword:Boolean(user.mustChangePassword),roles:user.roles?user.roles.split(','):[],
    protected:Boolean(db.prepare("SELECT 1 FROM user_roles WHERE user_id=? AND role_id IN ('ceo','founder_authority')").get(user.id)),
    directPermissions:db.prepare('SELECT permission_id AS id FROM user_permissions WHERE user_id=? ORDER BY permission_id').all(user.id).map(row=>row.id),
  }))
}
export function listAssignablePermissions() {
  const db=getDatabase()
  return db.prepare('SELECT id,description FROM permissions ORDER BY id').all().filter(item=>ASSIGNABLE_PERMISSIONS.has(item.id))
}
export function createStaffAccount(input,identity) {
  const actorId=actor(identity),displayName=required(input.displayName,'Display name',120)
  const email=required(input.email,'Email address',254).toLowerCase()
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new TypeError('Enter a valid email address.')
  const temporaryPassword=required(input.temporaryPassword,'Temporary password',256)
  const reason=required(input.reason,'Account creation reason',1000)
  if(temporaryPassword.length<12)throw new TypeError('Temporary password must contain at least 12 characters.')
  const permissions=input.permissions??[]
  if(!Array.isArray(permissions)||permissions.length>ASSIGNABLE_PERMISSIONS.size||permissions.some(item=>!ASSIGNABLE_PERMISSIONS.has(item)))throw new TypeError('One or more selected permissions cannot be assigned to staff.')
  const grantedPermissions=normalisePermissions(permissions)
  const db=getDatabase(),id=randomUUID(),now=new Date().toISOString(),credentials=hashPassword(temporaryPassword)
  db.exec('BEGIN IMMEDIATE')
  try {
    if(db.prepare('SELECT 1 FROM users WHERE lower(email)=lower(?)').get(email))throw new TypeError('An account with this email address already exists.')
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,?,?,?,'active',1,?,?)`).run(id,email,displayName,credentials.hash,credentials.salt,credentials.algorithm,now,now)
    db.prepare("INSERT INTO user_roles(user_id,role_id,granted_by,granted_at) VALUES(?,'staff',?,?)").run(id,actorId,now)
    for(const permissionId of grantedPermissions) {
      db.prepare('INSERT INTO user_permissions(user_id,permission_id,granted_by,granted_at) VALUES(?,?,?,?)').run(id,permissionId,actorId,now)
      auditPermission(db,id,permissionId,actorId,'permission_granted',reason,now)
    }
    db.prepare('INSERT INTO security_events(id,actor_type,actor_id,event_type,outcome,details_json,occurred_at) VALUES(?,?,?,?,?,?,?)')
      .run(randomUUID(),'human',actorId,'staff_account_created','success',JSON.stringify({userId:id,email,displayName,reason,permissionCount:grantedPermissions.length}),now)
    db.exec('COMMIT')
  } catch(error) { db.exec('ROLLBACK');throw error }
  return {id,email,displayName,status:'active',mustChangePassword:true,roles:['Staff'],directPermissions:grantedPermissions}
}
export function updateStaffPermissions(userId,input,identity) {
  const id=required(userId,'Staff account ID',120),actorId=actor(identity)
  const permissions=input.permissions,reason=required(input.reason,'Permission change reason',1000)
  if(!Array.isArray(permissions)||permissions.length>ASSIGNABLE_PERMISSIONS.size||permissions.some(item=>!ASSIGNABLE_PERMISSIONS.has(item)))throw new TypeError('One or more selected permissions cannot be assigned to staff.')
  const grantedPermissions=normalisePermissions(permissions)
  const db=getDatabase(),now=new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  try {
    assertStaff(db,id)
    const current=new Set(db.prepare('SELECT permission_id FROM user_permissions WHERE user_id=?').all(id).map(row=>row.permission_id))
    const next=new Set(grantedPermissions)
    let changed=false
    for(const permissionId of current)if(!next.has(permissionId)){
      db.prepare('DELETE FROM user_permissions WHERE user_id=? AND permission_id=?').run(id,permissionId)
      auditPermission(db,id,permissionId,actorId,'permission_revoked',reason,now)
      changed=true
    }
    for(const permissionId of next)if(!current.has(permissionId)){
      db.prepare('INSERT INTO user_permissions(user_id,permission_id,granted_by,granted_at) VALUES(?,?,?,?)').run(id,permissionId,actorId,now)
      auditPermission(db,id,permissionId,actorId,'permission_granted',reason,now)
      changed=true
    }
    if(changed)db.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(now,id)
    db.prepare('INSERT INTO security_events(id,actor_type,actor_id,event_type,outcome,details_json,occurred_at) VALUES(?,?,?,?,?,?,?)')
      .run(randomUUID(),'human',actorId,'staff_permissions_updated','success',JSON.stringify({userId:id,reason,permissions:[...next]}),now)
    db.exec('COMMIT')
  } catch(error) { db.exec('ROLLBACK');throw error }
  return {userId:id,directPermissions:grantedPermissions}
}
export function listStaffDepartmentMemberships(userId) {
  const id=required(userId,'Staff account ID',120),db=getDatabase()
  assertStaff(db,id)
  const departments=db.prepare('SELECT id,code,name,status FROM departments ORDER BY name COLLATE NOCASE').all()
  const memberships=db.prepare(`SELECT id,department_id AS departmentId,membership_role AS membershipRole,status,created_at AS createdAt,updated_at AS updatedAt
    FROM user_department_memberships WHERE user_id=? ORDER BY department_id`).all(id)
  return {departments,memberships}
}
export function updateStaffDepartmentMemberships(userId,input,identity) {
  const id=required(userId,'Staff account ID',120),actorId=actor(identity)
  const reason=required(input.reason,'Department membership reason',1000),memberships=input.memberships
  if(!Array.isArray(memberships)||memberships.length>100)throw new TypeError('Provide a valid list of department memberships.')
  const seen=new Set()
  for(const item of memberships){
    const departmentId=required(item?.departmentId,'Department ID',120)
    if(seen.has(departmentId))throw new TypeError('A department can appear only once in the membership list.')
    seen.add(departmentId)
    if(!['member','manager','head'].includes(item.membershipRole))throw new TypeError('Department role must be member, manager or head.')
  }
  const db=getDatabase(),now=new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  try {
    assertStaff(db,id)
    const existing=db.prepare('SELECT * FROM user_department_memberships WHERE user_id=?').all(id)
    const existingByDepartment=new Map(existing.map(item=>[item.department_id,item]))
    const validDepartments=new Set(db.prepare('SELECT id FROM departments WHERE status IN (\'active\',\'planned\')').all().map(item=>item.id))
    for(const item of memberships)if(!validDepartments.has(item.departmentId))throw new TypeError('Select an active registered department.')
    let changed=false
    for(const current of existing){
      const next=memberships.find(item=>item.departmentId===current.department_id)
      const nextRole=next?.membershipRole??current.membership_role
      const nextStatus=next?'active':'suspended'
      if(current.membership_role===nextRole&&current.status===nextStatus)continue
      const nextState={departmentId:current.department_id,membershipRole:nextRole,status:nextStatus}
      db.prepare('UPDATE user_department_memberships SET membership_role=?,status=?,updated_at=? WHERE id=?').run(nextRole,nextStatus,now,current.id)
      db.prepare('INSERT INTO department_membership_events(id,membership_id,actor_type,actor_id,action,previous_state_json,new_state_json,reason,occurred_at) VALUES(?,? ,\'human\',?,?,?,?,?,?)')
        .run(randomUUID(),current.id,actorId,nextStatus==='active'?'membership_updated':'membership_suspended',JSON.stringify({departmentId:current.department_id,membershipRole:current.membership_role,status:current.status}),JSON.stringify(nextState),reason,now)
      changed=true
    }
    for(const item of memberships)if(!existingByDepartment.has(item.departmentId)){
      const membershipId=randomUUID()
      db.prepare('INSERT INTO user_department_memberships(id,user_id,department_id,membership_role,status,granted_by,created_at,updated_at) VALUES(?,?,?,? ,\'active\',?,?,?)')
        .run(membershipId,id,item.departmentId,item.membershipRole,actorId,now,now)
      db.prepare('INSERT INTO department_membership_events(id,membership_id,actor_type,actor_id,action,previous_state_json,new_state_json,reason,occurred_at) VALUES(?,? ,\'human\',?,?,?, ?,?,?)')
        .run(randomUUID(),membershipId,actorId,'membership_created',null,JSON.stringify({departmentId:item.departmentId,membershipRole:item.membershipRole,status:'active'}),reason,now)
      changed=true
    }
    const outOfScopeAssignments=db.prepare(`SELECT a.id AS assignmentId,a.task_id AS taskId,t.status,t.title,t.created_by AS createdBy
      FROM task_assignments a JOIN tasks t ON t.id=a.task_id
      LEFT JOIN user_department_memberships m ON m.user_id=a.assignee_id AND m.department_id=t.department_id AND m.status='active'
      WHERE a.assignee_type='human' AND a.assignee_id=? AND a.revoked_at IS NULL AND m.id IS NULL`).all(id)
    for(const assignment of outOfScopeAssignments){
      db.prepare('UPDATE task_assignments SET revoked_at=? WHERE id=? AND revoked_at IS NULL').run(now,assignment.assignmentId)
      const nextStatus=['assigned','running'].includes(assignment.status)?'queued':assignment.status
      if(nextStatus!==assignment.status)db.prepare('UPDATE tasks SET status=?,updated_at=? WHERE id=?').run(nextStatus,now,assignment.taskId)
      db.prepare('INSERT INTO task_events(id,task_id,actor_type,actor_id,action,previous_status,new_status,details_json,occurred_at) VALUES(?,? ,\'human\',?,?,?,?,?,?)')
        .run(randomUUID(),assignment.taskId,actorId,'task_unassigned_department_scope_changed',assignment.status,nextStatus,JSON.stringify({staffUserId:id,reason}),now)
      if(assignment.createdBy!==actorId)db.prepare('INSERT INTO hq_notifications(id,user_id,category,title,message,target_type,target_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(randomUUID(),assignment.createdBy,'task_assignment','Task returned to queue',assignment.title+' was returned to the queue because the assigned staff member no longer has department access.','task',assignment.taskId,now)
      changed=true
    }
    if(changed){
      db.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(now,id)
      db.prepare('INSERT INTO security_events(id,actor_type,actor_id,event_type,outcome,details_json,occurred_at) VALUES(?,?,?,?,?,?,?)')
        .run(randomUUID(),'human',actorId,'staff_department_memberships_updated','success',JSON.stringify({userId:id,reason,memberships}),now)
    }
    db.exec('COMMIT')
  } catch(error) {db.exec('ROLLBACK');throw error}
  return {userId:id,...listStaffDepartmentMemberships(id)}
}
export function resetStaffPassword(userId,input,identity) {
  const id=required(userId,'Staff account ID',120),actorId=actor(identity)
  const temporaryPassword=required(input.temporaryPassword,'Temporary password',256)
  const reason=required(input.reason,'Password reset reason',1000)
  if(temporaryPassword.length<12)throw new TypeError('Temporary password must contain at least 12 characters.')
  const credentials=hashPassword(temporaryPassword),db=getDatabase(),now=new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  try {
    assertStaff(db,id)
    db.prepare(`UPDATE users SET password_hash=?,password_salt=?,password_algorithm='scrypt',
      must_change_password=1,failed_login_count=0,locked_until=NULL,updated_at=? WHERE id=?`)
      .run(credentials.hash,credentials.salt,now,id)
    db.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(now,id)
    db.prepare('INSERT INTO security_events(id,actor_type,actor_id,event_type,outcome,details_json,occurred_at) VALUES(?,?,?,?,?,?,?)')
      .run(randomUUID(),'human',actorId,'staff_password_reset','success',JSON.stringify({userId:id,reason}),now)
    db.exec('COMMIT')
  } catch(error) {db.exec('ROLLBACK');throw error}
  return {userId:id,mustChangePassword:true}
}
export function setStaffAccountStatus(userId,status,reason,identity) {
  const id=required(userId,'Staff account ID',120),actorId=actor(identity),note=required(reason,'Account status reason',1000)
  if(!['active','disabled'].includes(status))throw new TypeError('Staff account status must be active or disabled.')
  if(id===actorId&&status==='disabled')throw new TypeError('You cannot disable your own account.')
  const db=getDatabase(),now=new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  try {
    const user=assertStaff(db,id)
    if(user.status===status)throw new TypeError('The staff account already has this status.')
    db.prepare('UPDATE users SET status=?,failed_login_count=0,locked_until=NULL,updated_at=? WHERE id=?').run(status,now,id)
    const unassignedTaskIds=[]
    if(status==='disabled'){
      db.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(now,id)
      const assignments=db.prepare(`SELECT a.id AS assignmentId,a.task_id AS taskId,t.status,t.title,t.created_by AS createdBy
        FROM task_assignments a JOIN tasks t ON t.id=a.task_id
        WHERE a.assignee_type='human' AND a.assignee_id=? AND a.revoked_at IS NULL`).all(id)
      for(const assignment of assignments){
        db.prepare('UPDATE task_assignments SET revoked_at=? WHERE id=? AND revoked_at IS NULL').run(now,assignment.assignmentId)
        const nextStatus=['assigned','running'].includes(assignment.status)?'queued':assignment.status
        if(nextStatus!==assignment.status)db.prepare('UPDATE tasks SET status=?,updated_at=? WHERE id=?').run(nextStatus,now,assignment.taskId)
        db.prepare('INSERT INTO task_events(id,task_id,actor_type,actor_id,action,previous_status,new_status,details_json,occurred_at) VALUES(?,? ,\'human\',?,?,?,?,?,?)')
          .run(randomUUID(),assignment.taskId,actorId,'task_unassigned_staff_disabled',assignment.status,nextStatus,JSON.stringify({staffUserId:id,reason:note}),now)
        if(assignment.createdBy!==actorId)db.prepare('INSERT INTO hq_notifications(id,user_id,category,title,message,target_type,target_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
          .run(randomUUID(),assignment.createdBy,'task_assignment','Task returned to queue',assignment.title+' was returned to the queue because the assigned staff account was disabled.','task',assignment.taskId,now)
        unassignedTaskIds.push(assignment.taskId)
      }
    }
    db.prepare('INSERT INTO security_events(id,actor_type,actor_id,event_type,outcome,details_json,occurred_at) VALUES(?,?,?,?,?,?,?)')
      .run(randomUUID(),'human',actorId,'staff_account_status_changed','success',JSON.stringify({userId:id,previousStatus:user.status,status,reason:note,unassignedTaskIds}),now)
    db.exec('COMMIT')
  } catch(error) { db.exec('ROLLBACK');throw error }
  return {userId:id,status}
}
