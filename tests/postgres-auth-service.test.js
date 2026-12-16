import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { initializePostgresDatabase, getPostgresDatabase, closePostgresDatabase } from '../server/database/postgres-connection.js'
import { hashPassword } from '../server/auth/crypto.js'
import { loginWithPostgres, changePasswordWithPostgres, logoutWithPostgres } from '../server/auth/postgres-auth-service.js'
import { authenticatePostgresSession } from '../server/auth/postgres-session-service.js'

const enabled = Boolean(process.env.DREYPELLA_HQ_DATABASE_URL)

test('PostgreSQL authentication supports login, lockout, password rotation, persistent sessions and logout', { skip: !enabled }, async () => {
  await initializePostgresDatabase({ applicationName: 'dreypella-hq-postgres-auth-test', maxConnections: 3 })
  const db = getPostgresDatabase()
  const now = new Date().toISOString()
  const validUserId = randomUUID()
  const lockedUserId = randomUUID()
  const validEmail = 'postgres-auth-' + validUserId + '@example.invalid'
  const lockedEmail = 'postgres-lock-' + lockedUserId + '@example.invalid'
  const oldPassword = 'CorrectHorseBatteryStaple-Old-1'
  const newPassword = 'CorrectHorseBatteryStaple-New-2'
  const validCredentials = hashPassword(oldPassword)
  const lockedCredentials = hashPassword('CorrectHorseBatteryStaple-Lock-3')

  try {
    await db.execute(
      `INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
       VALUES($1,$2,'PostgreSQL Auth Test',$3,$4,'scrypt','active',FALSE,$5,$5)`,
      [validUserId, validEmail, validCredentials.hash, validCredentials.salt, now],
    )
    await db.execute(
      `INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
       VALUES($1,$2,'PostgreSQL Lock Test',$3,$4,'scrypt','active',FALSE,$5,$5)`,
      [lockedUserId, lockedEmail, lockedCredentials.hash, lockedCredentials.salt, now],
    )

    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await loginWithPostgres(lockedEmail, 'WrongPassword-' + attempt)
      assert.equal(result.success, false)
    }
    const locked = await db.one('SELECT status,failed_login_count,locked_until FROM users WHERE id=$1', [lockedUserId])
    assert.equal(locked.status, 'locked')
    assert.equal(Number(locked.failed_login_count), 5)
    assert.ok(new Date(locked.locked_until).getTime() > Date.now())

    const failed = await loginWithPostgres(validEmail, 'WrongPassword-Not-Correct')
    assert.equal(failed.success, false)
    const login = await loginWithPostgres(validEmail, oldPassword)
    assert.equal(login.success, true)
    assert.equal(typeof login.token, 'string')
    assert.ok(login.expiresAt)

    const identity = await authenticatePostgresSession(login.token)
    assert.equal(identity.user.id, validUserId)
    assert.equal(identity.user.email, validEmail)
    assert.deepEqual(identity.user.roles, [])
    assert.deepEqual(identity.user.permissions, [])

    const changed = await changePasswordWithPostgres({ currentPassword: oldPassword, newPassword }, {
      user: { id: validUserId },
      sessionId: identity.sessionId,
    })
    assert.equal(changed.success, true)
    assert.equal(changed.mustChangePassword, false)
    assert.ok(await authenticatePostgresSession(login.token))

    assert.equal(await logoutWithPostgres(login.token), true)
    assert.equal(await authenticatePostgresSession(login.token), null)

    const relogin = await loginWithPostgres(validEmail, newPassword)
    assert.equal(relogin.success, true)
    assert.ok(await authenticatePostgresSession(relogin.token))
    assert.equal(await logoutWithPostgres(relogin.token), true)

    const events = await db.one(
      `SELECT COUNT(*)::int AS count FROM security_events WHERE actor_id=$1 OR details_json->>'accountId'=$1`,
      [validUserId],
    )
    assert.ok(events.count >= 3)
  } finally {
    await db.execute('DELETE FROM users WHERE id IN ($1,$2)', [validUserId, lockedUserId])
    await closePostgresDatabase()
  }
})
