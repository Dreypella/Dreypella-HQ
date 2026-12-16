import { randomUUID } from 'node:crypto'
import { getPostgresDatabase } from '../database/postgres-connection.js'
import { createOpaqueToken, hashToken } from './crypto.js'

const SESSION_DURATION_MS = 8 * 60 * 60 * 1000

async function insertSession(db, userId) {
  const token = createOpaqueToken()
  const now = new Date()
  const createdAt = now.toISOString()
  const expiresAt = new Date(now.getTime() + SESSION_DURATION_MS).toISOString()
  await db.execute(
    `INSERT INTO sessions(id,user_id,token_hash,created_at,expires_at,last_seen_at)
     VALUES($1,$2,$3,$4,$5,$4)`,
    [randomUUID(), userId, hashToken(token), createdAt, expiresAt],
  )
  return { token, expiresAt }
}

export async function createPostgresSession(userId) {
  return insertSession(getPostgresDatabase(), userId)
}

export async function authenticatePostgresSession(token) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 256) return null
  const db = getPostgresDatabase()
  const now = new Date().toISOString()
  const session = await db.one(
    `SELECT s.id AS session_id,s.user_id,s.expires_at,u.email,u.display_name,u.status,u.must_change_password
     FROM sessions s JOIN users u ON u.id=s.user_id
     WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>$2`,
    [hashToken(token), now],
  )
  if (!session || session.status !== 'active') return null

  await db.execute('UPDATE sessions SET last_seen_at=$1 WHERE id=$2', [now, session.session_id])
  const [roles, permissions] = await Promise.all([
    db.many(
      `SELECT r.name FROM user_roles ur JOIN roles r ON r.id=ur.role_id
       WHERE ur.user_id=$1 ORDER BY r.name`,
      [session.user_id],
    ),
    db.many(
      `SELECT id FROM (
         SELECT p.id FROM user_roles ur
         JOIN role_permissions rp ON rp.role_id=ur.role_id
         JOIN permissions p ON p.id=rp.permission_id
         WHERE ur.user_id=$1
         UNION
         SELECT p.id FROM user_permissions up
         JOIN permissions p ON p.id=up.permission_id
         WHERE up.user_id=$1
       ) scoped_permissions ORDER BY id`,
      [session.user_id],
    ),
  ])
  return {
    sessionId: session.session_id,
    expiresAt: session.expires_at,
    user: {
      id: session.user_id,
      email: session.email,
      displayName: session.display_name,
      status: session.status,
      mustChangePassword: Boolean(session.must_change_password),
      roles: roles.map(row => row.name),
      permissions: permissions.map(row => row.id),
    },
  }
}

export async function revokePostgresSession(token) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 256) return false
  const db = getPostgresDatabase()
  const result = await db.execute(
    'UPDATE sessions SET revoked_at=$1 WHERE token_hash=$2 AND revoked_at IS NULL',
    [new Date().toISOString(), hashToken(token)],
  )
  return result > 0
}

export async function revokeAllPostgresUserSessions(userId, exceptSessionId = null) {
  const db = getPostgresDatabase()
  if (exceptSessionId) {
    return db.execute(
      'UPDATE sessions SET revoked_at=$1 WHERE user_id=$2 AND revoked_at IS NULL AND id<>$3',
      [new Date().toISOString(), userId, exceptSessionId],
    )
  }
  return db.execute(
    'UPDATE sessions SET revoked_at=$1 WHERE user_id=$2 AND revoked_at IS NULL',
    [new Date().toISOString(), userId],
  )
}

export { insertSession as insertPostgresSessionInTransaction }
