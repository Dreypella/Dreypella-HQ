import { randomUUID } from 'node:crypto'
import { getDatabase } from '../database/connection.js'
import { brokerRequest } from './trading-service.js'
import { evaluateTradingRisk } from './trading-risk-engine.js'
import { hashExecutionRequest, normalizeBrokerOrderState, validateExecutionTransition, validateFillSet } from './trading-execution-engine.js'

function requirePermission(identity, permission) {
  if (!identity?.user?.id || identity.user.status !== 'active') throw new Error('Authentication required.')
  if (!identity.user.permissions?.includes(permission)) throw new Error('Permission denied.')
  return identity.user.id
}
function recordEvent(db, connectionId, orderId, actorId, type, details = {}) {
  db.prepare('INSERT INTO trading_events(id,order_id,broker_connection_id,actor_type,actor_id,event_type,details_json,occurred_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(randomUUID(), orderId || null, connectionId, actorId ? 'human' : 'system', actorId || 'trading-reconciliation', type, JSON.stringify(details), new Date().toISOString())
}
function finite(value, label) {
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) throw new TypeError('Broker returned invalid ' + label + '.')
  return number
}
function alpacaPositions(rows, currency) {
  if (!Array.isArray(rows)) throw new TypeError('Alpaca returned an invalid positions response.')
  return rows.map(row => {
    const assetClass = String(row.asset_class || '')
    const market = assetClass === 'crypto' ? 'crypto' : assetClass === 'us_equity' ? 'stocks' : null
    if (!market) throw new TypeError('An Alpaca position has an unsupported asset class; reconciliation is blocked.')
    return {
      externalPositionId: String(row.asset_id || row.symbol),
      symbol: String(row.symbol).toUpperCase(), market,
      side: row.side === 'short' ? 'short' : 'long',
      quantity: finite(row.qty, 'position quantity'),
      averageEntryPrice: finite(row.avg_entry_price, 'average entry price'),
      markPrice: finite(row.current_price, 'mark price'),
      unrealisedPnl: Number(row.unrealized_pl || 0), currency,
    }
  })
}
function oandaPositions(rows, currency) {
  if (!Array.isArray(rows)) throw new TypeError('OANDA returned an invalid open-positions response.')
  const result = []
  for (const row of rows) {
    const symbol = String(row.instrument || '').toUpperCase()
    if (!symbol) throw new TypeError('OANDA position is missing its instrument.')
    for (const side of ['long','short']) {
      const leg = row[side]
      const units = Number(leg?.units || 0)
      if (!Number.isFinite(units)) throw new TypeError('OANDA returned invalid position units.')
      if (units === 0) continue
      const average = finite(leg.averagePrice, 'average entry price')
      result.push({
        externalPositionId: symbol + ':' + side, symbol, market: 'forex', side,
        quantity: Math.abs(units), averageEntryPrice: average, markPrice: average,
        unrealisedPnl: Number(leg.unrealizedPL || 0), currency,
      })
    }
  }
  return result
}
export function exnessPositions(rows, currency) {
  if (!Array.isArray(rows)) throw new TypeError('Exness returned an invalid open-positions snapshot.')
  return rows.filter(row => row.state === undefined || row.state === 'open').map(row => {
    const symbol=String(row.instrument||'').toUpperCase()
    const direction=String(row.direction||'').toLowerCase()
    const quantity=finite(row.volume,'position volume')
    const average=finite(row.open_price,'position open price')
    if(!symbol||!['buy','sell'].includes(direction)||quantity<=0||average<=0) {
      throw new TypeError('Exness position is missing a valid instrument, direction, volume or open price.')
    }
    let market
    if(/^XAU|^XAG|^XPT|^XPD/.test(symbol)) market='metals'
    else if(/^(BTC|ETH|LTC|XRP|BCH|ADA|SOL|DOGE)/.test(symbol)) market='crypto'
    else if(/^[A-Z]{6}$/.test(symbol)) market='forex'
    else throw new TypeError('Exness position instrument category is not verified; refresh instrument metadata before reconciliation.')
    const mark=finite(row.current_price??row.mark_price??row.open_price,'position mark price')
    return {externalPositionId:String(row.position_id||''),symbol,market,side:direction==='sell'?'short':'long',
      quantity,averageEntryPrice:average,markPrice:mark,
      unrealisedPnl:Number(row.unrealised_profit??row.unrealized_profit??0),currency}
  })
}
export function metaTraderPositions(rows, currency) {
  if(!Array.isArray(rows)) throw new TypeError('MetaTrader bridge returned an invalid positions response.')
  return rows.map(row=>{
    const market=String(row.market||''),symbol=String(row.symbol||'').toUpperCase(),side=String(row.side||'').toLowerCase()
    const quantity=finite(row.volume,'position volume'),average=finite(row.price_open,'position open price'),mark=finite(row.price_current,'position current price')
    const unrealisedPnl=Number(row.profit||0)
    if(!['stocks','metals','forex','crypto'].includes(market)||!symbol||!['long','short'].includes(side)||quantity<=0||average<=0||mark<=0||!Number.isFinite(unrealisedPnl)) {
      throw new TypeError('MetaTrader position contains incomplete instrument classification or invalid trade values.')
    }
    return {externalPositionId:String(row.ticket||''),symbol,market,side,quantity,averageEntryPrice:average,markPrice:mark,unrealisedPnl,currency}
  })
}

