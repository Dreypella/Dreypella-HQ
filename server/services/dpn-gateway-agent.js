import { createHash, randomUUID } from 'node:crypto'
import { isIP } from 'node:net'

const PUBLIC_KEY_PATTERN=/^[A-Za-z0-9+/]{43}=$/
const INTERFACE_PATTERN=/^[A-Za-z0-9_.-]{1,15}$/

function validatePublicKey(value) {
  if(typeof value!=='string'||!PUBLIC_KEY_PATTERN.test(value)||Buffer.from(value,'base64').length!==32) {
    throw new TypeError('Every DPN peer must have a valid 32-byte WireGuard public key.')
  }
  return value
}

function validateTunnelAddress(value) {
  if(typeof value!=='string')throw new TypeError('Every approved DPN device must have a tunnel address.')
  const [address,prefixText,...extra]=value.split('/')
  if(extra.length||!address||!prefixText)throw new TypeError('DPN tunnel addresses must use an explicit host prefix.')
  const family=isIP(address),prefix=Number(prefixText)
  if(!family||!Number.isInteger(prefix)||prefix!==(family===4?32:128)) {
    throw new TypeError('DPN devices must use a single-host /32 or /128 tunnel address.')
  }
  return value
}

function validateGateway(gateway) {
  if(!gateway||typeof gateway.id!=='string'||!gateway.id)throw new TypeError('A registered DPN gateway is required.')
  if(typeof gateway.wireguard_interface!=='string'||!INTERFACE_PATTERN.test(gateway.wireguard_interface)) {
    throw new TypeError('The gateway must have a dedicated, valid WireGuard interface configured.')
  }
  return gateway.wireguard_interface
}

function fingerprint(publicKey) {
  return 'sha256:'+createHash('sha256').update(Buffer.from(publicKey,'base64')).digest('hex')
}

async function command(runCommand,args) {
  const result=await runCommand('wg',args)
  return typeof result==='string'?result:(result?.stdout??'')
}

/**
 * Reconcile only peers registered to this gateway. The WireGuard interface must
 * be dedicated to DPN; unrelated interfaces and host routes are never modified.
 * Device private keys are never accepted or stored by this service.
 */
export async function reconcileDpnGatewayPeers({db,gateway,runCommand,now=new Date().toISOString()}) {
  if(!db||typeof db.many!=='function'||typeof db.execute!=='function')throw new TypeError('A PostgreSQL data access client is required.')
  if(typeof runCommand!=='function')throw new TypeError('A safe command runner is required.')
  const interfaceName=validateGateway(gateway)
  const devices=await db.many(
    `SELECT d.id,d.public_key,d.public_key_fingerprint,d.status,d.tunnel_address::text AS tunnel_address,
       EXISTS(
         SELECT 1 FROM dpn_device_policy_grants grant_row
         JOIN dpn_access_policies policy_row ON policy_row.id=grant_row.policy_id
         WHERE grant_row.device_id=d.id AND grant_row.revoked_at IS NULL AND policy_row.status='active'
       ) AS has_active_policy,
       (gateway_row.tunnel_network_cidr IS NOT NULL AND d.tunnel_address <<= gateway_row.tunnel_network_cidr) AS address_in_gateway_network
     FROM dpn_devices d
     JOIN dpn_gateways gateway_row ON gateway_row.id=d.gateway_id
     WHERE d.gateway_id=$1 ORDER BY d.id`,
    [gateway.id],
  )
  const desired=new Map()
  const managed=new Set()
  const addresses=new Set()
  for(const device of devices) {
    const key=validatePublicKey(device.public_key)
    if(device.public_key_fingerprint!==fingerprint(key))throw new Error('DPN public-key fingerprint mismatch; gateway reconciliation stopped.')
    managed.add(key)
    if(device.status!=='approved'||device.has_active_policy!==true)continue
    if(device.address_in_gateway_network!==true)throw new Error('Approved DPN device address is outside the configured gateway tunnel network.')
    const address=validateTunnelAddress(device.tunnel_address)
    if(addresses.has(address))throw new Error('Duplicate DPN tunnel address; gateway reconciliation stopped.')
    addresses.add(address)
    desired.set(key,address)
  }

  const existingText=await command(runCommand,['show',interfaceName,'peers'])
  const existing=new Set(existingText.split(/\r?\n/).map(value=>value.trim()).filter(Boolean))
  const added=[],removed=[]
  for(const [key,address] of desired) {
    if(existing.has(key))continue
    await command(runCommand,['set',interfaceName,'peer',key,'allowed-ips',address,'persistent-keepalive','25'])
    added.push(key)
  }
  for(const key of existing) {
    if(!managed.has(key)||desired.has(key))continue
    await command(runCommand,['set',interfaceName,'peer',key,'remove'])
    removed.push(key)
  }

  await db.execute(
    `UPDATE dpn_gateways SET status='online',last_heartbeat_at=$1,updated_at=$1
     WHERE id=$2 AND status<>'retired'`,
    [now,gateway.id],
  )
  if(added.length||removed.length) {
    await db.execute(
      `INSERT INTO dpn_gateway_events(id,gateway_id,event_type,outcome,details_json,occurred_at)
       VALUES($1,$2,'gateway_peers_reconciled','success',jsonb_build_object('added',$3::int,'removed',$4::int,'managed',$5::int),$6)`,
      [randomUUID(),gateway.id,added.length,removed.length,desired.size,now],
    )
  }
  return {gatewayId:gateway.id,interfaceName,managed:desired.size,added:added.length,removed:removed.length}
}

