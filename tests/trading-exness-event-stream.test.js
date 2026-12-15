import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { generateKeyPairSync, verify as cryptoVerify } from 'node:crypto'
import { startExnessEventStream } from '../server/services/trading-exness-event-stream.js'

const {privateKey,publicKey}=generateKeyPairSync('ed25519')
const privateKeyPem=privateKey.export({type:'pkcs8',format:'pem'})
const connection={id:'exness-paper-1',provider:'exness',environment:'paper',external_account_id:'123456789'}
const credentials={apiKey:'exness-public-key',privateKeyPem}

class FakeWebSocket extends EventEmitter {
  static OPEN=1
  static instances=[]
  constructor(url,options){super();this.url=url;this.options=options;this.readyState=0;this.sent=[];FakeWebSocket.instances.push(this)}
  send(value){this.sent.push(JSON.parse(String(value)))}
  close(code=1000,reason='closed'){this.readyState=3;this.emit('close',code,Buffer.from(reason))}
  terminate(){this.close(1006,'terminated')}
}
function fakeDb(){
  const statements=[]
  return {statements,prepare(sql){return {run(...args){statements.push({sql,args});return {changes:1}}}}}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve))

test('Exness event worker signs WebSocket handshake and subscribes to transactions, account state and instruments',async()=>{
  FakeWebSocket.instances=[]
  const db=fakeDb(),events=[]
  const stream=startExnessEventStream({
    connection,credentials,db,WebSocketImpl:FakeWebSocket,onEvent:event=>events.push(event),
    clientFactory:()=>({resolveAccessPoint:async()=> 'https://account.exness.test'}),
  })
  await tick()
  const socket=FakeWebSocket.instances[0]
  assert.ok(socket)
  assert.equal(socket.url,'wss://account.exness.test/v1/server-events/accounts/123456789/ws/events')
  const headers=socket.options.headers
  assert.equal(headers['EXN-API-KEY'],'exness-public-key')
  const data=Buffer.from(headers['EXN-DATA'],'base64url')
  assert.equal(cryptoVerify(null,data,publicKey,Buffer.from(headers['EXN-SIGN'],'base64url')),true)
  assert.equal(JSON.parse(data.toString()).path,'/v1/server-events/accounts/123456789/ws/events')
  socket.readyState=FakeWebSocket.OPEN
  socket.emit('open')
  assert.deepEqual(socket.sent.map(item=>item.subscribe.event),['transactions','account_state','instruments'])
  assert.deepEqual(socket.sent[2].subscribe.instruments,['all'])
  const snapshot={event_type:'trading_state_snapshot',event_time:'2026-12-15T12:00:00.000Z',payload:{positions:[],orders:[],account_state:{balance:'1000',equity:'1000',used_margin:'0'}}}
  const transaction={event_type:'transaction_event',operation_id:'777',client_request_id:'dreypella-paper-1',status:'success',event_time:'2026-12-15T12:00:01.000Z',payload:{orders:[]}}
  socket.emit('message',Buffer.from(JSON.stringify(snapshot)))
  socket.emit('message',Buffer.from(JSON.stringify(transaction)))
  socket.emit('message',Buffer.from(JSON.stringify(transaction)))
  const inserts=db.statements.filter(item=>item.sql.includes('INSERT OR IGNORE INTO trading_broker_events'))
  assert.equal(inserts.length,3)
  assert.equal(inserts[1].args[4],inserts[2].args[4],'duplicate events must have the same idempotency hash')
  assert.equal(inserts[1].args[5],'777')
  assert.equal(inserts[1].args[6],'dreypella-paper-1')
  assert.equal(events.length,3)
  assert.ok(stream.getState().lastSnapshotAt)
  stream.stop()
  assert.equal(stream.getState().active,false)
  assert.ok(db.statements.some(item=>item.sql.includes('INSERT INTO trading_broker_event_streams')&&item.args[2]==='stopped'))
})

test('Exness event worker refuses live accounts and does not retry permanent handshake failures',async()=>{
  assert.throws(()=>startExnessEventStream({connection:{...connection,environment:'live'},credentials,db:fakeDb()}),/demo\/paper/)
  FakeWebSocket.instances=[]
  const db=fakeDb()
  const stream=startExnessEventStream({
    connection,credentials,db,WebSocketImpl:FakeWebSocket,reconnectBaseMs:1,reconnectMaxMs:1,
    clientFactory:()=>({resolveAccessPoint:async()=> 'https://account.exness.test'}),
  })
  await tick()
  const socket=FakeWebSocket.instances[0]
  socket.emit('unexpected-response',{},{
    statusCode:429,
    resume(){},
  })
  await tick()
  assert.equal(stream.getState().active,false)
  assert.ok(db.statements.some(item=>item.sql.includes('INSERT INTO trading_broker_event_streams')&&item.args[6]==='REQUEST_RATE_LIMIT'))
  stream.stop()
})
