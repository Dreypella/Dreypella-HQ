import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

test('trading order proposal creation is idempotent and rejects key reuse with changed order data', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'dreypella-trading-idempotency-'))
  const previousDataDir = process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR = dataDir
  let database
  try {
    database = await import('../server/database/connection.js')
    const trading = await import('../server/services/trading-service.js')
    const db = await database.initializeDatabase()
    const userId = randomUUID()
    const connectionId = randomUUID()
    const policyId = randomUUID()
    const now = new Date().toISOString()

    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId, userId + '@trading-idempotency.test', 'Trading Idempotency Test', now, now)
    db.prepare(`INSERT INTO trading_broker_connections(
      id,provider,environment,display_name,external_account_id,account_currency,account_type,
      credentials_ciphertext,credentials_iv,credentials_tag,status,created_by,created_at,updated_at
    ) VALUES(?,'alpaca','paper','Paper test account','paper-account-1','USD','paper','ciphertext','iv','tag','verified',?,?,?)`)
      .run(connectionId, userId, now, now)
    db.prepare(`INSERT INTO trading_risk_policies(
      id,broker_connection_id,mode,enabled,auto_execute_ai,max_order_notional,max_daily_loss,
      max_open_positions,risk_per_trade_percent,allowed_markets_json,allowed_symbols_json,
      require_stop_loss,created_at,updated_at
    ) VALUES(?,?, 'paper',1,0,10000,1000,10,2,'["forex"]','[]',1,?,?)`)
      .run(policyId, connectionId, now, now)

    const identity = { user: { id: userId } }
    const input = {
      connectionId, market: 'forex', symbol: 'EURUSD', side: 'buy',
      quantity: 1, orderType: 'market', estimatedEntry: 1.1, stopLoss: 1.09,
      idempotencyKey: 'stable-proposal-key',
    }
    const first = trading.createTradingOrder(input, identity)
    const replay = trading.createTradingOrder(input, identity)
    assert.equal(replay.id, first.id)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM trading_orders').get().count, 1)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM trading_events').get().count, 1)

    assert.throws(
      () => trading.createTradingOrder({ ...input, quantity: 2 }, identity),
      /Idempotency key was already used for a different trading order/,
    )
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM trading_orders').get().count, 1)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM trading_events').get().count, 1)
  } finally {
    try { database?.closeDatabase() } catch {}
    if (previousDataDir === undefined) delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR = previousDataDir
    await rm(dataDir, { recursive: true, force: true })
  }
})
