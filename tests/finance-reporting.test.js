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
    const today = new Date().toISOString().slice(0,10)
    const yesterday = new Date(Date.now()-86400000).toISOString().slice(0,10)
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId, userId+'@finance.test', 'Finance Report Test', now, now)
    const identity = { user: { id: userId } }

    const post = (description, key, lines, currency='NGN') => {
      return finance.createFinanceJournalEntry({description,currency,idempotencyKey:key,lines},identity)
    }

    post('Opening owner capital','finance-report-capital-01',[
      {accountCode:'1000-CASH-NGN',currency:'NGN',amount:1000,side:'debit'},
      {accountCode:'3000-CAPITAL-NGN',currency:'NGN',amount:1000,side:'credit'},
    ])
    post('Service revenue','finance-report-revenue-01',[
      {accountCode:'1000-CASH-NGN',currency:'NGN',amount:500,side:'debit'},
      {accountCode:'4000-REVENUE-NGN',currency:'NGN',amount:500,side:'credit'},
    ])
    post('Operating expense','finance-report-expense-01',[
      {accountCode:'5000-EXPENSE-NGN',currency:'NGN',amount:100,side:'debit'},
      {accountCode:'1000-CASH-NGN',currency:'NGN',amount:100,side:'credit'},
    ])

    post('USD opening capital','finance-report-usd-capital-01',[
      {accountCode:'1000-CASH-USD',currency:'USD',amount:200,side:'debit'},
      {accountCode:'4000-REVENUE-USD',currency:'USD',amount:200,side:'credit'},
    ],'USD')
    post('USD operating expense','finance-report-usd-expense-01',[
      {accountCode:'5000-EXPENSE-USD',currency:'USD',amount:25,side:'debit'},
      {accountCode:'1000-CASH-USD',currency:'USD',amount:25,side:'credit'},
    ],'USD')

    const cashBalance = finance.getFinanceAccountBalances().find(account=>account.code==='1000-CASH-NGN')
    assert.equal(cashBalance.netBalance,1400)

    const trial = finance.getFinanceTrialBalance({toDate:today})
    assert.equal(trial.balanced,true,JSON.stringify(trial))
    assert.deepEqual(trial.totals,[{currency:'NGN',totalDebit:1500,totalCredit:1500,balanced:true},{currency:'USD',totalDebit:200,totalCredit:200,balanced:true}])

    const pnl = finance.getFinanceProfitAndLoss({fromDate:today,toDate:today})
    assert.equal(pnl.statements[0].totalIncome,500)
    assert.equal(pnl.statements[0].totalExpenses,100)
    assert.equal(pnl.statements[0].netProfit,400)

    const balance = finance.getFinanceBalanceSheet({toDate:today})
    assert.equal(balance.statements[0].totalAssets,1400)
    assert.equal(balance.statements[0].totalLiabilities,0)
    assert.equal(balance.statements[0].totalEquity,1400)
    assert.equal(balance.statements[0].balanced,true)

    const cashFlow = finance.getFinanceCashFlow({fromDate:today,toDate:today})
    assert.equal(cashFlow.statements[0].financing,1000)
    assert.equal(cashFlow.statements[0].operating,400)
    assert.equal(cashFlow.statements[0].openingCash,0)
    assert.equal(cashFlow.statements[0].endingCash,1400)
    assert.equal(cashFlow.statements[0].netCashChange,1400)
    assert.equal(cashFlow.statements[0].balanceMovementDifference,0)
    assert.equal(cashFlow.statements[0].classifiedCashChange,1400)
    assert.equal(cashFlow.statements[0].classificationComplete,true)
    assert.equal(cashFlow.statements[0].reconciled,true)
    assert.equal(cashFlow.statements[0].reconciliationDifference,0)
    const usdCashFlow=cashFlow.statements.find(statement=>statement.currency==='USD')
    assert.ok(usdCashFlow)
    assert.equal(usdCashFlow.openingCash,0)
    assert.equal(usdCashFlow.endingCash,175)
    assert.equal(usdCashFlow.netCashChange,175)
    assert.equal(usdCashFlow.financing,0)
    assert.equal(usdCashFlow.operating,175)
    assert.equal(usdCashFlow.reconciled,true)
    assert.equal(usdCashFlow.balanceMovementDifference,0)

    post('Customer receivable collected','finance-report-receivable-01',[
      {accountCode:'1000-CASH-NGN',currency:'NGN',amount:50,side:'debit'},
      {accountCode:'1100-RECEIVABLES-NGN',currency:'NGN',amount:50,side:'credit'},
    ])
    const partiallyClassifiedCashFlow=finance.getFinanceCashFlow({fromDate:today,toDate:today})
    assert.equal(partiallyClassifiedCashFlow.statements[0].unclassified,50)
    assert.equal(partiallyClassifiedCashFlow.statements[0].endingCash,1450)
    assert.equal(partiallyClassifiedCashFlow.statements[0].classificationComplete,false)
    assert.equal(partiallyClassifiedCashFlow.statements[0].reconciled,true)
    assert.equal(partiallyClassifiedCashFlow.statements[0].reconciliationDifference,0)

    const classification=finance.updateFinanceCashFlowClassification('1100-RECEIVABLES-NGN','operating',identity)
    assert.equal(classification.cashFlowCategory,'operating')
    const classifiedCashFlow=finance.getFinanceCashFlow({fromDate:today,toDate:today})
    assert.equal(classifiedCashFlow.statements[0].unclassified,0)
    assert.equal(classifiedCashFlow.statements[0].classificationComplete,true)
    assert.ok(db.prepare("SELECT id FROM hq_governance_events WHERE subject_type='finance_account' AND subject_id='1100-RECEIVABLES-NGN' AND event_type='cash_flow_classification_changed'").get())

    const emptyPeriod = finance.getFinanceProfitAndLoss({fromDate:yesterday,toDate:yesterday})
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
    assert.throws(()=>finance.getFinanceProfitAndLoss({fromDate:'2026-02-31'}),/YYYY-MM-DD/)
    assert.throws(()=>finance.getFinanceProfitAndLoss({fromDate:'2026-02-01',toDate:'2026-01-31'}),/cannot be after/)
  } finally {
    if (previousDataDir === undefined) delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR = previousDataDir
    await rm(dataDir,{recursive:true,force:true})
  }
})