export async function fetchMetaTraderDailyPnl(request, connection, now = new Date()) {
  const end=new Date(now)
  if(!Number.isFinite(end.getTime())) throw new TypeError('A valid MetaTrader reconciliation timestamp is required.')
  const start=new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth(),end.getUTCDate()))
  const path='/v1/history/deals?from='+encodeURIComponent(start.toISOString())+'&to='+encodeURIComponent(end.toISOString())
  const result=await request(connection,'GET',path),deals=result.deals
  let complete=result.complete===true&&Array.isArray(deals)
  let realisedDayPnl=0,feesDay=0,swapsDay=0
  const seen=new Set()
  for(const deal of Array.isArray(deals)?deals:[]){
    const id=String(deal.ticket||''),time=Date.parse(deal.time||'')
    if(!id||!Number.isFinite(time)||time<start.getTime()||time>=end.getTime()||seen.has(id)){complete=false;continue}
    seen.add(id)
    const type=String(deal.type||'unknown'),entry=String(deal.entry||'unknown')
    const profit=Number(deal.profit??0),commission=Number(deal.commission??0),swap=Number(deal.swap??0),fee=Number(deal.fee??0)
    if(![profit,commission,swap,fee].every(Number.isFinite)){complete=false;continue}
    feesDay+=Math.abs(Math.min(0,commission))+Math.abs(Math.min(0,fee));realisedDayPnl+=Math.max(0,commission)+Math.max(0,fee);if(swap<0)swapsDay+=Math.abs(swap);else realisedDayPnl+=swap
    if(type==='buy'||type==='sell'){
      if(['out','inout','out_by'].includes(entry))realisedDayPnl+=profit
      else if(entry!=='in')complete=false
    }else if(['dividend','dividend_franked','interest','correction'].includes(type))realisedDayPnl+=profit
    else if(['charge','commission','commission_daily','commission_monthly','commission_agent_daily','commission_agent_monthly','tax'].includes(type))if(profit<0)feesDay+=Math.abs(profit);else realisedDayPnl+=profit
    else if(!['balance','credit','bonus','buy_canceled','sell_canceled'].includes(type))complete=false
  }
  return {realisedDayPnl,feesDay,swapsDay,dailyPnlComplete:complete,pnlSource:'metatrader_history_deals_utc_day',dealCount:seen.size,periodStart:start.toISOString(),periodEnd:end.toISOString()}
}

function reconcileMarginEvidence(provider, account, positions) {
  const tolerance = Math.max(0.01, Math.abs(account.equity) * 0.0001)
  if (provider === 'alpaca') {
    const marketValue = positions.reduce((total,position) => total + (position.side === 'short' ? -1 : 1) * position.quantity * position.markPrice,0)
    const equityDifference = Math.abs(account.equity - (account.balance + marketValue))
    const marginValid = account.marginUsed <= account.equity + tolerance && account.marginAvailable >= 0
    return equityDifference <= tolerance && marginValid ? 'matched' : 'mismatch'
  }
  if (provider === 'oanda') {
    const equityDifference = Math.abs(account.equity - (account.balance + account.unrealisedPnl))
    const availableDifference = Math.abs(account.marginAvailable - (account.equity - account.marginUsed))
    return equityDifference <= tolerance && availableDifference <= tolerance ? 'matched' : 'mismatch'
  }
  if (['headway','assex_markets','mt5_bridge'].includes(provider)) {
    const equityDifference=Math.abs(account.equity-(account.balance+account.unrealisedPnl+account.credit))
    const availableDifference=Math.abs(account.marginAvailable-(account.equity-account.marginUsed))
    return equityDifference<=tolerance&&availableDifference<=tolerance?'matched':'mismatch'
  }
  return 'pending'
}
function persistPositionSnapshot(db, connectionId, positions, now) {
  const ids = new Set()
  for (const position of positions) {
    if (!position.externalPositionId || !position.symbol || !['long','short'].includes(position.side) ||
        !['stocks','metals','forex','crypto'].includes(position.market) ||
        !Number.isFinite(position.quantity) || position.quantity <= 0 ||
        !Number.isFinite(position.averageEntryPrice) || position.averageEntryPrice <= 0 ||
        !Number.isFinite(position.markPrice) || position.markPrice < 0) {
      throw new TypeError('Broker position snapshot contains invalid or incomplete data.')
    }
    ids.add(position.externalPositionId)
    db.prepare(`INSERT INTO trading_positions(id,broker_connection_id,external_position_id,symbol,market,side,quantity,average_entry_price,mark_price,unrealised_pnl,currency,broker_updated_at,reconciled_at,status)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'open')
      ON CONFLICT(broker_connection_id,external_position_id) DO UPDATE SET
      symbol=excluded.symbol,market=excluded.market,side=excluded.side,quantity=excluded.quantity,
      average_entry_price=excluded.average_entry_price,mark_price=excluded.mark_price,
      unrealised_pnl=excluded.unrealised_pnl,currency=excluded.currency,
      broker_updated_at=excluded.broker_updated_at,reconciled_at=excluded.reconciled_at,status='open'`)
      .run(randomUUID(),connectionId,position.externalPositionId,position.symbol,position.market,position.side,
        position.quantity,position.averageEntryPrice,position.markPrice,position.unrealisedPnl,position.currency,now,now)
  }
  const existing = db.prepare("SELECT external_position_id FROM trading_positions WHERE broker_connection_id=? AND status='open'").all(connectionId)
  for (const row of existing) {
    if (!ids.has(row.external_position_id)) {
      db.prepare("UPDATE trading_positions SET status='closed',reconciled_at=? WHERE broker_connection_id=? AND external_position_id=?")
        .run(now, connectionId, row.external_position_id)
    }
  }
}
export async function fetchExnessDailyPnl(request, connection, now = new Date(), expectedCurrency) {
  const end=new Date(now)
  if(!Number.isFinite(end.getTime())) throw new TypeError('A valid Exness reconciliation timestamp is required.')
  const start=new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth(),end.getUTCDate()))
  const limitsPath='/v1/configuration/accounts/'+encodeURIComponent(String(connection.external_account_id))+'/limits'
  let limits
  try{limits=await request(connection,'GET',limitsPath)}catch(error){return {realisedDayPnl:0,feesDay:0,swapsDay:0,dailyPnlComplete:false,pnlSource:'exness_deal_history_limits_unavailable',dealCount:0,pages:0,incompleteReason:String(error.code||'LIMITS_UNAVAILABLE')}}
  const methods=limits?.limits?.rest?.methods||limits?.rest?.methods||[]
  const historyMethod=methods.find(item=>item.http_method==='GET'&&String(item.path||'').endsWith('/deals'))
  const historyRangeDays=Number(historyMethod?.limits?.history_range_days)
  const historyAgeDays=Number(historyMethod?.limits?.history_age_days)
  const requestedDays=(end.getTime()-start.getTime())/86400000
  if(!Number.isFinite(historyRangeDays)||!Number.isFinite(historyAgeDays)||historyRangeDays<requestedDays||historyAgeDays<1||start.getTime()<end.getTime()-historyAgeDays*86400000){
    return {realisedDayPnl:0,feesDay:0,swapsDay:0,dailyPnlComplete:false,pnlSource:'exness_deal_history_outside_configured_limits',dealCount:0,pages:0,incompleteReason:'HISTORY_LIMITS_INSUFFICIENT'}
  }
  const base='/v1/history/accounts/'+encodeURIComponent(String(connection.external_account_id))+'/deals'
  const seen=new Set()
  let cursor=null,pages=0,complete=true
  let realisedDayPnl=0,feesDay=0,swapsDay=0
  const unclassified=[]
  do {
    pages+=1
    if(pages>1000){complete=false;break}
    const query=cursor
      ? '?cursor='+encodeURIComponent(cursor)+'&limit=200'
      : '?from='+encodeURIComponent(start.toISOString())+'&to='+encodeURIComponent(end.toISOString())+'&limit=200'
    const page=await request(connection,'GET',base+query)
    if(!Array.isArray(page.items)){complete=false;break}
    for(const item of page.items){
      const deal=item?.deal
      const eventTime=Date.parse(item?.event_time||'')
      const id=String(deal?.deal_id||'')
      if(!deal||!id||!Number.isFinite(eventTime)||eventTime<start.getTime()||eventTime>=end.getTime()||seen.has(id)){
        complete=false
        continue
      }
      seen.add(id)
      const type=String(deal.type||'')
      const amount=deal.profit?.amount===undefined?null:Number(deal.profit.amount)
      const currency=String(deal.profit?.currency||expectedCurrency||'').toUpperCase()
      if(amount!==null&&!Number.isFinite(amount)){complete=false;continue}
      if(amount!==null&&expectedCurrency&&currency!==String(expectedCurrency).toUpperCase())complete=false
      if(deal.commission!==undefined){
        const commission=Number(deal.commission)
        if(!Number.isFinite(commission))complete=false
        else if(commission<0)feesDay+=Math.abs(commission);else realisedDayPnl+=commission
      }
      if(type==='close'){
        if(amount===null)complete=false
        else realisedDayPnl+=amount
      }else if(type==='swap_fee'){
        if(amount===null)complete=false
        else if(amount<0)swapsDay+=Math.abs(amount);else realisedDayPnl+=amount
      }else if(type==='admin_fee'){
        if(amount===null)complete=false
        else if(amount<0)feesDay+=Math.abs(amount);else realisedDayPnl+=amount
      }else if(type==='dividend'||type==='null_compensation'){
        if(amount===null)complete=false
        else realisedDayPnl+=amount
      }else if(type==='open'||type==='balance'||type==='exness_dollar'){
        // Opening deals and balance operations are not realized trading P&L.
      }else{
        complete=false
        unclassified.push(type||'unknown')
      }
    }
    const hasMore=page.has_more===true
    cursor=page.next_cursor?String(page.next_cursor):null
    if(hasMore&&!cursor){complete=false;break}
    if(!hasMore)break
  }while(cursor)
  return {realisedDayPnl,feesDay,swapsDay,dailyPnlComplete:complete,
    pnlSource:'exness_deal_history_utc_day',dealCount:seen.size,pages,
    periodStart:start.toISOString(),periodEnd:end.toISOString(),
    unclassifiedDealTypes:[...new Set(unclassified)]}
}

