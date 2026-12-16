import { chmod, mkdir } from 'node:fs/promises'
import { readFileSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

export const DATA_DIRECTORY = process.env.DREYPELLA_DATA_DIR ||
  path.join(os.homedir(), '.local', 'share', 'dreypella-hq')

const databasePath = path.join(DATA_DIRECTORY, 'dreypella-hq.sqlite')
const schemaPath = new URL('./schema.sql', import.meta.url)
const migrationsDirectory = fileURLToPath(new URL('./migrations/', import.meta.url))

function runMigrations(connection) {
  connection.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`)

  const files = readdirSync(migrationsDirectory)
    .filter(name => /^\d+_[a-z0-9_-]+\.sql$/.test(name))
    .sort()

  for (const filename of files) {
    const exists = connection.prepare(
      'SELECT filename FROM schema_migrations WHERE filename = ?'
    ).get(filename)
    if (exists) continue

    const migration = readFileSync(path.join(migrationsDirectory, filename), 'utf8')
    // Migration 019 rebuilds a referenced parent table to widen its provider CHECK constraint.
    // SQLite cannot defer DROP TABLE's implicit FK actions, so disable enforcement before
    // opening the transaction, then explicitly validate every FK before committing.
    const rebuildsReferencedTradingTable = filename === '019_multi_broker_catalog.sql'
    if (rebuildsReferencedTradingTable) connection.exec('PRAGMA foreign_keys = OFF')
    connection.exec('BEGIN IMMEDIATE')
    try {
      connection.exec(migration)
      if (rebuildsReferencedTradingTable) {
        const violations = connection.prepare('PRAGMA foreign_key_check').all()
        if (violations.length) {
          throw new Error(`Migration ${filename} produced ${violations.length} foreign-key violation(s).`)
        }
      }
      connection.prepare(
        'INSERT INTO schema_migrations (filename, applied_at) VALUES (?, ?)'
      ).run(filename, new Date().toISOString())
      connection.exec('COMMIT')
      if (rebuildsReferencedTradingTable) connection.exec('PRAGMA foreign_keys = ON')
      console.log(`Applied database migration: ${filename}`)
    } catch (error) {
      connection.exec('ROLLBACK')
      if (rebuildsReferencedTradingTable) connection.exec('PRAGMA foreign_keys = ON')
      throw error
    }
  }
}

let database

export async function initializeDatabase({ allowLegacySQLiteExport = false } = {}) {
  if (database) return database
  if (process.env.DREYPELLA_HQ_DATABASE_URL?.trim() && !allowLegacySQLiteExport) {
    throw new Error('DREYPELLA_HQ_DATABASE_URL is configured, but the application runtime still uses SQLite. Refusing to open a second database. Complete the PostgreSQL application-service migration before starting the server or bootstrap scripts.')
  }

  await mkdir(DATA_DIRECTORY, { recursive: true, mode: 0o700 })
  await chmod(DATA_DIRECTORY, 0o700)

  const connection = new DatabaseSync(databasePath)

  try {
    connection.exec('PRAGMA foreign_keys = ON')
    connection.exec('PRAGMA busy_timeout = 5000')
    connection.exec('PRAGMA journal_mode = WAL')
    connection.exec('PRAGMA synchronous = FULL')

    const schema = readFileSync(schemaPath, 'utf8')
    connection.exec(schema)
    runMigrations(connection)

    await chmod(databasePath, 0o600)

    database = connection
    console.log('Dreypella HQ task database initialized.')
    return database
  } catch (error) {
    connection.close()
    throw error
  }
}

export function getDatabase() {
  if (!database) {
    throw new Error('Database has not been initialized.')
  }

  return database
}

export function closeDatabase() {
  if (!database) return
  database.close()
  database = undefined
}
