import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { initializePostgresDatabase, getPostgresDatabase, closePostgresDatabase } from '../server/database/postgres-connection.js'
import { bootstrapFounderAuthorityWithPostgres } from '../server/auth/postgres-founder-bootstrap-service.js'

const enabled=Boolean(process.env.DREYPELLA_HQ_DATABASE_URL)

test('Founder Authority bootstrap is atomic, one-time and persisted in PostgreSQL', {skip:!enabled}, async()=>{
  await initializePostgresDatabase({applicationName:'dreypella-hq-founder-bootstrap-test',maxConnections:4})
  const db=getPostgresDatabase()
  try{
    const attempts=await Promise.allSettled([
      bootstrapFounderAuthorityWithPostgres({
        email:'founder-'+randomUUID()+'@example.invalid',
        displayName:'Founder Authority Test',
        password:'FounderAuthority-Test-Password-1',
      }),
      bootstrapFounderAuthorityWithPostgres({
        email:'founder-'+randomUUID()+'@example.invalid',
        displayName:'Competing Founder Test',
        password:'FounderAuthority-Test-Password-2',
      }),
    ])
    const succeeded=attempts.filter(result=>result.status==='fulfilled')
    const rejected=attempts.filter(result=>result.status==='rejected')
    assert.equal(succeeded.length,1)
    assert.equal(rejected.length,1)
    assert.match(rejected[0].reason.message,/already closed/)
    const account=succeeded[0].value
    const stored=await db.one(
      `SELECT u.email,u.display_name,u.status,u.must_change_password,ur.role_id
       FROM users u JOIN user_roles ur ON ur.user_id=u.id WHERE u.id=$1`,
      [account.id],
    )
    assert.equal(stored.email,account.email)
    assert.equal(stored.display_name,account.displayName)
    assert.equal(stored.status,'active')
    assert.equal(stored.must_change_password,false)
    assert.equal(stored.role_id,'founder_authority')
    assert.equal(await db.one('SELECT id FROM sessions WHERE user_id=$1',[account.id]),null)
    const event=await db.one(
      `SELECT outcome,details_json->>'method' AS method FROM security_events
       WHERE event_type='founder_authority_bootstrap_completed' AND actor_id=$1`,
      [account.id],
    )
    assert.equal(event.outcome,'success')
    assert.equal(event.method,'postgres_terminal_bootstrap')
  }finally{
    // Bootstrap audit events are intentionally immutable. CI uses a disposable PostgreSQL database.
    await closePostgresDatabase()
  }
})