export async function refreshTradingAccountSnapshot(connectionId, identity, request = brokerRequest) {
  const actorId = identity ? requirePermission(identity, 'trading.reconcile') : null
  const db = getDatabase(), connection = db.prepare("SELECT * FROM trading_broker_connections WHERE id=? AND status='verified'").get(String(connectionId))
  if (!connection) throw new TypeError('A verified broker connection is required.')
  let account, positions, currency
  if (connection.provider === 'alpaca') {
    account = await request(connection, 'GET', '/v2/account')
    const rows = await request(connection, 'GET', '/v2/positions')
    currency = String(account.currency || connection.account_currency).toUpperCase()
    positions = alpacaPositions(rows, currency)
    const equity = finite(account.equity, 'account equity')
    const previousEquity = finite(account.last_equity, 'prior-close equity')
    account = {
      balance: finite(account.cash, 'account balance'), equity,
      marginUsed: finite(account.initial_margin || 0, 'margin used'),
      marginAvailable: finite(account.buying_power || 0, 'available buying power'),
      realisedDayPnl: equity - previousEquity, unrealisedPnl: 0,
      feesDay: 0, swapsDay: 0, dailyPnlComplete: false,
      pnlSource: 'equity_vs_prior_close_estimate',
    }
  } else if (connection.provider === 'oanda') {
    const summary = await request(connection, 'GET', '/v3/accounts/' + encodeURIComponent(connection.external_account_id) + '/summary')
    const open = await request(connection, 'GET', '/v3/accounts/' + encodeURIComponent(connection.external_account_id) + '/openPositions')
    currency = String(summary.account.currency || connection.account_currency).toUpperCase()
    positions = oandaPositions(open.positions, currency)
    account = {
      balance: finite(summary.account.balance, 'account balance'),
      equity: finite(summary.account.NAV, 'account NAV'),
      marginUsed: finite(summary.account.marginUsed || 0, 'margin used'),
      marginAvailable: finite(summary.account.marginAvailable || 0, 'available margin'),
      realisedDayPnl: 0, unrealisedPnl: Number(summary.account.unrealizedPL || 0),
      feesDay: 0, swapsDay: 0, dailyPnlComplete: false,
      pnlSource: 'account_summary_without_daily_transaction_reconciliation',
    }
  } else if (connection.provider === 'exness') {
    const accountInfo = await request(connection,'GET','/v1/configuration/accounts/'+encodeURIComponent(connection.external_account_id)+'/account')
    const snapshot = await request(connection,'GET','/v1/trading/accounts/'+encodeURIComponent(connection.external_account_id)+'/snapshot')
    const state=snapshot.account_state
    const openPositions=snapshot.open_positions??snapshot.positions
    if(!state||!Array.isArray(openPositions)) throw new TypeError('Exness returned an incomplete trading-state snapshot.')
    currency=String(accountInfo.settings?.currency||accountInfo.currency||connection.account_currency).toUpperCase()
    positions=exnessPositions(openPositions,currency)
    const balance=finite(state.balance,'account balance')
    const equity=finite(state.equity,'account equity')
    const marginUsed=finite(state.used_margin??0,'used margin')
    const daily=await fetchExnessDailyPnl(request,connection,new Date(),currency)
    account={balance,equity,marginUsed,marginAvailable:Math.max(0,equity-marginUsed),
      realisedDayPnl:daily.realisedDayPnl,unrealisedPnl:equity-balance,feesDay:daily.feesDay,swapsDay:daily.swapsDay,
      dailyPnlComplete:daily.dailyPnlComplete,pnlSource:daily.pnlSource}
    if(!daily.dailyPnlComplete) recordEvent(db,connection.id,null,actorId,'exness_daily_pnl_incomplete',daily)
  } else if (['headway','assex_markets','mt5_bridge'].includes(connection.provider)) {
    const terminal=await request(connection,'GET','/v1/account')
    const open=await request(connection,'GET','/v1/positions')
    currency=String(terminal.currency||connection.account_currency).toUpperCase()
    positions=metaTraderPositions(open.positions,currency)
    const balance=finite(terminal.balance,'account balance'),equity=finite(terminal.equity,'account equity'),marginUsed=finite(terminal.margin,'used margin')
    const marginAvailable=Number(terminal.margin_free),unrealisedPnl=Number(terminal.profit),credit=Number(terminal.credit||0)
    if(!Number.isFinite(marginAvailable)||!Number.isFinite(unrealisedPnl)||!Number.isFinite(credit)) throw new TypeError('MetaTrader account returned invalid margin or floating P&L evidence.')
    const daily=await fetchMetaTraderDailyPnl(request,connection,new Date())
    account={balance,equity,marginUsed,marginAvailable,unrealisedPnl,credit,realisedDayPnl:daily.realisedDayPnl,feesDay:daily.feesDay,swapsDay:daily.swapsDay,dailyPnlComplete:daily.dailyPnlComplete,pnlSource:daily.pnlSource}
    if(!daily.dailyPnlComplete) recordEvent(db,connection.id,null,actorId,'metatrader_daily_pnl_incomplete',daily)
  } else {
    throw new TypeError('This broker does not have a supported account snapshot adapter.')
  }
  const now = new Date().toISOString()
  const marginReconciliationStatus = reconcileMarginEvidence(connection.provider,account,positions)
  db.exec('BEGIN IMMEDIATE')
  try {
    persistPositionSnapshot(db, connection.id, positions, now)
    const id = randomUUID()
    db.prepare(`INSERT INTO trading_account_snapshots(
      id,broker_connection_id,external_account_id,currency,balance,equity,margin_used,margin_available,
      unrealised_pnl,realised_day_pnl,broker_timestamp,received_at,source,fees_day,swaps_day,
      daily_pnl_complete,reconciliation_status,margin_reconciliation_status,pnl_source
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'broker_api',?,?,?,?,?,?)`)
      .run(id,connection.id,connection.external_account_id,currency,account.balance,account.equity,
        account.marginUsed,account.marginAvailable,account.unrealisedPnl,account.realisedDayPnl,
        now,now,account.feesDay,account.swapsDay,account.dailyPnlComplete?1:0,'pending',marginReconciliationStatus,account.pnlSource)
    const positionReconciliation = reconcilePositionsFromBaseline(db,connection.id,id)
    recordEvent(db, connection.id, null, actorId, 'broker_account_snapshot_recorded', {
      snapshotId:id,positionCount:positions.length,dailyPnlComplete:account.dailyPnlComplete,
      pnlSource:account.pnlSource,reconciliationStatus:positionReconciliation.status,marginReconciliationStatus,
    })
    db.exec('COMMIT')
    return { id, connectionId:connection.id, currency, ...account, positionCount:positions.length,
      brokerTimestamp:now, receivedAt:now, reconciliationStatus:positionReconciliation.status,marginReconciliationStatus,
      executionReady:false, reason:'Daily realised P&L, fees, swaps and independent position/fill reconciliation are not yet complete.' }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function reconcilePositionsFromBaseline(db, connectionId, snapshotId) {
  const baseline = db.prepare('SELECT b.*,s.received_at AS baseline_snapshot_at FROM trading_position_baseline_sets b JOIN trading_account_snapshots s ON s.id=b.source_snapshot_id WHERE b.broker_connection_id=? ORDER BY b.approved_at DESC LIMIT 1').get(connectionId)
  if (!baseline) {
    db.prepare("UPDATE trading_account_snapshots SET reconciliation_status='pending' WHERE id=?").run(snapshotId)
    return { status:'pending', reason:'FOUNDER_BASELINE_REQUIRED', differences:[] }
  }
  const expected = new Map()
  const actual = new Map()
  const keyFor = (market,symbol) => market + ':' + symbol
  const add = (map,market,symbol,quantity) => {
    const key=keyFor(market,symbol)
    map.set(key,(map.get(key)||0)+quantity)
  }
  const baselineRows = db.prepare('SELECT * FROM trading_position_baseline_positions WHERE baseline_set_id=?').all(baseline.id)
  for (const row of baselineRows) add(expected,row.market,row.symbol,(row.side==='short'?-1:1)*row.quantity)
  const fills = db.prepare(`SELECT f.quantity,o.market,o.symbol,o.side FROM trading_fills f
    JOIN trading_orders o ON o.id=f.order_id
    WHERE f.broker_connection_id=? AND f.filled_at>? ORDER BY f.filled_at,f.id`).all(connectionId,baseline.baseline_snapshot_at)
  for (const fill of fills) add(expected,fill.market,fill.symbol,(fill.side==='sell'?-1:1)*fill.quantity)
  const brokerPositions = db.prepare("SELECT market,symbol,side,quantity FROM trading_positions WHERE broker_connection_id=? AND status='open'").all(connectionId)
  const sides = new Map()
  for (const row of brokerPositions) {
    const key=keyFor(row.market,row.symbol)
    add(actual,row.market,row.symbol,(row.side==='short'?-1:1)*row.quantity)
    const current=sides.get(key)||{long:0,short:0}
    current[row.side]+=row.quantity
    sides.set(key,current)
  }
  const symbols = new Set([...expected.keys(),...actual.keys()])
  const differences = []
  for (const key of symbols) {
    const separator=key.indexOf(':')
    const market=key.slice(0,separator),symbol=key.slice(separator+1)
    const instrument = db.prepare('SELECT quantity_step FROM trading_instruments WHERE broker_connection_id=? AND market=? AND symbol=?').get(connectionId,market,symbol)
    const tolerance = instrument?.quantity_step ? Math.max(1e-8,Number(instrument.quantity_step)/2) : 1e-8
    const expectedQuantity=expected.get(key)||0,actualQuantity=actual.get(key)||0
    const side=sides.get(key)||{long:0,short:0}
    if (Math.abs(expectedQuantity-actualQuantity)>tolerance || (side.long>tolerance&&side.short>tolerance)) {
      differences.push({market,symbol,expectedNetQuantity:expectedQuantity,brokerNetQuantity:actualQuantity,
        longQuantity:side.long,shortQuantity:side.short,tolerance,
        reason:side.long>tolerance&&side.short>tolerance?'HEDGED_POSITION_MODE_UNVERIFIED':'POSITION_QUANTITY_MISMATCH'})
    }
  }
  const status=differences.length?'mismatch':'matched'
  const previous=db.prepare('SELECT reconciliation_status FROM trading_account_snapshots WHERE id=?').get(snapshotId)?.reconciliation_status
  db.prepare('UPDATE trading_account_snapshots SET reconciliation_status=? WHERE id=?').run(status,snapshotId)
  if(previous!==status) recordEvent(db,connectionId,null,null,'broker_position_reconciliation_'+status,{
    snapshotId,baselineSetId:baseline.id,baselineApprovedAt:baseline.approved_at,
    baselinePositionCount:baselineRows.length,postBaselineFillCount:fills.length,differences,
  })
  return {status,baselineSetId:baseline.id,baselineApprovedAt:baseline.approved_at,differences}
}
export function approveTradingPositionBaseline(connectionId, reason, identity) {
  if (!identity?.user?.id || identity.user.status!=='active' ||
      !identity.user.roles?.includes('Founder Authority') ||
      !identity.user.permissions?.includes('trading.risk.manage')) {
    throw Object.assign(new Error('Only Founder Authority can approve a broker position baseline.'),{status:403})
  }
  if (typeof reason!=='string'||!reason.trim()||reason.trim().length>1000) throw new TypeError('A Founder Authority baseline approval reason is required.')
  const db=getDatabase()
  const snapshot=db.prepare('SELECT * FROM trading_account_snapshots WHERE broker_connection_id=? ORDER BY received_at DESC LIMIT 1').get(connectionId)
  if(!snapshot)throw Object.assign(new Error('A broker account snapshot is required before approving a position baseline.'),{status:409})
  if(Date.now()-Date.parse(snapshot.received_at)>60_000)throw Object.assign(new Error('Refresh the broker account snapshot immediately before approving a position baseline.'),{status:409})
  if(snapshot.margin_reconciliation_status!=='matched')throw Object.assign(new Error('Broker margin and equity must reconcile before approving a position baseline.'),{status:409})
  if(db.prepare('SELECT 1 FROM trading_position_baseline_sets WHERE source_snapshot_id=?').get(snapshot.id))throw Object.assign(new Error('This account snapshot already has an approved baseline.'),{status:409})
  const positions=db.prepare("SELECT * FROM trading_positions WHERE broker_connection_id=? AND status='open' ORDER BY symbol,side").all(connectionId)
  const id=randomUUID(),now=new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  try{
    db.prepare('INSERT INTO trading_position_baseline_sets(id,broker_connection_id,source_snapshot_id,approved_by,approved_at,approval_reason) VALUES(?,?,?,?,?,?)')
      .run(id,connectionId,snapshot.id,identity.user.id,now,reason.trim())
    for(const position of positions){
      db.prepare('INSERT INTO trading_position_baseline_positions(id,baseline_set_id,symbol,market,side,quantity,average_entry_price) VALUES(?,?,?,?,?,?,?)')
        .run(randomUUID(),id,position.symbol,position.market,position.side,position.quantity,position.average_entry_price)
    }
    const reconciliation=reconcilePositionsFromBaseline(db,connectionId,snapshot.id)
    recordEvent(db,connectionId,null,identity.user.id,'trading_position_baseline_approved',{
      baselineSetId:id,snapshotId:snapshot.id,positionCount:positions.length,reason:reason.trim(),reconciliationStatus:reconciliation.status,
    })
    db.exec('COMMIT')
    return {baselineSetId:id,snapshotId:snapshot.id,positionCount:positions.length,...reconciliation}
  }catch(error){db.exec('ROLLBACK');throw error}
}

export function getTradingRiskEvidence(connectionId) {
  const db = getDatabase()
  const eventStream=db.prepare('SELECT status,last_connected_at,last_event_at,last_snapshot_at,last_error_code,updated_at FROM trading_broker_event_streams WHERE connection_id=?').get(connectionId)||null
  const snapshot = db.prepare('SELECT * FROM trading_account_snapshots WHERE broker_connection_id=? ORDER BY broker_timestamp DESC,received_at DESC LIMIT 1').get(connectionId)
  const positions = db.prepare('SELECT * FROM trading_positions WHERE broker_connection_id=? AND status IN (\'open\',\'discrepancy\')').all(connectionId)
    .map(row => ({ status:row.status,side:row.side,quantity:row.quantity,markPrice:row.mark_price }))
  const activeHalt = db.prepare('SELECT * FROM trading_risk_halts WHERE broker_connection_id=? AND cleared_at IS NULL ORDER BY triggered_at DESC LIMIT 1').get(connectionId) || null
  if (!snapshot) return { allowed:false, reasons:['ACCOUNT_SNAPSHOT_MISSING'], account:null, positions, activeHalt, eventStream }
  const account = {
    equity:snapshot.equity, balance:snapshot.balance, marginUsed:snapshot.margin_used, marginAvailable:snapshot.margin_available,
    realisedDayPnl:snapshot.realised_day_pnl, unrealisedDayPnl:snapshot.unrealised_pnl,
    feesDay:snapshot.fees_day, swapsDay:snapshot.swaps_day,
    dailyPnlComplete:Boolean(snapshot.daily_pnl_complete),marginReconciliationStatus:snapshot.margin_reconciliation_status,pnlSource:snapshot.pnl_source,
    brokerTimestamp:snapshot.broker_timestamp,reconciliationStatus:snapshot.reconciliation_status,
  }
  return { account, positions, activeHalt, eventStream }
}
export function assessTradingAccountRisk(connectionId, proposedOrder) {
  const db = getDatabase(), policy = db.prepare('SELECT * FROM trading_risk_policies WHERE broker_connection_id=?').get(connectionId)
  const evidence = getTradingRiskEvidence(connectionId)
  if (!policy) return { allowed:false, reasons:['MANDATE_DISABLED'], ...evidence }
  return { ...evidence, ...evaluateTradingRisk({
    policy:{ enabled:Boolean(policy.enabled),maxDailyLoss:policy.max_daily_loss,maxOpenPositions:policy.max_open_positions,maxOrderNotional:policy.max_order_notional },
    account:evidence.account,
    positions:evidence.positions,
    proposedOrder,
    activeHalt:evidence.activeHalt,
  }) }
}
export function recordTradingBrokerUpdate(orderId, update, identity) {
  const actorId = requirePermission(identity, 'trading.reconcile')
  const db = getDatabase(), order = db.prepare('SELECT * FROM trading_orders WHERE id=?').get(String(orderId))
  if (!order) throw new TypeError('Trade proposal not found.')
  if (!['approved','submitted','partially_filled'].includes(order.status)) throw Object.assign(new Error('Only an approved or in-flight order can receive broker reconciliation updates.'), { status:409 })
  const externalOrderId = String(update?.externalOrderId || '').trim()
  if (!externalOrderId || externalOrderId.length > 160) throw new TypeError('A broker external order ID is required.')
  if (order.external_order_id && order.external_order_id !== externalOrderId) throw new TypeError('Broker order ID does not match the existing execution attempt.')
  const normalized = normalizeBrokerOrderState(update.status)
  const orderStatus = normalized === 'acknowledged' ? 'submitted' : normalized
  const allowedOrderTransitions = {
    approved:['submitted','partially_filled','filled','rejected','cancelled'],
    submitted:['submitted','partially_filled','filled','rejected','cancelled'],
    partially_filled:['partially_filled','filled','rejected','cancelled'],
    filled:['filled'], rejected:['rejected'], cancelled:['cancelled'],
  }
  if (!allowedOrderTransitions[order.status]?.includes(orderStatus)) throw new TypeError('Broker order update would cause an invalid or regressive order-state transition.')
  const attemptStatus = normalized === 'cancelled' ? 'rejected' : normalized
  const fills = Array.isArray(update.fills) ? update.fills : []
  const now = new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = db.prepare('SELECT * FROM trading_execution_attempts WHERE order_id=? ORDER BY created_at DESC LIMIT 1').get(order.id)
    const requestHash = hashExecutionRequest({
      brokerConnectionId:order.broker_connection_id,symbol:order.symbol,side:order.side,
      quantity:order.quantity,orderType:order.order_type,limitPrice:order.limit_price,
      stopLoss:order.stop_loss,takeProfit:order.take_profit,
    })
    if (existing && existing.request_hash !== requestHash) throw new TypeError('Execution attempt request hash does not match the approved order.')
    const attemptId = existing?.id || randomUUID()
    const previousAttemptStatus = existing?.status || 'submitted'
    if (existing && previousAttemptStatus !== attemptStatus) validateExecutionTransition(previousAttemptStatus, attemptStatus)
    const knownFills = db.prepare('SELECT * FROM trading_fills WHERE order_id=? ORDER BY filled_at').all(order.id)
    const additions = []
    for (const fill of fills) {
      const fillId = String(fill.externalFillId || '').trim()
      const prior = db.prepare('SELECT * FROM trading_fills WHERE broker_connection_id=? AND external_fill_id=?').get(order.broker_connection_id,fillId)
      if (prior) {
        if (prior.order_id !== order.id || prior.quantity !== Number(fill.quantity) || prior.price !== Number(fill.price) || prior.fee !== Number(fill.fee || 0)) {
          throw new TypeError('A broker fill ID was replayed with different order or fill data.')
        }
        continue
      }
      additions.push({ externalFillId:fillId,quantity:Number(fill.quantity),price:Number(fill.price),fee:Number(fill.fee || 0) })
    }
    const combined = [...knownFills.map(fill => ({ externalFillId:fill.external_fill_id,quantity:fill.quantity,price:fill.price,fee:fill.fee })), ...additions]
    const fillSummary = validateFillSet(combined, order.quantity)
    if (normalized === 'filled' && !fillSummary.complete) throw new TypeError('Broker marked the order filled but the persisted fill quantity is incomplete.')
    if (normalized === 'partially_filled' && (fillSummary.totalFilled <= 0 || fillSummary.complete)) throw new TypeError('Broker partial-fill state does not match the reported fill quantities.')
    for (const fill of additions) {
      db.prepare('INSERT INTO trading_fills(id,order_id,broker_connection_id,external_fill_id,quantity,price,fee,currency,filled_at,received_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(randomUUID(),order.id,order.broker_connection_id,fill.externalFillId,fill.quantity,fill.price,fill.fee,order.currency,String(fills.find(x=>x.externalFillId===fill.externalFillId)?.filledAt||now),now)
    }
    if (!existing) {
      db.prepare(`INSERT INTO trading_execution_attempts(id,order_id,broker_connection_id,idempotency_key,request_hash,external_order_id,status,submitted_at,reconciled_at,created_at,updated_at)
        VALUES(?,?,?,?,?,?,'submitted',?,?,?,?)`).run(attemptId,order.id,order.broker_connection_id,order.idempotency_key,requestHash,externalOrderId,now,now,now,now)
      if (attemptStatus !== 'submitted') validateExecutionTransition('submitted',attemptStatus)
    }
    const errorCode = normalized === 'cancelled' ? 'BROKER_CANCELLED' : null
    db.prepare('UPDATE trading_execution_attempts SET external_order_id=?,status=?,last_error_code=?,reconciled_at=?,updated_at=? WHERE id=?')
      .run(externalOrderId,attemptStatus,errorCode,now,now,attemptId)
    db.prepare('UPDATE trading_orders SET status=?,external_order_id=?,submitted_at=COALESCE(submitted_at,?),updated_at=? WHERE id=?')
      .run(orderStatus,externalOrderId,now,now,order.id)
    const latestSnapshot=db.prepare('SELECT id FROM trading_account_snapshots WHERE broker_connection_id=? ORDER BY received_at DESC LIMIT 1').get(order.broker_connection_id)
    if(latestSnapshot) reconcilePositionsFromBaseline(db,order.broker_connection_id,latestSnapshot.id)
    recordEvent(db,order.broker_connection_id,order.id,actorId,'broker_order_reconciled',{
      brokerStatus:normalized,orderStatus,attemptStatus,externalOrderId,
      fillCount:additions.length,totalFilled:fillSummary.totalFilled,remaining:fillSummary.remaining,
    })
    db.exec('COMMIT')
    return { order:db.prepare('SELECT * FROM trading_orders WHERE id=?').get(order.id),fillSummary,attemptStatus }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
export function activateTradingEmergencyStop(connectionId, reason, identity) {
  const actorId = requirePermission(identity, 'trading.risk.manage')
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 1000) throw new TypeError('An emergency-stop reason is required.')
  const db = getDatabase(), connection = db.prepare('SELECT id FROM trading_broker_connections WHERE id=?').get(connectionId)
  if (!connection) throw new TypeError('Broker connection not found.')
  const now = new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  try {
    let halt = db.prepare('SELECT * FROM trading_risk_halts WHERE broker_connection_id=? AND cleared_at IS NULL LIMIT 1').get(connectionId)
    if (!halt) {
      const id = randomUUID()
      db.prepare('INSERT INTO trading_risk_halts(id,broker_connection_id,reason_code,reason,triggered_by,triggered_at) VALUES(?,?,?,?,?,?)')
        .run(id,connectionId,'MANUAL_EMERGENCY_STOP',reason.trim(),actorId,now)
      halt = db.prepare('SELECT * FROM trading_risk_halts WHERE id=?').get(id)
    }
    db.prepare('UPDATE trading_risk_policies SET enabled=0,updated_at=? WHERE broker_connection_id=?').run(now,connectionId)
    recordEvent(db,connectionId,null,actorId,'trading_emergency_stop_activated',{haltId:halt.id,reason:reason.trim()})
    db.exec('COMMIT')
    return halt
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
export function clearTradingEmergencyStop(connectionId, reason, identity) {
  if (!identity?.user?.id || identity.user.status !== 'active' || !identity.user.roles?.includes('Founder Authority')) throw new Error('Only Founder Authority can clear an emergency stop.')
  const note = typeof reason === 'string' ? reason.trim() : ''
  if (!note || note.length > 1000) throw new TypeError('A clear reason is required.')
  const db = getDatabase(), halt = db.prepare('SELECT * FROM trading_risk_halts WHERE broker_connection_id=? AND cleared_at IS NULL').get(connectionId)
  if (!halt) throw Object.assign(new Error('No active emergency stop exists.'), { status:404 })
  const now = new Date().toISOString()
  db.prepare('UPDATE trading_risk_halts SET cleared_by=?,cleared_at=?,clear_reason=? WHERE id=?').run(identity.user.id,now,note,halt.id)
  recordEvent(db,connectionId,null,identity.user.id,'trading_emergency_stop_cleared',{haltId:halt.id,reason:note,policyRemainsDisabled:true})
  return { cleared:true, policyRemainsDisabled:true }
}

export async function refreshTradingInstrumentMetadata(connectionId, symbolInput, identity) {
  requirePermission(identity, 'trading.reconcile')
  const db = getDatabase(), connection = db.prepare("SELECT * FROM trading_broker_connections WHERE id=? AND status='verified'").get(connectionId)
  if (!connection) throw new TypeError('A verified broker connection is required.')
  const symbol = String(symbolInput || '').trim().toUpperCase()
  if (!/^[A-Z0-9._/-]{2,30}$/.test(symbol)) throw new TypeError('A valid broker instrument symbol is required.')
  let instrument,quantityPrecision,pricePrecision,minQuantity,maxQuantity,quantityStep,priceTick,market,tradingStatus,supportedOrderTypes
  if(connection.provider==='oanda'){
    const response=await brokerRequest(connection,'GET','/v3/accounts/'+encodeURIComponent(connection.external_account_id)+'/instruments?instruments='+encodeURIComponent(symbol))
    instrument=response.instruments?.find(item=>String(item.name).toUpperCase()===symbol)
    if(!instrument)throw new TypeError('The broker did not return metadata for this instrument.')
    quantityPrecision=Number(instrument.tradeUnitsPrecision);pricePrecision=Number(instrument.displayPrecision)
    const pipLocation=Number(instrument.pipLocation);minQuantity=Number(instrument.minimumTradeSize);maxQuantity=Number(instrument.maximumOrderUnits)
    quantityStep=10**-quantityPrecision;priceTick=10**pipLocation
    market=instrument.type==='METAL'?'metals':instrument.type==='CURRENCY'?'forex':null
    tradingStatus=instrument.tradeable===true?'open':instrument.tradeable===false?'closed':'unknown'
    supportedOrderTypes=['market','limit']
  }else if(connection.provider==='exness'){
    const conditions=await brokerRequest(connection,'GET','/v1/configuration/accounts/'+encodeURIComponent(connection.external_account_id)+'/instruments/'+encodeURIComponent(symbol)+'/conditions')
    const step=String(conditions.volume_step??'')
    const precision=(value)=>{const text=String(value);if(/[eE]-/.test(text))return Number(text.split(/[eE]-/)[1])||0;return (text.split('.')[1]||'').length}
    quantityPrecision=precision(step);pricePrecision=Number(conditions.point_digits)
    minQuantity=Number(conditions.volume_min);maxQuantity=Number(conditions.volume_max);quantityStep=Number(step);priceTick=10**-pricePrecision
    const category=String(conditions.category||'').toLowerCase()
    market=category.includes('metal')?'metals':category.includes('forex')?'forex':category.includes('crypto')?'crypto':category.includes('stock')?'stocks':/^(XAU|XAG|XPT|XPD)/.test(symbol)?'metals':/^(BTC|ETH|LTC|XRP|BCH|ADA|SOL|DOGE)/.test(symbol)?'crypto':/^[A-Z]{6}$/.test(symbol)?'forex':null
    tradingStatus=conditions.trade_mode==='enabled'?'open':conditions.trade_mode==='trading_disabled'?'closed':'unknown'
    supportedOrderTypes=Array.isArray(conditions.order_types)?conditions.order_types.map(value=>String(value).toLowerCase()).filter(value=>['market','limit'].includes(value)):['market','limit']
  }else if(['headway','assex_markets','mt5_bridge'].includes(connection.provider)){
    instrument=await brokerRequest(connection,'GET','/v1/instruments/'+encodeURIComponent(symbol))
    quantityPrecision=Number(String(instrument.volume_step).split('.')[1]?.length||0);pricePrecision=Number(instrument.digits)
    minQuantity=Number(instrument.volume_min);maxQuantity=Number(instrument.volume_max);quantityStep=Number(instrument.volume_step);priceTick=Number(instrument.point)
    market=String(instrument.market||'')
    const mode=Number(instrument.trade_mode);tradingStatus=[1,2,4].includes(mode)?'open':mode===0||mode===3?'closed':'unknown'
    const orderMode=Number(instrument.order_mode||0);supportedOrderTypes=[]
    if(orderMode&1)supportedOrderTypes.push('market')
    if(orderMode&2)supportedOrderTypes.push('limit')
  }else throw Object.assign(new Error('This broker does not expose verified instrument metadata through an enabled adapter.'),{status:409})
  if(!['stocks','metals','forex','crypto'].includes(market)||!Number.isInteger(quantityPrecision)||quantityPrecision<0||quantityPrecision>12||!Number.isInteger(pricePrecision)||pricePrecision<0||pricePrecision>12||!Number.isFinite(minQuantity)||minQuantity<=0||!Number.isFinite(maxQuantity)||maxQuantity<minQuantity||!Number.isFinite(quantityStep)||quantityStep<=0||!Number.isFinite(priceTick)||priceTick<=0||!supportedOrderTypes.length){
    throw new TypeError('The broker instrument metadata is incomplete or unsupported; no executable metadata was stored.')
  }
  const now = new Date().toISOString(), id = randomUUID()
  db.prepare(`INSERT INTO trading_instruments(
    id,broker_connection_id,market,symbol,min_quantity,max_quantity,quantity_step,price_tick,
    quantity_precision,price_precision,supported_order_types_json,trading_status,metadata_source,broker_updated_at,updated_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,? ,?,'broker_api',?,?)
  ON CONFLICT(broker_connection_id,symbol) DO UPDATE SET
    market=excluded.market,min_quantity=excluded.min_quantity,max_quantity=excluded.max_quantity,
    quantity_step=excluded.quantity_step,price_tick=excluded.price_tick,
    quantity_precision=excluded.quantity_precision,price_precision=excluded.price_precision,
    supported_order_types_json=excluded.supported_order_types_json,trading_status=excluded.trading_status,
    metadata_source=excluded.metadata_source,broker_updated_at=excluded.broker_updated_at,updated_at=excluded.updated_at`)
    .run(id,connection.id,market,symbol,minQuantity,maxQuantity,quantityStep,priceTick,quantityPrecision,pricePrecision,
      JSON.stringify(supportedOrderTypes),tradingStatus,now,now)
  recordEvent(db,connection.id,null,identity.user.id,'broker_instrument_metadata_refreshed',{
    symbol,market,minQuantity,maxQuantity,quantityStep,priceTick,quantityPrecision,pricePrecision,tradingStatus,
  })
  return db.prepare('SELECT * FROM trading_instruments WHERE broker_connection_id=? AND symbol=?').get(connection.id,symbol)
}

let snapshotSweepRunning = false
export async function sweepTradingAccountSnapshots() {
  if (snapshotSweepRunning) return { skipped:true, reason:'A broker snapshot sweep is already running.' }
  snapshotSweepRunning = true
  const db = getDatabase(), now = Date.now()
  const connections = db.prepare("SELECT id FROM trading_broker_connections WHERE status='verified' AND provider IN ('alpaca','oanda','exness','headway','assex_markets','mt5_bridge') ORDER BY created_at").all()
  const results = { scanned:connections.length, refreshed:0, skipped:0, failed:[] }
  try {
    for (const connection of connections) {
      const latest = db.prepare('SELECT received_at FROM trading_account_snapshots WHERE broker_connection_id=? ORDER BY received_at DESC LIMIT 1').get(connection.id)
      if (latest && now - Date.parse(latest.received_at) < 5 * 60_000) { results.skipped++; continue }
      try {
        await refreshTradingAccountSnapshot(connection.id,null)
        results.refreshed++
      } catch (error) {
        results.failed.push({connectionId:connection.id,error:error instanceof Error ? error.message : 'Broker snapshot failed.'})
      }
    }
    return results
  } finally { snapshotSweepRunning = false }
}
