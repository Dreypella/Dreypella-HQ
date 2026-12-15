import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import type { AuthenticatedUser } from '../auth/types'
import './TradingDeskModule.css'

type Broker = {
  provider_id: string
  display_name: string
  connection_method: string
  supportedMarkets: string[]
  accountTypes: string[]
  capabilities: string[]
  integration_status: string
  official_url: string | null
  automationAllowed: boolean
  notes: string
}
type Connection = {
  id: string
  provider: string
  environment: string
  displayName: string
  externalAccountId: string
  accountCurrency: string
  accountType: string
  status: string
  lastVerifiedAt: string | null
}
type Policy = {
  id: string
  broker_connection_id: string
  broker_name: string
  provider: string
  mode: string
  enabled: boolean
  autoExecuteAi: boolean
  max_order_notional: number
  max_daily_loss: number
  max_open_positions: number
  risk_per_trade_percent: number
  allowedMarkets: string[]
  allowedSymbols: string[]
  approved_by: string | null
}
type Order = {
  id: string
  broker_connection_id: string
  symbol: string
  market: string
  side: string
  quantity: number
  estimated_entry: number
  estimated_notional: number
  currency: string
  mode: string
  status: string
  requested_reason: string
  created_at: string
}
type Event = {
  id: string
  event_type: string
  actor_type: string
  occurred_at: string
  details_json: string
  order_id: string | null
}
type Data = { connections: Connection[]; policies: Policy[]; orders: Order[]; events: Event[] }
type RiskEvidence = { account: { equity:number; balance?:number; marginUsed?:number; marginAvailable:number; realisedDayPnl:number; unrealisedDayPnl:number; feesDay:number; swapsDay:number; dailyPnlComplete:boolean; pnlSource?:string; reconciliationStatus:string; marginReconciliationStatus:string; brokerTimestamp:string } | null; positions:unknown[]; activeHalt: { reason:string; reason_code:string } | null; eventStream?: { status:string; last_connected_at?:string|null; last_event_at?:string|null; last_snapshot_at?:string|null; last_error_code?:string|null } | null }

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || 'The request could not be completed.')
  return data as T
}

const blankConnection = {
  provider: 'oanda', environment: 'paper', displayName: '', externalAccountId: '',
  accountCurrency: 'USD', accountType: 'standard', accessToken: '', apiKey: '', apiSecret: '', privateKeyPem: '', discoveryBaseUrl: '', terminalServer: '',
}
const blankPolicy = {
  connectionId: '', mode: 'paper', riskPerTradePercent: '0.5', maxOrderNotional: '2000',
  maxDailyLoss: '1000', maxOpenPositions: '2', allowedMarkets: ['forex', 'metals'],
  allowedSymbols: 'XAU_USD, EUR_USD', autoExecuteAi: false,
}
const blankOrder = {
  connectionId: '', market: 'metals', symbol: 'XAU_USD', side: 'buy', quantity: '1',
  orderType: 'market', estimatedEntry: '', limitPrice: '', stopLoss: '', takeProfit: '', reason: '',
}

