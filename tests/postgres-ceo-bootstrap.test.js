import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { initializePostgresDatabase, getPostgresDatabase, closePostgresDatabase } from '../server/database/postgres-connection.js'
import { bootstrapCeoWithPostgres } from '../server/auth/postgres-ceo-bootstrap-service.js'

const enabled=Boolean(process.env.DREYPELLA_HQ_DATABASE_URL)

test('CEO bootstrap is atomic, one-time and distinct from Founder Authority', {skip:!enabled}, async()=>{
  await initializePostgresDatabase({applicationName:'dreypella-hq-ceo-bootstrap-test',maxConnections:4})
  const db=getPostgresDatabase()
  try{
    const attempts=await Promise.allSettled([
      bootstrapCeoWithPostgres({
        email:'ceo-'+randomUUID()+'@example.invalid',
        displayName:'CEO Bootstrap Test',
        password:'CeoBootstrap-Test-Password-1',
      }),
      bootstrapCeoWithPostgres({
        email:'ceo-'+randomUUID()+'@example.invalid',
        displayName:'Competing CEO Test',
        password:'CeoBootstrap-Test-Password-2',
      }),
    ])
    const succeeded=attempts.filter(result=>result.status==='fulfilled')
    const rejected=attempts.filter(result=>result.status==='rejected')
    assert.equal(succeeded.length,1)
    assert.equal(rejected.length,1)
    assert.match(rejected[0].reason.message,/already closed/)
    const account=succeeded[0].value
    const stored=await db.one(
      `SELECT u.email,u.display_name,u.status,ur.role_id
       FROM users u JOIN user_roles ur ON ur.user_id=u.id WHERE u.id=$1`,
      [account.id],
    )
    assert.equal(stored.email,account.email)
    assert.equal(stored.display_name,account.displayName)
    assert.equal(stored.status,'active')
    assert.equal(stored.role_id,'ceo')
    assert.equal(await db.one('SELECT id FROM sessions WHERE user_id=$1',[account.id]),null)
    const event=await db.one(
      `SELECT outcome,details_json->>'method' AS method FROM security_events
       WHERE event_type='ceo_bootstrap_completed' AND actor_id=$1`,
      [account.id],
    )
    assert.equal(event.outcome,'success')
    assert.equal(event.method,'postgres_terminal_bootstrap')
  }finally{
    // Bootstrap audit events are intentionally immutable. CI uses a disposable PostgreSQL database.
    await closePostgresDatabase()
  }
})
