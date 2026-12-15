import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, verify as cryptoVerify, createHash } from 'node:crypto'
import { createExnessSignedHeaders, exnessEmptyBodyHash } from '../server/services/trading-exness-signing.js'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const privateKeyPem = privateKey.export({ type:'pkcs8', format:'pem' })
const publicKeyPem = publicKey.export({ type:'spki', format:'pem' })

test('Exness GET signature binds exact path, query, timestamp and empty idempotency key', () => {
  const headers = createExnessSignedHeaders({
    apiKey:'exness-public-key',
    privateKeyPem,
    method:'GET',
    path:'/v1/trading/access-point?account_id=123456',
    timestamp:1773656070123,
  })
  const payloadBytes = Buffer.from(headers['EXN-DATA'],'base64url')
  assert.equal(headers['EXN-IDEMPOTENCY-KEY'],'')
  assert.equal(headers['EXN-TIMESTAMP'],'1773656070123')
  assert.equal(headers['EXN-SIGN-VERSION'],'1')
  assert.equal(cryptoVerify(null,payloadBytes,publicKey,Buffer.from(headers['EXN-SIGN'],'base64url')),true)
  const payload = JSON.parse(payloadBytes.toString('utf8'))
  assert.equal(payload.path,'/v1/trading/access-point?account_id=123456')
  assert.equal(payload.body_hash,exnessEmptyBodyHash())
})

test('Exness mutating signature hashes the exact transmitted JSON body', () => {
  const body = '{"symbol":"XAUUSD","volume":"0.01"}'
  const headers = createExnessSignedHeaders({
    apiKey:'exness-public-key',
    privateKeyPem,
    method:'POST',
    path:'/v1/trading/accounts/123/orders',
    body,
    idempotencyKey:'dreypella-order-0001',
    timestamp:1773656070123,
  })
  const payloadBytes = Buffer.from(headers['EXN-DATA'],'base64url')
  assert.equal(cryptoVerify(null,payloadBytes,publicKey,Buffer.from(headers['EXN-SIGN'],'base64url')),true)
  assert.equal(JSON.parse(payloadBytes.toString()).body_hash,createHash('sha256').update(body).digest('base64url'))
})

test('Exness signing rejects malformed paths, invalid idempotency keys and non-Ed25519 keys', () => {
  const base = { apiKey:'exness-public-key',privateKeyPem,method:'GET',path:'/v1/accounts',timestamp:1773656070123 }
  assert.throws(()=>createExnessSignedHeaders({...base,path:'https://example.com'}),/relative path/)
  assert.throws(()=>createExnessSignedHeaders({...base,method:'POST',idempotencyKey:'bad key'}),/idempotency key/)
  const { privateKey: rsaPrivateKey } = generateKeyPairSync('rsa',{modulusLength:2048})
  assert.throws(()=>createExnessSignedHeaders({...base,privateKeyPem:rsaPrivateKey.export({type:'pkcs8',format:'pem'})}),/Ed25519/)
})


test('Exness signing accepts its generated 128-character hex Ed25519 private key format',()=>{
  const seed=privateKey.export({type:'pkcs8',format:'der'}).subarray(-32)
  const publicBytes=publicKey.export({type:'spki',format:'der'}).subarray(-32)
  const generatedHex=Buffer.concat([seed,publicBytes]).toString('hex')
  const headers=createExnessSignedHeaders({apiKey:'exness-public-key',privateKeyPem:generatedHex,method:'GET',path:'/v1/configuration/accounts/123/account',timestamp:1773656070123})
  const payload=Buffer.from(headers['EXN-DATA'],'base64url')
  assert.equal(cryptoVerify(null,payload,publicKey,Buffer.from(headers['EXN-SIGN'],'base64url')),true)
  const tampered=Buffer.from(generatedHex,'hex')
  tampered[63]^=1
  assert.throws(()=>createExnessSignedHeaders({apiKey:'exness-public-key',privateKeyPem:tampered.toString('hex'),method:'GET',path:'/v1/configuration/accounts/123/account',timestamp:1773656070123}),/mismatched public-key suffix/)
})
