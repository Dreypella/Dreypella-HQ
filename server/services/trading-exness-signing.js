import { createHash, sign as cryptoSign, createPrivateKey, createPublicKey, timingSafeEqual } from 'node:crypto'

const EMPTY_BODY_HASH = createHash('sha256').update(Buffer.alloc(0)).digest('base64url')

function base64urlJson(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

function loadExnessPrivateKey(value) {
  const input=String(value||'').trim()
  if(/^[a-f0-9]{128}$/i.test(input)){
    const raw=Buffer.from(input,'hex')
    const pkcs8Prefix=Buffer.from('302e020100300506032b657004220420','hex')
    const key=createPrivateKey({key:Buffer.concat([pkcs8Prefix,raw.subarray(0,32)]),format:'der',type:'pkcs8'})
    const derivedPublic=createPublicKey(key).export({type:'spki',format:'der'}).subarray(-32)
    if(!timingSafeEqual(derivedPublic,raw.subarray(32))) throw new TypeError('Exness 128-character private key has a mismatched public-key suffix.')
    return key
  }
  return createPrivateKey(input)
}

/**
 * Build the Ed25519 request-signing headers required by the Exness Trader API.
 * The caller must send the exact path and body bytes supplied here without
 * reordering query parameters or serializing the body a second time.
 */
export function createExnessSignedHeaders({
  apiKey,
  privateKeyPem,
  method,
  path,
  body,
  idempotencyKey = '',
  timestamp = Date.now(),
}) {
  if (typeof apiKey !== 'string' || apiKey.length < 8 || apiKey.length > 256) {
    throw new TypeError('A valid Exness API key is required.')
  }
  if (typeof privateKeyPem !== 'string' || privateKeyPem.length < 80 || privateKeyPem.length > 12000) {
    throw new TypeError('A valid Exness Ed25519 private key is required.')
  }
  const verb = String(method || '').toUpperCase()
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(verb)) {
    throw new TypeError('Unsupported Exness HTTP method.')
  }
  if (typeof path !== 'string' || !path.startsWith('/') || path.includes('#') || path.length > 2048) {
    throw new TypeError('Exness request path must be an exact relative path and query string.')
  }
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new TypeError('A valid Exness request timestamp is required.')
  }
  const key = String(idempotencyKey)
  if (verb === 'GET' && key !== '') {
    throw new TypeError('Exness signed GET requests require an empty idempotency key.')
  }
  if (verb !== 'GET' && !/^[A-Za-z0-9._~-]{5,128}$/.test(key)) {
    throw new TypeError('Exness mutating requests require a valid 5-128 character idempotency key.')
  }
  const bodyBytes = body === undefined || body === null
    ? Buffer.alloc(0)
    : Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8')
  const payload = {
    api_key: apiKey,
    idempotency_key: key,
    timestamp,
    sign_version: 1,
    method: verb,
    path,
    body_hash: createHash('sha256').update(bodyBytes).digest('base64url'),
  }
  const encodedData = base64urlJson(payload)
  const decodedData = Buffer.from(encodedData, 'base64url')
  const privateKey = loadExnessPrivateKey(privateKeyPem)
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new TypeError('Exness API signing requires an Ed25519 private key.')
  }
  const signature = cryptoSign(null, decodedData, privateKey).toString('base64url')
  return {
    'EXN-API-KEY': apiKey,
    'EXN-IDEMPOTENCY-KEY': key,
    'EXN-TIMESTAMP': String(timestamp),
    'EXN-SIGN-VERSION': '1',
    'EXN-DATA': encodedData,
    'EXN-SIGN': signature,
  }
}

export function exnessEmptyBodyHash() {
  return EMPTY_BODY_HASH
}
