import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { checkDpnUplinkHealth, reconcileDpnGatewayPeers } from '../server/services/dpn-gateway-agent.js'

function device(id,fill,status,address) {
  const publicKey=Buffer.alloc(32,fill).toString('base64')
  const fingerprint='sha256:'+createHash('sha256').update(Buffer.from(publicKey,'base64')).digest('hex')
  return {id,public_key:publicKey,public_key_fingerprint:fingerprint,status,tunnel_address:address,has_active_policy:status==='approved',address_in_gateway_network:status==='approved'}
}

test('DPN gateway adds approved peers, removes revoked peers and leaves unrelated peers untouched',async()=>{
  const approved=device('device-approved',1,'approved','10.77.0.2/32')
  const revoked=device('device-revoked',2,'revoked',null)
  const unrelated=Buffer.alloc(32,3).toString('base64')
  const calls=[],writes=[]
  const db={
    async many(){return [approved,revoked]},
    async execute(sql,params){writes.push({sql,params});return 1},
  }
  const result=await reconcileDpnGatewayPeers({
    db,
    gateway:{id:'gateway-1',wireguard_interface:'dpn0'},
    now:'2026-12-16T08:00:00.000Z',
    runCommand:async(command,args)=>{
      calls.push([command,...args])
      if(args[0]==='show')return {stdout:[revoked.public_key,unrelated].join('\n')}
      return {stdout:''}
    },
  })
  assert.deepEqual(result,{gatewayId:'gateway-1',interfaceName:'dpn0',managed:1,added:1,removed:1})
  assert.ok(calls.some(call=>call[0]==='wg'&&call.includes('allowed-ips')&&call.includes('10.77.0.2/32')))
  assert.ok(calls.some(call=>call[0]==='wg'&&call.includes('remove')&&call.includes(revoked.public_key)))
  assert.equal(calls.some(call=>call.includes(unrelated)),false)
  assert.equal(writes.length,2)
  assert.match(writes[0].sql,/status='online'/)
  assert.match(writes[1].sql,/gateway_peers_reconciled/)
})

test('DPN gateway fails closed on invalid key fingerprints before changing WireGuard peers',async()=>{
  const invalid={...device('device-invalid',4,'approved','10.77.0.4/32'),public_key_fingerprint:'sha256:invalid'}
  const calls=[]
  await assert.rejects(()=>reconcileDpnGatewayPeers({
    db:{async many(){return [invalid]},async execute(){throw new Error('must not write')}},
    gateway:{id:'gateway-2',wireguard_interface:'dpn0'},
    runCommand:async(command,args)=>{calls.push([command,...args]);return {stdout:''}},
  }),/fingerprint mismatch/)
  assert.deepEqual(calls,[])
})

test('DPN gateway refuses to manage an interface without an explicit valid name',async()=>{
  await assert.rejects(()=>reconcileDpnGatewayPeers({
    db:{async many(){return []},async execute(){return 1}},
    gateway:{id:'gateway-3',wireguard_interface:'../../etc'},
    runCommand:async()=>({stdout:''}),
  }),/dedicated, valid WireGuard interface/)
})


test('DPN gateway probes only authorized uplinks and identifies captive portals without logging in',async()=>{
  const writes=[],probes=[]
  const uplinks=[
    {id:'free-wifi',interface_name:'wlan0',access_status:'authorized',health_status:'unknown'},
    {id:'campus-wifi',interface_name:'wlan1',access_status:'needs_captive_portal',health_status:'degraded'},
  ]
  const db={
    async many(sql){assert.match(sql,/terms_accepted_at IS NOT NULL/);assert.match(sql,/owner_permission_verified_at IS NOT NULL/);return uplinks},
    async execute(sql,params){writes.push({sql,params});return 1},
  }
  const results=await checkDpnUplinkHealth({
    db,gatewayId:'gateway-uplink-test',now:'2026-12-16T08:00:00.000Z',
    runProbe:async(interfaceName)=>{probes.push(interfaceName);if(interfaceName==='wlan0')return 204;return 302},
  })
  assert.deepEqual(probes,['wlan0','wlan1'])
  assert.deepEqual(results.map(item=>item.accessStatus),['authorized','needs_captive_portal'])
  assert.deepEqual(results.map(item=>item.healthStatus),['healthy','degraded'])
  assert.equal(writes.filter(item=>/UPDATE dpn_gateway_uplinks/.test(item.sql)).length,2)
  assert.equal(writes.filter(item=>/INSERT INTO dpn_gateway_events/.test(item.sql)).length,1)
  assert.equal(writes.some(item=>/password|credential|login/i.test(item.sql)),false)
})
