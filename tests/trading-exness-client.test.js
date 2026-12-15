import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, verify as verifySignature } from 'node:crypto'
import { createExnessClient } from '../server/services/trading-exness-client.js'

const {privateKey,publicKey}=generateKeyPairSync('ed25519')
const privateKeyPem=privateKey.export({type:'pkcs8',format:'pem'})
const publicKeyPem=publicKey.export({type:'spki',format:'pem'})
const connection={id:'exness-paper-1',provider:'exness',environment:'paper',external_account_id:'123456789'}

function inspectSignedRequest(url,options){
  const headers=options.headers
  const payloadBytes=Buffer.from(headers['EXN-DATA'],'base64url')
  assert.equal(verifySignature(null,payloadBytes,publicKey,Buffer.from(headers['EXN-SIGN'],'base64url')),true)
  assert.equal(headers['EXN-SIGN-VERSION'],'1')
  assert.equal(headers['EXN-IDEMPOTENCY-KEY'],'')
  assert.equal(headers['User-Agent'],'Dreypella-HQ/1.0')
  const payload=JSON.parse(payloadBytes.toString('utf8'))
  assert.equal(payload.path,new URL(url).pathname+new URL(url).search)
  assert.equal(payload.method,'GET')
  return payload
}

test('Exness client discovers and caches the account Access Point before read-only requests',async()=>{
  const calls=[]
  const fetchImpl=async(url,options)=>{
    calls.push({url,options})
    if(url.startsWith('https://gateway.exness.test/')){
      inspectSignedRequest(url,options)
      return new Response(JSON.stringify({access_point:'https://account-access.exness.test',account_id:'123456789'}),{status:200})
    }
    inspectSignedRequest(url,options)
    if(url.endsWith('/account')) return new Response(JSON.stringify({account_id:'123456789',currency:'USD',account_status:'active',trade_mode:'enabled'}),{status:200})
    if(url.endsWith('/snapshot')) return new Response(JSON.stringify({account_state:{balance:'1000.00',equity:'1010.00'},open_positions:[],open_orders:[]}),{status:200})
    if(url.endsWith('/instruments?tradable_only=true')) return new Response(JSON.stringify({instruments:['EURUSD','XAUUSD']}),{status:200})
    return new Response(JSON.stringify({volume_min:'0.01',volume_max:'200',volume_step:'0.01',point_digits:2}),{status:200})
  }
  const client=createExnessClient(connection,{apiKey:'exness-test-public-key',privateKeyPem,discoveryBaseUrl:'https://gateway.exness.test'},fetchImpl)
  assert.equal((await client.getAccount()).account_id,'123456789')
  assert.equal((await client.getSnapshot()).account_state.equity,'1010.00')
  assert.deepEqual((await client.getInstruments(true)).instruments,['EURUSD','XAUUSD'])
  assert.equal((await client.getInstrumentConditions('XAUUSD')).volume_step,'0.01')
  assert.equal(calls.filter(call=>call.url.startsWith('https://gateway.exness.test/')).length,1)
  assert.equal(calls.length,5)
})

test('Exness client rejects account mismatch, unsafe hosts, bad account IDs and API errors',async()=>{
  assert.throws(()=>createExnessClient({...connection,external_account_id:'12/34'},{apiKey:'exness-test-public-key',privateKeyPem,discoveryBaseUrl:'https://gateway.exness.test'},fetch),/decimal string/)
  assert.throws(()=>createExnessClient(connection,{apiKey:'exness-test-public-key',privateKeyPem,discoveryBaseUrl:'http://gateway.exness.test'},fetch),/HTTPS/)
  const client=createExnessClient(connection,{apiKey:'exness-test-public-key',privateKeyPem,discoveryBaseUrl:'https://gateway-mismatch.exness.test'},async(url)=>{
    if(url.includes('/access-point')) return new Response(JSON.stringify({access_point:'https://account-access.exness.test',account_id:'999'}),{status:200})
    return new Response('{}',{status:200})
  })
  await assert.rejects(()=>client.getAccount(),/account ID mismatch/)
  const failing=createExnessClient(connection,{apiKey:'exness-test-public-key',privateKeyPem,discoveryBaseUrl:'https://gateway-error.exness.test'},async(url)=>{
    if(url.includes('/access-point')) return new Response(JSON.stringify({access_point:'https://account-error.exness.test',account_id:'123456789'}),{status:200})
    return new Response(JSON.stringify({code:'AUTH_PERMISSION_DENIED'}),{status:403})
  })
  await assert.rejects(()=>failing.getAccount(),error=>error.status===403&&error.code==='AUTH_PERMISSION_DENIED')
})

test('Exness adapter is read-only until asynchronous order recovery and reconciliation are certified',async()=>{
  const {createTradingBrokerAdapter}=await import('../server/services/trading-broker-adapters.js')
  const calls=[]
  const adapter=createTradingBrokerAdapter(connection,async(...args)=>{calls.push(args);return {account_id:'123456789'}})
  await adapter.getAccount()
  assert.equal(calls[0][2],'/v1/configuration/accounts/123456789/account')
  await assert.rejects(()=>adapter.submitOrder(),error=>error.code==='BROKER_EXECUTION_NOT_CERTIFIED')
  await assert.rejects(()=>adapter.findOrderByClientId('client-id'),error=>error.code==='BROKER_EXECUTION_NOT_CERTIFIED')
})


test('Exness operation recovery validates operation IDs and queries the account-scoped status endpoint',async()=>{
  const paths=[]
  const client=createExnessClient(connection,{apiKey:'exness-test-public-key',privateKeyPem,discoveryBaseUrl:'https://gateway-operation.exness.test'},async(url)=>{
    if(url.includes('/access-point'))return new Response(JSON.stringify({access_point:'https://account-operation.exness.test',account_id:'123456789'}),{status:200})
    paths.push(new URL(url).pathname)
    return new Response(JSON.stringify({operation_id:'777',status:'confirmed'}),{status:200})
  })
  await assert.rejects(()=>client.getOperationStatus('bad-id'),/Invalid Exness operation ID/)
  const status=await client.getOperationStatus('777')
  assert.equal(status.status,'confirmed')
  assert.deepEqual(paths,['/v1/trading/accounts/123456789/operations/777'])
})
