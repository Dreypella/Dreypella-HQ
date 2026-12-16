import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createCipheriv, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { initializePostgresDatabase, getPostgresDatabase, closePostgresDatabase } from '../server/database/postgres-connection.js'
import { listVerifiedExnessPaperConnectionsFromPostgres } from '../server/services/postgres/trading-service.js'
import { startExnessEventStreamWithPostgres } from '../server/services/postgres/trading-exness-event-stream.js'

const enabled=Boolean(process.env.DREYPELLA_HQ_DATABASE_URL)

class FakeWebSocket extends EventEmitter {
  static OPEN=1
  static created=new EventEmitter()
  constructor(url,options){
    super()
    this.url=url
    this.options=options
    this.readyState=0
    this.sent=[]
    FakeWebSocket.created.emit('socket',this)
    queueMicrotask(()=>{this.readyState=FakeWebSocket.OPEN;this.emit('open')})
  }
  send(value){this.sent.push(JSON.parse(value));this.emit('sent')}
  close(code=1000){this.readyState=3;this.emit('close',code)}
  terminate(){this.readyState=3;this.emit('close',1006)}
}

test('Exness scheduled event worker loads credentials and persists deduplicated events in PostgreSQL', {skip:!enabled}, async()=>{
  await initializePostgresDatabase({applicationName:'dreypella-hq-postgres-exness-stream-test',maxConnections:3})
  const db=getPostgresDatabase(),userId=randomUUID(),connectionId=randomUUID(),now=new Date().toISOString()
  const previousKey=process.env.DREYPELLA_TRADING_ENCRYPTION_KEY
  const encryptionKey=randomBytes(32)
  process.env.DREYPELLA_TRADING_ENCRYPTION_KEY=encryptionKey.toString('base64')
  const keyPair=generateKeyPairSync('ed25519')
  const privateKeyPem=keyPair.privateKey.export({type:'pkcs8',format:'pem'})
  const credentials={apiKey:'exness-test-api-key-123456',privateKeyPem,discoveryBaseUrl:'https://discovery.example.invalid'}
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey,iv)
  const encrypted=Buffer.concat([cipher.update(JSON.stringify(credentials),'utf8'),cipher.final()])
  const event={event_type:'transaction_update',operation_id:'operation-1',client_request_id:'request-1',status:'filled',event_time:now,amount:'100'}
  let stream

  try{
    await db.execute(
      `INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
       VALUES($1,$2,'Exness Stream Test','test-hash','test-salt','scrypt','active',FALSE,$3,$3)`,
      [userId,'exness-stream-'+userId+'@example.invalid',now],
    )
    await db.execute(
      `INSERT INTO trading_broker_connections(id,provider,environment,display_name,external_account_id,account_currency,account_type,
       credentials_ciphertext,credentials_iv,credentials_tag,status,created_by,created_at,updated_at)
       VALUES($1,'exness','paper','Exness Demo','123456789','USD','standard',$2,$3,$4,'verified',$5,$6,$6)`,
      [connectionId,encrypted.toString('base64'),iv.toString('base64'),cipher.getAuthTag().toString('base64'),userId,now],
    )

    const verified=await listVerifiedExnessPaperConnectionsFromPostgres()
    const account=verified.find(item=>item.connection.id===connectionId)
    assert.ok(account)
    assert.equal(account.credentials.apiKey,credentials.apiKey)

    const socketPromise=new Promise(resolve=>FakeWebSocket.created.once('socket',resolve))
    stream=startExnessEventStreamWithPostgres({
      connection:account.connection,
      credentials:account.credentials,
      db,
      WebSocketImpl:FakeWebSocket,
      clientFactory:()=>({resolveAccessPoint:async()=>'https://stream.example.invalid'}),
    })
    const socket=await socketPromise
    await new Promise(resolve=>socket.once('sent',resolve))
    socket.emit('message',Buffer.from(JSON.stringify(event)))
    socket.emit('message',Buffer.from(JSON.stringify(event)))

    let count=0
    for(let attempt=0;attempt<30;attempt++){
      const row=await db.one('SELECT COUNT(*)::int AS count FROM trading_broker_events WHERE connection_id=$1',[connectionId])
      count=row.count
      if(count===1)break
      await new Promise(resolve=>setTimeout(resolve,20))
    }
    assert.equal(count,1,'Duplicate provider events must be deduplicated by stable event key')
    const stored=await db.one('SELECT event_type,operation_id,client_request_id,status,payload_json FROM trading_broker_events WHERE connection_id=$1',[connectionId])
    assert.equal(stored.event_type,'transaction_update')
    assert.equal(stored.operation_id,'operation-1')
    assert.equal(stored.client_request_id,'request-1')
    assert.equal(stored.status,'filled')
    const storedPayload=typeof stored.payload_json==='string'?JSON.parse(stored.payload_json):stored.payload_json
    assert.equal(storedPayload.amount,'100')

    await stream.stop()
    const state=await db.one('SELECT status FROM trading_broker_event_streams WHERE connection_id=$1',[connectionId])
    assert.equal(state.status,'stopped')
  }finally{
    if(stream)await stream.stop().catch(()=>{})
    await db.execute('DELETE FROM trading_broker_connections WHERE id=$1',[connectionId])
    await db.execute('DELETE FROM users WHERE id=$1',[userId])
    if(previousKey===undefined)delete process.env.DREYPELLA_TRADING_ENCRYPTION_KEY
    else process.env.DREYPELLA_TRADING_ENCRYPTION_KEY=previousKey
    await closePostgresDatabase()
  }
})
