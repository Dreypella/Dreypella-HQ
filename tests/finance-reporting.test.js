import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

test('finance statements reconcile to posted double-entry activity by currency and period', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'dreypella-finance-report-'))
  const previousDataDir = process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR = dataDir
  let db
  try {
    const database = await import('../server/database/connection.js')
    const finance = await import('../server/services/workspace-service.js')
    db = await database.initializeDatabase()
    const userId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId, userId+'@finance.test', 'Finance Report Test', now, now)
    const identity = { user: { id: userId } }

    const post = (description, key, lines, date) => {
      // The journal service uses the posting timestamp; deterministic test dates are applied
      // to the persisted row immediately after the posting transaction.
      const entry = finance.createFinanceJournalEntry({description,currency:'NGN',idempotencyKey:key,lines},identity)
      db.prepare('UPDATE finance_journal_entries SET posted_at=? WHERE id=?').run(date+'T12:00:00.000Z',entry.id)
      return entry
    }

    post('Opening owner capital','finance-report-capital-01',[
      {accountCode:'1000-CASH-NGN',currency:'NGN',amount:1000,side:'debit'},
      {accountCode:'3000-CAPITAL-NGN',currency:'NGN',amount:1000,side:'credit'},
    ],'2026-01-02')
    post('Service revenue','finance-report-revenue-01',[
      {accountCode:'1000-CASH-NGN',currency:'NGN',amount:500,side:'debit'},
      {accountCode:'4000-REVENUE-NGN',currency:'NGN',amount:500,side:'credit'},
    ],'2026-01-03')
    post('Operating expense','finance-report-expense-01',[
      {accountCode:'5000-EXPENSE-NGN',currency:'NGN',amount:100,side:'debit'},
      {accountCode:'1000-CASH-NGN',currency:'NGN',amount:100,side:'credit'},
    ],'2026-01-04')

    const trial = finance.getFinanceTrialBalance({fromDate:'2026-01-01',toDate:'2026-01-31'})
    assert.equal(trial.balanced,true)
    assert.deepEqual(trial.totals,[{currency:'NGN',totalDebit:1600,totalCredit:1600,balanced:true}])

    const pnl = finance.getFinanceProfitAndLoss({fromDate:'2026-01-01',toDate:'2026-01-31'})
    assert.equal(pnl.statements[0].totalIncome,500)
    assert.equal(pnl.statements[0].totalExpenses,100)
    assert.equal(pnl.statements[0].netProfit,400)

    const balance = finance.getFinanceBalanceSheet({toDate:'2026-01-31'})
    assert.equal(balance.statements[0].totalAssets,1400)
    assert.equal(balance.statements[0].totalLiabilities,0)
    assert.equal(balance.statements[0].totalEquity,1400)
    assert.equal(balance.statements[0].balanced,true)

    const cashFlow = finance.getFinanceCashFlow({fromDate:'2026-01-01',toDate:'2026-01-31'})
    assert.equal(cashFlow.statements[0].financing,1000)
    assert.equal(cashFlow.statements[0].operating,400)
    assert.equal(cashFlow.statements[0].netCashChange,1400)
    assert.equal(cashFlow.statements[0].classifiedCashChange,1400)
    assert.equal(cashFlow.statements[0].classificationComplete,true)

    const emptyPeriod = finance.getFinanceProfitAndLoss({fromDate:'2025-01-01',toDate:'2025-01-31'})
    assert.equal(emptyPeriod.statements.length,0)
  } finally {
    try {
      const database = await import('../server/database/connection.js')
      database.closeDatabase()
    } catch {}
    if (previousDataDir === undefined) delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR = previousDataDir
    await rm(dataDir,{recursive:true,force:true})
  }
})

test('finance reporting rejects malformed or reversed report periods', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'dreypella-finance-dates-'))
  const previousDataDir = process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR = dataDir
  try {
    const finance = await import('../server/services/workspace-service.js')
    assert.throws(()=>finance.getFinanceTrialBalance({fromDate:'2026-02-31'}),/YYYY-MM-DD/)
    assert.throws(()=>finance.getFinanceProfitAndLoss({fromDate:'2026-02-01',toDate:'2026-01-31'}),/cannot be after/)
  } finally {
    if (previousDataDir === undefined) delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR = previousDataDir
    await rm(dataDir,{recursive:true,force:true})
  }
})