export default function TradingDeskModule({ user }: { user: AuthenticatedUser }) {
  const [brokers, setBrokers] = useState<Broker[]>([])
  const [data, setData] = useState<Data>({ connections: [], policies: [], orders: [], events: [] })
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [connection, setConnection] = useState(blankConnection)
  const [policy, setPolicy] = useState(blankPolicy)
  const [order, setOrder] = useState(blankOrder)
  const [riskEvidence,setRiskEvidence]=useState<Record<string,RiskEvidence>>({})

  const canRead = user.permissions.includes('trading.read')
  const canConnect = user.permissions.includes('trading.brokers.manage')
  const canPolicy = user.permissions.includes('trading.risk.manage')
  const canCreate = user.permissions.includes('trading.orders.create')
  const canApprove = user.permissions.includes('trading.orders.approve')
  const canManageLive = user.permissions.includes('trading.live.manage')
  const canReconcile = user.permissions.includes('trading.reconcile')
  const isFounderAuthority = user.roles.includes('Founder Authority')
  const isCeo = user.roles.includes('Group CEO')

  const refresh = useCallback(async () => {
    if (!canRead) return
    const [catalog, connections, policies, orders, events] = await Promise.all([
      api<{ brokers: Broker[] }>('/api/trading/brokers'),
      api<{ connections: Connection[] }>('/api/trading/connections'),
      api<{ policies: Policy[] }>('/api/trading/policies'),
      api<{ orders: Order[] }>('/api/trading/orders'),
      api<{ events: Event[] }>('/api/trading/events'),
    ])
    setBrokers(catalog.brokers)
    setData({
      connections: connections.connections,
      policies: policies.policies,
      orders: orders.orders,
      events: events.events,
    })
  }, [canRead])

  useEffect(() => {
    let active = true
    setLoading(true)
    refresh()
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load trading operations.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [refresh])

  const selectedConnection = useMemo(
    () => data.connections.find((item) => item.id === policy.connectionId),
    [data.connections, policy.connectionId],
  )
  const activePolicies = data.policies.filter((item) => item.enabled)
  const connectableProviders = brokers.filter((item) =>
    ['available', 'bridge_required'].includes(item.integration_status) && ['alpaca', 'oanda', 'exness', 'headway', 'assex_markets', 'mt5_bridge'].includes(item.provider_id),
  )
  const selectedBroker = brokers.find((item) => item.provider_id === connection.provider)
  const selectedPolicyBroker = brokers.find((item) => item.provider_id === selectedConnection?.provider)

  async function run(key: string, action: () => Promise<unknown>, successMessage: string) {
    setBusy(key)
    setError('')
    setNotice('')
    try {
      await action()
      await refresh()
      setNotice(successMessage)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The operation failed.')
    } finally {
      setBusy('')
    }
  }

  function updateConnection(key: string, value: string) {
    setConnection((previous) => ({ ...previous, [key]: value }))
  }

  async function saveConnection(event: FormEvent) {
    event.preventDefault()
    await run('connection', async () => {
      await api('/api/trading/connections', {
        method: 'POST',
        body: JSON.stringify({ ...connection, confirmLiveConnection: connection.environment === 'live' }),
      })
      setConnection(blankConnection)
    }, 'Broker connection saved. Verify the account before creating a risk mandate.')
  }

  async function verifyConnection(id: string) {
    await run('verify:' + id, () => api('/api/trading/connections/' + encodeURIComponent(id) + '/verify', {
      method: 'POST', body: '{}',
    }), 'Broker account verification completed.')
  }

  async function savePolicy(event: FormEvent) {
    event.preventDefault()
    await run('policy', async () => {
      await api('/api/trading/policies', {
        method: 'POST',
        body: JSON.stringify({
          ...policy,
          riskPerTradePercent: Number(policy.riskPerTradePercent),
          maxOrderNotional: Number(policy.maxOrderNotional),
          maxDailyLoss: Number(policy.maxDailyLoss),
          maxOpenPositions: Number(policy.maxOpenPositions),
          allowedSymbols: policy.allowedSymbols.split(',').map((value) => value.trim().toUpperCase()).filter(Boolean),
        }),
      })
      setPolicy(blankPolicy)
    }, 'Risk mandate saved in the disabled state. Review it before activation.')
  }

  async function togglePolicy(item: Policy, enabled: boolean) {
    await run('activation:' + item.broker_connection_id, () => api(
      '/api/trading/policies/' + encodeURIComponent(item.broker_connection_id) + '/activation',
      { method: 'POST', body: JSON.stringify({ enabled }) },
    ), enabled ? 'Trading mandate activation requested.' : 'Emergency trading kill switch applied.')
  }

  async function createOrder(event: FormEvent) {
    event.preventDefault()
    await run('order', () => api('/api/trading/orders', {
      method: 'POST',
      body: JSON.stringify({
        ...order,
        quantity: Number(order.quantity),
        estimatedEntry: Number(order.estimatedEntry),
        limitPrice: order.limitPrice ? Number(order.limitPrice) : undefined,
        stopLoss: Number(order.stopLoss),
        takeProfit: order.takeProfit ? Number(order.takeProfit) : undefined,
        idempotencyKey: crypto.randomUUID(),
      }),
    }), 'Trade proposal saved. Broker order transmission is still safety-locked.')
  }

  async function refreshSnapshot(id:string) {
    await run('snapshot:'+id,async()=>{
      await api('/api/trading/connections/'+encodeURIComponent(id)+'/snapshot',{method:'POST',body:'{}'})
      const data=await api<{evidence:RiskEvidence}>('/api/trading/connections/'+encodeURIComponent(id)+'/risk-evidence')
      setRiskEvidence(previous=>({...previous,[id]:data.evidence}))
    },'Broker account snapshot recorded. Incomplete P&L or position evidence will remain execution-blocking.')
  }

  async function refreshEvidence(id:string) {
    try{const data=await api<{evidence:RiskEvidence}>('/api/trading/connections/'+encodeURIComponent(id)+'/risk-evidence');setRiskEvidence(previous=>({...previous,[id]:data.evidence}))}
    catch(cause){setError(cause instanceof Error?cause.message:'Could not load account risk evidence.')}
  }

  async function emergencyStop(id:string) {
    const reason=window.prompt('Explain why this broker account must be halted immediately:')
    if(!reason?.trim())return
    await run('halt:'+id,()=>api('/api/trading/connections/'+encodeURIComponent(id)+'/emergency-stop',{method:'POST',body:JSON.stringify({reason})}),'Emergency stop activated. The account mandate remains disabled.')
    await refreshEvidence(id)
  }

  async function approvePositionBaseline(id:string) {
    if(!isFounderAuthority)return
    const reason=window.prompt('Founder Authority approval reason for accepting the current broker positions as the reconciliation baseline:')
    if(!reason?.trim())return
    await run('baseline:'+id,()=>api('/api/trading/connections/'+encodeURIComponent(id)+'/position-baseline',{method:'POST',body:JSON.stringify({reason})}),'Position baseline recorded. Subsequent fills and broker snapshots will be reconciled against it.')
    await refreshEvidence(id)
  }

  async function clearEmergencyStop(id:string) {
    if(!isFounderAuthority)return
    const reason=window.prompt('Founder Authority reason for clearing this emergency stop:')
    if(!reason?.trim())return
    await run('clear-halt:'+id,()=>api('/api/trading/connections/'+encodeURIComponent(id)+'/emergency-stop/clear',{method:'POST',body:JSON.stringify({reason})}),'Emergency stop cleared. The trading mandate remains disabled and must be separately reviewed.')
    await refreshEvidence(id)
  }

  async function refreshInstrument(id:string) {
    if(!canReconcile)return
    const symbol=window.prompt('Enter the exact broker instrument symbol to refresh:',order.symbol||'EUR_USD')
    if(!symbol?.trim())return
    await run('instrument:'+id,()=>api('/api/trading/connections/'+encodeURIComponent(id)+'/instruments/'+encodeURIComponent(symbol.trim().toUpperCase())+'/refresh',{method:'POST',body:'{}'}),'Broker instrument metadata refreshed. Unknown or closed trading status remains execution-ineligible.')
  }

  async function executePaperOrder(id:string) {
    await run('execute:'+id,()=>api('/api/trading/orders/'+encodeURIComponent(id)+'/execute',{method:'POST',body:'{}'}),'Broker execution gate evaluated. Fills and broker state still require reconciliation.')
  }

  async function review(id: string, decision: 'approved' | 'rejected') {
    const reason = window.prompt('Enter the reason for this decision:')
    if (!reason?.trim()) return
    await run('review:' + id, () => api('/api/trading/orders/' + encodeURIComponent(id) + '/review', {
      method: 'POST', body: JSON.stringify({ decision, reason }),
    }), 'Trade decision recorded.')
  }

  if (!canRead) {
    return <section className="trading-desk"><h1>Trading Desk</h1><p className="td-alert">Your account does not have permission to view trading operations.</p></section>
  }

  return (
    <section className="trading-desk">
      <header className="td-header">
        <div>
          <span>FINANCE · INVESTMENT &amp; TRADING</span>
          <h1>Trading Desk</h1>
          <p>Manage broker connections, autonomous AI mandates, account-level risk limits, trade records and audit history.</p>
        </div>
        <span className="td-mode">BROKER EXECUTION SAFETY-LOCKED</span>
      </header>

      {error && <div className="td-alert" role="alert">{error}</div>}
      {notice && <div className="td-notice" role="status">{notice}</div>}

      <div className="td-metrics">
        <article><b>{data.connections.length}</b><span>Broker accounts</span></article>
        <article><b>{activePolicies.length}</b><span>Active mandates</span></article>
        <article><b>{data.policies.filter((item) => item.enabled && item.autoExecuteAi).length}</b><span>AI auto-trade mandates</span></article>
        <article><b>{data.orders.length}</b><span>Trade records</span></article>
      </div>

      <div className="td-warning">
        <strong>Autonomous trading architecture</strong>
        <p>AI traders are designed to analyse, propose and execute automatically within your approved account mandates. The current release records mandates and trade proposals, but broker order transmission remains disabled until live equity and P&amp;L reconciliation, open-position checks, instrument precision, partial fills, idempotency, broker-state reconciliation and emergency-stop tests are complete. Enabling a mandate here does not bypass that execution lock.</p>
      </div>

      {loading && <p className="td-muted">Loading trading operations…</p>}

      <div className="td-grid">
        <section className="td-panel">
          <div className="td-panel-head">
            <div><h2>Broker directory</h2><p>Broker access is provider-specific. Native APIs, MetaTrader bridges and manual integrations are shown separately so an unbuilt connector is never presented as ready.</p></div>
          </div>
          <div className="td-broker-catalog">
            {brokers.map((broker) => {
              const canConnectDirectly = connectableProviders.some((item) => item.provider_id === broker.provider_id)
              return (
                <article key={broker.provider_id}>
                  <div className="td-broker-top">
                    <strong>{broker.display_name}</strong>
                    <span className={'td-pill ' + broker.integration_status}>{broker.integration_status.replaceAll('_', ' ')}</span>
                  </div>
                  <small>{broker.connection_method.replaceAll('_', ' ')} · {broker.supportedMarkets.join(', ') || 'Markets pending verification'}</small>
                  <p>{broker.notes}</p>
                  {broker.official_url && <a href={broker.official_url} target="_blank" rel="noreferrer">Official broker website</a>}
                  {canConnect && canConnectDirectly && (
                    <button className="td-secondary" type="button" onClick={() => setConnection((previous) => ({ ...previous, provider: broker.provider_id, environment: 'paper', accountType: broker.accountTypes?.[0] || 'standard' }))}>Set up connection</button>
                  )}
                  {!canConnectDirectly && <span className="td-hint">{broker.integration_status === 'bridge_required' ? 'Secure terminal bridge integration required' : 'Connector is not yet available'}</span>}
                  {broker.automationAllowed === false && <span className="td-hint">Automated execution is currently disabled pending due diligence.</span>}
                </article>
              )
            })}
            {!brokers.length && <p className="td-muted">Broker directory is unavailable.</p>}
          </div>

          <div className="td-panel-head"><div><h2>Connect a supported broker</h2><p>Alpaca and OANDA use native APIs, Exness uses its signed Trader API, and Headway/Assex use the secured read-only MT5 terminal bridge. Broker passwords for MT5 stay on the terminal host.</p></div></div>
          {canConnect && (
            <form className="td-form" onSubmit={saveConnection}>
              <label>Broker
                <select value={connection.provider} onChange={(event) => { const broker = brokers.find((item) => item.provider_id === event.target.value); setConnection((previous) => ({ ...previous, provider: event.target.value, environment: 'paper', accountType: broker?.accountTypes?.[0] || 'standard' })) }}>
                  {connectableProviders.map((broker) => <option key={broker.provider_id} value={broker.provider_id}>{broker.display_name}</option>)}
                </select>
              </label>
              <label>Environment
                <select value={connection.environment} onChange={(event) => updateConnection('environment', event.target.value)}>
                  <option value="paper">Paper / Practice</option>
                  <option value="live">Live account (connection only)</option>
                </select>
              </label>
              <label>Connection name<input required maxLength={120} value={connection.displayName} onChange={(event) => updateConnection('displayName', event.target.value)} placeholder="My practice account" /></label>
              <label>Broker account ID<input required value={connection.externalAccountId} onChange={(event) => updateConnection('externalAccountId', event.target.value)} /></label>
              <label>Account currency<input required maxLength={3} value={connection.accountCurrency} onChange={(event) => updateConnection('accountCurrency', event.target.value.toUpperCase())} /></label>
              <label>Account type
                <select value={connection.accountType} onChange={(event) => updateConnection('accountType', event.target.value)}>
                  {(selectedBroker?.accountTypes?.length ? selectedBroker.accountTypes : ['standard']).map((type) => <option key={type} value={type}>{type.replaceAll('_', ' ')}</option>)}
                </select>
              </label>
              {connection.provider === 'oanda' ? (
                <label className="td-wide">OANDA access token<input type="password" autoComplete="off" required value={connection.accessToken} onChange={(event) => updateConnection('accessToken', event.target.value)} /></label>
              ) : connection.provider === 'alpaca' ? (
                <>
                  <label>Alpaca API key<input type="password" autoComplete="off" required value={connection.apiKey} onChange={(event) => updateConnection('apiKey', event.target.value)} /></label>
                  <label>Alpaca API secret<input type="password" autoComplete="off" required value={connection.apiSecret} onChange={(event) => updateConnection('apiSecret', event.target.value)} /></label>
                </>
              ) : connection.provider === 'exness' ? (
                <>
                  <label>Exness public API key<input type="password" autoComplete="off" required value={connection.apiKey} onChange={(event) => updateConnection('apiKey', event.target.value)} /></label>
                  <label className="td-wide">Exness DNS gateway HTTPS URL<input type="url" required value={connection.discoveryBaseUrl} onChange={(event) => updateConnection('discoveryBaseUrl', event.target.value)} placeholder="https://your-gateway.exness.com" /></label>
                  <label className="td-wide">Exness Ed25519 private key (128-character hex or PKCS#8 PEM)<textarea required autoComplete="off" spellCheck={false} value={connection.privateKeyPem} onChange={(event) => updateConnection('privateKeyPem', event.target.value)} placeholder="128-character hex or -----BEGIN PRIVATE KEY-----" /></label>
                  <p className="td-wide td-hint">Create the Exness key with Trading: Read-only scope and select only the account(s) needed. Do not grant Transfers or Partnership scopes. Verification checks account identity and the demo/live flag. The private key is encrypted server-side and is never shown again after saving.</p>
                </>
              ) : (
                <>
                  <label className="td-wide">Exact MetaTrader server name<input required value={connection.terminalServer} onChange={(event) => updateConnection('terminalServer', event.target.value)} placeholder="Broker-Demo or broker live server" /></label>
                  <p className="td-wide td-hint">The Windows MT5 terminal bridge must already be installed and connected to this exact login/server. Enter the numeric MT5 login above. Keep the broker password on the terminal host; do not enter it here.</p>
                </>
              )}
              <p className="td-wide td-hint">Credentials are encrypted server-side. Use broker-issued restricted API credentials without withdrawal permissions. Supported instruments, currency, leverage, minimum order sizes and account eligibility vary by broker.</p>
              <button disabled={busy === 'connection' || !connectableProviders.length}>{busy === 'connection' ? 'Saving…' : 'Save broker connection'}</button>
            </form>
          )}

          <div className="td-list">
            {data.connections.map((item) => (
              <article key={item.id}>
                <div><strong>{item.displayName}</strong><small>{item.provider.toUpperCase()} · {item.environment} · {item.accountCurrency} · {item.accountType}</small></div>
                <span className={'td-pill ' + item.status}>{item.status.replaceAll('_', ' ')}</span>
                {canConnect && <button className="td-secondary" disabled={busy === 'verify:' + item.id} onClick={() => verifyConnection(item.id)}>Verify account</button>}
                {(canReconcile||isFounderAuthority) && item.status==='verified' && <button className="td-secondary" disabled={busy==='snapshot:'+item.id} onClick={()=>refreshSnapshot(item.id)}>Refresh equity &amp; positions</button>}
                {(canReconcile||isFounderAuthority) && item.status==='verified' && ['oanda','exness','headway','assex_markets','mt5_bridge'].includes(item.provider) && <button className="td-secondary" disabled={busy==='instrument:'+item.id} onClick={()=>refreshInstrument(item.id)}>Refresh instrument rules</button>}
                {canPolicy && item.status==='verified' && <button className="td-danger" disabled={busy==='halt:'+item.id} onClick={()=>emergencyStop(item.id)}>Emergency stop</button>}
                {isFounderAuthority && riskEvidence[item.id]?.account?.marginReconciliationStatus==='matched' && riskEvidence[item.id]?.account?.reconciliationStatus!=='matched' && <button className="td-secondary" disabled={busy==='baseline:'+item.id} onClick={()=>approvePositionBaseline(item.id)}>Approve positions baseline (Founder)</button>}
                {isFounderAuthority && riskEvidence[item.id]?.activeHalt && <button className="td-secondary" disabled={busy==='clear-halt:'+item.id} onClick={()=>clearEmergencyStop(item.id)}>Clear stop (Founder)</button>}
                {riskEvidence[item.id] && <small className="td-wide">Balance: {riskEvidence[item.id].account?.balance ?? 'Unavailable'} · Equity: {riskEvidence[item.id].account?.equity ?? 'Unavailable'} · Margin used: {riskEvidence[item.id].account?.marginUsed ?? 'Unavailable'} · Margin available: {riskEvidence[item.id].account?.marginAvailable ?? 'Unavailable'} · P&amp;L estimate: {(riskEvidence[item.id].account?.realisedDayPnl??0)+(riskEvidence[item.id].account?.unrealisedDayPnl??0)-(riskEvidence[item.id].account?.feesDay??0)-(riskEvidence[item.id].account?.swapsDay??0)} · P&amp;L source: {riskEvidence[item.id].account?.pnlSource||'Unknown'} · Complete: {riskEvidence[item.id].account?.dailyPnlComplete?'Yes':'No'} · Position reconciliation: {riskEvidence[item.id].account?.reconciliationStatus||'Missing'} · Margin reconciliation: {riskEvidence[item.id].account?.marginReconciliationStatus||'Missing'} · Open positions: {riskEvidence[item.id].positions.length} · Emergency stop: {riskEvidence[item.id].activeHalt?'ACTIVE':'Clear'} · Event stream: {riskEvidence[item.id].eventStream?.status||'Not running'} · Last event: {riskEvidence[item.id].eventStream?.last_event_at||'None'}</small>}
                {!riskEvidence[item.id] && canRead && <button className="td-secondary" onClick={()=>refreshEvidence(item.id)}>View risk evidence</button>}
              </article>
            ))}
            {!data.connections.length && <p className="td-muted">No broker accounts registered.</p>}
          </div>
        </section>

        <section className="td-panel">
          <div className="td-panel-head"><div><h2>AI trading mandates</h2><p>Assign each verified account a clear risk envelope. Every new mandate starts disabled.</p></div></div>
          {canPolicy && (
            <form className="td-form" onSubmit={savePolicy}>
              <label className="td-wide">Verified broker account
                <select required value={policy.connectionId} onChange={(event) => setPolicy((previous) => ({
                  ...previous,
                  connectionId: event.target.value,
                  mode: data.connections.find((item) => item.id === event.target.value)?.environment || 'paper',
                }))}>
                  <option value="">Choose account</option>
                  {data.connections.filter((item) => item.status === 'verified').map((item) => <option key={item.id} value={item.id}>{item.displayName} · {item.environment}</option>)}
                </select>
              </label>
              <label>Trading mode<select value={policy.mode} onChange={(event) => setPolicy((previous) => ({ ...previous, mode: event.target.value }))}><option value="paper">Paper</option><option value="live">Live</option></select></label>
              <label>Risk per trade (%)<input type="number" min="0.01" max="2" step="0.01" required value={policy.riskPerTradePercent} onChange={(event) => setPolicy((previous) => ({ ...previous, riskPerTradePercent: event.target.value }))} /></label>
              <label>Maximum order notional<input type="number" min="1" required value={policy.maxOrderNotional} onChange={(event) => setPolicy((previous) => ({ ...previous, maxOrderNotional: event.target.value }))} /></label>
              <label>Maximum daily loss<input type="number" min="1" required value={policy.maxDailyLoss} onChange={(event) => setPolicy((previous) => ({ ...previous, maxDailyLoss: event.target.value }))} /></label>
              <label>Maximum open positions<input type="number" min="1" max="100" required value={policy.maxOpenPositions} onChange={(event) => setPolicy((previous) => ({ ...previous, maxOpenPositions: event.target.value }))} /></label>
              <label className="td-wide">Allowed markets
                <div className="td-checks">{['stocks', 'metals', 'forex', 'crypto'].map((market) => (
                  <label key={market}><input type="checkbox" checked={policy.allowedMarkets.includes(market)} onChange={(event) => setPolicy((previous) => ({
                    ...previous, allowedMarkets: event.target.checked ? [...previous.allowedMarkets, market] : previous.allowedMarkets.filter((value) => value !== market),
                  }))} />{market}</label>
                ))}</div>
              </label>
              <label className="td-wide">Allowed symbols (comma separated)<input value={policy.allowedSymbols} onChange={(event) => setPolicy((previous) => ({ ...previous, allowedSymbols: event.target.value }))} placeholder="XAU_USD, EUR_USD" /></label>
              {isCeo && policy.mode === 'live' && (
                <label className="td-wide td-check"><input type="checkbox" checked={policy.autoExecuteAi} onChange={(event) => setPolicy((previous) => ({ ...previous, autoExecuteAi: event.target.checked }))} />
                  Authorise autonomous AI trading under this live risk mandate
                </label>
              )}
              {selectedPolicyBroker?.automationAllowed === false && <p className="td-wide td-hint">This broker is read-only while provider due diligence is pending. Account synchronisation and reconciliation remain available; trading mandates are blocked.</p>}
              {policy.mode === 'live' && <p className="td-wide td-hint">Live mandates require Group CEO authority. The autonomous execution switch only records the mandate; the independent broker execution safety lock remains active.</p>}
              <button disabled={busy === 'policy' || !selectedConnection || selectedConnection.environment !== policy.mode || selectedPolicyBroker?.automationAllowed === false || !['available','bridge_required'].includes(selectedPolicyBroker?.integration_status || '')}>{busy === 'policy' ? 'Saving…' : 'Save disabled mandate'}</button>
            </form>
          )}
          <div className="td-list">
            {data.policies.map((item) => (
              <article key={item.id}>
                <div><strong>{item.broker_name}</strong><small>{item.mode} · {item.risk_per_trade_percent}% risk · max {item.max_order_notional} · {item.autoExecuteAi ? 'AI auto-trade authorised' : 'AI auto-trade off'}</small></div>
                <span className={'td-pill ' + (item.enabled ? 'verified' : 'disabled')}>{item.enabled ? 'active' : 'disabled'}</span>
                {(canPolicy || canManageLive) && <button className={item.enabled ? 'td-danger' : 'td-secondary'} onClick={() => togglePolicy(item, !item.enabled)}>{item.enabled ? 'Kill switch' : 'Activate'}</button>}
              </article>
            ))}
            {!data.policies.length && <p className="td-muted">No AI trading mandates saved.</p>}
          </div>
        </section>
      </div>

      <section className="td-panel">
        <div className="td-panel-head"><div><h2>Trade proposal</h2><p>Record a trade idea for a verified account with an active risk mandate. AI-originated proposals will be subject to the same account limits.</p></div></div>
        {canCreate && (
          <form className="td-form" onSubmit={createOrder}>
            <label className="td-wide">Account
              <select required value={order.connectionId} onChange={(event) => setOrder((previous) => ({ ...previous, connectionId: event.target.value }))}>
                <option value="">Choose a verified account with an active mandate</option>
                {data.connections.filter((item) => item.status === 'verified' && activePolicies.some((mandate) => mandate.broker_connection_id === item.id)).map((item) => <option key={item.id} value={item.id}>{item.displayName} · {item.environment}</option>)}
              </select>
            </label>
            <label>Market<select value={order.market} onChange={(event) => setOrder((previous) => ({ ...previous, market: event.target.value, symbol: event.target.value === 'metals' ? 'XAU_USD' : event.target.value === 'forex' ? 'EUR_USD' : event.target.value === 'crypto' ? 'BTC/USD' : '' }))}><option value="stocks">Stocks</option><option value="metals">Metals</option><option value="forex">Forex</option><option value="crypto">Crypto</option></select></label>
            <label>Instrument<input required value={order.symbol} onChange={(event) => setOrder((previous) => ({ ...previous, symbol: event.target.value.toUpperCase() }))} /></label>
            <label>Side<select value={order.side} onChange={(event) => setOrder((previous) => ({ ...previous, side: event.target.value }))}><option value="buy">Buy</option><option value="sell">Sell</option></select></label>
            <label>Quantity<input required type="number" min="0.000001" step="any" value={order.quantity} onChange={(event) => setOrder((previous) => ({ ...previous, quantity: event.target.value }))} /></label>
            <label>Order type<select value={order.orderType} onChange={(event) => setOrder((previous) => ({ ...previous, orderType: event.target.value }))}><option value="market">Market</option><option value="limit">Limit</option></select></label>
            <label>Estimated entry<input required type="number" min="0.000001" step="any" value={order.estimatedEntry} onChange={(event) => setOrder((previous) => ({ ...previous, estimatedEntry: event.target.value }))} /></label>
            {order.orderType === 'limit' && <label>Limit price<input required type="number" min="0.000001" step="any" value={order.limitPrice} onChange={(event) => setOrder((previous) => ({ ...previous, limitPrice: event.target.value }))} /></label>}
            <label>Stop loss<input required type="number" min="0.000001" step="any" value={order.stopLoss} onChange={(event) => setOrder((previous) => ({ ...previous, stopLoss: event.target.value }))} /></label>
            <label>Take profit (optional)<input type="number" min="0.000001" step="any" value={order.takeProfit} onChange={(event) => setOrder((previous) => ({ ...previous, takeProfit: event.target.value }))} /></label>
            <label className="td-wide">Trade rationale<textarea required minLength={3} maxLength={1000} value={order.reason} onChange={(event) => setOrder((previous) => ({ ...previous, reason: event.target.value }))} /></label>
            <button disabled={busy === 'order'}>{busy === 'order' ? 'Submitting…' : 'Save trade proposal'}</button>
          </form>
        )}
      </section>

      <div className="td-grid">
        <section className="td-panel">
          <h2>Orders &amp; approvals</h2>
          <div className="td-list">
            {data.orders.map((item) => (
              <article key={item.id}>
                <div><strong>{item.symbol} · {item.side.toUpperCase()}</strong><small>{item.quantity} units · {item.estimated_notional} {item.currency} · {item.mode} · {item.status.replaceAll('_', ' ')}</small></div>
                {item.mode === 'live' && item.status === 'pending_approval' && canApprove && <><button className="td-secondary" onClick={() => review(item.id, 'approved')}>Approve</button><button className="td-danger" onClick={() => review(item.id, 'rejected')}>Reject</button></>}
                {item.status === 'approved' && item.mode==='paper' && canCreate && <button className="td-secondary" disabled={busy==='execute:'+item.id} onClick={()=>executePaperOrder(item.id)}>Evaluate paper execution</button>}
                {item.status === 'approved' && item.mode==='live' && <span className="td-pill disabled">Live submission locked</span>}
              </article>
            ))}
            {!data.orders.length && <p className="td-muted">No trade proposals yet.</p>}
          </div>
        </section>
        <section className="td-panel">
          <h2>Trading audit</h2>
          <div className="td-list">
            {data.events.slice(0, 30).map((item) => <article key={item.id}><div><strong>{item.event_type.replaceAll('_', ' ')}</strong><small>{item.actor_type} · {new Date(item.occurred_at).toLocaleString()}</small></div></article>)}
            {!data.events.length && <p className="td-muted">No trading events recorded.</p>}
          </div>
        </section>
      </div>

      <p className="td-footer">Trading access is permission-controlled. Broker support, account eligibility, currency conversion, minimum deposits, order sizes and fees must be verified with each provider. A saved proposal is not a broker-confirmed order.</p>
    </section>
  )
}
