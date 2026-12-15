import { createLiveVoiceSession } from '../services/realtime-voice-service.js'
import { listBoardroomEligibleAttendees, createBoardroomMeeting, listBoardroomMeetings, getBoardroomMeeting, setBoardroomMeetingStatus, updateBoardroomAttendance, updateBoardroomAgendaStatus, createBoardroomResolution, castBoardroomVote, finalizeBoardroomMeeting } from '../services/boardroom-service.js'
import { changePassword, login, logout } from '../auth/auth-service.js'
import { createStaffAccount, listAssignablePermissions, listManagedUsers, listStaffDepartmentMemberships, resetStaffPassword, setStaffAccountStatus, updateStaffDepartmentMemberships, updateStaffPermissions } from '../services/user-admin-service.js'
import { authenticateSession } from '../auth/session-service.js'
import { sendJson } from '../services/http-response.js'
import { getClientAddress } from '../middleware/client-address.js'
import {
  listDepartments,
  listWorkforcePositions,
} from '../services/organization-service.js'
import { assignTask, assignTaskToAiEmployee, createTask, getTask, listEligibleTaskAssignees, listEligibleAiTaskAssignees, listTasks, transitionTask, runAssignedAiTaskDraft, listAiTaskRuns } from '../services/task-service.js'
import { assignIntervention, cancelIntervention, createIntervention, listEligibleInterventionAssignees, listInterventions, resolveIntervention } from '../services/human-intervention-service.js'
import { createWorkspaceRecord, getWorkspaceRecord, listWorkspaceRecordEvents, listWorkspaceRecords, updateWorkspaceRecord, createHqApproval, listHqApprovals, decideHqApproval, listHqNotifications, markHqNotificationRead, listHqAuditEvents, listAiEmployees, createAiEmployee, setAiEmployeeStatus, listAiAgentPolicies, saveAiAgentPolicy, reviewAiAgentPolicy, listAssistantMessages, submitAssistantInstruction, getAssistantProviderStatus, listFinanceAccounts, createFinanceAccount, listFinanceJournalEntries, createFinanceJournalEntry, getFinanceAccountBalances, getFinanceTrialBalance, getFinanceProfitAndLoss, getFinanceBalanceSheet, getFinanceCashFlow, updateFinanceCashFlowClassification, listFinanceBankStatementLines, importFinanceBankStatementLines, reconcileFinanceBankStatementLine, reverseFinanceJournalEntry, listFinancePeriodCloses, closeFinancePeriod } from '../services/workspace-service.js'
import { listTradingBrokerCatalog, listTradingConnections, createTradingConnection, verifyTradingConnection, saveTradingRiskPolicy, activateTradingPolicy, listTradingPolicies, listTradingOrders, createTradingOrder, reviewTradingOrder, listTradingEvents } from '../services/trading-service.js'
import { executeTradingOrder } from '../services/trading-execution-service.js'
import { refreshTradingAccountSnapshot, getTradingRiskEvidence, recordTradingBrokerUpdate, activateTradingEmergencyStop, clearTradingEmergencyStop, refreshTradingInstrumentMetadata, approveTradingPositionBaseline } from '../services/trading-reconciliation-service.js'
import { createOrganizationUnit, createWorkforcePost, createWorkforceAppointment, endWorkforceAppointment, listOrganizationUnits, listWorkforcePosts, listWorkforceAppointments, listEligibleHumanEmployees, reviewWorkforcePosition } from "../services/workforce-service.js"
import { createAiCoordinationPlan, listAiCoordinationPlans, reviewAiCoordinationPlan, runAiCoordinationPlan, synthesizeAiCoordinationPlan } from '../services/ai-coordination-service.js'

const COOKIE_NAME = 'dreypella_hq_session'
const SESSION_SECONDS = 8 * 60 * 60
const MAX_BODY_BYTES = 8 * 1024
const LOGIN_WINDOW_MS = 15 * 60 * 1000
const configuredLoginLimit = Number(process.env.DREYPELLA_LOGIN_RATE_LIMIT_MAX ?? 10)
const LOGIN_MAX_ATTEMPTS = Number.isSafeInteger(configuredLoginLimit) && configuredLoginLimit >= 1 && configuredLoginLimit <= 1000 ? configuredLoginLimit : 10
const loginAttempts = new Map()


function getSessionToken(req) {
  const cookieHeader = req.headers.cookie || ''
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    if (part.slice(0, separator).trim() === COOKIE_NAME) {
      return part.slice(separator + 1).trim()
    }
  }
  return null
}

