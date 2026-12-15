import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { createMetaTraderBridgeClient, hasMetaTraderBridgeConfiguration } from '../server/services/trading-metatrader-bridge.js'
import { fetchMetaTraderDailyPnl, metaTraderPositions } from '../server/services/trading-reconciliation-service.js'

const connection={id:'headway-demo',provider:'headway',environment:'paper',external_account_id:'12345678'}
const credentials={terminalServer:'Headway-Demo'}

test('MetaTrader bridge signs exact read-only requests with HMAC and refuses trading methods',async()=>{
  const oldUrl=process.env.DREYPELLA_MT5_BRIDGE_URL,oldSecret=process.env.DREYPELLA_MT5_BRIDGE_SECRET
  process.env.DREYPELLA_MT5_BRIDGE_URL='http://127.0.0.1:8788'
  process.env.DREYPELLA_MT5_BRIDGE_SECRET='test-bridge-secret-with-at-least-32-characters'
  try{
    const calls=[]
    const client=createMetaTraderBridgeClient(connection,credentials,async(url,options)=>{
      calls.push({url,options})
      return new Response(JSON.stringify({login:'12345678',server:'Headway-Demo',trade_mode:0}),{status:200})
    })
    const account=await client.getAccount()
    assert.equal(account.login,'12345678')
    const call=calls[0],timestamp=call.options.headers['X-Dreypella-Timestamp']
    const canonical=[timestamp,'GET','/v1/account',createHash('sha256').update('').digest('hex')].join('\n')
    const expected=createHmac('sha256',process.env.DREYPELLA_MT5_BRIDGE_SECRET).update(canonical).digest('hex')
    assert.equal(call.options.headers['X-Dreypella-Signature'],expected)
    await assert.rejects(()=>client.request('POST','/v1/orders'),/read-only GET/)
    await assert.rejects(()=>client.request('GET','/v1/../account'),/safe read-only/)
  }finally{
    if(oldUrl===undefined)delete process.env.DREYPELLA_MT5_BRIDGE_URL;else process.env.DREYPELLA_MT5_BRIDGE_URL=oldUrl
    if(oldSecret===undefined)delete process.env.DREYPELLA_MT5_BRIDGE_SECRET;else process.env.DREYPELLA_MT5_BRIDGE_SECRET=oldSecret
  }
})

test('MetaTrader bridge refuses insecure remote URLs and insufficient shared secrets',()=>{
  const oldUrl=process.env.DREYPELLA_MT5_BRIDGE_URL,oldSecret=process.env.DREYPELLA_MT5_BRIDGE_SECRET
  try{
    process.env.DREYPELLA_MT5_BRIDGE_URL='http://remote.example'
    process.env.DREYPELLA_MT5_BRIDGE_SECRET='test-bridge-secret-with-at-least-32-characters'
    assert.throws(()=>createMetaTraderBridgeClient(connection,credentials),/HTTPS/)
    process.env.DREYPELLA_MT5_BRIDGE_URL='https://bridge.example'
    process.env.DREYPELLA_MT5_BRIDGE_SECRET='short'
    assert.throws(()=>createMetaTraderBridgeClient(connection,credentials),/not configured/)
  }finally{
    if(oldUrl===undefined)delete process.env.DREYPELLA_MT5_BRIDGE_URL;else process.env.DREYPELLA_MT5_BRIDGE_URL=oldUrl
    if(oldSecret===undefined)delete process.env.DREYPELLA_MT5_BRIDGE_SECRET;else process.env.DREYPELLA_MT5_BRIDGE_SECRET=oldSecret
  }
})

