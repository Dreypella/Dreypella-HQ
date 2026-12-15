import { randomUUID } from 'node:crypto'
import { getDatabase } from '../database/connection.js'
import { createTradingBrokerAdapter } from './trading-broker-adapters.js'
import { evaluateTradingRisk } from './trading-risk-engine.js'
import { hashExecutionRequest, submitIdempotently, validateInstrumentConstraints } from './trading-execution-engine.js'
import { getTradingRiskEvidence } from './trading-reconciliation-service.js'

function requirePermission(identity) {
  if (!identity?.user?.id || identity.user.status !== 'active') throw new Error('Authentication required.')
  if (!identity.user.permissions?.includes('trading.orders.create')) throw new Error('Permission denied.')
  return identity.user.id
}
function event(db, order, actorId, type, details) {
  db.prepare('INSERT INTO trading_events(id,order_id,broker_connection_id,actor_type,actor_id,event_type,details_json,occurred_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(randomUUID(),order.id,order.broker_connection_id,actorId ? 'human' : 'system',actorId || 'trading-execution',type,JSON.stringify(details),new Date().toISOString())
}
export async function executeTradingOrder(orderId, identity, adapterFactory = createTradingBrokerAdapter) {
  const actorId = requirePermission(identity), db = getDatabase()
  const order = db.prepare('SELECT * FROM trading_orders WHERE id=?').get(String(orderId))
  if (!order) throw new TypeError('Trade proposal not found.')
  if (order.actor_type !== 'human') throw Object.assign(new Error('AI-generated trade proposals require separate human review and cannot submit directly.'),{status:403})
  if (!['approved','submitted'].includes(order.status)) throw Object.assign(new Error('Only an approved or previously submitted order can enter broker execution reconciliation.'),{status:409})
  if (order.mode !== 'paper') throw Object.assign(new Error('Live broker transmission remains disabled. Founder Authority approval, complete daily P&L, independent position reconciliation and full live certification are still required.'),{status:409})
  const connection = db.prepare("SELECT * FROM trading_broker_connections WHERE id=? AND status='verified'").get(order.broker_connection_id)
  const policy = db.prepare('SELECT * FROM trading_risk_policies WHERE id=?').get(order.risk_policy_id)
  if (!connection || connection.environment !== 'paper' || !policy || policy.mode !== 'paper' || !policy.enabled) {
    throw Object.assign(new Error('A verified paper connection and enabled paper risk mandate are required.'),{status:409})
  }
  const evidence = getTradingRiskEvidence(connection.id)
  const activeHalt = evidence.activeHalt
  const instrument = db.prepare('SELECT * FROM trading_instruments WHERE broker_connection_id=? AND symbol=?').get(connection.id,order.symbol)
  if (!instrument) throw Object.assign(new Error('Verified broker instrument precision and quantity metadata are required before execution.'),{status:409})
  const normalizedInstrument = {
    symbol:instrument.symbol,tradingStatus:instrument.trading_status,
    minQuantity:instrument.min_quantity,maxQuantity:instrument.max_quantity,
    quantityStep:instrument.quantity_step,priceTick:instrument.price_tick,
    quantityPrecision:instrument.quantity_precision,pricePrecision:instrument.price_precision,
    supportedOrderTypes:JSON.parse(instrument.supported_order_types_json),
  }
  const brokerOrder = {
    brokerConnectionId:connection.id,symbol:order.symbol,side:order.side,
    quantity:order.quantity,orderType:order.order_type,limitPrice:order.limit_price,
    stopLoss:order.stop_loss,takeProfit:order.take_profit,idempotencyKey:order.idempotency_key,
    market:order.market,
  }
  validateInstrumentConstraints({instrument:normalizedInstrument,order:{
    symbol:order.symbol,orderType:order.order_type,quantity:order.quantity,
    limitPrice:order.limit_price,stopLoss:order.stop_loss,takeProfit:order.take_profit,
  }})
  const risk = evaluateTradingRisk({
    policy:{enabled:Boolean(policy.enabled),maxDailyLoss:policy.max_daily_loss,maxOpenPositions:policy.max_open_positions,maxOrderNotional:policy.max_order_notional},
    account:evidence.account,positions:evidence.positions,
    proposedOrder:{notional:order.estimated_notional,requiredMargin:order.estimated_notional},
    activeHalt,
  })
  if (!risk.allowed) throw Object.assign(new Error('Broker transmission is blocked by the account risk gate: '+risk.reasons.join(', ')+'.'),{status:409,reasons:risk.reasons})
  const existingRow = db.prepare('SELECT * FROM trading_execution_attempts WHERE order_id=? ORDER BY created_at DESC LIMIT 1').get(order.id)
  const existingAttempt = existingRow ? {
    idempotencyKey:existingRow.idempotency_key,requestHash:existingRow.request_hash,
    status:existingRow.status,externalOrderId:existingRow.external_order_id,
  } : null
  const requestHash = hashExecutionRequest(brokerOrder)
  if (existingAttempt && existingAttempt.requestHash !== requestHash) throw new TypeError('Stored broker execution attempt does not match the approved order payload.')
  const attemptId = existingRow?.id || randomUUID()
  const persistAttempt = async attempt => {
    const now = new Date().toISOString()
    const persistedStatus = attempt.status === 'cancelled' ? 'rejected' : attempt.status
    const persistedError = attempt.status === 'cancelled' ? 'BROKER_CANCELLED' : (attempt.lastErrorCode || null)
    db.exec('BEGIN IMMEDIATE')
    try {
      const current = db.prepare('SELECT id FROM trading_execution_attempts WHERE id=?').get(attemptId)
      if (!current) {
        db.prepare(`INSERT INTO trading_execution_attempts(
          id,order_id,broker_connection_id,idempotency_key,request_hash,external_order_id,status,last_error_code,
          submitted_at,reconciled_at,created_at,updated_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
          attemptId,order.id,connection.id,attempt.idempotencyKey,attempt.requestHash,
          attempt.externalOrderId || null,persistedStatus,persistedError,
          attempt.status === 'prepared' ? null : now,
          ['acknowledged','partially_filled','filled','rejected'].includes(attempt.status) ? now : null,
          now,now,
        )
      } else {
        db.prepare(`UPDATE trading_execution_attempts SET external_order_id=?,status=?,last_error_code=?,
          submitted_at=COALESCE(submitted_at,?),reconciled_at=?,updated_at=? WHERE id=?`).run(
          attempt.externalOrderId || null,attempt.status,attempt.lastErrorCode || null,
          attempt.status === 'prepared' ? null : now,
          ['acknowledged','partially_filled','filled','rejected'].includes(attempt.status) ? now : null,
          now,attemptId,
        )
      }
      event(db,order,actorId,'broker_submission_attempt_'+attempt.status,{
        attemptId,requestHash:attempt.requestHash,externalOrderId:attempt.externalOrderId || null,
        lastErrorCode:attempt.lastErrorCode || null,
      })
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const adapter = adapterFactory(connection)
  const result = await submitIdempotently({order:brokerOrder,existingAttempt,adapter,persistAttempt})
  const nextOrderStatus = result.status === 'rejected' ? 'rejected' : result.status === 'cancelled' ? 'cancelled' : 'submitted'
  db.prepare('UPDATE trading_orders SET status=?,external_order_id=COALESCE(?,external_order_id),submitted_at=COALESCE(submitted_at,?),updated_at=? WHERE id=?')
    .run(nextOrderStatus,result.externalOrderId || null,new Date().toISOString(),new Date().toISOString(),order.id)
  event(db,order,actorId,result.reconciliationRequired?'broker_submission_requires_reconciliation':'broker_submission_acknowledged',{
    attemptStatus:result.status,externalOrderId:result.externalOrderId || null,
    recovered:result.recovered === true,reconciliationRequired:result.reconciliationRequired === true,
    brokerTransmissionMode:'paper',
  })
  return {order:db.prepare('SELECT * FROM trading_orders WHERE id=?').get(order.id),execution:result,
    message:result.reconciliationRequired?'Submission outcome is uncertain. The same client order ID will be reconciled before any retry.':'Broker acknowledgement received. Fills and final order state must still be reconciled.'}
}
