import { initializeDatabase, getDatabase } from '../server/database/connection.js'
import { listVerifiedExnessPaperConnections } from '../server/services/trading-service.js'
import { startExnessEventStream } from '../server/services/trading-exness-event-stream.js'

await initializeDatabase()
const db=getDatabase()
const verified=listVerifiedExnessPaperConnections()
const streams=verified.map(({connection,credentials})=>startExnessEventStream({connection,credentials,db}))
process.stdout.write('Exness event worker started for '+streams.length+' verified demo account(s).\n')

function stopAll(){
  for(const stream of streams)stream.stop()
  process.exit(0)
}
process.on('SIGINT',stopAll)
process.on('SIGTERM',stopAll)
