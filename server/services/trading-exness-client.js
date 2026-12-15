import { createExnessSignedHeaders } from './trading-exness-signing.js'

const accessPointCache = new Map()
const USER_AGENT = 'Dreypella-HQ/1.0'

function assertHttpsBase(value, label) {
  let parsed
  try { parsed = new URL(value) } catch { throw new TypeError(label+' must be a valid HTTPS URL.') }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new TypeError(label+' must be an HTTPS origin/base URL without credentials, query or fragment.')
  }
  return parsed.origin
}

function parseJson(text) {
  if (!text) return {}
  try { return JSON.parse(text) } catch { throw new Error('Exness returned a non-JSON response.') }
}

export function createExnessClient(connection, credentials, fetchImpl = fetch) {
  if (connection?.provider !== 'exness') throw new TypeError('An Exness broker connection is required.')
  const accountId = String(connection.external_account_id || '')
  if (!/^\d{1,20}$/.test(accountId)) throw new TypeError('Exness account ID must be a decimal string of up to 20 digits.')
  if (!credentials?.apiKey || !credentials?.privateKeyPem || !credentials?.discoveryBaseUrl) {
    throw new TypeError('Exness API key, Ed25519 private key and DNS gateway URL are required.')
  }
  const gateway = assertHttpsBase(credentials.discoveryBaseUrl, 'Exness DNS gateway')
  const cacheKey = gateway+'|'+accountId

  async function signedRequest(baseUrl, method, path, body, idempotencyKey = '') {
    const bodyText = body === undefined ? '' : JSON.stringify(body)
    const headers = {
      Accept:'application/json',
      'Content-Type':'application/json',
      'User-Agent':USER_AGENT,
      ...createExnessSignedHeaders({
        apiKey:credentials.apiKey,
        privateKeyPem:credentials.privateKeyPem,
        method,
        path,
        body:bodyText,
        idempotencyKey,
      }),
    }
    const response = await fetchImpl(baseUrl+path,{
      method,
      headers,
      cache:'no-store',
      signal:AbortSignal.timeout(15000),
      ...(bodyText ? {body:bodyText} : {}),
    })
    const payload = parseJson(await response.text())
    if (!response.ok) {
      const error = new Error('Exness API request failed ('+response.status+').')
      error.status = response.status
      error.code = String(payload.code || payload.error_code || 'EXNESS_API_ERROR')
      if (payload.cloudflare_error === true || payload.error_code === 1010) error.nonRetryable = true
      throw error
    }
    return payload
  }

  async function resolveAccessPoint() {
    const cached = accessPointCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) return cached.url
    const path = '/v1/trading/access-point?account_id='+accountId
    const payload = await signedRequest(gateway,'GET',path)
    const accessPoint = assertHttpsBase(payload.access_point,'Exness account Access Point')
    if (String(payload.account_id) !== accountId) throw new Error('Exness access-point response account ID mismatch.')
    accessPointCache.set(cacheKey,{url:accessPoint,expiresAt:Date.now()+30*60*1000})
    return accessPoint
  }

  async function request(method,path,body, idempotencyKey='') {
    if (typeof path !== 'string' || !path.startsWith('/v1/') || path.includes('#') || path.includes('..')) {
      throw new TypeError('Exness account request must use a safe /v1 relative path.')
    }
    const accessPoint = await resolveAccessPoint()
    return signedRequest(accessPoint,method,path,body,idempotencyKey)
  }

  return {
    resolveAccessPoint,
    getAccount:() => request('GET','/v1/configuration/accounts/'+accountId+'/account'),
    getSnapshot:() => request('GET','/v1/trading/accounts/'+accountId+'/snapshot'),
    getLimits:() => request('GET','/v1/configuration/accounts/'+accountId+'/limits'),
    getInstruments:(tradableOnly = false) => request('GET','/v1/configuration/accounts/'+accountId+'/instruments'+(tradableOnly?'?tradable_only=true':'')),
    getInstrumentConditions:(instrument) => {
      const symbol = String(instrument || '')
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(symbol)) throw new TypeError('Invalid Exness instrument name.')
      return request('GET','/v1/configuration/accounts/'+accountId+'/instruments/'+encodeURIComponent(symbol)+'/conditions')
    },
    getOperationStatus:(operationId) => {
      const id=String(operationId||'')
      if(!/^\d{1,20}$/.test(id)) throw new TypeError('Invalid Exness operation ID.')
      return request('GET','/v1/trading/accounts/'+accountId+'/operations/'+encodeURIComponent(id))
    },
    getOrdersHistory:(query='') => request('GET','/v1/history/accounts/'+accountId+'/orders'+query),
    getDealsHistory:(query='') => request('GET','/v1/history/accounts/'+accountId+'/deals'+query),
    request,
  }
}
