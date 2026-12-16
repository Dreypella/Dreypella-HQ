import { createPostgresDatabase } from './postgres-client.js'

let database

export async function initializePostgresDatabase(options = {}) {
  if (database) return database
  const candidate = createPostgresDatabase({
    applicationName: 'dreypella-hq-runtime',
    maxConnections: Number(process.env.DREYPELLA_HQ_DB_POOL_SIZE || 10),
    ...options,
  })
  try {
    await candidate.one('SELECT 1 AS ready')
    database = candidate
    return database
  } catch (error) {
    await candidate.close().catch(() => {})
    throw error
  }
}

export function getPostgresDatabase() {
  if (!database) throw new Error('PostgreSQL database has not been initialized.')
  return database
}

export async function closePostgresDatabase() {
  if (!database) return
  const current = database
  database = undefined
  await current.close()
}
