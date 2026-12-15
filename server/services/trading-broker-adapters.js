import { brokerRequest } from './trading-service.js'

function normaliseAlpacaOrder(order) {
  return { id:String(order.id), status:String(order.status || 'accepted').toLowerCase() }
}
function normaliseOandaOrder(payload) {
  const order = payload.orderCreateTransaction || payload.orderFillTransaction || payload.orderCancelTransaction || payload.order
  const externalId = order?.id || order?.orderID;
  if (!externalId) throw new Error('OANDA returned no identifiable broker order.')
  const status = payload.orderFillTransaction ? 'filled' : payload.orderCancelTransaction ? 'cancelled' : String(order.state || 'pending').toLowerCase()
  return { id:String(externalId), status }
}
export function createTradingBrokerAdapter(connection, request = brokerRequest) {
  if (!connection?.id || !['alpaca','oanda','exness','headway','assex_markets','mt5_bridge'].includes(connection.provider)) throw new TypeError('A supported verified broker connection is required.')
  if (['headway','assex_markets','mt5_bridge'].includes(connection.provider)) {
    return {
      getAccount:() => request(connection,'GET','/v1/account'),
      getPositions:() => request(connection,'GET','/v1/positions'),
      getOrders:() => request(connection,'GET','/v1/orders'),
      getInstrument:(symbol) => {
        if(!/^[A-Za-z0-9._-]{1,64}$/.test(String(symbol||''))) throw new TypeError('Invalid MetaTrader instrument.')
        return request(connection,'GET','/v1/instruments/'+encodeURIComponent(symbol))
      },
      async submitOrder() { throw Object.assign(new Error('MetaTrader order transmission is disabled until the broker-specific demo terminal, deal history, position reconciliation and order recovery are certified.'),{code:'BROKER_EXECUTION_NOT_CERTIFIED'}) },
      async findOrderByClientId() { throw Object.assign(new Error('MetaTrader order recovery is disabled until broker ticket correlation and terminal reconnect recovery are certified.'),{code:'BROKER_EXECUTION_NOT_CERTIFIED'}) },
    }
  }
  if (connection.provider === 'exness') {
    const accountId=encodeURIComponent(connection.external_account_id)
    return {
      getAccount:() => request(connection,'GET','/v1/configuration/accounts/'+accountId+'/account'),
      getSnapshot:() => request(connection,'GET','/v1/trading/accounts/'+accountId+'/snapshot'),
      getLimits:() => request(connection,'GET','/v1/configuration/accounts/'+accountId+'/limits'),
      getInstruments:(tradableOnly=false) => request(connection,'GET','/v1/configuration/accounts/'+accountId+'/instruments'+(tradableOnly?'?tradable_only=true':'')),
      getInstrumentConditions:(symbol) => {
        if(!/^[A-Za-z0-9._-]{1,64}$/.test(String(symbol||''))) throw new TypeError('Invalid Exness instrument name.')
        return request(connection,'GET','/v1/configuration/accounts/'+accountId+'/instruments/'+encodeURIComponent(symbol)+'/conditions')
      },
      getOperationStatus:(operationId) => {
        if(!/^\d{1,20}$/.test(String(operationId||''))) throw new TypeError('Invalid Exness operation ID.')
        return request(connection,'GET','/v1/trading/accounts/'+accountId+'/operations/'+encodeURIComponent(operationId))
      },
      getOrdersHistory:(query='') => request(connection,'GET','/v1/history/accounts/'+accountId+'/orders'+query),
      getDealsHistory:(query='') => request(connection,'GET','/v1/history/accounts/'+accountId+'/deals'+query),
      async submitOrder() { throw Object.assign(new Error('Exness order transmission is not enabled until asynchronous operation status, transaction events, daily P&L and position reconciliation are certified.'),{code:'BROKER_EXECUTION_NOT_CERTIFIED'}) },
      async findOrderByClientId() { throw Object.assign(new Error('Exness order recovery is not enabled until operation and transaction-event correlation is certified.'),{code:'BROKER_EXECUTION_NOT_CERTIFIED'}) },
    }
  }
  if (connection.provider === 'alpaca') {
    return {
      async submitOrder(order, { clientOrderId }) {
        if (!['stocks','crypto'].includes(order.market)) throw new TypeError('Alpaca adapter only supports verified stocks and crypto instruments.')
        if (!order.stopLoss || !order.takeProfit) throw new TypeError('Alpaca submission requires an atomic bracket order with both stop-loss and take-profit protection.')
        const body = {
          symbol:order.symbol,qty:String(order.quantity),side:order.side,type:order.orderType,
          time_in_force:order.market === 'crypto' ? 'gtc' : 'day',
          client_order_id:clientOrderId,order_class:'bracket',
          stop_loss:{stop_price:String(order.stopLoss)},
          take_profit:{limit_price:String(order.takeProfit)},
        }
        if (order.orderType === 'limit') body.limit_price = String(order.limitPrice)
        return normaliseAlpacaOrder(await request(connection,'POST','/v2/orders',body))
      },
      async findOrderByClientId(clientOrderId) {
        try {
          const result = await request(connection,'GET','/v2/orders:by_client_order_id?client_order_id='+encodeURIComponent(clientOrderId))
          return result?.id ? normaliseAlpacaOrder(result) : null
        } catch (error) {
          if (error?.status === 404) return null
          throw error
        }
      },
    }
  }
  return {
    async submitOrder(order, { clientOrderId }) {
      if (!['forex','metals'].includes(order.market)) throw new TypeError('OANDA adapter only supports forex and metals instruments.')
      if (!/^[A-Z]{3}_[A-Z]{3}$|^XAU_[A-Z]{3}$|^XAG_[A-Z]{3}$/.test(order.symbol)) throw new TypeError('OANDA instruments must use the broker symbol format, for example EUR_USD.')
      const payload = {
        type:order.orderType === 'limit' ? 'LIMIT' : 'MARKET',
        instrument:order.symbol,
        units:String(order.side === 'buy' ? order.quantity : -order.quantity),
        timeInForce:order.orderType === 'limit' ? 'GTC' : 'FOK',
        positionFill:'DEFAULT',
        clientExtensions:{id:clientOrderId},
        stopLossOnFill:{price:String(order.stopLoss)},
      }
      if (order.orderType === 'limit') payload.price = String(order.limitPrice)
      if (order.takeProfit !== null && order.takeProfit !== undefined) payload.takeProfitOnFill = { price:String(order.takeProfit) }
      return normaliseOandaOrder(await request(connection,'POST','/v3/accounts/'+encodeURIComponent(connection.external_account_id)+'/orders',{order:payload}))
    },
    async findOrderByClientId(clientOrderId) {
      try {
        const result = await request(connection,'GET','/v3/accounts/'+encodeURIComponent(connection.external_account_id)+'/orders/@'+encodeURIComponent(clientOrderId))
        return result?.order ? normaliseOandaOrder(result) : null
      } catch (error) {
        if (error?.status === 404) return null
        throw error
      }
    },
  }
}
