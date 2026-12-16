import { initializePostgresDatabase, closePostgresDatabase } from '../server/database/postgres-connection.js'
import { listVerifiedExnessPaperConnectionsFromPostgres } from '../server/services/postgres/trading-service.js'
import { startExnessEventStreamWithPostgres } from '../server/services/postgres/trading-exness-event-stream.js'

await initializePostgresDatabase()
const verified=await listVerifiedExnessPaperConnectionsFromPostgres()
const streams=verified.map(({connection,credentials})=>startExnessEventStreamWithPostgres({connection,credentials}))
process.stdout.write('PostgreSQL-backed Exness event worker started for '+streams.length+' verified demo account(s).\n')

let stopping=false
async function stopAll() {
  if(stopping)return
  stopping=true
  await Promise.allSettled(streams.map(stream=>stream.stop()))
  await closePostgresDatabase()
  process.exit(0)
}
process.on('SIGINT',()=>{void stopAll()})
process.on('SIGTERM',()=>{void stopAll()})
