import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateTradingRisk } from '../server/services/trading-risk-engine.js'

const now = Date.parse('2026-12-08T00:00:00.000Z')
const policy = { enabled: true, maxDailyLoss: 100, maxOpenPositions: 3, maxOrderNotional: 500 }
const account = {
  equity: 1000, marginAvailable: 500, realisedDayPnl: -20, unrealisedDayPnl: -5,
  feesDay: 0, swapsDay: 0, dailyPnlComplete: true, marginReconciliationStatus: 'matched',
  brokerTimestamp: new Date(now - 1000).toISOString(), reconciliationStatus: 'matched',
}
const positions = []
const order = { notional: 100, requiredMargin: 50 }

test('allows an order only when fresh reconciled evidence and all configured limits are healthy', () => {
  assert.deepEqual(evaluateTradingRisk({ policy, account, positions, proposedOrder: order, now }), { allowed: true, reasons: [] })
})
test('blocks missing, stale and future-dated account evidence', () => {
  assert.ok(evaluateTradingRisk({ policy, account: null, positions, proposedOrder: order, now }).reasons.includes('ACCOUNT_SNAPSHOT_MISSING'))
  for (const timestamp of [now - 61_000, now + 6_000]) {
    assert.ok(evaluateTradingRisk({ policy, account: { ...account, brokerTimestamp: new Date(timestamp).toISOString() }, positions, proposedOrder: order, now }).reasons.includes('ACCOUNT_SNAPSHOT_STALE'))
  }
})
test('blocks on combined realised and floating daily loss', () => {
  const breached = { ...account, realisedDayPnl: -70, unrealisedDayPnl: -30 }
  assert.ok(evaluateTradingRisk({ policy, account: breached, positions, proposedOrder: order, now }).reasons.includes('DAILY_LOSS_LIMIT_REACHED'))
})
test('blocks when open-position capacity is exhausted or position evidence is malformed', () => {
  const full = Array.from({ length: 3 }, () => ({ status: 'open', side: 'long', quantity: 1, markPrice: 10 }))
  assert.ok(evaluateTradingRisk({ policy, account, positions: full, proposedOrder: order, now }).reasons.includes('MAX_OPEN_POSITIONS_REACHED'))
  assert.ok(evaluateTradingRisk({ policy, account, positions: [{ status: 'open', side: 'unknown', quantity: 1, markPrice: 10 }], proposedOrder: order, now }).reasons.includes('POSITION_DATA_INVALID'))
})
test('blocks active kill switch, reconciliation mismatch, oversized orders and insufficient margin', () => {
  const result = evaluateTradingRisk({
    policy, account: { ...account, reconciliationStatus: 'mismatch' },
    positions: [{ status: 'discrepancy', side: 'long', quantity: 1, markPrice: 10 }],
    proposedOrder: { notional: 600, requiredMargin: 600 }, activeHalt: { reason: 'manual stop' }, now,
  })
  for (const reason of ['ACCOUNT_HALTED','ACCOUNT_RECONCILIATION_MISMATCH','POSITION_RECONCILIATION_MISMATCH','MAX_ORDER_NOTIONAL_EXCEEDED','INSUFFICIENT_MARGIN']) {
    assert.ok(result.reasons.includes(reason), reason)
  }
})
test('fails closed when daily loss controls are not configured', () => {
  const result = evaluateTradingRisk({ policy: { ...policy, maxDailyLoss: 0 }, account, positions, proposedOrder: order, now })
  assert.ok(result.reasons.includes('DAILY_LOSS_LIMIT_NOT_CONFIGURED'))
})
test('fails closed when policy or position evidence is missing', () => {
  assert.ok(evaluateTradingRisk({ policy: null, account, positions: null, proposedOrder: order, now }).reasons.includes('MANDATE_DISABLED'))
  assert.ok(evaluateTradingRisk({ policy, account, positions: null, proposedOrder: order, now }).reasons.includes('POSITIONS_UNAVAILABLE'))
})

test('includes fees and swaps in daily loss and fails closed on incomplete daily P&L evidence', () => {
  const feeBreach = { ...account, realisedDayPnl: -70, unrealisedDayPnl: -20, feesDay: 5, swapsDay: 6 }
  assert.ok(evaluateTradingRisk({ policy, account: feeBreach, positions, proposedOrder: order, now }).reasons.includes('DAILY_LOSS_LIMIT_REACHED'))
  const incomplete = evaluateTradingRisk({ policy, account: { ...account, dailyPnlComplete: false }, positions, proposedOrder: order, now })
  assert.ok(incomplete.reasons.includes('DAILY_PNL_INCOMPLETE'))
})

test('fails closed when broker margin and equity evidence does not reconcile', () => {
  const result = evaluateTradingRisk({ policy, account: { ...account, marginReconciliationStatus: 'mismatch' }, positions, proposedOrder: order, now })
  assert.ok(result.reasons.includes('MARGIN_RECONCILIATION_MISMATCH'))
})
