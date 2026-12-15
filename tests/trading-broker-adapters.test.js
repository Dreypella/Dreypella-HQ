import './trading-broker-catalog.test.js'
import './trading-exness-signing.test.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createTradingBrokerAdapter } from '../server/services/trading-broker-adapters.js'

test('Alpaca adapter attaches broker-side client id and atomic protective bracket', async () => {
  const calls = []
  const connection = { id:'alpaca-paper',provider:'alpaca',environment:'paper' }
  const adapter = createTradingBrokerAdapter(connection,async (...args) => {
    calls.push(args)
    if (args[1] === 'POST') return { id:'alpaca-order-1',status:'accepted' }
    return { id:'alpaca-order-1',status:'new' }
  })
  const order = { market:'stocks',symbol:'AAPL',quantity:1,side:'buy',orderType:'limit',limitPrice:200,stopLoss:195,takeProfit:210 }
  const submitted = await adapter.submitOrder(order,{clientOrderId:'stable-alpaca-client-id'})
  assert.deepEqual(submitted,{id:'alpaca-order-1',status:'accepted'})
  assert.equal(calls[0][2],'/v2/orders')
  assert.equal(calls[0][3].client_order_id,'stable-alpaca-client-id')
  assert.equal(calls[0][3].order_class,'bracket')
  assert.equal(calls[0][3].stop_loss.stop_price,'195')
  assert.equal(calls[0][3].take_profit.limit_price,'210')
  assert.deepEqual(await adapter.findOrderByClientId('stable-alpaca-client-id'),{id:'alpaca-order-1',status:'new'})
  await assert.rejects(()=>adapter.submitOrder({...order,takeProfit:null},{clientOrderId:'unsafe'}),/atomic bracket/)
})

test('OANDA adapter uses signed units, protective orders and client extension recovery', async () => {
  const calls = []
  const connection = { id:'oanda-paper',provider:'oanda',external_account_id:'account-1' }
  const adapter = createTradingBrokerAdapter(connection,async (...args) => {
    calls.push(args)
    if (args[1] === 'POST') return { orderCreateTransaction:{id:'oanda-order-1',state:'PENDING'} }
    return { order:{id:'oanda-order-1',state:'PENDING'} }
  })
  const order = { market:'forex',symbol:'EUR_USD',quantity:1000,side:'sell',orderType:'market',stopLoss:1.09,takeProfit:1.07 }
  const submitted = await adapter.submitOrder(order,{clientOrderId:'stable-oanda-client-id'})
  assert.deepEqual(submitted,{id:'oanda-order-1',status:'pending'})
  assert.equal(calls[0][3].order.units,'-1000')
  assert.equal(calls[0][3].order.clientExtensions.id,'stable-oanda-client-id')
  assert.equal(calls[0][3].order.stopLossOnFill.price,'1.09')
  assert.deepEqual(await adapter.findOrderByClientId('stable-oanda-client-id'),{id:'oanda-order-1',status:'pending'})
})
