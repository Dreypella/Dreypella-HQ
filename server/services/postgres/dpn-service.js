import { createHash, randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { getPostgresDatabase } from '../../database/postgres-connection.js'

const KEY_PATTERN=/^[A-Za-z0-9+/]{43}=$/
const DEVICE_PLATFORMS=new Set(['android','ios','windows','macos','linux','other'])
const UPLINK_TYPES=new Set(['free_public_wifi','community_network','institution_wifi','employee_authorized','company_funded_mobile','carrier_sponsored','other_authorized'])
const COST_CLASSES=new Set(['free','employee_paid','company_paid','sponsored','unknown'])

function requirePermission(identity,permission) {
  if(!identity?.user?.id)throw new TypeError('Authenticated user identity is required.')
  if(!Array.isArray(identity.user.permissions)||!identity.user.permissions.includes(permission)) {
    throw Object.assign(new Error('Permission denied.'),{status:403})
  }
  return identity.user.id
}

function requiredText(value,label,max=120) {
  if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw new TypeError(label+' is required and must be no longer than '+max+' characters.')
  return value.trim()
}

function validatePublicKey(value,label='WireGuard public key') {
  if(typeof value!=='string'||!KEY_PATTERN.test(value)||Buffer.from(value,'base64').length!==32)throw new TypeError(label+' must be a valid 32-byte WireGuard public key.')
  return value
}

function publicKeyFingerprint(publicKey) {
  return 'sha256:'+createHash('sha256').update(Buffer.from(publicKey,'base64')).digest('hex')
}

function validateInterface(value,label='WireGuard interface') {
  if(typeof value!=='string'||!/^[A-Za-z0-9_.-]{1,15}$/.test(value))throw new TypeError(label+' is invalid.')
  return value
}

function validateTunnelAddress(value) {
  if(typeof value!=='string')throw new TypeError('A device tunnel address is required.')
  const [address,prefixText,...extra]=value.split('/')
  const family=isIP(address),prefix=Number(prefixText)
  if(extra.length||!family||!Number.isInteger(prefix)||prefix!==(family===4?32:128))throw new TypeError('Device tunnel addresses must use a single-host /32 or /128 prefix.')
  return value
}

function validateStringArray(value,label,{max=30,pattern=/^[a-z][a-z0-9_-]{0,31}$/}={}) {
  if(!Array.isArray(value)||value.length>max||value.some(item=>typeof item!=='string'||!pattern.test(item)))throw new TypeError(label+' must be an array of at most '+max+' valid values.')
  return [...new Set(value)]
}

async function appendDpnEvent(db,{deviceId=null,gatewayId=null,actorId,eventType,outcome='success',details={},now}) {
  await db.execute(
    `INSERT INTO dpn_connection_events(id,device_id,gateway_id,actor_type,actor_id,event_type,outcome,details_json,occurred_at)
     VALUES($1,$2,$3,'human',$4,$5,$6,$7::jsonb,$8)`,
    [randomUUID(),deviceId,gatewayId,actorId,eventType,outcome,JSON.stringify(details),now],
  )
}

export async function getDpnOverview(identity) {
  requirePermission(identity,'dpn.read')
  const db=getPostgresDatabase()
  const [gateways,devices,policies,uplinks]=await Promise.all([
    db.many(`SELECT id,gateway_code AS "gatewayCode",display_name AS "displayName",region_code AS "regionCode",
      endpoint_host AS "endpointHost",status,wireguard_interface AS "wireguardInterface",
      wireguard_listen_port AS "wireguardListenPort",tunnel_network_cidr::text AS "tunnelNetworkCidr",
      last_heartbeat_at AS "lastHeartbeatAt",created_at AS "createdAt"
      FROM dpn_gateways ORDER BY region_code,gateway_code`),
    db.many(`SELECT d.id,d.user_id AS "userId",u.display_name AS "userName",d.device_name AS "deviceName",
      d.platform,d.public_key_fingerprint AS "publicKeyFingerprint",d.gateway_id AS "gatewayId",
      d.tunnel_address::text AS "tunnelAddress",d.status,d.approved_at AS "approvedAt",
      d.revoked_at AS "revokedAt",d.last_seen_at AS "lastSeenAt",d.created_at AS "createdAt"
      FROM dpn_devices d JOIN users u ON u.id=d.user_id ORDER BY d.created_at DESC`),
    db.many(`SELECT id,policy_code AS "policyCode",name,description,status,
      allowed_services_json AS "allowedServices",allowed_routes_json AS "allowedRoutes",
      split_tunnel AS "splitTunnel",created_at AS "createdAt",updated_at AS "updatedAt"
      FROM dpn_access_policies ORDER BY name`),
    db.many(`SELECT id,gateway_id AS "gatewayId",uplink_code AS "uplinkCode",display_name AS "displayName",
      source_type AS "sourceType",interface_name AS "interfaceName",cost_class AS "costClass",
      access_status AS "accessStatus",health_status AS "healthStatus",priority,metered,
      last_health_check_at AS "lastHealthCheckAt",created_at AS "createdAt"
      FROM dpn_gateway_uplinks ORDER BY priority,display_name`),
  ])
  return {gateways,devices,policies,uplinks}
}

export async function enrollDpnDevice(input,identity) {
  const userId=requiredText(identity?.user?.id,'Authenticated user ID',120)
  const deviceName=requiredText(input?.deviceName,'Device name')
  const platform=String(input?.platform||'other')
  if(!DEVICE_PLATFORMS.has(platform))throw new TypeError('Select a supported device platform.')
  const publicKey=validatePublicKey(input?.publicKey)
  const fingerprint=publicKeyFingerprint(publicKey)
  const id=randomUUID(),now=new Date().toISOString(),db=getPostgresDatabase()
  await db.transaction(async tx=>{
    await tx.execute(
      `INSERT INTO dpn_devices(id,user_id,device_name,platform,public_key,public_key_fingerprint,status,metadata_json,created_at,updated_at)
       VALUES($1,$2,$3,$4,$5,$6,'pending','{}'::jsonb,$7,$7)`,
      [id,userId,deviceName,platform,publicKey,fingerprint,now],
    )
    await appendDpnEvent(tx,{deviceId:id,actorId:userId,eventType:'device_enrollment_requested',outcome:'info',details:{platform,publicKeyFingerprint:fingerprint},now})
  })
  return {id,deviceName,platform,publicKeyFingerprint:fingerprint,status:'pending',createdAt:now}
}

export async function createDpnGateway(input,identity) {
  const actorId=requirePermission(identity,'dpn.manage')
  const gatewayCode=requiredText(input?.gatewayCode,'Gateway code',48)
  if(!/^[A-Za-z0-9_-]{2,48}$/.test(gatewayCode))throw new TypeError('Gateway code may contain only letters, numbers, underscores and hyphens.')
  const displayName=requiredText(input?.displayName,'Gateway display name')
  const regionCode=requiredText(input?.regionCode,'Gateway region',24).toUpperCase()
  const endpointHost=requiredText(input?.endpointHost,'Gateway endpoint host',253)
  if(!(isIP(endpointHost)||/^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*$/.test(endpointHost)))throw new TypeError('Gateway endpoint must be an IP address or DNS hostname.')
  const wireguardInterface=validateInterface(input?.wireguardInterface)
  const listenPort=Number(input?.wireguardListenPort)
  if(!Number.isInteger(listenPort)||listenPort<1024||listenPort>65535)throw new TypeError('WireGuard listen port must be between 1024 and 65535.')
  const serverPublicKey=validatePublicKey(input?.serverPublicKey,'Server WireGuard public key')
  const tunnelNetworkCidr=requiredText(input?.tunnelNetworkCidr,'Gateway tunnel network',64)
  const db=getPostgresDatabase(),id=randomUUID(),now=new Date().toISOString()
  await db.one('SELECT $1::cidr AS network',[tunnelNetworkCidr])
  await db.transaction(async tx=>{
    await tx.execute(
      `INSERT INTO dpn_gateways(id,gateway_code,display_name,region_code,endpoint_host,public_key_fingerprint,status,
       wireguard_interface,wireguard_listen_port,server_public_key,tunnel_network_cidr,created_by,created_at,updated_at)
       VALUES($1,$2,$3,$4,$5,$6,'provisioning',$7,$8,$9,$10::cidr,$11,$12,$12)`,
      [id,gatewayCode,displayName,regionCode,endpointHost,publicKeyFingerprint(serverPublicKey),wireguardInterface,listenPort,serverPublicKey,tunnelNetworkCidr,actorId,now],
    )
    await appendDpnEvent(tx,{gatewayId:id,actorId,eventType:'gateway_registered',details:{gatewayCode,regionCode,wireguardInterface},now})
  })
  return {id,gatewayCode,displayName,regionCode,endpointHost,wireguardInterface,wireguardListenPort:listenPort,tunnelNetworkCidr,status:'provisioning',createdAt:now}
}

export async function createDpnAccessPolicy(input,identity) {
  const actorId=requirePermission(identity,'dpn.manage')
  const policyCode=requiredText(input?.policyCode,'Policy code',48)
  if(!/^[A-Za-z0-9_-]{2,48}$/.test(policyCode))throw new TypeError('Policy code may contain only letters, numbers, underscores and hyphens.')
  const name=requiredText(input?.name,'Policy name')
  const description=typeof input?.description==='string'?input.description.trim().slice(0,2000):''
  const allowedServices=validateStringArray(input?.allowedServices??[],'Allowed services')
  const allowedRoutes=validateStringArray(input?.allowedRoutes??[],'Allowed routes',{pattern:/^[0-9A-Fa-f:.]+\/[0-9]{1,3}$/})
  const splitTunnel=input?.splitTunnel!==false
  const id=randomUUID(),now=new Date().toISOString(),db=getPostgresDatabase()
  for(const route of allowedRoutes)await db.one('SELECT $1::cidr AS route',[route])
  await db.transaction(async tx=>{
    await tx.execute(
      `INSERT INTO dpn_access_policies(id,policy_code,name,description,status,allowed_services_json,allowed_routes_json,split_tunnel,created_by,updated_by,created_at,updated_at)
       VALUES($1,$2,$3,$4,'draft',$5::jsonb,$6::jsonb,$7,$8,$8,$9,$9)`,
      [id,policyCode,name,description,JSON.stringify(allowedServices),JSON.stringify(allowedRoutes),splitTunnel,actorId,now],
    )
    await appendDpnEvent(tx,{actorId,eventType:'access_policy_created',outcome:'info',details:{policyCode},now})
  })
  return {id,policyCode,name,description,status:'draft',allowedServices,allowedRoutes,splitTunnel,createdAt:now}
}

export async function activateDpnAccessPolicy(policyId,identity) {
  const actorId=requirePermission(identity,'dpn.manage')
  const id=requiredText(policyId,'Policy ID',120),db=getPostgresDatabase(),now=new Date().toISOString()
  return db.transaction(async tx=>{
    const policy=await tx.one('SELECT id,policy_code,name,status FROM dpn_access_policies WHERE id=$1 FOR UPDATE',[id])
    if(!policy)throw new TypeError('DPN access policy not found.')
    if(policy.status==='retired')throw new TypeError('A retired DPN policy cannot be activated.')
    await tx.execute("UPDATE dpn_access_policies SET status='active',updated_by=$1,updated_at=$2 WHERE id=$3",[actorId,now,id])
    await appendDpnEvent(tx,{actorId,eventType:'access_policy_activated',details:{policyCode:policy.policy_code},now})
    return {...policy,status:'active'}
  })
}

export async function approveDpnDevice(input,identity) {
  const actorId=requirePermission(identity,'dpn.manage')
  const deviceId=requiredText(input?.deviceId,'Device ID',120)
  const gatewayId=requiredText(input?.gatewayId,'Gateway ID',120)
  const policyId=requiredText(input?.policyId,'Policy ID',120)
  const tunnelAddress=validateTunnelAddress(input?.tunnelAddress)
  const db=getPostgresDatabase(),now=new Date().toISOString()
  return db.transaction(async tx=>{
    const device=await tx.one('SELECT id,status FROM dpn_devices WHERE id=$1 FOR UPDATE',[deviceId])
    if(!device)throw new TypeError('DPN device not found.')
    if(!['pending','blocked'].includes(device.status))throw new TypeError('Only pending or blocked DPN devices can be approved.')
    const gateway=await tx.one(
      `SELECT id,gateway_code,tunnel_network_cidr,wireguard_interface,server_public_key,endpoint_host,status
       FROM dpn_gateways WHERE id=$1 AND status<>'retired' FOR UPDATE`,
      [gatewayId],
    )
    if(!gateway||!gateway.tunnel_network_cidr||!gateway.wireguard_interface||!gateway.server_public_key||!gateway.endpoint_host)throw new TypeError('A fully configured, non-retired DPN gateway is required.')
    const address=await tx.one('SELECT ($1::inet <<= $2::cidr) AS in_network',[tunnelAddress,gateway.tunnel_network_cidr])
    if(address?.in_network!==true)throw new TypeError('The device tunnel address is outside the gateway tunnel network.')
    const policy=await tx.one("SELECT id,policy_code FROM dpn_access_policies WHERE id=$1 AND status='active' FOR SHARE",[policyId])
    if(!policy)throw new TypeError('An active DPN access policy is required.')
    await tx.execute(
      `UPDATE dpn_devices SET gateway_id=$1,tunnel_address=$2::inet,status='approved',approved_by=$3,approved_at=$4,
       revoked_by=NULL,revoked_at=NULL,updated_at=$4 WHERE id=$5`,
      [gatewayId,tunnelAddress,actorId,now,deviceId],
    )
    await tx.execute(
      `INSERT INTO dpn_device_policy_grants(id,device_id,policy_id,granted_by,granted_at,reason)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [randomUUID(),deviceId,policyId,actorId,now,requiredText(input?.reason||'Approved by authorized administrator','Approval reason',500)],
    )
    await appendDpnEvent(tx,{deviceId,gatewayId,actorId,eventType:'device_approved',details:{policyCode:policy.policy_code,tunnelAddress},now})
    return {id:deviceId,gatewayId,policyId,tunnelAddress,status:'approved',approvedBy:actorId,approvedAt:now}
  })
}

export async function revokeDpnDevice(input,identity) {
  const actorId=requirePermission(identity,'dpn.manage')
  const deviceId=requiredText(input?.deviceId,'Device ID',120)
  const reason=requiredText(input?.reason,'Revocation reason',500)
  const db=getPostgresDatabase(),now=new Date().toISOString()
  return db.transaction(async tx=>{
    const device=await tx.one('SELECT id,status,gateway_id FROM dpn_devices WHERE id=$1 FOR UPDATE',[deviceId])
    if(!device)throw new TypeError('DPN device not found.')
    if(device.status==='revoked')throw new TypeError('DPN device is already revoked.')
    await tx.execute("UPDATE dpn_devices SET status='revoked',revoked_by=$1,revoked_at=$2,updated_at=$2 WHERE id=$3",[actorId,now,deviceId])
    await tx.execute(
      `UPDATE dpn_device_policy_grants SET revoked_by=$1,revoked_at=$2,reason=$3
       WHERE device_id=$4 AND revoked_at IS NULL`,
      [actorId,now,reason,deviceId],
    )
    await appendDpnEvent(tx,{deviceId,gatewayId:device.gateway_id,actorId,eventType:'device_revoked',outcome:'blocked',details:{reason},now})
    return {id:deviceId,status:'revoked',revokedBy:actorId,revokedAt:now}
  })
}

export async function registerDpnUplink(input,identity) {
  const actorId=requirePermission(identity,'dpn.manage')
  const gatewayId=requiredText(input?.gatewayId,'Gateway ID',120)
  const uplinkCode=requiredText(input?.uplinkCode,'Uplink code',48)
  if(!/^[A-Za-z0-9_-]{2,48}$/.test(uplinkCode))throw new TypeError('Uplink code may contain only letters, numbers, underscores and hyphens.')
  const displayName=requiredText(input?.displayName,'Uplink display name')
  const sourceType=String(input?.sourceType||'')
  if(!UPLINK_TYPES.has(sourceType))throw new TypeError('Select a supported lawful uplink type.')
  const interfaceName=requiredText(input?.interfaceName,'Network interface name',32)
  if(!/^[A-Za-z0-9_.:-]{1,32}$/.test(interfaceName))throw new TypeError('Network interface name is invalid.')
  const costClass=String(input?.costClass||'unknown')
  if(!COST_CLASSES.has(costClass))throw new TypeError('Select a supported uplink cost class.')
  if(input?.termsAccepted!==true)throw new TypeError('The network terms must be accepted before registering this uplink.')
  const ownerPermissionRequired=['institution_wifi','employee_authorized'].includes(sourceType)
  if(ownerPermissionRequired&&input?.ownerPermissionConfirmed!==true)throw new TypeError('The network owner must explicitly authorize this uplink.')
  const now=new Date().toISOString(),id=randomUUID(),db=getPostgresDatabase()
  const gateway=await db.one("SELECT id FROM dpn_gateways WHERE id=$1 AND status<>'retired'",[gatewayId])
  if(!gateway)throw new TypeError('A registered, non-retired DPN gateway is required.')
  await db.transaction(async tx=>{
    await tx.execute(
      `INSERT INTO dpn_gateway_uplinks(id,gateway_id,uplink_code,display_name,source_type,interface_name,cost_class,
       access_status,health_status,terms_accepted_at,owner_permission_verified_at,priority,metered,created_at,updated_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,'authorized','unknown',$8,$9,$10,$11,$8,$8)`,
      [id,gatewayId,uplinkCode,displayName,sourceType,interfaceName,costClass,now,ownerPermissionRequired?now:null,
        Number.isInteger(input?.priority)&&input.priority>=1&&input.priority<=10000?input.priority:100,input?.metered!==false],
    )
    await appendDpnEvent(tx,{gatewayId,actorId,eventType:'authorized_uplink_registered',outcome:'info',details:{uplinkCode,sourceType,costClass},now})
  })
  return {id,gatewayId,uplinkCode,displayName,sourceType,interfaceName,costClass,accessStatus:'authorized',healthStatus:'unknown',createdAt:now}
}


export async function listMyDpnDevices(identity) {
  const userId=requiredText(identity?.user?.id,'Authenticated user ID',120)
  const db=getPostgresDatabase()
  return db.many(
    `SELECT d.id,d.device_name AS "deviceName",d.platform,d.public_key_fingerprint AS "publicKeyFingerprint",
      d.status,d.tunnel_address::text AS "tunnelAddress",g.gateway_code AS "gatewayCode",
      d.approved_at AS "approvedAt",d.revoked_at AS "revokedAt",d.last_seen_at AS "lastSeenAt",d.created_at AS "createdAt"
      FROM dpn_devices d LEFT JOIN dpn_gateways g ON g.id=d.gateway_id
      WHERE d.user_id=$1 ORDER BY d.created_at DESC`,
    [userId],
  )
}
