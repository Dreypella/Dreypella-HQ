import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATIONS_DIR = path.join(ROOT, 'server', 'database', 'postgres', 'migrations')
const LEDGER = 'hq_postgres_schema_migrations'

function quoteSql(value) {
  return `'${String(value).replaceAll("'", "''")}'`
}

async function loadMigrations() {
  const names = (await readdir(MIGRATIONS_DIR))
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
    .sort()

  if (names.length === 0) {
    throw new Error('No PostgreSQL migration files were found.')
  }

  const migrations = []
  for (const name of names) {
    const sql = await readFile(path.join(MIGRATIONS_DIR, name), 'utf8')
    if (!sql.trim()) throw new Error(`Migration ${name} is empty.`)
    if (/\\connect|\\include|\\i\s/i.test(sql)) {
      throw new Error(`Migration ${name} contains unsupported psql meta-commands.`)
    }
    migrations.push({
      name,
      sql,
      checksum: createHash('sha256').update(sql).digest('hex'),
    })
  }
  return migrations
}

const migrations = await loadMigrations()

if (process.argv.includes('--list')) {
  for (const migration of migrations) {
    process.stdout.write(`${migration.name}  ${migration.checksum}\n`)
  }
  process.exit(0)
}

const databaseUrl = process.env.DREYPELLA_HQ_DATABASE_URL
if (!databaseUrl) {
  throw new Error('Set DREYPELLA_HQ_DATABASE_URL in the server environment. Do not put it in source control or frontend variables.')
}
let parsed
try {
  parsed = new URL(databaseUrl)
} catch {
  throw new Error('DREYPELLA_HQ_DATABASE_URL must be a valid PostgreSQL connection URL.')
}
if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
  throw new Error('DREYPELLA_HQ_DATABASE_URL must use the postgres:// or postgresql:// scheme.')
}
const sslMode=parsed.searchParams.get('sslmode')
if (!['require','verify-ca','verify-full'].includes(sslMode) && !(process.env.CI==='true'&&sslMode==='disable')) {
  throw new Error('Use sslmode=require (or verify-ca/verify-full). sslmode=disable is permitted only for an isolated CI PostgreSQL service.')
}

const statements = [
  'SELECT pg_advisory_xact_lock(4923073592570498124);',
  `CREATE TABLE IF NOT EXISTS ${LEDGER} (
    migration_name TEXT PRIMARY KEY,
    checksum_sha256 CHAR(64) NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );`,
]

for (const migration of migrations) {
  const name = quoteSql(migration.name)
  const checksum = quoteSql(migration.checksum)
  statements.push(`
DO $migration_guard$
DECLARE
  existing_checksum TEXT;
BEGIN
  SELECT checksum_sha256 INTO existing_checksum
  FROM ${LEDGER}
  WHERE migration_name = ${name};

  IF existing_checksum IS NOT NULL AND existing_checksum <> ${checksum} THEN
    RAISE EXCEPTION 'Applied migration % has changed checksum; refusing to continue.', ${name};
  END IF;
END
$migration_guard$;

SELECT CASE
  WHEN EXISTS (SELECT 1 FROM ${LEDGER} WHERE migration_name = ${name})
  THEN 'false' ELSE 'true'
END AS apply_migration \\gset

\\if :apply_migration
-- Begin ${migration.name}
${migration.sql}
INSERT INTO ${LEDGER} (migration_name, checksum_sha256)
VALUES (${name}, ${checksum});
-- End ${migration.name}
\\endif
`)
}

const result = spawnSync('psql', [
  '--no-psqlrc',
  '--set=ON_ERROR_STOP=1',
  '--single-transaction',
  '--dbname',
  databaseUrl,
], {
  cwd: ROOT,
  encoding: 'utf8',
  input: statements.join('\n'),
  maxBuffer: 10 * 1024 * 1024,
})

if (result.error) {
  if (result.error.code === 'ENOENT') {
    throw new Error('PostgreSQL client (psql) is not installed. Install PostgreSQL client tools and retry.')
  }
  throw result.error
}
if (result.stdout) process.stdout.write(result.stdout)
if (result.stderr) process.stderr.write(result.stderr)
if (result.status !== 0) {
  throw new Error(`PostgreSQL migrations failed (psql exit ${result.status}). The transaction was rolled back.`)
}
process.stdout.write(`PostgreSQL migration check complete: ${migrations.length} migration file(s) processed.\n`)
