import { createHash, randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import { getPostgresDatabase } from '../../database/postgres-connection.js'
import { createExnessClient } from '../trading-exness-client.js'
import { createExnessSignedHeaders } from '../trading-exness-signing.js'

const USER_AGENT='Dreypella-HQ/1.0'
const EVENT_PATH=accountId=>'/v1/server-events/accounts/'+encodeURIComponent(accountId)+'/ws/events'
const nowIso=()=>new Date().toISOString()

async function updateStreamState(db,connectionId,provider,status,fields={}) {
  const now=nowIso()
  await db.execute(`INSERT INTO trading_broker_event_streams
    (connection_id,provider,status,last_connected_at,last_event_at,last_snapshot_at,last_error_code,updated_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT(connection_id) DO UPDATE SET
      provider=EXCLUDED.provider,status=EXCLUDED.status,
      last_connected_at=COALESCE(EXCLUDED.last_connected_at,trading_broker_event_streams.last_connected_at),
      last_event_at=COALESCE(EXCLUDED.last_event_at,trading_broker_event_streams.last_event_at),
      last_snapshot_at=COALESCE(EXCLUDED.last_snapshot_at,trading_broker_event_streams.last_snapshot_at),
      last_error_code=EXCLUDED.last_error_code,updated_at=EXCLUDED.updated_at`,
    [connectionId,provider,status,fields.lastConnectedAt||null,fields.lastEventAt||null,fields.lastSnapshotAt||null,fields.lastErrorCode||null,now])
}

async function persistEvent(db,connection,event) {
  const eventType=String(event.event_type||'unknown')
  const payload=JSON.stringify(event)
  const parsedTime=event.event_time?new Date(event.event_time):null
  const eventTime=parsedTime&&!Number.isNaN(parsedTime.getTime())?parsedTime.toISOString():null
  const eventKey=createHash('sha256').update(eventType+'\n'+String(event.operation_id||'')+'\n'+String(event.client_request_id||'')+'\n'+String(eventTime||'')+'\n'+payload).digest('hex')
  await db.execute(`INSERT INTO trading_broker_events
    (id,connection_id,provider,event_type,event_key,operation_id,client_request_id,status,event_time,payload_json,received_at)
    VALUES($1,$2,'exness',$3,$4,$5,$6,$7,$8,$9::jsonb,$10)
    ON CONFLICT(connection_id,event_key) DO NOTHING`,
    [randomUUID(),connection.id,eventType,eventKey,event.operation_id?String(event.operation_id):null,
      event.client_request_id?String(event.client_request_id):null,event.status?String(event.status):null,
      eventTime,payload,nowIso()])
  return {eventType,eventTime}
}

export function startExnessEventStreamWithPostgres({
  connection,credentials,db=getPostgresDatabase(),WebSocketImpl=WebSocket,
  clientFactory=createExnessClient,reconnectBaseMs=1000,reconnectMaxMs=60000,onEvent=()=>{},
}) {
  if(connection?.provider!=='exness'||connection.environment!=='paper')throw new TypeError('The Exness event worker accepts verified demo/paper accounts only.')
  if(typeof db?.execute!=='function')throw new TypeError('A PostgreSQL database connection is required for Exness event persistence.')
  const accountId=String(connection.external_account_id||'')
  if(!/^\d{1,20}$/.test(accountId))throw new TypeError('Invalid Exness event account ID.')
  const client=clientFactory(connection,credentials)
  let active=true,socket=null,reconnectTimer=null,attempt=0,lastEventAt=null,lastSnapshotAt=null,lastErrorCode=null
  let eventQueue=Promise.resolve()
  const subscriptionIds=new Set()

  function sendSubscription(event,options={}) {
    if(!socket||socket.readyState!==WebSocketImpl.OPEN)return
    const id=randomUUID()
    subscriptionIds.add(id)
    socket.send(JSON.stringify({id,subscribe:{event,...options}}))
  }

  function scheduleReconnect() {
    if(!active||reconnectTimer)return
    attempt+=1
    const delay=Math.min(reconnectMaxMs,reconnectBaseMs*(2**Math.min(attempt-1,8)))
    void updateStreamState(db,connection.id,'exness','reconnecting',{lastEventAt,lastSnapshotAt,lastErrorCode}).catch(()=>{})
    reconnectTimer=setTimeout(()=>{reconnectTimer=null;void connect()},delay)
    reconnectTimer.unref?.()
  }

  async function connect() {
    if(!active)return
    await updateStreamState(db,connection.id,'exness','connecting',{lastEventAt,lastSnapshotAt,lastErrorCode})
    try {
      const accessPoint=await client.resolveAccessPoint()
      const url=new URL(accessPoint)
      url.protocol='wss:'
      const path=EVENT_PATH(accountId)
      const headers={
        'User-Agent':USER_AGENT,
        ...createExnessSignedHeaders({apiKey:credentials.apiKey,privateKeyPem:credentials.privateKeyPem,method:'GET',path,body:'',idempotencyKey:''}),
      }
      socket=new WebSocketImpl(url.origin+path,{headers,handshakeTimeout:15000,perMessageDeflate:false,maxPayload:2*1024*1024,followRedirects:false})
      socket.on('unexpected-response',(_request,response)=>{
        const status=Number(response.statusCode||0)
        lastErrorCode=status===429?'REQUEST_RATE_LIMIT':'WEBSOCKET_HANDSHAKE_'+String(status)
        void updateStreamState(db,connection.id,'exness','error',{lastEventAt,lastSnapshotAt,lastErrorCode}).catch(()=>{})
        response.resume()
        if([400,401,403,404,429].includes(status)){active=false;socket?.terminate()}
        else scheduleReconnect()
      })
      socket.on('open',()=>{
        attempt=0;lastErrorCode=null
        void updateStreamState(db,connection.id,'exness','connected',{lastConnectedAt:nowIso(),lastEventAt,lastSnapshotAt})
          .then(()=>{sendSubscription('transactions');sendSubscription('account_state');sendSubscription('instruments',{instruments:['all']})})
          .catch(()=>{lastErrorCode='DATABASE_STREAM_STATE_ERROR';scheduleReconnect()})
      })
      socket.on('message',data=>{
        eventQueue=eventQueue.then(async()=>{
          const event=JSON.parse(Buffer.isBuffer(data)?data.toString('utf8'):String(data))
          const saved=await persistEvent(db,connection,event)
          lastEventAt=nowIso()
          if(saved.eventType==='trading_state_snapshot')lastSnapshotAt=lastEventAt
          if(event.code!==undefined&&event.id&&subscriptionIds.has(String(event.id))){
            lastErrorCode='SUBSCRIPTION_'+String(event.code)
            await updateStreamState(db,connection.id,'exness','error',{lastEventAt,lastSnapshotAt,lastErrorCode})
          }else{
            await updateStreamState(db,connection.id,'exness','connected',{lastEventAt,lastSnapshotAt,lastErrorCode})
          }
          onEvent(event)
        }).catch(async()=>{
          lastErrorCode='EVENT_PARSE_OR_PERSIST_ERROR'
          await updateStreamState(db,connection.id,'exness','error',{lastEventAt,lastSnapshotAt,lastErrorCode}).catch(()=>{})
        })
      })
      socket.on('error',()=>{
        lastErrorCode='WEBSOCKET_TRANSPORT_ERROR'
        void updateStreamState(db,connection.id,'exness','reconnecting',{lastEventAt,lastSnapshotAt,lastErrorCode}).catch(()=>{})
      })
      socket.on('close',code=>{
        socket=null
        lastErrorCode='WEBSOCKET_CLOSED_'+String(code)
        scheduleReconnect()
      })
    }catch(error){
      lastErrorCode=String(error.code||'EXNESS_EVENT_CONNECT_FAILED').slice(0,80)
      await updateStreamState(db,connection.id,'exness','error',{lastEventAt,lastSnapshotAt,lastErrorCode}).catch(()=>{})
      scheduleReconnect()
    }
  }

  void connect().catch(()=>{lastErrorCode='EXNESS_EVENT_CONNECT_FAILED';scheduleReconnect()})
  return {
    async stop(){
      active=false
      if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null}
      if(socket){const current=socket;socket=null;current.close(1000,'Worker stopped')}
      await eventQueue
      await updateStreamState(db,connection.id,'exness','stopped',{lastEventAt,lastSnapshotAt,lastErrorCode})
    },
    getState(){return {active,attempt,lastEventAt,lastSnapshotAt,lastErrorCode,readyState:socket?.readyState??null}},
  }
}
