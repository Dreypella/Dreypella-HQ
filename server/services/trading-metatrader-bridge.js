import { createHash, createHmac } from 'node:crypto'

function selectedBridgeConfig(connection, credentials) {
  const registryRaw=String(process.env.DREYPELLA_MT5_BRIDGE_REGISTRY_JSON||'')
  if(registryRaw){
    let registry
    try{registry=JSON.parse(registryRaw)}catch{throw new Error('DREYPELLA_MT5_BRIDGE_REGISTRY_JSON is invalid JSON.')}
    const server=String(credentials.terminalServer||'')
    const login=String(connection.external_account_id||'')
    const keys=[connection.provider+'|'+server+'|'+login,connection.provider+'|'+server,connection.provider+'|'+login,'default']
    for(const key of keys)if(registry[key]?.url&&registry[key]?.secret)return {raw:String(registry[key].url),secret:String(registry[key].secret)}
    throw new Error('No MT5 bridge registry entry matches this provider, server and account login.')
  }
  return {raw:String(process.env.DREYPELLA_MT5_BRIDGE_URL||''),secret:String(process.env.DREYPELLA_MT5_BRIDGE_SECRET||'')}
}

export function hasMetaTraderBridgeConfiguration(provider, terminalServer, accountLogin) {
  try{
    const registryRaw=String(process.env.DREYPELLA_MT5_BRIDGE_REGISTRY_JSON||'')
    if(registryRaw){
      const registry=JSON.parse(registryRaw),server=String(terminalServer||''),login=String(accountLogin||'')
      return [provider+'|'+server+'|'+login,provider+'|'+server,provider+'|'+login,'default'].some(key=>registry[key]?.url&&String(registry[key]?.secret||'').length>=32)
    }
    return Boolean(process.env.DREYPELLA_MT5_BRIDGE_URL&&String(process.env.DREYPELLA_MT5_BRIDGE_SECRET||'').length>=32)
  }catch{return false}
}

function bridgeConfig(connection, credentials) {
  const {raw,secret}=selectedBridgeConfig(connection,credentials)
  if(secret.length<32) throw new Error('MT5 bridge authentication is not configured.')
  let url
  try{url=new URL(raw)}catch{throw new Error('A matching MT5 bridge HTTPS URL must be configured.')}
  const local=['127.0.0.1','localhost','::1'].includes(url.hostname)
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||!(url.protocol==='https:'||(local&&url.protocol==='http:'))) {
    throw new Error('MT5 bridge URL must use HTTPS, except for a local development bridge.')
  }
  return {base:url.origin,secret}
}

export function createMetaTraderBridgeClient(connection, credentials, fetchImpl=fetch) {
  if(!['headway','assex_markets','mt5_bridge'].includes(connection?.provider)) throw new TypeError('A supported MetaTrader broker connection is required.')
  if(!/^\d{1,20}$/.test(String(connection.external_account_id||''))||!credentials?.terminalServer) {
    throw new TypeError('MetaTrader account login and broker server are required.')
  }
  const {base,secret}=bridgeConfig(connection,credentials)
  async function request(method,path) {
    if(method!=='GET'||typeof path!=='string'||!path.startsWith('/v1/')||path.includes('#')||path.includes('..')) {
      throw new TypeError('The MetaTrader bridge currently permits safe read-only GET requests only.')
    }
    const timestamp=String(Date.now())
    const bodyHash=createHash('sha256').update('').digest('hex')
    const canonical=[timestamp,method,path,bodyHash].join('\n')
    const signature=createHmac('sha256',secret).update(canonical).digest('hex')
    const response=await fetchImpl(base+path,{method,headers:{
      Accept:'application/json',
      'X-Dreypella-Timestamp':timestamp,
      'X-Dreypella-Signature':signature,
      'Cache-Control':'no-store',
    },cache:'no-store',signal:AbortSignal.timeout(15000)})
    let data={}
    try{data=await response.json()}catch{throw new Error('MT5 bridge returned invalid JSON.')}
    if(!response.ok){
      const error=new Error('MT5 bridge request failed ('+response.status+').')
      error.status=response.status
      error.code=String(data.error||'MT5_BRIDGE_ERROR')
      throw error
    }
    return data
  }
  return {
    request,
    getHealth:()=>request('GET','/v1/health'),
    getAccount:()=>request('GET','/v1/account'),
    getPositions:()=>request('GET','/v1/positions'),
    getOrders:()=>request('GET','/v1/orders'),
    getInstrument:(symbol)=>{
      if(!/^[A-Za-z0-9._-]{1,64}$/.test(String(symbol||'')))throw new TypeError('Invalid MetaTrader instrument.')
      return request('GET','/v1/instruments/'+encodeURIComponent(symbol))
    },
  }
}
