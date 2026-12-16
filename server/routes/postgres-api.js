import { authenticatePostgresSession } from '../auth/postgres-session-service.js'
import { changePasswordWithPostgres, loginWithPostgres, logoutWithPostgres } from '../auth/postgres-auth-service.js'
import { getPostgresDatabase } from '../database/postgres-connection.js'
import { getClientAddress } from '../middleware/client-address.js'
import { sendJson } from '../services/http-response.js'
import { listDepartmentsFromPostgres, listWorkforcePositionsFromPostgres } from '../services/postgres/organization-service.js'

const COOKIE_NAME='dreypella_hq_session'
const SESSION_SECONDS=8*60*60
const MAX_BODY_BYTES=8*1024
const LOGIN_WINDOW_MS=15*60*1000
const configuredLoginLimit=Number(process.env.DREYPELLA_LOGIN_RATE_LIMIT_MAX??10)
const LOGIN_MAX_ATTEMPTS=Number.isSafeInteger(configuredLoginLimit)&&configuredLoginLimit>=1&&configuredLoginLimit<=1000?configuredLoginLimit:10
const loginAttempts=new Map()

function getSessionToken(req) {
  for(const part of String(req.headers.cookie||'').split(';')) {
    const separator=part.indexOf('=')
    if(separator>=0&&part.slice(0,separator).trim()===COOKIE_NAME)return part.slice(separator+1).trim()
  }
  return null
}

function sessionCookie(req,token,maxAge) {
  const secure=Boolean(req.socket.encrypted)||process.env.NODE_ENV==='production'||process.env.DREYPELLA_COOKIE_SECURE==='true'
  return [`${COOKIE_NAME}=${token}`,'Path=/','HttpOnly','SameSite=Strict',`Max-Age=${maxAge}`,...(secure?['Secure']:[])].join('; ')
}

function isSameOrigin(req) {
  const origin=req.headers.origin,host=req.headers.host
  if(typeof origin!=='string'||typeof host!=='string')return false
  try {
    const parsed=new URL(origin)
    return ['http:','https:'].includes(parsed.protocol)&&parsed.host.toLowerCase()===host.toLowerCase()
  } catch { return false }
}

function checkLoginLimit(req) {
  const address=getClientAddress(req),now=Date.now()
  let entry=loginAttempts.get(address)
  if(!entry||now-entry.startedAt>=LOGIN_WINDOW_MS){entry={startedAt:now,count:0};loginAttempts.set(address,entry)}
  entry.count+=1
  return entry.count<=LOGIN_MAX_ATTEMPTS
}

export function cleanupPostgresLoginAttempts() {
  const now=Date.now()
  for(const [address,entry] of loginAttempts)if(now-entry.startedAt>=LOGIN_WINDOW_MS)loginAttempts.delete(address)
}

async function readJsonBody(req) {
  const contentType=String(req.headers['content-type']||'')
  if(!contentType.toLowerCase().startsWith('application/json')) {
    req.resume()
    throw Object.assign(new Error('Content-Type must be application/json.'),{status:415})
  }
  return new Promise((resolve,reject)=>{
    let size=0
    const chunks=[]
    req.on('data',chunk=>{
      size+=chunk.length
      if(size>MAX_BODY_BYTES){reject(Object.assign(new Error('Request body is too large.'),{status:413}));req.destroy();return}
      chunks.push(chunk)
    })
    req.on('end',()=>{
      try {
        const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if(!body||typeof body!=='object'||Array.isArray(body))throw new Error('A JSON object is required.')
        resolve(body)
      } catch { reject(Object.assign(new Error('A valid JSON object is required.'),{status:400})) }
    })
    req.on('error',reject)
  })
}

async function identityFor(req) {
  const token=getSessionToken(req)
  return token?authenticatePostgresSession(token):null
}

