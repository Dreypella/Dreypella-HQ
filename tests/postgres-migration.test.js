import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RUNNER = path.join(ROOT, 'scripts', 'migrate-postgres.js')

test('PostgreSQL migration inventory lists ordered files without credentials or a database connection', () => {
  const result = spawnSync(process.execPath, [RUNNER, '--list'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, DREYPELLA_HQ_DATABASE_URL: '' },
  })

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^0001_core_tasks\.sql\s+[a-f0-9]{64}$/m)
  assert.match(result.stdout, /^0002_identity_organization\.sql\s+[a-f0-9]{64}$/m)
  assert.equal(result.stdout.trim().split('\n').length, 2)
  assert.doesNotMatch(result.stdout, /postgres:\/\//i)
})

test('PostgreSQL migration runner refuses a missing database URL before invoking psql', () => {
  const env = { ...process.env }
  delete env.DREYPELLA_HQ_DATABASE_URL
  const result = spawnSync(process.execPath, [RUNNER], {
    cwd: ROOT,
    encoding: 'utf8',
    env,
  })

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /DREYPELLA_HQ_DATABASE_URL/)
  assert.doesNotMatch(result.stderr, /psql.*not installed/i)
})

test('PostgreSQL identity migration provides auth, organization and scoped task assignment foundations',()=>{
  const migration=readFileSync(path.join(ROOT,'server','database','postgres','migrations','0002_identity_organization.sql'),'utf8')
  for(const table of ['users','roles','permissions','user_roles','role_permissions','sessions','security_events','ai_employees','departments','workforce_positions','user_department_memberships','task_assignments','organization_units','workforce_posts','workforce_appointments','workforce_events','hq_governance_events']){
    assert.match(migration,new RegExp('CREATE TABLE IF NOT EXISTS '+table+'\\\\s*\\\\('),table+' table migration is missing')
  }
  assert.match(migration,/CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_task_assignment/)
  assert.match(migration,/lower\\(email\\)/)
  assert.doesNotMatch(migration,/INSERT OR IGNORE/i)
  assert.doesNotMatch(migration,/is_system_role[^\\n]*,1,/i)
})
