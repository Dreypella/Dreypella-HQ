import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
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
  assert.equal(result.stdout.trim().split('\n').length, 1)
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
