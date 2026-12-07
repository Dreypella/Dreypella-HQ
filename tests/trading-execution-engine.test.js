import test from 'node:test'
import assert from 'node:assert/strict'
import { hashExecutionRequest, isTerminalOrderState, normalizeBrokerOrderState, submitIdempotently, validateExecutionTransition, validateFillSet } from '../server/services/trading-execution-engine.js'

const order = { brokerConnectionId:'acct-1', symbol:'EURUSD', side:'buy', quantity:2, orderType:'market', stopLoss:1.05, idempotencyKey:'stable-client-key' }

test('hashes equivalent requests consistently and detects changed payloads', () => {
  assert.equal(hashExecutionRequest(order), hashExecutionRequest({ ...order, symbol:'eurusd' }))
  assert.notEqual(hashExecutionRequest(order), hashExecutionRequest({ ...order, quantity:3 }))
})
test('enforces legal broker order-state transitions', () => {
  assert.equal(validateExecutionTransition('submitted','partially_filled'), true)
  assert.throws(() => validateExecutionTransition('filled','submitted'), /Invalid broker order-state transition/)
  assert.equal(isTerminalOrderState('filled'), true)
  assert.equal(isTerminalOrderState('unknown'), false)
})
test('normalizes supported broker states and rejects unknown states', () => {
  assert.equal(normalizeBrokerOrderState('partially_filled'),'partially_filled')
  assert.equal(normalizeBrokerOrderState('canceled'),'cancelled')
  assert.throws(() => normalizeBrokerOrderState('mystery_state'), /reconciliation is required/)
})
test('validates partial fills, duplicate fill IDs and overfills', () => {
  assert.deepEqual(validateFillSet([{externalFillId:'f1',quantity:0.5,price:1.1},{externalFillId:'f2',quantity:0.5,price:1.2}],2), {totalFilled:1,remaining:1,complete:false})
  assert.throws(() => validateFillSet([{externalFillId:'f1',quantity:1,price:1},{externalFillId:'f1',quantity:1,price:1}],2), /invalid or duplicated/)
  assert.throws(() => validateFillSet([{externalFillId:'f1',quantity:3,price:1}],2), /exceed/)
})
test('persists before sending and does not blindly retry ambiguous submission', async () => {
  const persisted=[]
  let sends=0
  const adapter={
    async submitOrder(){sends++;throw Object.assign(new Error('socket closed'),{code:'ECONNRESET'})},
    async findOrderByClientId(){return null},
  }
  const first=await submitIdempotently({order,adapter,persistAttempt:async value=>persisted.push(value)})
  assert.equal(first.status,'unknown')
  assert.equal(first.reconciliationRequired,true)
  assert.equal(sends,1)
  assert.deepEqual(persisted.map(x=>x.status),['prepared','submitted','unknown'])
  const second=await submitIdempotently({order,existingAttempt:{...persisted.at(-1),idempotencyKey:order.idempotencyKey},adapter,persistAttempt:async value=>persisted.push(value)})
  assert.equal(second.reconciliationRequired,true)
  assert.equal(sends,1,'Ambiguous submission must not be sent twice')
})
test('recovers an ambiguous submission by broker client order ID', async () => {
  const saved=[]
  const result=await submitIdempotently({
    order,existingAttempt:{idempotencyKey:order.idempotencyKey,requestHash:hashExecutionRequest(order),status:'unknown'},
    adapter:{async submitOrder(){throw new Error('must not submit')},async findOrderByClientId(){return {id:'broker-1',status:'accepted'}}},
    persistAttempt:async value=>saved.push(value),
  })
  assert.equal(result.status,'acknowledged')
  assert.equal(result.externalOrderId,'broker-1')
  assert.equal(result.recovered,true)
})
