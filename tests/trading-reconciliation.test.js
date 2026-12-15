import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

test('broker reconciliation persists partial fills idempotently and emergency stop requires Founder Authority to clear', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'dreypella-trading-reconcile-'))
  const previousDataDir = process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR = dataDir
  let database
  try {
    database = await import('../server/database/connection.js')
    const reconciliation = await import('../server/services/trading-reconciliation-service.js')
    const execution = await import('../server/services/trading-execution-service.js')
    const db = await database.initializeDatabase()
    const userId = randomUUID(), connectionId = randomUUID(), policyId = randomUUID(), orderId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId,userId+'@trading-reconcile.test','Trading Reconciliation Test',now,now)
    db.prepare(`INSERT INTO trading_broker_connections(
      id,provider,environment,display_name,external_account_id,account_currency,account_type,
      credentials_ciphertext,credentials_iv,credentials_tag,status,created_by,created_at,updated_at
    ) VALUES(?,'alpaca','paper','Test paper account','paper-account-1','USD','paper','ciphertext','iv','tag','verified',?,?,?)`)
      .run(connectionId,userId,now,now)
    db.prepare(`INSERT INTO trading_risk_policies(
      id,broker_connection_id,mode,enabled,auto_execute_ai,max_order_notional,max_daily_loss,
      max_open_positions,risk_per_trade_percent,allowed_markets_json,allowed_symbols_json,
      require_stop_loss,created_at,updated_at
    ) VALUES(?,?,'paper',1,0,10000,1000,10,1,'["forex"]','[]',1,?,?)`)
      .run(policyId,connectionId,now,now)
    db.prepare(`INSERT INTO trading_orders(
      id,broker_connection_id,risk_policy_id,requested_by,actor_type,actor_id,market,symbol,side,
      quantity,order_type,limit_price,stop_loss,take_profit,estimated_entry,estimated_notional,
      currency,mode,status,idempotency_key,requested_reason,created_at,updated_at
    ) VALUES(?,?,?,?,'human',?,'forex','EURUSD','buy',1,'market',NULL,1.09,NULL,1.1,1.1,'USD','paper','approved','reconcile-order-key','Test reconciliation',?,?)`)
      .run(orderId,connectionId,policyId,userId,userId,now,now)
    const identity = { user:{id:userId,status:'active',roles:['CEO'],permissions:['trading.reconcile','trading.risk.manage','trading.read','trading.orders.create']} }
    db.prepare(`INSERT INTO trading_instruments(
      id,broker_connection_id,market,symbol,min_quantity,max_quantity,quantity_step,price_tick,
      quantity_precision,price_precision,supported_order_types_json,trading_status,metadata_source,broker_updated_at,updated_at
    ) VALUES(?,?,'forex','EURUSD',0.01,1000,0.01,0.0001,2,4,'["market","limit"]','open','broker_api',?,?)`)
      .run(randomUUID(),connectionId,now,now)
    db.prepare(`INSERT INTO trading_account_snapshots(
      id,broker_connection_id,external_account_id,currency,balance,equity,margin_used,margin_available,
      unrealised_pnl,realised_day_pnl,broker_timestamp,received_at,source,fees_day,swaps_day,
      daily_pnl_complete,reconciliation_status,pnl_source
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'broker_api',0,0,0,'pending','test-incomplete-evidence')`)
      .run(randomUUID(),connectionId,'paper-account-1','USD',1000,1000,0,500,0,0,now,now)
    await assert.rejects(
      () => execution.executeTradingOrder(orderId,identity),
      error => error.status===409 && error.reasons?.includes('DAILY_PNL_INCOMPLETE') && error.reasons?.includes('ACCOUNT_RECONCILIATION_MISMATCH'),
    )
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM trading_execution_attempts WHERE order_id=?').get(orderId).count,0)
    const partial = { externalOrderId:'broker-order-1',status:'partially_filled',fills:[{externalFillId:'fill-1',quantity:0.4,price:1.1,fee:0.01,filledAt:now}] }
    const first = reconciliation.recordTradingBrokerUpdate(orderId,partial,identity)
    assert.equal(first.order.status,'partially_filled')
    assert.equal(first.fillSummary.totalFilled,0.4)
    const replay = reconciliation.recordTradingBrokerUpdate(orderId,partial,identity)
    assert.equal(replay.fillSummary.totalFilled,0.4)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM trading_fills WHERE order_id=?').get(orderId).count,1)
    const completed = reconciliation.recordTradingBrokerUpdate(orderId,{
      externalOrderId:'broker-order-1',status:'filled',
      fills:[{externalFillId:'fill-2',quantity:0.6,price:1.1002,fee:0.02,filledAt:now}],
    },identity)
    assert.equal(completed.order.status,'filled')
    assert.equal(completed.fillSummary.complete,true)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM trading_fills WHERE order_id=?').get(orderId).count,2)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM trading_execution_attempts WHERE order_id=?').get(orderId).count,1)

    const halt = reconciliation.activateTradingEmergencyStop(connectionId,'Manual safety test.',identity)
    assert.ok(halt.id)
    assert.equal(db.prepare('SELECT enabled FROM trading_risk_policies WHERE id=?').get(policyId).enabled,0)
    assert.ok(reconciliation.getTradingRiskEvidence(connectionId).activeHalt)
    assert.throws(() => reconciliation.clearTradingEmergencyStop(connectionId,'Attempt without Founder Authority.',identity),/Only Founder Authority/)
    const founder = { user:{...identity.user,roles:['Founder Authority']} }
    const cleared = reconciliation.clearTradingEmergencyStop(connectionId,'Founder reviewed the account and cleared the test halt.',founder)
    assert.equal(cleared.cleared,true)
    assert.equal(cleared.policyRemainsDisabled,true)
    assert.equal(db.prepare('SELECT enabled FROM trading_risk_policies WHERE id=?').get(policyId).enabled,0)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM trading_events WHERE broker_connection_id=?').get(connectionId).count,5)
  } finally {
    try { database?.closeDatabase() } catch {}
    if (previousDataDir === undefined) delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR = previousDataDir
    await rm(dataDir,{recursive:true,force:true})
  }
})
