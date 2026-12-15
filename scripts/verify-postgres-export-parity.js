import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createPostgresDatabase } from '../server/database/postgres-client.js'

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])]))
  }
  return value
}
function digest(value) {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
}
function tableDigest(hashes) {
  return createHash('sha256').update([...hashes].sort().join('\n')).digest('hex')
}
export async function verifyPostgresExportParity(snapshot, database) {
  if (snapshot?.format !== 'dreypella-hq-sqlite-export' || snapshot.formatVersion !== 1 ||
      snapshot.source?.integrityCheck !== 'ok' || snapshot.source?.foreignKeyViolations !== 0 ||
      !Array.isArray(snapshot.tables) || snapshot.tables.length === 0) {
    throw new TypeError('A verified SQLite export snapshot is required.')
  }
  return database.transaction(async tx => {
    await tx.execute(`CREATE TEMP TABLE hq_export_parity_staging (
      table_name TEXT NOT NULL,
      row_hash CHAR(64) NOT NULL,
      row_data JSONB NOT NULL
    ) ON COMMIT DROP`)
    let totalRows = 0
    for (const table of snapshot.tables) {
      if (typeof table.name !== 'string' || !Array.isArray(table.rows) || table.rowCount !== table.rows.length) {
        throw new TypeError('SQLite export table row-count metadata is inconsistent.')
      }
      const expectedHashes = []
      const expectedRowsByHash = new Map()
      for (const row of table.rows) {
        const rowHash = digest(row)
        expectedHashes.push(rowHash)
        expectedRowsByHash.set(rowHash,row)
        await tx.execute('INSERT INTO hq_export_parity_staging(table_name,row_hash,row_data) VALUES($1,$2,$3::jsonb)',
          [table.name,rowHash,JSON.stringify(row)])
      }
      const actual = await tx.many('SELECT row_hash,row_data::text AS row_json FROM hq_export_parity_staging WHERE table_name=$1 ORDER BY row_hash,row_data::text',[table.name])
      if (actual.length !== table.rowCount) throw new Error('PostgreSQL staging row count differs for table ' + table.name + '.')
      const actualHashes = actual.map(row => {
        const computed = digest(JSON.parse(row.row_json))
        if (computed !== row.row_hash.trim()) {
          const expectedRow=expectedRowsByHash.get(row.row_hash.trim())
          const detail=table.name==='departments'?' expected='+JSON.stringify(canonical(expectedRow))+' actual='+JSON.stringify(canonical(JSON.parse(row.row_json))):''
          throw new Error('PostgreSQL JSONB round-trip checksum failed for table ' + table.name + ' (stored='+row.row_hash.trim()+', computed='+computed+').' + detail)
        }
        return computed
      })
      if (tableDigest(actualHashes) !== tableDigest(expectedHashes)) throw new Error('SQLite-to-PostgreSQL data parity failed for table ' + table.name + '.')
      totalRows += table.rowCount
    }
    return { status:'verified',tableCount:snapshot.tables.length,rowCount:totalRows,formatVersion:snapshot.formatVersion }
  })
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2]
  if (!file) throw new Error('Usage: node scripts/verify-postgres-export-parity.js <sqlite-export.json>')
  const snapshot = JSON.parse(await readFile(file,'utf8'))
  const database = createPostgresDatabase({ applicationName:'dreypella-hq-export-parity',maxConnections:2 })
  try {
    const result = await verifyPostgresExportParity(snapshot,database)
    process.stdout.write(JSON.stringify(result,null,2)+'\n')
  } finally {
    await database.close()
  }
}