function sessionCookie(req, token, maxAge) {
  const secure = Boolean(req.socket.encrypted) || process.env.NODE_ENV === 'production' || process.env.DREYPELLA_COOKIE_SECURE === 'true'
  return [
    `${COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAge}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ')
}

function isSameOrigin(req) {
  const origin = req.headers.origin
  const host = req.headers.host
  if (typeof origin !== 'string' || typeof host !== 'string') return false

  try {
    const parsed = new URL(origin)
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.host.toLowerCase() === host.toLowerCase()
    )
  } catch {
    return false
  }
}

function checkLoginLimit(req) {
  const address = getClientAddress(req)
  const now = Date.now()
  let entry = loginAttempts.get(address)

  if (!entry || now - entry.startedAt >= LOGIN_WINDOW_MS) {
    entry = { startedAt: now, count: 0 }
    loginAttempts.set(address, entry)
  }

  entry.count += 1
  return entry.count <= LOGIN_MAX_ATTEMPTS
}

export function cleanupLoginAttempts() {
  const now=Date.now()
  for(const [address,entry] of loginAttempts){
    if(now-entry.startedAt>=LOGIN_WINDOW_MS)loginAttempts.delete(address)
  }
}

function readJsonBody(req,maxBytes=MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const contentType = req.headers['content-type'] || ''
    if (!contentType.toLowerCase().startsWith('application/json')) {
      reject(Object.assign(new Error('Content-Type must be application/json.'), { status: 415 }))
      req.resume()
      return
    }

    let size = 0
    const chunks = []

    req.on('data', chunk => {
      size += chunk.length
      if (size > maxBytes) {
        reject(Object.assign(new Error('Request body is too large.'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })

    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new Error('A JSON object is required.')
        }
        resolve(body)
      } catch {
        reject(Object.assign(new Error('A valid JSON object is required.'), { status: 400 }))
      }
    })

    req.on('error', reject)
  })
}

async function handleLogin(req, res) {
  if (!isSameOrigin(req)) {
    return sendJson(res, 403, { error: 'Cross-origin request blocked.' })
  }

  if (!checkLoginLimit(req)) {
    return sendJson(res, 429, { error: 'Too many login attempts. Try again later.' })
  }

  let body
  try {
    body = await readJsonBody(req)
  } catch (error) {
    return sendJson(res, error.status || 400, { error: error.message })
  }

  if (
    typeof body.email !== 'string' ||
    typeof body.password !== 'string' ||
    body.email.length > 254 ||
    body.password.length > 256
  ) {
    return sendJson(res, 400, { error: 'A valid email and password are required.' })
  }

  try {
    const result = login(body.email, body.password)
    if (!result.success) {
      return sendJson(res, 401, { error: 'Invalid email or password.' })
    }

    return sendJson(res, 200, {
      success: true,
      expiresAt: result.expiresAt,
    }, {
      'Set-Cookie': sessionCookie(req, result.token, SESSION_SECONDS),
    })
  } catch {
    return sendJson(res, 500, { error: 'Login could not be completed.' })
  }
}

function handleSession(req, res) {
  const token = getSessionToken(req)
  const identity = token ? authenticateSession(token) : null

  if (!identity) {
    return sendJson(res, 401, { authenticated: false })
  }

  return sendJson(res, 200, {
    authenticated: true,
    user: identity.user,
    expiresAt: identity.expiresAt,
  })
}

function handleLogout(req, res) {
  if (!isSameOrigin(req)) {
    return sendJson(res, 403, { error: 'Cross-origin request blocked.' })
  }

  const token = getSessionToken(req)
  if (token) logout(token)

  return sendJson(res, 200, { success: true }, {
    'Set-Cookie': sessionCookie(req, '', 0),
  })
}

function handleProtectedRead(req, res, permission, read) {
  const token = getSessionToken(req)
  const identity = token ? authenticateSession(token) : null

  if (!identity) {
    return sendJson(res, 401, { error: 'Authentication required.' })
  }

  const requiredPermissions = Array.isArray(permission) ? permission : [permission]
  if (!requiredPermissions.some(item => identity.user.permissions.includes(item))) {
    return sendJson(res, 403, { error: 'Permission denied.' })
  }

  try {
    const payload = read(identity)
    if (payload === null) return sendJson(res, 404, { error: 'Task not found.' })
    return sendJson(res, 200, payload)
  } catch (error) {
    if (Number.isInteger(error.status)&&error.status>=400&&error.status<500) return sendJson(res,error.status,{error:error.message})
    if (error.message === 'Task not found.') return sendJson(res, 404, { error: 'Task not found.' })
    if (["Organisation unit not found.", "Workforce position not found.", "Reporting post not found.", "Employee identity not found.", "Workforce post not found.", "Workforce appointment not found.", "HQ work item not found.", "HQ approval request not found.", "HQ notification not found.", "AI policy not found.", "Staff account not found.", "Intervention not found.", "Plan not found."].includes(error.message)) return sendJson(res, 404, { error: error.message });
    if (error.code && error.code.startsWith("SQLITE_CONSTRAINT")) return sendJson(res, 409, { error: "The requested change conflicts with an existing record." });

    if (error.message === 'Permission denied.') return sendJson(res, 403, { error: 'Permission denied.' })
    if (error instanceof TypeError) return sendJson(res, 400, { error: error.message })
    throw error
  }
}

async function handleProtectedWrite(req, res, permission, write, successStatus = 200, maxBodyBytes = MAX_BODY_BYTES) {
  if (!isSameOrigin(req)) {
    return sendJson(res, 403, { error: 'Cross-origin request blocked.' })
  }

  const token = getSessionToken(req)
  const identity = token ? authenticateSession(token) : null
  if (!identity) return sendJson(res, 401, { error: 'Authentication required.' })
  const requiredPermissions = Array.isArray(permission) ? permission : [permission]
  if (!requiredPermissions.some(item => identity.user.permissions.includes(item))) {
    return sendJson(res, 403, { error: 'Permission denied.' })
  }

  let body
  try {
    body = await readJsonBody(req,maxBodyBytes)
  } catch (error) {
    return sendJson(res, error.status || 400, { error: error.message })
  }

  try {
    const result=await write(body,identity)
    return sendJson(res, successStatus, result)
  } catch (error) {
    if (error.status===429) return sendJson(res,429,{error:error.message},{'Retry-After':'300'})
    if (Number.isInteger(error.status)&&error.status>=400&&error.status<500) return sendJson(res,error.status,{error:error.message})
    if (error instanceof TypeError) return sendJson(res, 400, { error: error.message })
    if (error.message === 'Task not found.') return sendJson(res, 404, { error: error.message })
    if (["Organisation unit not found.", "Workforce position not found.", "Reporting post not found.", "Employee identity not found.", "Workforce post not found.", "HQ work item not found.", "HQ approval request not found.", "HQ notification not found.", "Plan not found."].includes(error.message)) return sendJson(res, 404, { error: error.message });
    if (error.code && error.code.startsWith("SQLITE_CONSTRAINT")) return sendJson(res, 409, { error: "The requested change conflicts with an existing record." });

    if (error.message === 'Permission denied.') return sendJson(res, 403, { error: error.message })
    if (error.message.startsWith('Transition from ') && error.message.endsWith(' is not allowed.')) {
      return sendJson(res, 409, { error: error.message })
    }
    throw error
  }
}

export async function handleApiRequest(req, res, url) {
  if (url.pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, {
      status: 'ok',
      service: 'Dreypella HQ API',
      environment: process.env.NODE_ENV || 'development',
      timestamp: new Date().toISOString(),
    })
  }

  if (url.pathname === '/api' && req.method === 'GET') {
    return sendJson(res, 200, {
      name: 'Dreypella HQ API',
      version: '0.0.0',
      status: 'available',
      environment: process.env.NODE_ENV || 'development',
    })
  }

  if (url.pathname === '/api/auth/login' && req.method === 'POST') {
    return handleLogin(req, res)
  }

  if (url.pathname === '/api/auth/session' && req.method === 'GET') {
    return handleSession(req, res)
  }

  if (url.pathname === '/api/auth/change-password' && req.method === 'POST') {
    if (!isSameOrigin(req)) return sendJson(res, 403, { error: 'Cross-origin request blocked.' })
    const token = getSessionToken(req)
    const identity = token ? authenticateSession(token) : null
    if (!identity) return sendJson(res, 401, { error: 'Authentication required.' })
    let body
    try { body = await readJsonBody(req) }
    catch (error) { return sendJson(res, error.status || 400, { error: error.message }) }
    try { return sendJson(res, 200, changePassword(body, identity)) }
    catch (error) {
      if (error instanceof TypeError) return sendJson(res, 400, { error: error.message })
      throw error
    }
  }

  if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
    return handleLogout(req, res)
  }

  if (url.pathname === '/api/departments') {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET')
      return sendJson(res, 405, { error: 'Method not allowed.' })
    }
    return handleProtectedRead(req, res, 'departments.read', () => ({
      departments: listDepartments(),
    }))
  }

  if (url.pathname === '/api/workforce/positions') {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET')
      return sendJson(res, 405, { error: 'Method not allowed.' })
    }
    return handleProtectedRead(req, res, 'workforce.read', () => ({
      positions: listWorkforcePositions(),
    }))
  }

  const positionReviewMatch = url.pathname.match(/^\/api\/workforce\/positions\/([^/]+)\/review$/)
  if (positionReviewMatch) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      return sendJson(res, 405, { error: 'Method not allowed.' })
    }
    let positionId
    try {
      positionId = decodeURIComponent(positionReviewMatch[1])
    } catch {
      return sendJson(res, 400, { error: 'Invalid workforce position ID.' })
    }
    return handleProtectedWrite(req, res, 'workforce.positions.approve', (body, identity) => ({
      review: reviewWorkforcePosition(positionId, body, identity),
    }))
  }

  const appointmentEndMatch = url.pathname.match(/^\/api\/workforce\/appointments\/([^/]+)\/end$/)
  if (appointmentEndMatch) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST")
      return sendJson(res, 405, { error: "Method not allowed." })
    }
    let appointmentId
    try { appointmentId = decodeURIComponent(appointmentEndMatch[1]) }
    catch { return sendJson(res, 400, { error: "Invalid workforce appointment ID." }) }
    return handleProtectedWrite(req, res, "workforce.appointments.manage", (body, identity) => ({
      appointment: endWorkforceAppointment(appointmentId, body, identity),
    }))
  }

  if (url.pathname === "/api/workforce/eligible-employees") {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET")
      return sendJson(res, 405, { error: "Method not allowed." })
    }
    return handleProtectedRead(req, res, "workforce.read", () => ({
      employees: listEligibleHumanEmployees(),
    }))
  }

  if (url.pathname === "/api/workforce/units" || url.pathname === "/api/workforce/posts" || url.pathname === "/api/workforce/appointments") {
    const resource = url.pathname.endsWith("/units") ? "units" : url.pathname.endsWith("/posts") ? "posts" : "appointments";
    const readers = { units: listOrganizationUnits, posts: listWorkforcePosts, appointments: listWorkforceAppointments };
    const creators = { units: createOrganizationUnit, posts: createWorkforcePost, appointments: createWorkforceAppointment };
    const createPermission = resource === "appointments" ? "workforce.appointments.manage" : "workforce.structure.manage";
    if (req.method === "GET") {
      return handleProtectedRead(req, res, "workforce.read", () => ({ [resource]: readers[resource]() }));
    }
    if (req.method === "POST") {
      return handleProtectedWrite(req, res, createPermission, (body, identity) => ({
        [resource === "units" ? "unit" : resource === "posts" ? "post" : "appointment"]: creators[resource](body, identity),
      }), 201);
    }
    res.setHeader("Allow", "GET, POST");
    return sendJson(res, 405, { error: "Method not allowed." });
  }



  if(url.pathname==='/api/trading/brokers') {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    return handleProtectedRead(req,res,'trading.read',()=>({brokers:listTradingBrokerCatalog()}))
  }
  if(url.pathname==='/api/trading/connections') {
    if(req.method==='GET') return handleProtectedRead(req,res,'trading.read',()=>({connections:listTradingConnections()}))
    if(req.method==='POST') return handleProtectedWrite(req,res,'trading.brokers.manage',async(body,identity)=>({connection:await createTradingConnection(body,identity)}),201)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }
  const tradingVerifyMatch=url.pathname.match(/^\/api\/trading\/connections\/([^/]+)\/verify$/)
  if(tradingVerifyMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(tradingVerifyMatch[1])}catch{return sendJson(res,400,{error:'Invalid broker connection ID.'})}
    return handleProtectedWrite(req,res,'trading.brokers.manage',async(_body,identity)=>({connection:await verifyTradingConnection(id,identity)}))
  }
  if(url.pathname==='/api/trading/policies') {
    if(req.method==='GET') return handleProtectedRead(req,res,'trading.read',()=>({policies:listTradingPolicies()}))
    if(req.method==='POST') return handleProtectedWrite(req,res,'trading.risk.manage',(body,identity)=>({policy:saveTradingRiskPolicy(body,identity)}),201)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }
  const tradingPolicyMatch=url.pathname.match(/^\/api\/trading\/policies\/([^/]+)\/activation$/)
  if(tradingPolicyMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(tradingPolicyMatch[1])}catch{return sendJson(res,400,{error:'Invalid broker connection ID.'})}
    return handleProtectedWrite(req,res,['trading.risk.manage','trading.live.manage'],(body,identity)=>({result:activateTradingPolicy(id,body.enabled===true,identity)}))
  }
  if(url.pathname==='/api/trading/orders') {
    if(req.method==='GET') return handleProtectedRead(req,res,'trading.read',()=>({orders:listTradingOrders()}))
    if(req.method==='POST') return handleProtectedWrite(req,res,'trading.orders.create',(body,identity)=>({order:createTradingOrder(body,identity)}),201)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }
  const tradingReviewMatch=url.pathname.match(/^\/api\/trading\/orders\/([^/]+)\/review$/)
  if(tradingReviewMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(tradingReviewMatch[1])}catch{return sendJson(res,400,{error:'Invalid order ID.'})}
    return handleProtectedWrite(req,res,'trading.orders.approve',(body,identity)=>({order:reviewTradingOrder(id,body.decision,body.reason,identity)}))
  }
  const tradingExecuteMatch=url.pathname.match(/^\/api\/trading\/orders\/([^/]+)\/execute$/)
  if(tradingExecuteMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(tradingExecuteMatch[1])}catch{return sendJson(res,400,{error:'Invalid order ID.'})}
    return handleProtectedWrite(req,res,'trading.orders.create',async(_body,identity)=>({order:await executeTradingOrder(id,identity)}))
  }
  const tradingSnapshotMatch=url.pathname.match(/^\/api\/trading\/connections\/([^/]+)\/snapshot$/)
  if(tradingSnapshotMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(tradingSnapshotMatch[1])}catch{return sendJson(res,400,{error:'Invalid broker connection ID.'})}
    return handleProtectedWrite(req,res,'trading.reconcile',async(_body,identity)=>({snapshot:await refreshTradingAccountSnapshot(id,identity)}))
  }
  const tradingInstrumentRefreshMatch=url.pathname.match(/^\/api\/trading\/connections\/([^/]+)\/instruments\/([^/]+)\/refresh$/)
  if(tradingInstrumentRefreshMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id,symbol;try{id=decodeURIComponent(tradingInstrumentRefreshMatch[1]);symbol=decodeURIComponent(tradingInstrumentRefreshMatch[2])}catch{return sendJson(res,400,{error:'Invalid broker connection or instrument ID.'})}
    return handleProtectedWrite(req,res,'trading.reconcile',async(_body,identity)=>({instrument:await refreshTradingInstrumentMetadata(id,symbol,identity)}))
  }
  const tradingRiskEvidenceMatch=url.pathname.match(/^\/api\/trading\/connections\/([^/]+)\/risk-evidence$/)
  if(tradingRiskEvidenceMatch) {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(tradingRiskEvidenceMatch[1])}catch{return sendJson(res,400,{error:'Invalid broker connection ID.'})}
    return handleProtectedRead(req,res,'trading.read',()=>({evidence:getTradingRiskEvidence(id)}))
  }
  const tradingPositionBaselineMatch=url.pathname.match(/^\/api\/trading\/connections\/([^/]+)\/position-baseline$/)
  if(tradingPositionBaselineMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(tradingPositionBaselineMatch[1])}catch{return sendJson(res,400,{error:'Invalid broker connection ID.'})}
    return handleProtectedWrite(req,res,'trading.risk.manage',(body,identity)=>({baseline:approveTradingPositionBaseline(id,body.reason,identity)}))
  }
  const tradingEmergencyStopMatch=url.pathname.match(/^\/api\/trading\/connections\/([^/]+)\/emergency-stop$/)
  if(tradingEmergencyStopMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(tradingEmergencyStopMatch[1])}catch{return sendJson(res,400,{error:'Invalid broker connection ID.'})}
    return handleProtectedWrite(req,res,'trading.risk.manage',(body,identity)=>({halt:activateTradingEmergencyStop(id,body.reason,identity)}))
  }
  const tradingEmergencyStopClearMatch=url.pathname.match(/^\/api\/trading\/connections\/([^/]+)\/emergency-stop\/clear$/)
  if(tradingEmergencyStopClearMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(tradingEmergencyStopClearMatch[1])}catch{return sendJson(res,400,{error:'Invalid broker connection ID.'})}
    return handleProtectedWrite(req,res,'trading.risk.manage',(body,identity)=>({result:clearTradingEmergencyStop(id,body.reason,identity)}))
  }
  const tradingReconcileOrderMatch=url.pathname.match(/^\/api\/trading\/orders\/([^/]+)\/reconcile$/)
  if(tradingReconcileOrderMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(tradingReconcileOrderMatch[1])}catch{return sendJson(res,400,{error:'Invalid order ID.'})}
    return handleProtectedWrite(req,res,'trading.reconcile',(body,identity)=>({reconciliation:recordTradingBrokerUpdate(id,body,identity)}))
  }

  if(url.pathname==='/api/trading/events') {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    return handleProtectedRead(req,res,'trading.read',()=>({events:listTradingEvents()}))
  }

  if(url.pathname==='/api/finance/accounts') {
    if(req.method==='GET')return handleProtectedRead(req,res,['workspace.finance.read','workspace.finance.manage'],()=>({accounts:listFinanceAccounts()}))
    if(req.method==='POST')return handleProtectedWrite(req,res,'workspace.finance.manage',(body,identity)=>({account:createFinanceAccount(body,identity)}),201)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }
  if(url.pathname==='/api/finance/balances'&&req.method==='GET') {
    return handleProtectedRead(req,res,['workspace.finance.read','workspace.finance.manage'],()=>({balances:getFinanceAccountBalances()}))
  }
  const financeReportPermissions=['workspace.finance.read','workspace.finance.manage']
  const financeReportRoutes={
    '/api/finance/reports/trial-balance':getFinanceTrialBalance,
    '/api/finance/reports/profit-and-loss':getFinanceProfitAndLoss,
    '/api/finance/reports/balance-sheet':getFinanceBalanceSheet,
    '/api/finance/reports/cash-flow':getFinanceCashFlow,
  }
  if(financeReportRoutes[url.pathname]) {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    const filters={fromDate:url.searchParams.get('from')||undefined,toDate:url.searchParams.get('to')||undefined}
    return handleProtectedRead(req,res,financeReportPermissions,()=>({report:financeReportRoutes[url.pathname](filters)}))
  }
  if(url.pathname==='/api/finance/accounts/cash-flow-classification') {
    if(req.method!=='PATCH'){res.setHeader('Allow','PATCH');return sendJson(res,405,{error:'Method not allowed.'})}
    return handleProtectedWrite(req,res,'workspace.finance.manage',(body,identity)=>({account:updateFinanceCashFlowClassification(body.accountCode,body.category,identity)}))
  }
  if(url.pathname==='/api/finance/reconciliation/statement-lines') {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    return handleProtectedRead(req,res,['workspace.finance.read','workspace.finance.manage'],()=>({lines:listFinanceBankStatementLines({
      accountCode:url.searchParams.get('accountCode')||undefined,
      status:url.searchParams.get('status')||undefined,
      limit:Number(url.searchParams.get('limit')??100),
    })}))
  }
  if(url.pathname==='/api/finance/reconciliation/import') {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    return handleProtectedWrite(req,res,'workspace.finance.manage',(body,identity)=>({result:importFinanceBankStatementLines(body,identity)}),201,512*1024)
  }
  const financeMatchRoute=url.pathname.match(/^\/api\/finance\/reconciliation\/statement-lines\/([^/]+)\/match$/)
  if(financeMatchRoute) {
    if(req.method!=='PATCH'){res.setHeader('Allow','PATCH');return sendJson(res,405,{error:'Method not allowed.'})}
    let statementLineId
    try{statementLineId=decodeURIComponent(financeMatchRoute[1])}catch{return sendJson(res,400,{error:'Invalid statement line ID.'})}
    return handleProtectedWrite(req,res,'workspace.finance.manage',(body,identity)=>({line:reconcileFinanceBankStatementLine(statementLineId,body.journalEntryId,identity)}))
  }
  const boardroomRead=['workspace.executive-office.read','workspace.executive-office.manage']
  if(url.pathname==='/api/boardroom/eligible-attendees') {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    return handleProtectedRead(req,res,boardroomRead,()=>({attendees:listBoardroomEligibleAttendees()}))
  }
  if(url.pathname==='/api/boardroom/meetings') {
    if(req.method==='GET')return handleProtectedRead(req,res,boardroomRead,()=>({meetings:listBoardroomMeetings({
      status:url.searchParams.get('status')||undefined,limit:Number(url.searchParams.get('limit')??50),
    })}))
    if(req.method==='POST')return handleProtectedWrite(req,res,'workspace.executive-office.manage',(body,identity)=>({meeting:createBoardroomMeeting(body,identity)}),201,64*1024)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }
  const boardroomMeetingRoute=url.pathname.match(/^\/api\/boardroom\/meetings\/([^/]+)$/)
  if(boardroomMeetingRoute) {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    let meetingId
    try{meetingId=decodeURIComponent(boardroomMeetingRoute[1])}catch{return sendJson(res,400,{error:'Invalid meeting ID.'})}
    return handleProtectedRead(req,res,boardroomRead,()=>{const meeting=getBoardroomMeeting(meetingId);if(!meeting)throw Object.assign(new Error('Boardroom meeting not found.'),{status:404});return {meeting}})
  }
  const boardroomStatusRoute=url.pathname.match(/^\/api\/boardroom\/meetings\/([^/]+)\/status$/)
  if(boardroomStatusRoute) {
    if(req.method!=='PATCH'){res.setHeader('Allow','PATCH');return sendJson(res,405,{error:'Method not allowed.'})}
    let meetingId
    try{meetingId=decodeURIComponent(boardroomStatusRoute[1])}catch{return sendJson(res,400,{error:'Invalid meeting ID.'})}
    return handleProtectedWrite(req,res,'workspace.executive-office.manage',(body,identity)=>({meeting:setBoardroomMeetingStatus(meetingId,body.status,identity)}))
  }
  const boardroomAttendanceRoute=url.pathname.match(/^\/api\/boardroom\/meetings\/([^/]+)\/attendees\/([^/]+)\/attendance$/)
  if(boardroomAttendanceRoute) {
    if(req.method!=='PATCH'){res.setHeader('Allow','PATCH');return sendJson(res,405,{error:'Method not allowed.'})}
    let meetingId,attendeeId
    try{meetingId=decodeURIComponent(boardroomAttendanceRoute[1]);attendeeId=decodeURIComponent(boardroomAttendanceRoute[2])}catch{return sendJson(res,400,{error:'Invalid meeting or attendee ID.'})}
    return handleProtectedWrite(req,res,'workspace.executive-office.manage',(body,identity)=>({meeting:updateBoardroomAttendance(meetingId,attendeeId,body.attendanceStatus,identity)}))
  }
  const boardroomAgendaRoute=url.pathname.match(/^\/api\/boardroom\/meetings\/([^/]+)\/agenda\/([^/]+)\/status$/)
  if(boardroomAgendaRoute) {
    if(req.method!=='PATCH'){res.setHeader('Allow','PATCH');return sendJson(res,405,{error:'Method not allowed.'})}
    let meetingId,agendaItemId
    try{meetingId=decodeURIComponent(boardroomAgendaRoute[1]);agendaItemId=decodeURIComponent(boardroomAgendaRoute[2])}catch{return sendJson(res,400,{error:'Invalid meeting or agenda item ID.'})}
    return handleProtectedWrite(req,res,'workspace.executive-office.manage',(body,identity)=>({meeting:updateBoardroomAgendaStatus(meetingId,agendaItemId,body.status,identity)}))
  }
  const boardroomResolutionRoute=url.pathname.match(/^\/api\/boardroom\/meetings\/([^/]+)\/resolutions$/)
  if(boardroomResolutionRoute) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let meetingId
    try{meetingId=decodeURIComponent(boardroomResolutionRoute[1])}catch{return sendJson(res,400,{error:'Invalid meeting ID.'})}
    return handleProtectedWrite(req,res,'workspace.executive-office.manage',(body,identity)=>({resolution:createBoardroomResolution(meetingId,body,identity)}))
  }
  const boardroomVoteRoute=url.pathname.match(/^\/api\/boardroom\/resolutions\/([^/]+)\/votes$/)
  if(boardroomVoteRoute) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let resolutionId
    try{resolutionId=decodeURIComponent(boardroomVoteRoute[1])}catch{return sendJson(res,400,{error:'Invalid resolution ID.'})}
    return handleProtectedWrite(req,res,'workspace.executive-office.read',(body,identity)=>({result:castBoardroomVote(resolutionId,body.voteChoice,identity)}))
  }
  const boardroomCompleteRoute=url.pathname.match(/^\/api\/boardroom\/meetings\/([^/]+)\/complete$/)
  if(boardroomCompleteRoute) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let meetingId
    try{meetingId=decodeURIComponent(boardroomCompleteRoute[1])}catch{return sendJson(res,400,{error:'Invalid meeting ID.'})}
    return handleProtectedWrite(req,res,'workspace.executive-office.manage',(body,identity)=>({meeting:finalizeBoardroomMeeting(meetingId,body.minutes,identity)}),200,32*1024)
  }
  if(url.pathname==='/api/finance/period-closes') {
    if(req.method==='GET')return handleProtectedRead(req,res,['workspace.finance.read','workspace.finance.manage'],()=>({periods:listFinancePeriodCloses()}))
    if(req.method==='POST')return handleProtectedWrite(req,res,'workspace.finance.manage',(body,identity)=>({period:closeFinancePeriod(body.periodKey,body.reason,identity)}),201)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }
  const financeReverseRoute=url.pathname.match(/^\/api\/finance\/journals\/([^/]+)\/reverse$/)
  if(financeReverseRoute) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let originalEntryId
    try{originalEntryId=decodeURIComponent(financeReverseRoute[1])}catch{return sendJson(res,400,{error:'Invalid journal entry ID.'})}
    return handleProtectedWrite(req,res,'workspace.finance.manage',(body,identity)=>({reversal:reverseFinanceJournalEntry(originalEntryId,body.reason,identity)}))
  }
  if(url.pathname==='/api/finance/journals') {
    if(req.method==='GET')return handleProtectedRead(req,res,['workspace.finance.read','workspace.finance.manage'],()=>({entries:listFinanceJournalEntries(Number(url.searchParams.get('limit')??100))}))
    if(req.method==='POST')return handleProtectedWrite(req,res,['workspace.finance.create','workspace.finance.manage'],(body,identity)=>({entry:createFinanceJournalEntry(body,identity)}),201)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }

  const workspaceEventsMatch = url.pathname.match(/^\/api\/workspaces\/([a-z-]+)\/records\/([^/]+)\/events$/)
  if(workspaceEventsMatch) {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(workspaceEventsMatch[2])}catch{return sendJson(res,400,{error:'Invalid HQ record ID.'})}
    const moduleKey=workspaceEventsMatch[1]
    return handleProtectedRead(req,res,['workspace.'+moduleKey+'.read','workspace.'+moduleKey+'.manage'],()=>({events:listWorkspaceRecordEvents(moduleKey,id)}))
  }
  const workspaceMatch = url.pathname.match(/^\/api\/workspaces\/([a-z-]+)\/records(?:\/([^/]+))?$/)
  if (workspaceMatch) {
    const moduleKey=workspaceMatch[1]
    let recordId=null
    try { recordId=workspaceMatch[2]?decodeURIComponent(workspaceMatch[2]):null }
    catch { return sendJson(res,400,{error:'Invalid HQ record ID.'}) }
    if(!recordId&&req.method==='GET') return handleProtectedRead(req,res,['workspace.'+moduleKey+'.read','workspace.'+moduleKey+'.manage'],()=>({records:listWorkspaceRecords(moduleKey,{status:url.searchParams.get('status')||undefined,limit:Number(url.searchParams.get('limit')??100)})}))
    if(recordId&&req.method==='GET') return handleProtectedRead(req,res,['workspace.'+moduleKey+'.read','workspace.'+moduleKey+'.manage'],()=>({record:getWorkspaceRecord(moduleKey,recordId)}))
    if(!recordId&&req.method==='POST') return handleProtectedWrite(req,res,['workspace.'+moduleKey+'.create','workspace.'+moduleKey+'.manage'],(body,identity)=>({record:createWorkspaceRecord(moduleKey,body,identity)}),201)
    if(recordId&&req.method==='PATCH') return handleProtectedWrite(req,res,'workspace.'+moduleKey+'.manage',(body,identity)=>({record:updateWorkspaceRecord(moduleKey,recordId,body,identity)}))
    res.setHeader('Allow',recordId?'GET, PATCH':'GET, POST'); return sendJson(res,405,{error:'Method not allowed.'})
  }

  if(url.pathname==='/api/hq/approvals') {
    if(req.method==='GET') return handleProtectedRead(req,res,['hq.approvals.read','hq.approvals.decide'],()=>({approvals:listHqApprovals(url.searchParams.get('status')??'pending')}))
    if(req.method==='POST') return handleProtectedWrite(req,res,'hq.approvals.request',(body,identity)=>({approval:createHqApproval(body,identity)}),201)
    res.setHeader('Allow','GET, POST'); return sendJson(res,405,{error:'Method not allowed.'})
  }
  const hqApprovalMatch=url.pathname.match(/^\/api\/hq\/approvals\/([^/]+)\/decision$/)
  if(hqApprovalMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id; try{id=decodeURIComponent(hqApprovalMatch[1])}catch{return sendJson(res,400,{error:'Invalid approval ID.'})}
    return handleProtectedWrite(req,res,'hq.approvals.decide',(body,identity)=>({approval:decideHqApproval(id,body.decision,body.reason,identity)}))
  }
  if(url.pathname==='/api/hq/notifications') {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    return handleProtectedRead(req,res,'hq.notifications.read',identity=>({notifications:listHqNotifications(identity,url.searchParams.get('unread')==='true')}))
  }
  const notificationMatch=url.pathname.match(/^\/api\/hq\/notifications\/([^/]+)\/read$/)
  if(notificationMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(notificationMatch[1])}catch{return sendJson(res,400,{error:'Invalid notification ID.'})}
    return handleProtectedWrite(req,res,'hq.notifications.manage',(body,identity)=>({notification:markHqNotificationRead(id,identity)}))
  }
  if(url.pathname==='/api/hq/audit') {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    return handleProtectedRead(req,res,'hq.audit.read',()=>({events:listHqAuditEvents(Number(url.searchParams.get('limit')??100))}))
  }
  if(url.pathname==='/api/ai/employees') {
    if(req.method==='GET') return handleProtectedRead(req,res,['ai_employees.manage','ai.policies.read','ai.policies.manage'],()=>({employees:listAiEmployees()}))
    if(req.method==='POST') return handleProtectedWrite(req,res,'ai_employees.manage',(body,identity)=>({employee:createAiEmployee(body,identity)}),201)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }
  const aiEmployeeStatusMatch=url.pathname.match(/^\/api\/ai\/employees\/([^/]+)\/status$/)
  if(aiEmployeeStatusMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(aiEmployeeStatusMatch[1])}catch{return sendJson(res,400,{error:'Invalid AI employee ID.'})}
    return handleProtectedWrite(req,res,'ai_employees.manage',(body,identity)=>({employee:setAiEmployeeStatus(id,body.status,body.reason,identity)}))
  }
  if(url.pathname==='/api/ai/agent-policies') {
    if(req.method==='GET') return handleProtectedRead(req,res,['ai.policies.read','ai.policies.manage'],()=>({policies:listAiAgentPolicies()}))
    if(req.method==='POST') return handleProtectedWrite(req,res,'ai.policies.manage',(body,identity)=>({policy:saveAiAgentPolicy(body,identity)}),201)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }
  if(url.pathname==='/api/admin/users') {
    if(req.method==='GET') return handleProtectedRead(req,res,'users.manage',()=>({users:listManagedUsers()}))
    if(req.method==='POST') return handleProtectedWrite(req,res,'users.manage',(body,identity)=>({user:createStaffAccount(body,identity)}),201)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }
  if(url.pathname==='/api/admin/permissions') {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    return handleProtectedRead(req,res,'roles.manage',()=>({permissions:listAssignablePermissions()}))
  }
  const adminDepartmentsMatch=url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/departments$/)
  if(adminDepartmentsMatch) {
    let id;try{id=decodeURIComponent(adminDepartmentsMatch[1])}catch{return sendJson(res,400,{error:'Invalid staff account ID.'})}
    if(req.method==='GET')return handleProtectedRead(req,res,'departments.manage_members',()=>listStaffDepartmentMemberships(id))
    if(req.method==='PUT')return handleProtectedWrite(req,res,'departments.manage_members',(body,identity)=>updateStaffDepartmentMemberships(id,body,identity))
    res.setHeader('Allow','GET, PUT');return sendJson(res,405,{error:'Method not allowed.'})
  }
  const adminPermissionsMatch=url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/permissions$/)
  if(adminPermissionsMatch) {
    if(req.method!=='PUT'){res.setHeader('Allow','PUT');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(adminPermissionsMatch[1])}catch{return sendJson(res,400,{error:'Invalid staff account ID.'})}
    return handleProtectedWrite(req,res,'roles.manage',(body,identity)=>({user:updateStaffPermissions(id,body,identity)}))
  }
  const adminPasswordMatch=url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/password$/)
  if(adminPasswordMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(adminPasswordMatch[1])}catch{return sendJson(res,400,{error:'Invalid staff account ID.'})}
    return handleProtectedWrite(req,res,'users.manage',(body,identity)=>({result:resetStaffPassword(id,body,identity)}))
  }
  const adminStatusMatch=url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/status$/)
  if(adminStatusMatch) {
    if(req.method!=='PATCH'){res.setHeader('Allow','PATCH');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(adminStatusMatch[1])}catch{return sendJson(res,400,{error:'Invalid staff account ID.'})}
    return handleProtectedWrite(req,res,'users.manage',(body,identity)=>({user:setStaffAccountStatus(id,body.status,body.reason,identity)}))
  }

  if(url.pathname==='/api/voice/live-session') {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    return handleProtectedWrite(req,res,'assistant.use',async(body,identity)=>({session:await createLiveVoiceSession(identity,body.sdp)}),201,128*1024)
  }

  if(url.pathname==='/api/assistant/status') {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    return handleProtectedRead(req,res,'assistant.use',()=>({providerStatus:getAssistantProviderStatus()}))
  }
  if(url.pathname==='/api/assistant/messages') {
    if(req.method==='GET') return handleProtectedRead(req,res,'assistant.use',identity=>({messages:listAssistantMessages(identity),providerStatus:getAssistantProviderStatus()}))
    if(req.method==='POST') return handleProtectedWrite(req,res,'assistant.use',(body,identity)=>submitAssistantInstruction(body,identity),201)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }

  if(url.pathname==='/api/ai/coordination/plans') {
    if(req.method==='GET')return handleProtectedRead(req,res,'ai.coordination.read',identity=>({plans:listAiCoordinationPlans(identity)}))
    if(req.method==='POST')return handleProtectedWrite(req,res,'ai.coordination.plan',async(body,identity)=>({plan:await createAiCoordinationPlan(body,identity)}),201)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }
  const aiCoordinationMatch=url.pathname.match(/^\/api\/ai\/coordination\/plans\/([^/]+)\/(approval|run|synthesize)$/)
  if(aiCoordinationMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(aiCoordinationMatch[1])}catch{return sendJson(res,400,{error:'Invalid coordination plan ID.'})}
    const action=aiCoordinationMatch[2]
    if(action==='approval')return handleProtectedWrite(req,res,'ai.coordination.approve',(body,identity)=>({plan:reviewAiCoordinationPlan(id,body.decision,body.reason,identity)}))
    if(action==='run')return handleProtectedWrite(req,res,'ai.coordination.run',async(_body,identity)=>runAiCoordinationPlan(id,identity))
    return handleProtectedWrite(req,res,'ai.coordination.run',async(_body,identity)=>({plan:await synthesizeAiCoordinationPlan(id,identity)}))
  }

  const aiPolicyReviewMatch=url.pathname.match(/^\/api\/ai\/agent-policies\/([^/]+)\/review$/)
  if(aiPolicyReviewMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(aiPolicyReviewMatch[1])}catch{return sendJson(res,400,{error:'Invalid AI policy ID.'})}
    return handleProtectedWrite(req,res,'ai.policies.approve',(body,identity)=>({review:reviewAiAgentPolicy(id,body.decision,body.reason,identity)}))
  }

  if(url.pathname==='/api/interventions') {
    if(req.method==='GET')return handleProtectedRead(req,res,'interventions.read',identity=>({interventions:listInterventions(url.searchParams.get('status')??'open',Number(url.searchParams.get('limit')??50),identity)}))
    if(req.method==='POST')return handleProtectedWrite(req,res,'interventions.create',(body,identity)=>({intervention:createIntervention({...body,actor:{type:'human',id:identity.user.id},identity})}),201)
    res.setHeader('Allow','GET, POST');return sendJson(res,405,{error:'Method not allowed.'})
  }
  const interventionAssigneesMatch=url.pathname.match(/^\/api\/interventions\/([^/]+)\/assignees$/)
  if(interventionAssigneesMatch) {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(interventionAssigneesMatch[1])}catch{return sendJson(res,400,{error:'Invalid intervention ID.'})}
    return handleProtectedRead(req,res,'interventions.resolve',identity=>({assignees:listEligibleInterventionAssignees(id,identity)}))
  }
  const interventionAssignMatch=url.pathname.match(/^\/api\/interventions\/([^/]+)\/assign$/)
  if(interventionAssignMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(interventionAssignMatch[1])}catch{return sendJson(res,400,{error:'Invalid intervention ID.'})}
    return handleProtectedWrite(req,res,'interventions.resolve',(body,identity)=>({intervention:assignIntervention(id,body.assignedTo,{type:'human',id:identity.user.id},identity,body.reason)}))
  }
  const interventionCancelMatch=url.pathname.match(/^\/api\/interventions\/([^/]+)\/cancel$/)
  if(interventionCancelMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(interventionCancelMatch[1])}catch{return sendJson(res,400,{error:'Invalid intervention ID.'})}
    return handleProtectedWrite(req,res,'interventions.resolve',(body,identity)=>({intervention:cancelIntervention(id,body.reason,{type:'human',id:identity.user.id},identity)}))
  }
  const interventionResolveMatch=url.pathname.match(/^\/api\/interventions\/([^/]+)\/resolve$/)
  if(interventionResolveMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(interventionResolveMatch[1])}catch{return sendJson(res,400,{error:'Invalid intervention ID.'})}
    return handleProtectedWrite(req,res,'interventions.resolve',(body,identity)=>({intervention:resolveIntervention(id,body.resolutionNote,{type:'human',id:identity.user.id},identity)}))
  }

  if (url.pathname === '/api/tasks') {
    if (req.method === 'GET') {
      const rawLimit = url.searchParams.get('limit')
      const limit = rawLimit === null ? undefined : Number(rawLimit)
      return handleProtectedRead(req, res, 'tasks.read', (identity) => ({
        tasks: listTasks({
          status: url.searchParams.get('status') ?? undefined,
          department: url.searchParams.get('department') ?? undefined,
          assignedEmployee: url.searchParams.get('assignedEmployee') ?? undefined,
          limit,
        }, identity),
      }))
    }
    if (req.method === 'POST') {
      return handleProtectedWrite(req, res, ['tasks.create', 'tasks.create_all'], (body, identity) => ({
        task: createTask({
          ...body,
          createdBy: identity.user.id,
          actor: { type: 'human', id: identity.user.id },
          identity,
        }),
      }), 201)
    }
    res.setHeader('Allow', 'GET, POST')
    return sendJson(res, 405, { error: 'Method not allowed.' })
  }

  const taskAssigneesMatch=url.pathname.match(/^\/api\/tasks\/([^/]+)\/assignees$/)
  if(taskAssigneesMatch) {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(taskAssigneesMatch[1])}catch{return sendJson(res,400,{error:'Invalid task ID.'})}
    return handleProtectedRead(req,res,'tasks.assign',identity=>({assignees:listEligibleTaskAssignees(id,identity)}))
  }
  const taskAiRunsMatch=url.pathname.match(/^\/api\/tasks\/([^/]+)\/ai-runs$/)
  if(taskAiRunsMatch) {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(taskAiRunsMatch[1])}catch{return sendJson(res,400,{error:'Invalid task ID.'})}
    return handleProtectedRead(req,res,'tasks.read',identity=>({runs:listAiTaskRuns(id,identity)}))
  }
  const taskAiRunMatch=url.pathname.match(/^\/api\/tasks\/([^/]+)\/ai-run$/)
  if(taskAiRunMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(taskAiRunMatch[1])}catch{return sendJson(res,400,{error:'Invalid task ID.'})}
    return handleProtectedWrite(req,res,'tasks.assign',async(_body,identity)=>({run:await runAssignedAiTaskDraft(id,identity)}))
  }

  const taskAiAssigneesMatch=url.pathname.match(/^\/api\/tasks\/([^/]+)\/ai-assignees$/)
  if(taskAiAssigneesMatch) {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(taskAiAssigneesMatch[1])}catch{return sendJson(res,400,{error:'Invalid task ID.'})}
    return handleProtectedRead(req,res,'tasks.assign',identity=>({assignees:listEligibleAiTaskAssignees(id,identity)}))
  }
  const taskAiAssignmentMatch=url.pathname.match(/^\/api\/tasks\/([^/]+)\/ai-assignment$/)
  if(taskAiAssignmentMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(taskAiAssignmentMatch[1])}catch{return sendJson(res,400,{error:'Invalid task ID.'})}
    return handleProtectedWrite(req,res,'tasks.assign',(body,identity)=>({task:assignTaskToAiEmployee(id,body,identity)}))
  }

  const taskAssignmentMatch=url.pathname.match(/^\/api\/tasks\/([^/]+)\/assignment$/)
  if(taskAssignmentMatch) {
    if(req.method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed.'})}
    let id;try{id=decodeURIComponent(taskAssignmentMatch[1])}catch{return sendJson(res,400,{error:'Invalid task ID.'})}
    return handleProtectedWrite(req,res,'tasks.assign',(body,identity)=>({task:assignTask(id,body,identity)}))
  }

  const taskStatusMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/status$/)
  if (taskStatusMatch) {
    if (req.method !== 'PATCH') {
      res.setHeader('Allow', 'PATCH')
      return sendJson(res, 405, { error: 'Method not allowed.' })
    }
    let taskId
    try {
      taskId = decodeURIComponent(taskStatusMatch[1])
    } catch {
      return sendJson(res, 400, { error: 'Invalid task ID.' })
    }
    return handleProtectedWrite(req, res, ['tasks.update_assigned', 'tasks.update_department', 'tasks.update_all'], (body, identity) => {
      if (typeof body.status !== 'string') throw new TypeError('A task status is required.')
      if (typeof body.reason !== 'string' || !body.reason.trim()) throw new TypeError('A reason is required for every task status change.')
      const details=body.details??{}
      if(!details||typeof details!=='object'||Array.isArray(details))throw new TypeError('Task event details must be an object.')
      return {
        task: transitionTask(
          taskId,
          body.status,
          { type: 'human', id: identity.user.id },
          identity,
          { ...details, reason: body.reason },
        ),
      }
    })
  }

  const taskMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)$/)
  if (taskMatch) {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET')
      return sendJson(res, 405, { error: 'Method not allowed.' })
    }
    let taskId
    try {
      taskId = decodeURIComponent(taskMatch[1])
    } catch {
      return sendJson(res, 400, { error: 'Invalid task ID.' })
    }
    return handleProtectedRead(req, res, 'tasks.read', (identity) => {
      const task = getTask(taskId, identity)
      return task ? { task } : null
    })
  }

  if (url.pathname.startsWith('/api/auth/')) {
    res.setHeader('Allow', 'GET, POST')
    return sendJson(res, 405, { error: 'Method not allowed.' })
  }

  return sendJson(res, 404, { error: 'API route not found.' })
}
