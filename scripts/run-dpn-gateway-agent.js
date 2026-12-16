import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { initializePostgresDatabase, getPostgresDatabase, closePostgresDatabase } from '../server/database/postgres-connection.js'
import { checkDpnUplinkHealth, markDpnGatewayDegraded, reconcileDpnGatewayPeers } from '../server/services/dpn-gateway-agent.js'

const execFileAsync=promisify(execFile)
const gatewayCode=process.env.DPN_GATEWAY_CODE?.trim()
const configuredInterval=Number(process.env.DPN_POLL_INTERVAL_MS||15000)
const intervalMs=Number.isInteger(configuredInterval)&&configuredInterval>=5000&&configuredInterval<=300000?configuredInterval:15000
let stopping=false

if(!gatewayCode)throw new Error('DPN_GATEWAY_CODE must identify the registered gateway.')

async function runProbe(interfaceName) {
  const result=await execFileAsync('curl',[
    '--interface',interfaceName,'--connect-timeout','3','--max-time','6','--silent','--show-error',
    '--output','/dev/null','--write-out','%{http_code}','https://connectivitycheck.gstatic.com/generate_204',
  ],{timeout:8000,maxBuffer:1024*1024,windowsHide:true})
  return Number(result.stdout)
}

async function runCommand(command,args) {
  if(command!=='wg')throw new Error('The DPN agent may execute only the WireGuard management command.')
  return execFileAsync(command,args,{timeout:10000,maxBuffer:1024*1024,windowsHide:true})
}

async function main() {
  await initializePostgresDatabase({applicationName:'dreypella-dpn-gateway-agent',maxConnections:3})
  const db=getPostgresDatabase()
  const gateway=await db.one(
    `SELECT id,gateway_code,wireguard_interface,status
     FROM dpn_gateways WHERE gateway_code=$1 AND status<>'retired'`,
    [gatewayCode],
  )
  if(!gateway)throw new Error('The configured DPN gateway is not registered or has been retired.')
  if(!gateway.wireguard_interface)throw new Error('The registered DPN gateway has no WireGuard interface configured.')

  console.log(`DPN gateway agent started for ${gateway.gateway_code} on ${gateway.wireguard_interface}.`)
  while(!stopping) {
    try {
      const result=await reconcileDpnGatewayPeers({db,gateway,runCommand})
      const uplinks=await checkDpnUplinkHealth({db,gatewayId:gateway.id,runProbe})
      console.log(JSON.stringify({event:'dpn_gateway_reconciled',...result,uplinks}))
    } catch(error) {
      console.error('DPN gateway reconciliation failed:',error.message)
      try { await markDpnGatewayDegraded({db,gatewayId:gateway.id,error}) }
      catch(auditError) { console.error('DPN gateway failure audit could not be persisted:',auditError.message) }
    }
    if(!stopping)await delay(intervalMs)
  }
}

process.once('SIGINT',()=>{stopping=true})
process.once('SIGTERM',()=>{stopping=true})

try {
  await main()
} finally {
  await closePostgresDatabase()
  console.log('DPN gateway agent stopped.')
}
