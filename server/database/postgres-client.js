import postgres from 'postgres'

function validateDatabaseUrl(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('DREYPELLA_HQ_DATABASE_URL is required for the PostgreSQL data access layer.')
  let parsed
  try { parsed = new URL(value) } catch { throw new TypeError('DREYPELLA_HQ_DATABASE_URL must be a valid PostgreSQL URL.') }
  if (!['postgres:','postgresql:'].includes(parsed.protocol)) throw new TypeError('The PostgreSQL data access layer requires a postgres:// or postgresql:// URL.')
  const sslMode = parsed.searchParams.get('sslmode')
  if (!['require','verify-ca','verify-full'].includes(sslMode) && !(process.env.CI === 'true' && sslMode === 'disable')) {
    throw new Error('PostgreSQL connections require sslmode=require (or stricter). sslmode=disable is permitted only for isolated CI.')
  }
  return { connectionString:value, sslMode:sslMode || 'require' }
}
function wrapClient(client) {
  return {
    json(value) { return client.json(value) },
    async query(statement, parameters = []) {
      if (typeof statement !== 'string' || !statement.trim()) throw new TypeError('A parameterized SQL statement is required.')
      if (!Array.isArray(parameters)) throw new TypeError('SQL parameters must be an array.')
      const result = await client.unsafe(statement, parameters)
      return { rows: Array.from(result), rowCount: result.count ?? result.length ?? 0, command: result.command ?? null }
    },
    async one(statement, parameters = []) {
      const result = await this.query(statement, parameters)
      return result.rows[0] ?? null
    },
    async many(statement, parameters = []) {
      const result = await this.query(statement, parameters)
      return result.rows
    },
    async execute(statement, parameters = []) {
      const result = await this.query(statement, parameters)
      return result.rowCount
    },
  }
}
export function createPostgresDatabase(options = {}) {
  const validated = validateDatabaseUrl(options.connectionString ?? process.env.DREYPELLA_HQ_DATABASE_URL)
  const connectionUrl = new URL(validated.connectionString)
  connectionUrl.searchParams.delete('sslmode')
  const client = postgres(connectionUrl.toString(), {
    ssl: validated.sslMode === 'disable' ? false : true,
    max: options.maxConnections ?? 10,
    idle_timeout: options.idleTimeoutSeconds ?? 20,
    connect_timeout: options.connectTimeoutSeconds ?? 10,
    prepare: options.prepareStatements !== false,
    connection: { application_name: options.applicationName ?? 'dreypella-hq' },
  })
  const base = wrapClient(client)
  let closed = false
  return {
    ...base,
    async transaction(callback) {
      if (typeof callback !== 'function') throw new TypeError('A transaction callback is required.')
      if (closed) throw new Error('PostgreSQL database client is closed.')
      return client.begin(async transactionClient => callback(wrapClient(transactionClient)))
    },
    async close() {
      if (closed) return
      closed = true
      await client.end({ timeout: 5 })
    },
  }
}