test('MetaTrader daily P&L aggregates only realized exits and separately tracks commissions and swaps',async()=>{
  const now=new Date('2026-12-15T14:00:00.000Z')
  const result=await fetchMetaTraderDailyPnl(async(_connection,method,path)=>{
    assert.equal(method,'GET')
    assert.match(path,/history\/deals\?from=/)
    return {complete:true,deals:[
      {ticket:'1',time:'2026-12-15T08:00:00.000Z',type:'buy',entry:'in',profit:0,commission:-1,swap:0,fee:0},
      {ticket:'2',time:'2026-12-15T09:00:00.000Z',type:'buy',entry:'out',profit:25,commission:-1,swap:-0.5,fee:0},
      {ticket:'3',time:'2026-12-15T10:00:00.000Z',type:'balance',entry:'unknown',profit:500,commission:0,swap:0,fee:0},
      {ticket:'4',time:'2026-12-15T11:00:00.000Z',type:'commission',entry:'unknown',profit:-0.5,commission:0,swap:0,fee:0},
    ]}
  },connection,now)
  assert.equal(result.dailyPnlComplete,true)
  assert.equal(result.realisedDayPnl,25)
  assert.equal(result.feesDay,2.5)
  assert.equal(result.swapsDay,0.5)
  const incomplete=await fetchMetaTraderDailyPnl(async()=>({complete:false,deals:[]}),connection,now)
  assert.equal(incomplete.dailyPnlComplete,false)
})

test('MetaTrader positions require broker instrument classification and valid prices',()=>{
  const rows=metaTraderPositions([{ticket:'10',symbol:'EURUSD',market:'forex',side:'long',volume:0.1,price_open:1.08,price_current:1.09,profit:1.0}], 'USD')
  assert.equal(rows[0].externalPositionId,'10')
  assert.equal(rows[0].market,'forex')
  assert.equal(rows[0].markPrice,1.09)
  assert.throws(()=>metaTraderPositions([{ticket:'11',symbol:'US30',market:'unknown',side:'long',volume:1,price_open:100,price_current:101,profit:1}],'USD'),/classification/)
})


test('MetaTrader bridge registry isolates broker server and account endpoints',async()=>{
  const oldRegistry=process.env.DREYPELLA_MT5_BRIDGE_REGISTRY_JSON
  const oldUrl=process.env.DREYPELLA_MT5_BRIDGE_URL,oldSecret=process.env.DREYPELLA_MT5_BRIDGE_SECRET
  delete process.env.DREYPELLA_MT5_BRIDGE_URL
  delete process.env.DREYPELLA_MT5_BRIDGE_SECRET
  process.env.DREYPELLA_MT5_BRIDGE_REGISTRY_JSON=JSON.stringify({
    'headway|Headway-Demo|12345678':{url:'http://127.0.0.1:8790',secret:'headway-demo-secret-with-at-least-32-characters'},
    'assex_markets|Assex-Demo|98765432':{url:'https://assex-bridge.example',secret:'assex-demo-secret-with-at-least-32-characters'},
  })
  try{
    assert.equal(hasMetaTraderBridgeConfiguration('headway','Headway-Demo','12345678'),true)
    assert.equal(hasMetaTraderBridgeConfiguration('headway','Headway-Real','12345678'),false)
    const client=createMetaTraderBridgeClient(connection,credentials,async(url)=>{
      assert.equal(url,'http://127.0.0.1:8790/v1/account')
      return new Response(JSON.stringify({login:'12345678'}),{status:200})
    })
    assert.equal((await client.getAccount()).login,'12345678')
  }finally{
    if(oldRegistry===undefined)delete process.env.DREYPELLA_MT5_BRIDGE_REGISTRY_JSON;else process.env.DREYPELLA_MT5_BRIDGE_REGISTRY_JSON=oldRegistry
    if(oldUrl===undefined)delete process.env.DREYPELLA_MT5_BRIDGE_URL;else process.env.DREYPELLA_MT5_BRIDGE_URL=oldUrl
    if(oldSecret===undefined)delete process.env.DREYPELLA_MT5_BRIDGE_SECRET;else process.env.DREYPELLA_MT5_BRIDGE_SECRET=oldSecret
  }
})
