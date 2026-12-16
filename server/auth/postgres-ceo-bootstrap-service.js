import { randomUUID } from 'node:crypto'
import { getPostgresDatabase } from '../database/postgres-connection.js'
import { hashPassword } from './crypto.js'

export async function bootstrapCeoWithPostgres({email,displayName,password}) {
  if(typeof email!=='string')throw new TypeError('A valid email address is required.')
  const normalizedEmail=email.trim().toLowerCase()
  const at=normalizedEmail.indexOf('@'),dot=normalizedEmail.lastIndexOf('.')
  if(at<=0||dot<=at+1||dot===normalizedEmail.length-1||Array.from(normalizedEmail).some(c=>c.charCodeAt(0)<=32)||normalizedEmail.length>254) {
    throw new TypeError('A valid email address is required.')
  }
  if(typeof displayName!=='string'||!displayName.trim()||displayName.trim().length>100)throw new TypeError('Display name must contain 1–100 characters.')
  if(typeof password!=='string'||password.length<12||password.length>256)throw new TypeError('Password must contain 12–256 characters.')
  const credentials=hashPassword(password),userId=randomUUID(),now=new Date().toISOString(),db=getPostgresDatabase()

  return db.transaction(async tx=>{
    await tx.execute("SELECT pg_advisory_xact_lock(hashtext('dreypella-hq-ceo-bootstrap'))")
    const completed=await tx.one("SELECT 1 FROM security_events WHERE event_type='ceo_bootstrap_completed' LIMIT 1")
    const existing=await tx.one("SELECT 1 FROM user_roles WHERE role_id='ceo' LIMIT 1")
    if(completed||existing)throw new Error('CEO bootstrap is already closed.')
    const role=await tx.one("SELECT id FROM roles WHERE id='ceo'")
    if(!role)throw new Error('CEO system role is missing.')
    await tx.execute(
      `INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
       VALUES($1,$2,$3,$4,$5,'scrypt','active',FALSE,$6,$6)`,
      [userId,normalizedEmail,displayName.trim(),credentials.hash,credentials.salt,now],
    )
    await tx.execute("INSERT INTO user_roles(user_id,role_id,granted_at) VALUES($1,'ceo',$2)",[userId,now])
    await tx.execute(
      `INSERT INTO security_events(id,actor_type,actor_id,event_type,outcome,details_json,occurred_at)
       VALUES($1,'system',$2,'ceo_bootstrap_completed','success',jsonb_build_object('email',$3::text,'method','postgres_terminal_bootstrap'),$4)`,
      [randomUUID(),userId,normalizedEmail,now],
    )
    return {id:userId,email:normalizedEmail,displayName:displayName.trim(),roles:['CEO']}
  })
}
