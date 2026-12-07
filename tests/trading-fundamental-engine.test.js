import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateFundamentalContext } from '../server/services/trading-fundamental-engine.js'

const now = Date.parse('2026-12-08T12:00:00.000Z')
const feedTimestamp = new Date(now - 60_000).toISOString()

test('allows a trade when the fundamental feed is fresh and no relevant event is near', () => {
  const result = evaluateFundamentalContext({ symbol:'EURUSD', side:'buy', now, feedTimestamp, events:[] })
  assert.equal(result.allowed, true)
  assert.deepEqual(result.relevantCurrencies, ['EUR','USD'])
})
test('blocks high-impact events for either currency in a forex pair', () => {
  const events = [{ currency:'USD', impact:'high', timestamp:new Date(now + 5*60_000).toISOString() }]
  const result = evaluateFundamentalContext({ symbol:'EURUSD', side:'buy', now, feedTimestamp, events })
  assert.ok(result.reasons.includes('HIGH_IMPACT_EVENT_BLACKOUT'))
})
test('blocks XAU and XAG exposure around high-impact USD events', () => {
  for (const symbol of ['XAUUSD','XAGUSD','GOLDUSD']) {
    const events = [{ currency:'USD', impact:'critical', timestamp:new Date(now).toISOString() }]
    assert.ok(evaluateFundamentalContext({ symbol, side:'sell', now, feedTimestamp, events }).reasons.includes('HIGH_IMPACT_EVENT_BLACKOUT'))
  }
})
test('does not block unrelated currency events', () => {
  const events = [{ currency:'GBP', impact:'high', timestamp:new Date(now).toISOString() }]
  assert.equal(evaluateFundamentalContext({ symbol:'EURUSD', side:'sell', now, feedTimestamp, events }).allowed, true)
})
test('fails closed when required fundamental feed is stale or missing', () => {
  for (const timestamp of [undefined, new Date(now - 16*60_000).toISOString()]) {
    assert.ok(evaluateFundamentalContext({ symbol:'EURUSD', side:'buy', now, feedTimestamp:timestamp, events:[] }).reasons.includes('FUNDAMENTAL_FEED_STALE'))
  }
})
test('rejects malformed event times and invalid side', () => {
  const result = evaluateFundamentalContext({
    symbol:'EURUSD', side:'hold', now, feedTimestamp,
    events:[{ currency:'EUR', impact:'high', timestamp:'not-a-date' }],
  })
  assert.ok(result.reasons.includes('FUNDAMENTAL_SIDE_INVALID'))
  assert.ok(result.reasons.includes('ECONOMIC_EVENT_TIME_INVALID'))
})
