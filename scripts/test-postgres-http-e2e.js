import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { initializePostgresDatabase, getPostgresDatabase, closePostgresDatabase } from '../server/database/postgres-connection.js'
import { hashPassword } from '../server/auth/crypto.js'

if(!process.env.DREYPELLA_HQ_DATABASE_URL)throw new Error('PostgreSQL HTTP end-to-end tests require DREYPELLA_HQ_DATABASE_URL.')
if(process.env.CI!=='true')throw new Error('This destructive test harness is restricted to an isolated CI database.')

const port=Number(process.env.DREYPELLA_POSTGRES_E2E_PORT||18789)
const baseUrl='http://127.0.0.1:'+port
const now=new Date().toISOString()
const suffix=randomUUID()
const ownerId=randomUUID(),staffId=randomUUID()
const ownerRoleId='e2e-reader-'+suffix
const staffRoleId='e2e-no-permissions-'+suffix
const ownerEmail='postgres-http-owner-'+suffix+'@example.invalid'
const staffEmail='postgres-http-staff-'+suffix+'@example.invalid'
const ownerPassword='Postgres-HTTP-Owner-Password-123!'
const staffPassword='Postgres-HTTP-Staff-Password-123!'
let serverProcess
let serverOutput=''

async function createFixtures() {
  await initializePostgresDatabase({applicationName:'dreypella-hq-postgres-http-e2e-setup',maxConnections:3})
  const db=getPostgresDatabase()
  const ownerCredentials=hashPassword(ownerPassword),staffCredentials=hashPassword(staffPassword)
  try {
    for(const permission of ['departments.read','workforce.read']) {
      const exists=await db.one('SELECT id FROM permissions WHERE id=$1',[permission])
      assert.ok(exists,'Required PostgreSQL permission is missing: '+permission)
    }
    await db.execute(
      `INSERT INTO roles(id,name,description,is_system_role,created_at)
       VALUES($1,$2,'Disposable PostgreSQL HTTP test role',FALSE,$3),($4,$5,'Disposable no-permission test role',FALSE,$3)`,
      [ownerRoleId,'E2E Reader '+suffix,now,staffRoleId,'E2E No Permissions '+suffix],
    )
    await db.execute(
      `INSERT INTO role_permissions(role_id,permission_id,granted_at)
       VALUES($1,'departments.read',$2),($1,'workforce.read',$2),($1,'dpn.read',$2),($1,'dpn.manage',$2),($1,'connect.manage',$2),($1,'connect.meetings.manage',$2),($1,'investment.intelligence.read',$2),($1,'investment.intelligence.manage',$2),($1,'investment.intelligence.approve',$2)`,
      [ownerRoleId,now],
    )
    await db.execute(
      `INSERT INTO role_permissions(role_id,permission_id,granted_at)
       VALUES($1,'investment.intelligence.approve',$2)`,
      [staffRoleId,now],
    )
    await db.execute(
      `INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
       VALUES($1,$2,'PostgreSQL HTTP E2E Owner',$3,$4,'scrypt','active',FALSE,$5,$5),
             ($6,$7,'PostgreSQL HTTP E2E Staff',$8,$9,'scrypt','active',FALSE,$5,$5)`,
      [ownerId,ownerEmail,ownerCredentials.hash,ownerCredentials.salt,now,staffId,staffEmail,staffCredentials.hash,staffCredentials.salt],
    )
    await db.execute(
      `INSERT INTO user_roles(user_id,role_id,granted_at)
       VALUES($1,$2,$3),($4,$5,$3)`,
      [ownerId,ownerRoleId,now,staffId,staffRoleId],
    )
  } finally {
    await closePostgresDatabase()
  }
}

