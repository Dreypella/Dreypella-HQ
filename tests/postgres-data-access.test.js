import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createPostgresDatabase } from '../server/database/postgres-client.js'

const connectionString = process.env.DREYPELLA_HQ_DATABASE_URL

test('PostgreSQL data access layer supports parameterized queries and atomic transactions', { skip: !connectionString }, async () => {
  const db = createPostgresDatabase({ applicationName: 'dreypella-hq-adapter-test', maxConnections: 2 })
  const table = 'hq_adapter_contract_' + randomUUID().replaceAll('-', '')
  try {
    await db.execute(`CREATE TABLE ${table} (id TEXT PRIMARY KEY, payload TEXT NOT NULL)`)
    const unsafeText = "value'); DROP TABLE " + table + "; --"
    await db.execute(`INSERT INTO ${table}(id,payload) VALUES($1,$2)`, ['one', unsafeText])
    assert.equal((await db.one(`SELECT payload FROM ${table} WHERE id=$1`, ['one'])).payload, unsafeText)
    assert.equal((await db.many(`SELECT id FROM ${table} ORDER BY id`)).length, 1)

    await assert.rejects(
      () => db.transaction(async tx => {
        await tx.execute(`INSERT INTO ${table}(id,payload) VALUES($1,$2)`, ['rolled-back', 'must not persist'])
        throw new Error('force transaction rollback')
      }),
      /force transaction rollback/,
    )
    assert.equal(await db.one(`SELECT id FROM ${table} WHERE id=$1`, ['rolled-back']), null)

    await db.transaction(async tx => {
      await tx.execute(`INSERT INTO ${table}(id,payload) VALUES($1,$2)`, ['committed', 'durable'])
    })
    assert.equal((await db.one(`SELECT payload FROM ${table} WHERE id=$1`, ['committed'])).payload, 'durable')
    assert.equal(await db.execute(`DELETE FROM ${table} WHERE id=$1`, ['one']), 1)
  } finally {
    try { await db.execute(`DROP TABLE IF EXISTS ${table}`) } catch {}
    await db.close()
  }
})

test('PostgreSQL data access layer rejects insecure or non-PostgreSQL URLs before connecting', () => {
  assert.throws(() => createPostgresDatabase({ connectionString: 'https://example.test' }), /postgres/)
  assert.throws(() => createPostgresDatabase({ connectionString: 'postgres://user:pass@localhost/db?sslmode=disable' }), /sslmode/)
})
