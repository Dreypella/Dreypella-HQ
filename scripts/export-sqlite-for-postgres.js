import { chmod, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { DATA_DIRECTORY, closeDatabase, getDatabase, initializeDatabase } from '../server/database/connection.js'

const outputDirectory = process.env.DREYPELLA_EXPORT_DIR ||
  path.join(DATA_DIRECTORY, 'postgres-migration-exports')

function quoteIdentifier(value) {
  return '"' + String(value).replaceAll('"', '""') + '"'
}

await initializeDatabase({ allowLegacySQLiteExport: true })

try {
  const db = getDatabase()
  const integrity = db.prepare('PRAGMA integrity_check').all()
  if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
    throw new Error('SQLite integrity_check failed; refusing to export.')
  }

  const foreignKeyErrors = db.prepare('PRAGMA foreign_key_check').all()
  if (foreignKeyErrors.length) {
    throw new Error(`SQLite foreign_key_check found ${foreignKeyErrors.length} violation(s); refusing to export.`)
  }

  const tables = db.prepare(`
    SELECT name, sql
    FROM sqlite_master
    WHERE type = 'table'
      AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `).all()

  const exportedTables = tables.map(({ name, sql }) => {
    const rows = db.prepare(`SELECT * FROM ${quoteIdentifier(name)}`).all()
    const columns = db.prepare(`PRAGMA table_xinfo(${quoteIdentifier(name)})`).all()
    const foreignKeys = db.prepare(`PRAGMA foreign_key_list(${quoteIdentifier(name)})`).all()
    const indexes = db.prepare(`
      SELECT name, sql
      FROM sqlite_master
      WHERE type = 'index' AND tbl_name = ?
      ORDER BY name
    `).all(name)

    return {
      name,
      createSql: sql,
      columns,
      foreignKeys,
      indexes,
      rowCount: rows.length,
      rows,
    }
  })

  const schemaObjects = db.prepare(`
    SELECT type, name, tbl_name AS tableName, sql
    FROM sqlite_master
    WHERE type IN ('index', 'trigger', 'view')
      AND sql IS NOT NULL
    ORDER BY type, name
  `).all()

  await mkdir(outputDirectory, { recursive: true, mode: 0o700 })
  await chmod(outputDirectory, 0o700)

  const filename = `dreypella-hq-postgres-migration-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID()}.json`
  const destination = path.join(outputDirectory, filename)
  const payload = {
    format: 'dreypella-hq-sqlite-export',
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    source: {
      engine: 'sqlite',
      integrityCheck: 'ok',
      foreignKeyViolations: 0,
      migrationCount: db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get()?.count ?? 0,
    },
    tables: exportedTables,
    schemaObjects,
  }

  await writeFile(destination, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  await chmod(destination, 0o600)

  console.log(JSON.stringify({
    status: 'exported',
    file: destination,
    tableCount: exportedTables.length,
    rowCount: exportedTables.reduce((sum, table) => sum + table.rowCount, 0),
    formatVersion: payload.formatVersion,
    warning: 'This export contains sensitive company data, including authentication records. Keep it private and encrypted when moved off-device.',
  }, null, 2))
} finally {
  closeDatabase()
}
