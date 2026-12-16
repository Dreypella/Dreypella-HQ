import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { initializePostgresDatabase, getPostgresDatabase, closePostgresDatabase } from '../server/database/postgres-connection.js'
import { listDepartmentsFromPostgres, listWorkforcePositionsFromPostgres } from '../server/services/postgres/organization-service.js'

const enabled = Boolean(process.env.DREYPELLA_HQ_DATABASE_URL)

test('PostgreSQL organisation registry returns departments and approved workforce positions', { skip: !enabled }, async () => {
  await initializePostgresDatabase({ applicationName: 'dreypella-hq-postgres-organization-test', maxConnections: 3 })
  const db = getPostgresDatabase()
  const userId = randomUUID(), departmentId = randomUUID(), positionId = randomUUID(), reviewId = randomUUID()
  const now = new Date().toISOString()
  const departmentCode = 'TEST-' + departmentId
  const positionCode = 'TEST-' + positionId

  try {
    await db.execute(
      `INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
       VALUES($1,$2,'Organisation Test','test-hash','test-salt','scrypt','active',FALSE,$3,$3)`,
      [userId, 'org-' + userId + '@example.invalid', now],
    )
    await db.execute(
      `INSERT INTO departments(id,code,name,description,department_type,status,created_at,updated_at)
       VALUES($1,$2,$3,'Test department','operational','active',$4,$4)`,
      [departmentId, departmentCode, 'Test Department ' + departmentId, now],
    )
    await db.execute(
      `INSERT INTO workforce_positions(id,position_code,name,title,department_id,supervisor_title,division_scope,authority,
       responsibilities_json,capabilities_json,approval_boundaries_json,status,sort_order,created_at,updated_at)
       VALUES($1,$2,'Test position','Test Officer',$3,'Group CEO','Group-wide','No delegated financial authority',
       '["Coordinate work"]'::jsonb,'["Task management"]'::jsonb,'["No payments"]'::jsonb,'approved',1,$4,$4)`,
      [positionId, positionCode, departmentId, now],
    )
    await db.execute(
      `INSERT INTO workforce_position_reviews(id,position_id,decision,reviewed_by,reason,decided_at)
       VALUES($1,$2,'approved',$3,'Approved in integration test',$4)`,
      [reviewId, positionId, userId, now],
    )

    const departments = await listDepartmentsFromPostgres()
    const department = departments.find(item => item.id === departmentId)
    assert.equal(department.name, 'Test Department ' + departmentId)
    assert.equal(department.positionCount, 1)

    const positions = await listWorkforcePositionsFromPostgres()
    const position = positions.find(item => item.id === positionId)
    assert.equal(position.departmentId, departmentId)
    assert.deepEqual(position.responsibilities, ['Coordinate work'])
    assert.deepEqual(position.capabilities, ['Task management'])
    assert.deepEqual(position.approvalBoundaries, ['No payments'])
    assert.equal(position.effectiveStatus, 'approved')
    assert.equal(position.reviewerName, 'Organisation Test')
  } finally {
    await db.execute('DELETE FROM workforce_position_reviews WHERE id=$1', [reviewId])
    await db.execute('DELETE FROM workforce_positions WHERE id=$1', [positionId])
    await db.execute('DELETE FROM departments WHERE id=$1', [departmentId])
    await db.execute('DELETE FROM users WHERE id=$1', [userId])
    await closePostgresDatabase()
  }
})
