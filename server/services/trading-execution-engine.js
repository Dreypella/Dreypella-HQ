import { createHash } from 'node:crypto'

const TERMINAL = new Set(['filled', 'rejected', 'cancelled'])
const TRANSITIONS = {
  prepared: new Set(['submitted', 'rejected', 'unknown']),
  submitted: new Set(['acknowledged', 'partially_filled', 'filled', 'rejected', 'unknown']),
  acknowledged: new Set(['partially_filled', 'filled', 'rejected', 'cancelled', 'unknown']),
  partially_filled: new Set(['partially_filled', 'filled', 'rejected', 'cancelled', 'unknown']),
  unknown: new Set(['acknowledged', 'partially_filled', 'filled', 'rejected', 'cancelled']),
  filled: new Set(), rejected: new Set(), cancelled: new Set(),
}

export function hashExecutionRequest(order) {
  const canonical = JSON.stringify({
    brokerConnectionId: order.brokerConnectionId,
    symbol: String(order.symbol).toUpperCase(),
    side: order.side,
    quantity: Number(order.quantity),
    orderType: order.orderType,
    limitPrice: order.limitPrice ?? null,
    stopLoss: order.stopLoss,
    takeProfit: order.takeProfit ?? null,
  })
  return createHash('sha256').update(canonical).digest('hex')
}

export function validateExecutionTransition(previous, next) {
  if (!TRANSITIONS[previous] || !TRANSITIONS[previous].has(next)) {
    throw new TypeError('Invalid broker order-state transition: ' + previous + ' -> ' + next)
  }
  return true
}

export function normalizeBrokerOrderState(raw) {
  const state = String(raw ?? '').toLowerCase()
  const map = {
    new: 'acknowledged', accepted: 'acknowledged', pending_new: 'acknowledged',
    partially_filled: 'partially_filled', partial_fill: 'partially_filled',
    filled: 'filled', done_for_day: 'acknowledged', canceled: 'cancelled',
    cancelled: 'cancelled', rejected: 'rejected', expired: 'cancelled',
  }
  if (!map[state]) throw new TypeError('Unknown broker order state; reconciliation is required.')
  return map[state]
}

export function validateFillSet(fills, requestedQuantity) {
  if (!Array.isArray(fills) || !Number.isFinite(requestedQuantity) || requestedQuantity <= 0) {
    throw new TypeError('A valid fill list and requested quantity are required.')
  }
  const ids = new Set()
  let total = 0
  for (const fill of fills) {
    if (!fill || typeof fill.externalFillId !== 'string' || !fill.externalFillId ||
        ids.has(fill.externalFillId) || !Number.isFinite(fill.quantity) || fill.quantity <= 0 ||
        !Number.isFinite(fill.price) || fill.price <= 0 ||
        !Number.isFinite(fill.fee ?? 0) || (fill.fee ?? 0) < 0) {
      throw new TypeError('Broker fill data is invalid or duplicated.')
    }
    ids.add(fill.externalFillId)
    total += fill.quantity
  }
  if (total > requestedQuantity + 1e-9) throw new TypeError('Reported fills exceed the requested order quantity.')
  return { totalFilled: total, remaining: Math.max(0, requestedQuantity - total), complete: total >= requestedQuantity - 1e-9 }
}

export async function submitIdempotently({ order, existingAttempt, adapter, persistAttempt }) {
  if (!order || !adapter || typeof adapter.submitOrder !== 'function' ||
      typeof adapter.findOrderByClientId !== 'function' || typeof persistAttempt !== 'function') {
    throw new TypeError('Order, broker adapter and durable attempt persistence are required.')
  }
  const requestHash = hashExecutionRequest(order)
  if (existingAttempt) {
    if (existingAttempt.requestHash !== requestHash) throw new TypeError('Idempotency key was reused for a different order.')
    if (existingAttempt.externalOrderId) return { status: existingAttempt.status, externalOrderId: existingAttempt.externalOrderId, reused: true }
    if (existingAttempt.status === 'unknown' || existingAttempt.status === 'submitted') {
      const recovered = await adapter.findOrderByClientId(existingAttempt.idempotencyKey)
      if (recovered) {
        await persistAttempt({ ...existingAttempt, status: normalizeBrokerOrderState(recovered.status), externalOrderId: recovered.id })
        return { status: normalizeBrokerOrderState(recovered.status), externalOrderId: recovered.id, recovered: true }
      }
      return { status: 'unknown', externalOrderId: null, reconciliationRequired: true }
    }
    return { status: existingAttempt.status, externalOrderId: existingAttempt.externalOrderId ?? null, reused: true }
  }

  const attempt = {
    idempotencyKey: order.idempotencyKey,
    requestHash,
    status: 'prepared',
    externalOrderId: null,
  }
  await persistAttempt(attempt)
  try {
    await persistAttempt({ ...attempt, status: 'submitted' })
    const response = await adapter.submitOrder(order, { clientOrderId: order.idempotencyKey })
    if (!response?.id || !response?.status) throw new Error('Broker returned an incomplete acknowledgement.')
    const status = normalizeBrokerOrderState(response.status)
    await persistAttempt({ ...attempt, status, externalOrderId: response.id })
    return { status, externalOrderId: response.id, reused: false }
  } catch (error) {
    // A network failure after transmission is ambiguous. Never blindly resubmit.
    await persistAttempt({ ...attempt, status: 'unknown', lastErrorCode: String(error?.code || 'SUBMISSION_OUTCOME_UNKNOWN') })
    return { status: 'unknown', externalOrderId: null, reconciliationRequired: true }
  }
}

export function isTerminalOrderState(status) {
  return TERMINAL.has(status)
}