async function protectedRead(req,res,permission,read) {
  const identity=await identityFor(req)
  if(!identity)return sendJson(res,401,{error:'Authentication required.'})
  if(!identity.user.permissions.includes(permission))return sendJson(res,403,{error:'Permission denied.'})
  try { return sendJson(res,200,await read(identity)) }
  catch(error) {
    if(error instanceof TypeError)return sendJson(res,400,{error:error.message})
    throw error
  }
}

export async function handlePostgresApiRequest(req,res,url) {
  if(url.pathname==='/api/health'&&req.method==='GET') {
    try {
      await getPostgresDatabase().one('SELECT 1 AS ready')
      return sendJson(res,200,{status:'ok',service:'Dreypella HQ PostgreSQL API',database:'postgresql',timestamp:new Date().toISOString()})
    } catch {
      return sendJson(res,503,{status:'unavailable',service:'Dreypella HQ PostgreSQL API',database:'unavailable'})
    }
  }
  if(url.pathname==='/api'&&req.method==='GET') {
    return sendJson(res,200,{name:'Dreypella HQ API',version:'0.0.0',status:'available',database:'postgresql',runtime:'postgresql'})
  }
  if(url.pathname==='/api/auth/login'&&req.method==='POST') {
    if(!isSameOrigin(req))return sendJson(res,403,{error:'Cross-origin request blocked.'})
    if(!checkLoginLimit(req))return sendJson(res,429,{error:'Too many login attempts. Try again later.'})
    let body
    try { body=await readJsonBody(req) } catch(error) { return sendJson(res,error.status||400,{error:error.message}) }
    try {
      const result=await loginWithPostgres(body.email,body.password)
      if(!result.success)return sendJson(res,401,{error:'Invalid email or password.'})
      return sendJson(res,200,{success:true,expiresAt:result.expiresAt},{'Set-Cookie':sessionCookie(req,result.token,SESSION_SECONDS)})
    } catch(error) {
      if(error instanceof TypeError)return sendJson(res,400,{error:error.message})
      throw error
    }
  }
  if(url.pathname==='/api/auth/session'&&req.method==='GET') {
    const identity=await identityFor(req)
    if(!identity)return sendJson(res,401,{authenticated:false})
    return sendJson(res,200,{authenticated:true,user:identity.user,expiresAt:identity.expiresAt})
  }
  if(url.pathname==='/api/auth/logout'&&req.method==='POST') {
    if(!isSameOrigin(req))return sendJson(res,403,{error:'Cross-origin request blocked.'})
    const token=getSessionToken(req)
    if(token)await logoutWithPostgres(token)
    return sendJson(res,200,{success:true},{'Set-Cookie':sessionCookie(req,'',0)})
  }
  if(url.pathname==='/api/auth/change-password'&&req.method==='POST') {
    if(!isSameOrigin(req))return sendJson(res,403,{error:'Cross-origin request blocked.'})
    const identity=await identityFor(req)
    if(!identity)return sendJson(res,401,{error:'Authentication required.'})
    let body
    try { body=await readJsonBody(req) } catch(error) { return sendJson(res,error.status||400,{error:error.message}) }
    try { return sendJson(res,200,await changePasswordWithPostgres(body,identity)) }
    catch(error) {
      if(error instanceof TypeError)return sendJson(res,400,{error:error.message})
      throw error
    }
  }
  if(url.pathname==='/api/departments') {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    return protectedRead(req,res,'departments.read',async()=>({departments:await listDepartmentsFromPostgres()}))
  }
  if(url.pathname==='/api/workforce/positions') {
    if(req.method!=='GET'){res.setHeader('Allow','GET');return sendJson(res,405,{error:'Method not allowed.'})}
    return protectedRead(req,res,'workforce.read',async()=>({positions:await listWorkforcePositionsFromPostgres()}))
  }
  return sendJson(res,501,{error:'This API module has not yet been migrated to the PostgreSQL runtime.',route:url.pathname})
}
