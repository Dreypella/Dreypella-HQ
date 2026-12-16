import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

test('multi-broker catalog includes native APIs, terminal bridges and gated providers',async()=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'dreypella-broker-catalog-'))
  const previousDataDir=process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR=dataDir
  let database
  try{
    database=await import('../server/database/connection.js')
    const trading=await import('../server/services/trading-service.js')
    const db=await database.initializeDatabase()
    const providers=trading.listTradingBrokerCatalog()
    const byId=new Map(providers.map(provider=>[provider.provider_id,provider]))
    for(const id of ['alpaca','oanda','exness','headway','assex_markets','mt4_bridge','mt5_bridge','custom']){
      assert.ok(byId.has(id),'Missing broker catalog entry: '+id)
    }
    assert.equal(byId.get('alpaca').integration_status,'available')
    assert.equal(byId.get('oanda').integration_status,'available')
    assert.equal(byId.get('exness').integration_status,'available')
    assert.equal(byId.get('headway').integration_status,'bridge_required')
    assert.equal(byId.get('assex_markets').integration_status,'bridge_required')
    assert.equal(byId.get('mt5_bridge').integration_status,'bridge_required')
    assert.equal(byId.get('exness').automationAllowed,false)
    assert.equal(byId.get('headway').automationAllowed,false)
    assert.equal(byId.get('assex_markets').automationAllowed,false)
    assert.throws(()=>trading.assertBrokerAutomationAllowed('exness'),/remain read-only/)
    assert.throws(()=>trading.assertBrokerAutomationAllowed('headway'),/remain read-only/)
    assert.throws(()=>trading.assertBrokerAutomationAllowed('mt5_bridge'),/remain read-only/)
    assert.throws(()=>trading.assertBrokerAutomationAllowed('assex_markets'),/remain read-only/)
    assert.throws(()=>trading.assertBrokerAutomationAllowed('custom'),/remain read-only/)
    assert.ok(byId.get('exness').capabilities.includes('transaction_history'))
    assert.ok(byId.get('headway').capabilities.includes('mt5_terminal_bridge'))
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM schema_migrations WHERE filename='020_multi_broker_catalog_seed.sql'").get().count,1)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM schema_migrations WHERE filename='036_broker_account_type_catalog.sql'").get().count,1)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM schema_migrations WHERE filename='037_generic_mt5_bridge_status.sql'").get().count,1)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM schema_migrations WHERE filename='038_exness_event_stream_audit.sql'").get().count,1)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM schema_migrations WHERE filename='039_multi_broker_execution_lock.sql'").get().count,1)
    const connectionSchema=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='trading_broker_connections'").get().sql
    for(const accountType of ['practice','broker_defined','leverage_plus','raw_spread'])assert.ok(connectionSchema.includes(accountType),'Missing broker account type: '+accountType)
  }finally{
    try{database?.closeDatabase()}catch{}
    if(previousDataDir===undefined)delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR=previousDataDir
    await rm(dataDir,{recursive:true,force:true})
  }
})