function startServer() {
  serverOutput=''
  serverProcess=spawn(process.execPath,['server/index.js'],{
    cwd:process.cwd(),
    env:{
      ...process.env,
      CI:'true',
      NODE_ENV:'test',
      DREYPELLA_HOST:'127.0.0.1',
      PORT:String(port),
      DREYPELLA_COOKIE_SECURE:'false',
      DREYPELLA_RATE_LIMIT_MAX:'200',
      DREYPELLA_LOGIN_RATE_LIMIT_MAX:'20',
    },
    stdio:['ignore','pipe','pipe'],
  })
  serverProcess.stdout.on('data',chunk=>{serverOutput+=chunk.toString()})
  serverProcess.stderr.on('data',chunk=>{serverOutput+=chunk.toString()})
  return serverProcess
}

async function waitForServer(child) {
  for(let attempt=0;attempt<40;attempt++) {
    if(child.exitCode!==null||child.signalCode!==null)throw new Error('PostgreSQL server exited before readiness. '+serverOutput)
    try {
      const response=await fetch(baseUrl+'/api/health')
      if(response.status===200) {
        const body=await response.json()
        if(body.database==='postgresql')return
      }
    } catch {}
    await delay(250)
  }
  throw new Error('PostgreSQL server did not become ready. '+serverOutput)
}

async function stopServer() {
  if(!serverProcess)return
  const child=serverProcess
  serverProcess=null
  if(child.exitCode!==null||child.signalCode!==null)return
  const exited=new Promise(resolve=>child.once('exit',resolve))
  child.kill('SIGTERM')
  await exited
}

async function login(email,password) {
  const response=await fetch(baseUrl+'/api/auth/login',{
    method:'POST',
    headers:{Origin:baseUrl,'Content-Type':'application/json'},
    body:JSON.stringify({email,password}),
  })
  assert.equal(response.status,200,await response.text())
  const setCookie=response.headers.get('set-cookie')
  assert.ok(setCookie,'Login must issue an HTTP-only session cookie.')
  return setCookie.split(';')[0]
}

async function cleanupFixtures() {
  // PostgreSQL E2E fixtures are intentionally retained in the disposable CI database because immutable audit records and conversation/device references are append-only.
}

