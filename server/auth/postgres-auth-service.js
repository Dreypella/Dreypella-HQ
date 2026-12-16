import { randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { getPostgresDatabase } from '../database/postgres-connection.js'
import { hashPassword, hashToken, verifyPassword } from './crypto.js'
import { insertPostgresSessionInTransaction } from './postgres-session-service.js'

const MAX_FAILED_LOGINS = 5
const LOCK_DURATION_MS = 15 * 60 * 1000
const DUMMY_SALT = Buffer.from('6472657970656c6c612d617574682d31', 'hex')
const DUMMY_HASH = Buffer.alloc(64)

function performDummyVerification(password) {
  const actual = scryptSync(password, DUMMY_SALT, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
  return timingSafeEqual(actual, DUMMY_HASH)
}

async function recordSecurityEvent(db, actorType, actorId, eventType, outcome, details = {}, occurredAt = new Date().toISOString()) {
  await db.execute(
    `INSERT INTO security_events(id,actor_type,actor_id,event_type,outcome,details_json,occurred_at)
     VALUES($1,$2,$3,$4,$5,$6::jsonb,$7)`,
    [randomUUID(), actorType, actorId, eventType, outcome, JSON.stringify(details), occurredAt],
  )
}

function validateLogin(emailInput, password) {
  if (typeof emailInput !== 'string' || typeof password !== 'string' ||
      emailInput.length > 254 || password.length > 256 || password.length === 0) {
    throw new TypeError('A valid email and password are required.')
  }
  const email = emailInput.trim().toLowerCase()
  const at = email.indexOf('@')
  const dot = email.lastIndexOf('.')
  const hasControlWhitespace = Array.from(email).some(character => character.charCodeAt(0) <= 32)
  if (at <= 0 || dot <= at + 1 || dot === email.length - 1 || hasControlWhitespace) {
    throw new TypeError('A valid email and password are required.')
  }
  return email
}

export async function loginWithPostgres(emailInput, password) {
  const email = validateLogin(emailInput, password)
  const db = getPostgresDatabase()
  const now = new Date()
  const nowIso = now.toISOString()
  const user = await db.one('SELECT * FROM users WHERE lower(email)=lower($1)', [email])

  if (!user) {
    performDummyVerification(password)
    await recordSecurityEvent(db, 'anonymous', null, 'login_failed', 'failure', { reason: 'invalid_credentials' }, nowIso)
    return { success: false, error: 'Invalid email or password.' }
  }

  if (user.status === 'disabled' || (user.status === 'locked' && (!user.locked_until || new Date(user.locked_until).getTime() > now.getTime()))) {
    performDummyVerification(password)
    await recordSecurityEvent(db, 'anonymous', null, 'login_blocked', 'blocked', { reason: 'account_unavailable' }, nowIso)
    return { success: false, error: 'Invalid email or password.' }
  }

  if (!verifyPassword(password, user)) {
    await db.transaction(async tx => {
      const updated = await tx.one(
        `UPDATE users
         SET failed_login_count=failed_login_count+1,
             status=CASE WHEN failed_login_count+1 >= $1 THEN 'locked' ELSE 'active' END,
             locked_until=CASE WHEN failed_login_count+1 >= $1 THEN $2::timestamptz ELSE NULL END,
             updated_at=$3
         WHERE id=$4
         RETURNING failed_login_count`,
        [MAX_FAILED_LOGINS, new Date(now.getTime() + LOCK_DURATION_MS).toISOString(), nowIso, user.id],
      )
      const failedCount = Number(updated?.failed_login_count ?? MAX_FAILED_LOGINS)
      const shouldLock = failedCount >= MAX_FAILED_LOGINS
      await recordSecurityEvent(tx, 'anonymous', null, 'login_failed', shouldLock ? 'blocked' : 'failure',
        { reason: 'invalid_credentials', accountId: user.id, failedAttempts: failedCount }, nowIso)
    })
    return { success: false, error: 'Invalid email or password.' }
  }

  return db.transaction(async tx => {
    const current = await tx.one('SELECT * FROM users WHERE id=$1 FOR UPDATE', [user.id])
    if (!current || current.status === 'disabled' || (current.status === 'locked' && current.locked_until && new Date(current.locked_until).getTime() > now.getTime())) {
      await recordSecurityEvent(tx, 'anonymous', null, 'login_blocked', 'blocked', { reason: 'account_unavailable' }, nowIso)
      return { success: false, error: 'Invalid email or password.' }
    }
    if (!verifyPassword(password, current)) {
      await recordSecurityEvent(tx, 'anonymous', null, 'login_failed', 'failure', { reason: 'credentials_changed_during_login' }, nowIso)
      return { success: false, error: 'Invalid email or password.' }
    }
    await tx.execute(
      `UPDATE users SET failed_login_count=0,status='active',locked_until=NULL,last_login_at=$1,updated_at=$1 WHERE id=$2`,
      [nowIso, user.id],
    )
    const session = await insertPostgresSessionInTransaction(tx, user.id)
    await recordSecurityEvent(tx, 'human', user.id, 'login_succeeded', 'success', {}, nowIso)
    return { success: true, token: session.token, expiresAt: session.expiresAt }
  })
}

export async function changePasswordWithPostgres(input, identity) {
  const currentPassword = input?.currentPassword
  const newPassword = input?.newPassword
  if (typeof currentPassword !== 'string' || currentPassword.length === 0 || currentPassword.length > 256) throw new TypeError('Enter your current password.')
  if (typeof newPassword !== 'string' || newPassword.length < 12 || newPassword.length > 256) throw new TypeError('Your new password must contain between 12 and 256 characters.')
  if (currentPassword === newPassword) throw new TypeError('Your new password must be different from your current password.')
  const userId = identity?.user?.id
  if (typeof userId !== 'string' || !userId) throw new TypeError('Authenticated user identity is required.')
  const credentials = hashPassword(newPassword)
  const db = getPostgresDatabase()
  const now = new Date().toISOString()
  await db.transaction(async tx => {
    const user = await tx.one('SELECT * FROM users WHERE id=$1 FOR UPDATE', [userId])
    if (!user || !verifyPassword(currentPassword, user)) throw new TypeError('Your current password is incorrect.')
    await tx.execute(
      `UPDATE users SET password_hash=$1,password_salt=$2,password_algorithm='scrypt',
       must_change_password=FALSE,failed_login_count=0,locked_until=NULL,updated_at=$3 WHERE id=$4`,
      [credentials.hash, credentials.salt, now, userId],
    )
    await tx.execute(
      'UPDATE sessions SET revoked_at=$1 WHERE user_id=$2 AND revoked_at IS NULL AND id<>$3',
      [now, userId, identity.sessionId],
    )
    await recordSecurityEvent(tx, 'human', userId, 'password_changed', 'success', {}, now)
  })
  return { success: true, mustChangePassword: false }
}

export async function logoutWithPostgres(token) {
  const db = getPostgresDatabase()
  const now = new Date().toISOString()
  return db.transaction(async tx => {
    const revoked = await revokePostgresSessionInTransaction(tx, token, now)
    if (revoked) await recordSecurityEvent(tx, 'anonymous', null, 'logout_succeeded', 'success', {}, now)
    return revoked
  })
}

async function revokePostgresSessionInTransaction(db, token, now) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 256) return false
  return (await db.execute('UPDATE sessions SET revoked_at=$1 WHERE token_hash=$2 AND revoked_at IS NULL', [now, hashToken(token)])) > 0
}
