import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

test('finance managers can create audited ledger accounts in multiple currencies', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'dreypella-finance-accounts-'))
  const previousDataDir = process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR = dataDir
  let database
  try {
    database = await import('../server/database/connection.js')
    const finance = await import('../server/services/workspace-service.js')
    const db = await database.initializeDatabase()
    const userId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId, userId + '@finance-accounts.test', 'Finance Account Test', now, now)
    const identity = { user: { id: userId } }

    const eur = finance.createFinanceAccount({
      code: '1000-CASH-EUR', name: 'Cash and bank — EUR', accountType: 'asset',
      currency: 'EUR', isCashAccount: true,
    }, identity)
    const usc = finance.createFinanceAccount({
      code: '1000-CASH-USC', name: 'Cent account cash', accountType: 'asset',
      currency: 'USC', isCashAccount: true,
    }, identity)
    const usdIncome = finance.createFinanceAccount({
      code: '4100-OTHER-REVENUE-USD', name: 'Operating revenue — USD', accountType: 'income',
      currency: 'USD',
    }, identity)

    assert.equal(eur.currency, 'EUR')
    assert.equal(Boolean(eur.isCashAccount), true)
    assert.equal(usc.currency, 'USC')
    assert.equal(usdIncome.cashFlowCategory, 'operating')
    assert.ok(finance.listFinanceAccounts().some(account => account.code === '1000-CASH-EUR'))
    assert.ok(db.prepare("SELECT id FROM hq_governance_events WHERE subject_type='finance_account' AND subject_id='1000-CASH-EUR' AND event_type='finance_account_created'").get())

    assert.throws(() => finance.createFinanceAccount({
      code: '1000-CASH-EUR', name: 'Duplicate EUR cash', accountType: 'asset', currency: 'EUR', isCashAccount: true,
    }, identity), /already exists/)
    assert.throws(() => finance.createFinanceAccount({
      code: 'BAD CODE', name: 'Invalid code', accountType: 'asset', currency: 'EUR',
    }, identity), /Account code/)
    assert.throws(() => finance.createFinanceAccount({
      code: '2000-CASH-EUR', name: 'Invalid cash liability', accountType: 'liability', currency: 'EUR', isCashAccount: true,
    }, identity), /asset account type/)
    assert.throws(() => finance.createFinanceAccount({
      code: '1000-CASH-INVALID', name: 'Invalid currency', accountType: 'asset', currency: 'EURO',
    }, identity), /three-letter code/)
  } finally {
    try { database?.closeDatabase() } catch {}
    if (previousDataDir === undefined) delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR = previousDataDir
    await rm(dataDir, { recursive: true, force: true })
  }
})
