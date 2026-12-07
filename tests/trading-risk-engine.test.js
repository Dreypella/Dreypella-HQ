import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateTradingRisk } from '../server/services/trading-risk-engine.js'

const now = Date.parse('2026-12-08T00:00:00.000Z')
const policy = { enabled: true, maxDailyLoss: 100, maxOpenPositions: 3 }
const account = { equity: 1000, realisedDayPnl: -20, brokerTimestamp: new Date(now - 1000).toISOString() }
const order = { notional: 100 }

test('allows an order only when account evidence and limits are healthy', () => {
  assert.deepEqual(evaluateTradingRisk({ policy, account, positions: [], proposedOrder: order, now }), {
    allowed: true, reasons: [],
  })
})

test('blocks when account snapshot is missing or stale', () => {
  assert.ok(evaluateTradingRisk({ policy, account: null, positions: [], proposedOrder: order, now }).reasons.includes('ACCOUNT_SNAPSHOT_MISSING'))
  const stale = { ...account, brokerTimestamp: new Date(now - 61_000).toISOString() }
  assert.ok(evaluateTradingRisk({ policy, account: stale, positions: [], proposedOrder: order, now }).reasons.includes('ACCOUNT_SNAPSHOT_STALE'))
})

test('blocks at the configured realised daily loss limit', () => {
  const breached = { ...account, realisedDayPnl: -100 }
  assert.ok(evaluateTradingRisk({ policy, account: breached, positions: [], proposedOrder: order, now }).reasons.includes('DAILY_LOSS_LIMIT_REACHED'))
})

test('blocks when open-position capacity is exhausted', () => {
  const positions = Array.from({ length: 3 }, (_, index) => ({
    id: String(index), status: 'open', quantity: 1, markPrice: 10,
  }))
  assert.ok(evaluateTradingRisk({ policy, account, positions, proposedOrder: order, now }).reasons.includes('MAX_OPEN_POSITIONS_REACHED'))
})

test('blocks on active kill switch, invalid position data, and oversized notional', () => {
  const result = evaluateTradingRisk({
    policy, account, positions: [{ status: 'open', quantity: 1, markPrice: 0 }],
    proposedOrder: { notional: 2000 }, activeHalt: { reason: 'manual stop' }, now,
  })
  assert.equal(result.allowed, false)
  assert.ok(result.reasons.includes('ACCOUNT_HALTED'))
  assert.ok(result.reasons.includes('POSITION_DATA_INVALID'))
  assert.ok(result.reasons.includes('INSUFFICIENT_EQUITY_FOR_NOTIONAL'))
})