export async function markDpnGatewayDegraded({db,gatewayId,error,now=new Date().toISOString()}) {
  const safeMessage=String(error?.message||'Gateway reconciliation failed.').slice(0,240)
  await db.execute(
    `UPDATE dpn_gateways SET status='degraded',last_heartbeat_at=$1,updated_at=$1
     WHERE id=$2 AND status<>'retired'`,
    [now,gatewayId],
  )
  await db.execute(
    `INSERT INTO dpn_gateway_events(id,gateway_id,event_type,outcome,details_json,occurred_at)
     VALUES($1,$2,'gateway_reconciliation_failed','failure',jsonb_build_object('message',$3::text),$4)`,
    [randomUUID(),gatewayId,safeMessage,now],
  )
}


/**
 * Probe only uplinks already marked as authorized. A redirect or HTML response
 * is treated as a captive-portal requirement; the agent never authenticates to it.
 */
export async function checkDpnUplinkHealth({db,gatewayId,runProbe,now=new Date().toISOString()}) {
  if(!db||typeof db.many!=='function'||typeof db.execute!=='function')throw new TypeError('A PostgreSQL data access client is required.')
  if(typeof runProbe!=='function')throw new TypeError('A network probe is required.')
  const uplinks=await db.many(
    `SELECT id,interface_name,access_status,health_status
     FROM dpn_gateway_uplinks WHERE gateway_id=$1
       AND terms_accepted_at IS NOT NULL
       AND (source_type NOT IN ('institution_wifi','employee_authorized') OR owner_permission_verified_at IS NOT NULL)
       AND access_status IN ('authorized','needs_captive_portal','offline')
     ORDER BY priority,id`,
    [gatewayId],
  )
  const results=[]
  for(const uplink of uplinks) {
    if(typeof uplink.interface_name!=='string'||!/^[A-Za-z0-9_.:-]{1,32}$/.test(uplink.interface_name)) {
      throw new TypeError('A DPN uplink contains an invalid network interface name.')
    }
    let statusCode=0
    try { statusCode=Number(await runProbe(uplink.interface_name))||0 } catch {}
    let healthStatus='offline',accessStatus='offline'
    if(statusCode===204) {
      healthStatus='healthy'
      accessStatus='authorized'
    } else if(statusCode===200||(statusCode>=300&&statusCode<400)) {
      healthStatus='degraded'
      accessStatus='needs_captive_portal'
    } else if(statusCode===401||statusCode===403) {
      healthStatus='degraded'
      accessStatus='blocked'
    }
    await db.execute(
      `UPDATE dpn_gateway_uplinks SET health_status=$1,access_status=$2,last_health_check_at=$3,updated_at=$3 WHERE id=$4`,
      [healthStatus,accessStatus,now,uplink.id],
    )
    if(healthStatus!==uplink.health_status||accessStatus!==uplink.access_status) {
      await db.execute(
        `INSERT INTO dpn_gateway_events(id,gateway_id,event_type,outcome,details_json,occurred_at)
         VALUES($1,$2,'uplink_health_changed',$3,jsonb_build_object('uplinkId',$4::text,'healthStatus',$5::text,'accessStatus',$6::text,'httpStatus',$7::int),$8)`,
        [randomUUID(),gatewayId,healthStatus==='healthy'?'success':'info',uplink.id,healthStatus,accessStatus,statusCode,now],
      )
    }
    results.push({uplinkId:uplink.id,interfaceName:uplink.interface_name,healthStatus,accessStatus,statusCode})
  }
  return results
}
