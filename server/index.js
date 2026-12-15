import http from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HOST, PORT } from './config/server.js'
import { closeDatabase, initializeDatabase } from './database/connection.js'
import { applyRateLimit, cleanupExpiredClients } from './middleware/security.js'
import { cleanupLoginAttempts, handleApiRequest } from './routes/api.js'
import { sweepAiCoordinationEscalations } from './services/ai-coordination-service.js'
import { sweepTradingAccountSnapshots } from './services/trading-reconciliation-service.js'

const DIST_DIRECTORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist')
const MIME_TYPES = {
  '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg',
  '.webp':'image/webp','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2',
  '.json':'application/json; charset=utf-8','.txt':'text/plain; charset=utf-8',
}
const STATIC_SECURITY_HEADERS = {
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'Referrer-Policy':'strict-origin-when-cross-origin',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
}

async function serveFrontend(req,res,url) {
  if(!['GET','HEAD'].includes(req.method||'')) {
    res.writeHead(405,{...STATIC_SECURITY_HEADERS,'Allow':'GET, HEAD','Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8'})
    res.end('Method not allowed.')
    return
  }
  let pathname
  try { pathname=decodeURIComponent(url.pathname) }
  catch {
    res.writeHead(400,{...STATIC_SECURITY_HEADERS,'Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8'})
    res.end('Invalid URL path.')
    return
  }
  if(pathname.includes('\0')||pathname.includes('\\')) {
    res.writeHead(400,{...STATIC_SECURITY_HEADERS,'Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8'})
    res.end('Invalid URL path.')
    return
  }
  const requested=path.resolve(DIST_DIRECTORY,'.'+pathname)
  if(requested!==DIST_DIRECTORY&&!requested.startsWith(DIST_DIRECTORY+path.sep)) {
    res.writeHead(403,{...STATIC_SECURITY_HEADERS,'Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8'})
    res.end('Forbidden.')
    return
  }
  let filePath=requested
  try {
    const info=await stat(filePath)
    if(!info.isFile())throw new Error('Not a file.')
  } catch {
    if(path.extname(pathname)) {
      res.writeHead(404,{...STATIC_SECURITY_HEADERS,'Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8'})
      res.end('Not found.')
      return
    }
    filePath=path.join(DIST_DIRECTORY,'index.html')
  }
  let body
  try { body=await readFile(filePath) }
  catch {
    res.writeHead(503,{...STATIC_SECURITY_HEADERS,'Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8'})
    res.end('Frontend build not found. Run npm run build before starting the production server.')
    return
  }
  const extension=path.extname(filePath).toLowerCase()
  const hashedAsset=/-[A-Za-z0-9_-]{8,}\./.test(path.basename(filePath))
  res.writeHead(200,{
    ...STATIC_SECURITY_HEADERS,
    'Content-Type':MIME_TYPES[extension]||'application/octet-stream',
    'Content-Length':body.length,
    'Cache-Control':path.basename(filePath)==='index.html'?'no-cache':hashedAsset?'public, max-age=31536000, immutable':'public, max-age=3600',
  })
  res.end(req.method==='HEAD'?undefined:body)
}

await initializeDatabase()
try { sweepAiCoordinationEscalations() } catch (error) { console.error('AI coordination escalation sweep failed:', error) }
void sweepTradingAccountSnapshots().then(result => { if (result.failed.length) console.error('Broker snapshot sweep failures:', result.failed) }).catch(error => console.error('Broker snapshot sweep failed:', error))

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost')
    if(url.pathname==='/api'||url.pathname.startsWith('/api/')) {
      if (!applyRateLimit(req, res)) return
      await handleApiRequest(req,res,url)
      return
    }
    await serveFrontend(req,res,url)
  } catch (error) {
    console.error('HTTP request failed:', error)
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...STATIC_SECURITY_HEADERS })
      res.end(JSON.stringify({ error: 'Internal server error.' }))
    }
  }
})

server.requestTimeout=30_000
server.headersTimeout=15_000
server.keepAliveTimeout=5_000

server.listen(PORT, HOST, () => {
  console.log(`Dreypella HQ listening on http://${HOST}:${PORT}`)
  console.log('Serve a built frontend from dist/ and the authenticated API from /api/.')
})

const cleanup = setInterval(() => { cleanupExpiredClients(); cleanupLoginAttempts(); try { sweepAiCoordinationEscalations() } catch (error) { console.error('AI coordination escalation sweep failed:', error) }; void sweepTradingAccountSnapshots().then(result => { if (result.failed.length) console.error('Broker snapshot sweep failures:', result.failed) }).catch(error => console.error('Broker snapshot sweep failed:', error)) }, 60_000)
cleanup.unref()

function shutdown() {
  clearInterval(cleanup)
  server.close(() => { closeDatabase(); process.exit(0) })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
