import { randomUUID } from 'node:crypto'
import { getDatabase } from '../database/connection.js'
import { hashPassword } from '../auth/crypto.js'

const ASSIGNABLE_PERMISSIONS = new Set([
  'dashboard.read','tasks.read','tasks.create','tasks.update_assigned','tasks.update_department',
  'approvals.read','approvals.request','approvals.decide',
  'interventions.read','interventions.create','interventions.resolve',
  'departments.read','workforce.read','workspace.read','workspace.create','workspace.manage',
  'hq.approvals.read','hq.approvals.request','hq.approvals.decide',
  'hq.notifications.read','hq.notifications.manage','hq.audit.read','ai.policies.read',
])
function required(value,label,max=500) {
  if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw new TypeError(label+' is required and must not exceed '+max+' characters.')
  return value.trim()
}
function actor(identity) { return required(identity?.user?.id,'Authenticated actor ID',120) }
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
  if(temporaryPassword.length<12)throw new TypeError('Temporary password must contain at least 12 characters.')
  const permissions=input.permissions??[]
  if(!Array.isArray(permissions)||permissions.length>ASSIGNABLE_PERMISSIONS.size||permissions.some(item=>!ASSIGNABLE_PERMISSIONS.has(item)))throw new TypeError('One or more selected permissions cannot be assigned to staff.')
  const db=getDatabase(),id=randomUUID(),now=new Date().toISOString(),credentials=hashPassword(temporaryPassword)
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,?,?,?,'active',1,?,?)`).run(id,email,displayName,credentials.hash,credentials.salt,credentials.algorithm,now,now)
    db.prepare("INSERT INTO user_roles(user_id,role_id,granted_by,granted_at) VALUES(?,'staff',?,?)").run(id,actorId,now)
    for(const permissionId of [...new Set(permissions)]) {
      db.prepare('INSERT INTO user_permissions(user_id,permission_id,granted_by,granted_at) VALUES(?,?,?,?)').run(id,permissionId,actorId,now)
      auditPermission(db,id,permissionId,actorId,'permission_granted','Initial staff access configured by the Group CEO.',now)
    }
    db.prepare('INSERT INTO security_events(id,actor_type,actor_id,event_type,outcome,details_json,occurred_at) VALUES(?,?,?,?,?,?,?)')
      .run(randomUUID(),'human',actorId,'staff_account_created','success',JSON.stringify({userId:id,email,displayName,permissionCount:permissions.length}),now)
    db.exec('COMMIT')
  } catch(error) { db.exec('ROLLBACK');throw error }
  return {id,email,displayName,status:'active',mustChangePassword:true,roles:['Staff'],directPermissions:[...new Set(permissions)]}
}
export function updateStaffPermissions(userId,input,identity) {
  const id=required(userId,'Staff account ID',120),actorId=actor(identity)
  const permissions=input.permissions,reason=required(input.reason,'Permission change reason',1000)
  if(!Array.isArray(permissions)||permissions.length>ASSIGNABLE_PERMISSIONS.size||permissions.some(item=>!ASSIGNABLE_PERMISSIONS.has(item)))throw new TypeError('One or more selected permissions cannot be assigned to staff.')
  const db=getDatabase(),now=new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  try {
    assertStaff(db,id)
    const current=new Set(db.prepare('SELECT permission_id FROM user_permissions WHERE user_id=?').all(id).map(row=>row.permission_id))
    const next=new Set(permissions)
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
  return {userId:id,directPermissions:[...new Set(permissions)]}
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
    if(status==='disabled')db.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(now,id)
    db.prepare('INSERT INTO security_events(id,actor_type,actor_id,event_type,outcome,details_json,occurred_at) VALUES(?,?,?,?,?,?,?)')
      .run(randomUUID(),'human',actorId,'staff_account_status_changed','success',JSON.stringify({userId:id,previousStatus:user.status,status,reason:note}),now)
    db.exec('COMMIT')
  } catch(error) { db.exec('ROLLBACK');throw error }
  return {userId:id,status}
}