try {
  await createFixtures()
  const child=startServer()
  await waitForServer(child)

  const anonymous=await fetch(baseUrl+'/api/departments')
  assert.equal(anonymous.status,401,'Unauthenticated business-module access must be rejected.')

  const ownerCookie=await login(ownerEmail,ownerPassword)
  const sessionBefore=await fetch(baseUrl+'/api/auth/session',{headers:{Cookie:ownerCookie}})
  assert.equal(sessionBefore.status,200)
  const sessionBody=await sessionBefore.json()
  assert.equal(sessionBody.authenticated,true)
  assert.equal(sessionBody.user.email,ownerEmail)
  assert.ok(sessionBody.user.permissions.includes('departments.read'))

  const departments=await fetch(baseUrl+'/api/departments',{headers:{Cookie:ownerCookie}})
  assert.equal(departments.status,200,'An authorized test owner must access the PostgreSQL departments module.')
  assert.ok(Array.isArray((await departments.json()).departments))

  const positions=await fetch(baseUrl+'/api/workforce/positions',{headers:{Cookie:ownerCookie}})
  assert.equal(positions.status,200,'The authorized test owner must access the PostgreSQL workforce module.')
  assert.ok(Array.isArray((await positions.json()).positions))

  const jsonPost=async(path,cookie,body)=>fetch(baseUrl+path,{
    method:'POST',headers:{Origin:baseUrl,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(body),
  })
  const serverPublicKey=Buffer.alloc(32,7).toString('base64')
  const gatewayResponse=await jsonPost('/api/dpn/gateways',ownerCookie,{
    gatewayCode:'e2e-'+suffix.slice(0,12),displayName:'E2E DPN Gateway',regionCode:'NG-LAG',
    endpointHost:'gateway.example.invalid',wireguardInterface:'dpn0',wireguardListenPort:51820,
    serverPublicKey,tunnelNetworkCidr:'10.88.0.0/24',
  })
  const gateway=await gatewayResponse.json()
  assert.equal(gatewayResponse.status,201,JSON.stringify(gateway))
  const policyResponse=await jsonPost('/api/dpn/policies',ownerCookie,{
    policyCode:'e2e-policy-'+suffix.slice(0,12),name:'E2E Employee Access',
    allowedServices:['hq'],allowedRoutes:['10.88.0.0/24'],splitTunnel:true,
  })
  const policy=await policyResponse.json()
  assert.equal(policyResponse.status,201,JSON.stringify(policy))
  const activatePolicy=await jsonPost('/api/dpn/policies/'+policy.id+'/activate',ownerCookie,{})
  const activatedPolicy=await activatePolicy.json()
  assert.equal(activatePolicy.status,200,JSON.stringify(activatedPolicy))
  const devicePublicKey=Buffer.alloc(32,9).toString('base64')
  const enroll=await jsonPost('/api/dpn/devices',ownerCookie,{
    deviceName:'E2E Android Device',platform:'android',publicKey:devicePublicKey,
  })
  const device=await enroll.json()
  assert.equal(enroll.status,201,JSON.stringify(device))
  assert.equal(device.status,'pending')
  const approve=await jsonPost('/api/dpn/devices/'+device.id+'/approve',ownerCookie,{
    gatewayId:gateway.id,policyId:policy.id,tunnelAddress:'10.88.0.2/32',reason:'CI device provisioning test',
  })
  const approvedDevice=await approve.json()
  assert.equal(approve.status,200,JSON.stringify(approvedDevice))
  assert.equal(approvedDevice.status,'approved')
  const uplink=await jsonPost('/api/dpn/gateways/'+gateway.id+'/uplinks',ownerCookie,{
    uplinkCode:'free-wifi-'+suffix.slice(0,8),displayName:'Permitted Free Wi-Fi Test',
    sourceType:'free_public_wifi',interfaceName:'wlan0',costClass:'free',termsAccepted:true,metered:false,
  })
  const uplinkBody=await uplink.json()
  assert.equal(uplink.status,201,JSON.stringify(uplinkBody))
  const dpnOverview=await fetch(baseUrl+'/api/dpn',{headers:{Cookie:ownerCookie}})
  assert.equal(dpnOverview.status,200)
  const dpnData=await dpnOverview.json()
  assert.ok(dpnData.gateways.some(item=>item.id===gateway.id))
  assert.ok(dpnData.devices.some(item=>item.id===device.id&&item.status==='approved'))
  assert.ok(dpnData.uplinks.some(item=>item.gatewayId===gateway.id&&item.costClass==='free'))
  const revoke=await jsonPost('/api/dpn/devices/'+device.id+'/revoke',ownerCookie,{reason:'CI revoke test'})
  const revokedDevice=await revoke.json()
  assert.equal(revoke.status,200,JSON.stringify(revokedDevice))
  assert.equal(revokedDevice.status,'revoked')

  const staffCookie=await login(staffEmail,staffPassword)
  const investmentAssetResponse=await jsonPost('/api/investment-intelligence/assets',ownerCookie,{
    symbol:'E2E'+suffix.slice(0,8).toUpperCase(),displayName:'E2E Investment Asset',
    assetClass:'equity',exchangeCode:'TEST',marketRegion:'NG',quoteCurrency:'USD',
  })
  const investmentAsset=await investmentAssetResponse.json()
  assert.equal(investmentAssetResponse.status,201,JSON.stringify(investmentAsset))
  const researchResponse=await jsonPost('/api/investment-intelligence/research',ownerCookie,{
    assetId:investmentAsset.id,title:'E2E research note',thesis:'Test-only evidence-backed research note.',
    fundamentalAnalysis:{revenueTrend:'not supplied'},technicalAnalysis:{indicators:[]},riskAnalysis:{risk:'test only'},
    sourceEvidence:[{source:'CI fixture'}],confidence:50,dataAsOf:new Date().toISOString(),
  })
  const researchNote=await researchResponse.json()
  assert.equal(researchResponse.status,201,JSON.stringify(researchNote))
  const decisionResponse=await jsonPost('/api/investment-intelligence/decisions',ownerCookie,{
    assetId:investmentAsset.id,researchNoteId:researchNote.id,action:'monitor',riskLevel:'moderate',
    rationale:'CI test decision; no trading action requested.',
  })
  const investmentDecision=await decisionResponse.json()
  assert.equal(decisionResponse.status,201,JSON.stringify(investmentDecision))
  assert.equal(investmentDecision.status,'pending_approval')
  assert.equal(investmentDecision.executionReference,null)
  const selfReview=await jsonPost('/api/investment-intelligence/decisions/'+investmentDecision.id+'/review',ownerCookie,{
    decision:'approve',reason:'Self-approval must be blocked.',
  })
  assert.equal(selfReview.status,403,'An investment decision requester must not approve their own decision.')
  const reviewerResponse=await jsonPost('/api/investment-intelligence/decisions/'+investmentDecision.id+'/review',staffCookie,{
    decision:'approve',reason:'Independent CI reviewer approval.',
  })
  const reviewedDecision=await reviewerResponse.json()
  assert.equal(reviewerResponse.status,200,JSON.stringify(reviewedDecision))
  assert.equal(reviewedDecision.status,'approved')
  assert.equal(reviewedDecision.executionReference,null)
  const valuationResponse=await jsonPost('/api/investment-intelligence/valuations',ownerCookie,{
    assetId:investmentAsset.id,methodology:'CI manual test',fairValue:10,valuationCurrency:'USD',
    dataAsOf:new Date().toISOString(),assumptions:{manual:true},sourceEvidence:[{source:'CI fixture'}],
  })
  assert.equal(valuationResponse.status,201,await valuationResponse.text())
  const observationResponse=await jsonPost('/api/investment-intelligence/observations',ownerCookie,{
    assetId:investmentAsset.id,sourceCode:'ci_manual',sourceReference:'fixture:'+suffix,price:9.99,
    quoteCurrency:'USD',observedAt:new Date().toISOString(),staleAfter:new Date(Date.now()+60*60*1000).toISOString(),
    rawEvidence:{fixture:true},
  })
  assert.equal(observationResponse.status,201,await observationResponse.text())
  const watchlistResponse=await jsonPost('/api/investment-intelligence/watchlists',ownerCookie,{name:'E2E private watchlist'})
  const watchlist=await watchlistResponse.json()
  assert.equal(watchlistResponse.status,201,JSON.stringify(watchlist))
  const watchlistItemResponse=await jsonPost('/api/investment-intelligence/watchlists/'+watchlist.id+'/items',ownerCookie,{assetId:investmentAsset.id,notes:'CI only'})
  assert.equal(watchlistItemResponse.status,201,await watchlistItemResponse.text())
  const investmentOverview=await fetch(baseUrl+'/api/investment-intelligence',{headers:{Cookie:ownerCookie}})
  assert.equal(investmentOverview.status,200)
  assert.ok((await investmentOverview.json()).assets.some(item=>item.id===investmentAsset.id))

  const conversationResponse=await jsonPost('/api/connect/conversations',ownerCookie,{
    conversationType:'group',name:'E2E Team Channel',description:'Disposable PostgreSQL messaging test',memberIds:[staffId],
  })
  const conversation=await conversationResponse.json()
  assert.equal(conversationResponse.status,201,JSON.stringify(conversation))
  const messageResponse=await jsonPost('/api/connect/conversations/'+conversation.id+'/messages',ownerCookie,{body:'PostgreSQL-backed Connect message'})
  const message=await messageResponse.json()
  assert.equal(messageResponse.status,201,JSON.stringify(message))
  const messageList=await fetch(baseUrl+'/api/connect/conversations/'+conversation.id+'/messages',{headers:{Cookie:staffCookie}})
  assert.equal(messageList.status,200)
  assert.ok((await messageList.json()).messages.some(item=>item.id===message.id))
  const meetingStart=new Date(Date.now()+60*60*1000).toISOString()
  const meetingEnd=new Date(Date.now()+2*60*60*1000).toISOString()
  const meetingResponse=await jsonPost('/api/connect/meetings',ownerCookie,{
    title:'E2E Team Meeting',description:'Scheduled-only test; no media provider is enabled.',
    scheduledStart:meetingStart,scheduledEnd:meetingEnd,participantIds:[staffId],conversationId:conversation.id,
  })
  const meeting=await meetingResponse.json()
  assert.equal(meetingResponse.status,201,JSON.stringify(meeting))
  assert.equal(meeting.provider,'unconfigured')
  assert.equal(meeting.recordingStatus,'disabled')
  const meetingList=await fetch(baseUrl+'/api/connect/my-meetings',{headers:{Cookie:staffCookie}})
  assert.equal(meetingList.status,200)
  assert.ok((await meetingList.json()).meetings.some(item=>item.id===meeting.id))
  const meetingResponseAction=await jsonPost('/api/connect/meetings/'+meeting.id+'/respond',staffCookie,{attendanceStatus:'accepted'})
  assert.equal(meetingResponseAction.status,200,await meetingResponseAction.text())

  const denied=await fetch(baseUrl+'/api/departments',{headers:{Cookie:staffCookie}})
  assert.equal(denied.status,403,'Authenticated users without the module permission must be rejected.')
  const dpnDenied=await fetch(baseUrl+'/api/dpn',{headers:{Cookie:staffCookie}})
  assert.equal(dpnDenied.status,403,'DPN inventory must require the DPN read permission.')
  const dpnManageDenied=await jsonPost('/api/dpn/gateways',staffCookie,{gatewayCode:'denied-'+suffix.slice(0,8)})
  assert.equal(dpnManageDenied.status,403,'DPN gateway creation must require DPN management permission.')
  const connectManageDenied=await jsonPost('/api/connect/conversations',staffCookie,{conversationType:'group',name:'Unauthorized'})
  assert.equal(connectManageDenied.status,403,'Conversation creation must require Connect management permission.')
  const investmentReadDenied=await fetch(baseUrl+'/api/investment-intelligence',{headers:{Cookie:staffCookie}})
  assert.equal(investmentReadDenied.status,403,'Investment intelligence reads must require the read permission.')
  const investmentManageDenied=await jsonPost('/api/investment-intelligence/assets',staffCookie,{symbol:'DENIED',displayName:'Denied',assetClass:'equity',quoteCurrency:'USD'})
  assert.equal(investmentManageDenied.status,403,'Investment asset creation must require management permission.')

  await stopServer()
  const restarted=startServer()
  await waitForServer(restarted)
  const persistedSession=await fetch(baseUrl+'/api/auth/session',{headers:{Cookie:ownerCookie}})
  assert.equal(persistedSession.status,200,'PostgreSQL sessions must survive an application process restart.')
  assert.equal((await persistedSession.json()).user.email,ownerEmail)
  const persistedBusinessData=await fetch(baseUrl+'/api/departments',{headers:{Cookie:ownerCookie}})
  assert.equal(persistedBusinessData.status,200,'PostgreSQL business-module access must survive an application process restart.')
  const persistedInvestment=await fetch(baseUrl+'/api/investment-intelligence',{headers:{Cookie:ownerCookie}})
  assert.equal(persistedInvestment.status,200,'Investment intelligence must persist across application restart.')
  const persistedInvestmentData=await persistedInvestment.json()
  assert.ok(persistedInvestmentData.assets.some(item=>item.id===investmentAsset.id))
  assert.ok(persistedInvestmentData.decisions.some(item=>item.id===investmentDecision.id&&item.status==='approved'&&item.executionReference===null))

  const logout=await fetch(baseUrl+'/api/auth/logout',{method:'POST',headers:{Origin:baseUrl,Cookie:ownerCookie}})
  assert.equal(logout.status,200)
  const afterLogout=await fetch(baseUrl+'/api/auth/session',{headers:{Cookie:ownerCookie}})
  assert.equal(afterLogout.status,401,'Logout must revoke the PostgreSQL session.')

  console.log('PostgreSQL HTTP E2E passed: login, session cookie, permission allow/deny, business-module access, restart persistence and logout.')
} finally {
  await stopServer()
  await cleanupFixtures()
}
