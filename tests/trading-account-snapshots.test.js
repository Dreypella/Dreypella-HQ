import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

async function fixture(provider) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'dreypella-broker-snapshot-'))
  const previousDataDir = process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR = dataDir
  const database = await import('../server/database/connection.js')
  const service = await import('../server/services/trading-reconciliation-service.js')
  const db = await database.initializeDatabase()
  const userId=randomUUID(),connectionId=randomUUID(),now=new Date().toISOString()
  db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
    VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
    .run(userId,userId+'@broker-snapshot.test','Broker Snapshot Test',now,now)
  db.prepare(`INSERT INTO trading_broker_connections(
    id,provider,environment,display_name,external_account_id,account_currency,account_type,
    credentials_ciphertext,credentials_iv,credentials_tag,status,created_by,created_at,updated_at
  ) VALUES(?,?,'paper','Snapshot test account','snapshot-account','USD','paper','ciphertext','iv','tag','verified',?,?,?)`)
    .run(connectionId,provider,userId,now,now)
  return {dataDir,previousDataDir,database,service,db,userId,connectionId,now,
    identity:{user:{id:userId,status:'active',permissions:['trading.reconcile'],roles:['CEO']}}}
}
async function cleanup(f) {
  try { f.database.closeDatabase() } catch {}
  if(f.previousDataDir===undefined)delete process.env.DREYPELLA_DATA_DIR
  else process.env.DREYPELLA_DATA_DIR=f.previousDataDir
  await rm(f.dataDir,{recursive:true,force:true})
}

test('Alpaca broker snapshots persist equity, margin, positions and incomplete daily P&L evidence',async()=>{
  const f=await fixture('alpaca')
  try {
    const request=async(_connection,method,path)=>{
      assert.equal(method,'GET')
      if(path==='/v2/account')return {currency:'USD',cash:'900',equity:'1120',last_equity:'1100',initial_margin:'100',buying_power:'500'}
      if(path==='/v2/positions')return [{asset_class:'us_equity',asset_id:'asset-aapl',symbol:'AAPL',qty:'2',side:'long',avg_entry_price:'100',current_price:'110',unrealized_pl:'20'}]
      throw new Error('Unexpected Alpaca endpoint: '+path)
    }
    const snapshot=await f.service.refreshTradingAccountSnapshot(f.connectionId,f.identity,request)
    assert.equal(snapshot.balance,900)
    assert.equal(snapshot.equity,1120)
    assert.equal(snapshot.marginReconciliationStatus,'matched')
    assert.equal(snapshot.marginUsed,100)
    assert.equal(snapshot.marginAvailable,500)
    assert.equal(snapshot.dailyPnlComplete,false)
    assert.equal(snapshot.reconciliationStatus,'pending')
    assert.equal(snapshot.positionCount,1)
    const evidence=f.service.getTradingRiskEvidence(f.connectionId)
    assert.equal(evidence.account.equity,1120)
    assert.equal(evidence.account.marginReconciliationStatus,'matched')
    assert.equal(evidence.account.dailyPnlComplete,false)
    assert.equal(evidence.positions.length,1)
    assert.equal(evidence.positions[0].quantity,2)
    assert.equal(f.db.prepare('SELECT COUNT(*) AS count FROM trading_events WHERE event_type=?').get('broker_account_snapshot_recorded').count,1)
  } finally { await cleanup(f) }
})

test('OANDA broker snapshots persist account NAV, margin and separate long/short position legs',async()=>{
  const f=await fixture('oanda')
  try {
    const request=async(_connection,method,path)=>{
      assert.equal(method,'GET')
      if(path.endsWith('/summary'))return {account:{currency:'USD',balance:'10000',NAV:'10500',marginUsed:'500',marginAvailable:'10000',unrealizedPL:'500'}}
      if(path.endsWith('/openPositions'))return {positions:[{instrument:'EUR_USD',long:{units:'1000',averagePrice:'1.1',unrealizedPL:'10'},short:{units:'0',averagePrice:'0',unrealizedPL:'0'}}]}
      throw new Error('Unexpected OANDA endpoint: '+path)
    }
    const snapshot=await f.service.refreshTradingAccountSnapshot(f.connectionId,f.identity,request)
    assert.equal(snapshot.balance,10000)
    assert.equal(snapshot.equity,10500)
    assert.equal(snapshot.marginUsed,500)
    assert.equal(snapshot.marginAvailable,10000)
    assert.equal(snapshot.dailyPnlComplete,false)
    assert.equal(snapshot.positionCount,1)
    const position=f.db.prepare('SELECT * FROM trading_positions WHERE broker_connection_id=?').get(f.connectionId)
    assert.equal(position.symbol,'EUR_USD')
    assert.equal(position.side,'long')
    assert.equal(position.quantity,1000)
    assert.equal(f.service.getTradingRiskEvidence(f.connectionId).account.reconciliationStatus,'pending')
    assert.equal(f.service.getTradingRiskEvidence(f.connectionId).account.marginReconciliationStatus,'matched')
  } finally { await cleanup(f) }
})
