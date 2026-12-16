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
  assert.throws(() => createPostgresDatabase({ connectionString: 'postgres://user:pass@localhost/db' }), /sslmode/)
})


test('DPN PostgreSQL records enforce approved device identity, verified carrier state and immutable audit', { skip: !connectionString }, async () => {
  const db=createPostgresDatabase({applicationName:'dreypella-hq-dpn-contract-test',maxConnections:2})
  const userId=randomUUID(),gatewayId=randomUUID(),deviceId=randomUUID(),policyId=randomUUID(),grantId=randomUUID(),eventId=randomUUID()
  const now=new Date().toISOString()
  try {
    await assert.rejects(()=>db.transaction(async tx=>{
      await tx.execute(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
        VALUES($1,$2,'DPN Contract Test','test-hash','test-salt','scrypt','active',FALSE,$3,$3)`,[userId,'dpn-'+userId+'@example.invalid',now])
      await tx.execute(`INSERT INTO dpn_gateways(id,gateway_code,display_name,region_code,status,created_at,updated_at)
        VALUES($1,$2,'Test gateway','NG-SW','online',$3,$3)`,[gatewayId,'TEST-'+gatewayId,now])
      await tx.execute(`INSERT INTO dpn_devices(id,user_id,gateway_id,device_name,platform,public_key,public_key_fingerprint,status,created_at,updated_at)
        VALUES($1,$2,$3,'Test Android','android','public-key-material','fingerprint-'+$1,'approved',$4,$4)`,[deviceId,userId,gatewayId,now])
      await tx.execute(`INSERT INTO dpn_access_policies(id,policy_code,name,status,allowed_services_json,allowed_routes_json,split_tunnel,created_by,updated_by,created_at,updated_at)
        VALUES($1,$2,'Test HQ access','active','["hq-web"]'::jsonb,'["10.77.0.0/16"]'::jsonb,TRUE,$3,$3,$4,$4)`,[policyId,'TEST-'+policyId,userId,now])
      await tx.execute(`INSERT INTO dpn_device_policy_grants(id,device_id,policy_id,granted_by,granted_at,reason)
        VALUES($1,$2,$3,$4,$5,'Contract test')`,[grantId,deviceId,policyId,userId,now])
      await tx.execute(`INSERT INTO dpn_connection_events(id,device_id,gateway_id,actor_type,actor_id,event_type,outcome,details_json,occurred_at)
        VALUES($1,$2,$3,'system','test','device_approved','success','{}'::jsonb,$4)`,[eventId,deviceId,gatewayId,now])
      await assert.rejects(()=>tx.execute('UPDATE dpn_connection_events SET outcome=$1 WHERE id=$2',['failure',eventId]),/immutable/)
      await assert.rejects(()=>tx.execute(`INSERT INTO dpn_carrier_programs(id,carrier_code,display_name,status,created_at,updated_at)
        VALUES($1,$2,'Unverified carrier','active',$3,$3)`,[randomUUID(),'CARRIER-'+randomUUID(),now]),/check constraint/i)
      await assert.rejects(()=>tx.execute(`INSERT INTO role_permissions(role_id,permission_id,granted_at)
        VALUES('founder_authority','dpn.manage',$1)`,[now]),/read-only|restricted/i)
      throw new Error('ROLLBACK_DPN_CONTRACT_TEST')
    }),/ROLLBACK_DPN_CONTRACT_TEST/)
    assert.equal(await db.one('SELECT id FROM users WHERE id=$1',[userId]),null)
  } finally {
    await db.close()
  }
})
