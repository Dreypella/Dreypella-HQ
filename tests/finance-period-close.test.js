import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

test('finance period close requires imported bank transactions reconciled and locks closed-period activity',async()=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'dreypella-period-close-'))
  const previousDataDir=process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR=dataDir
  try{
    const database=await import('../server/database/connection.js')
    const finance=await import('../server/services/workspace-service.js')
    const db=await database.initializeDatabase()
    const userId=randomUUID(),now=new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId,userId+'@period-close.test','Period Close Test',now,now)
    const identity={user:{id:userId}}
    const entryId=randomUUID()
    db.prepare(`INSERT INTO finance_journal_entries
      (id,entry_number,description,currency,source_type,source_reference,idempotency_key,status,total_minor_units,created_by,created_at,posted_at)
      VALUES(?,1,'January bank receipt','NGN','manual',NULL,'period-close-journal-01','posted',10000,?,?,?)`)
      .run(entryId,userId,'2026-01-10T12:00:00.000Z','2026-01-10T12:00:00.000Z')
    db.prepare(`INSERT INTO finance_journal_lines(id,journal_entry_id,line_number,account_code,side,amount_minor_units,memo)
      VALUES(?,?,1,'1000-CASH-NGN','debit',10000,''),(?,?,2,'4000-REVENUE-NGN','credit',10000,'')`)
      .run(randomUUID(),entryId,randomUUID(),entryId)
    const imported=finance.importFinanceBankStatementLines({accountCode:'1000-CASH-NGN',lines:[{
      externalReference:'JAN-2026-BANK-01',transactionDate:'2026-01-15',description:'Bank receipt',currency:'NGN',amount:100,
    }]},identity)
    assert.throws(()=>finance.closeFinancePeriod('2026-01','January review completed',identity),error=>error.status===409)
    const matched=finance.reconcileFinanceBankStatementLine(imported.lines[0].id,entryId,identity)
    assert.equal(matched.status,'reconciled')
    const closed=finance.closeFinancePeriod('2026-01','January review completed',identity)
    assert.equal(closed.periodKey,'2026-01')
    assert.equal(closed.periodEnd,'2026-01-31')
    assert.equal(finance.closeFinancePeriod('2026-01','January review completed',identity).closedAt,closed.closedAt)
    assert.throws(()=>finance.closeFinancePeriod('2026-01','Changed close reason',identity),error=>error.status===409)
    assert.throws(()=>finance.importFinanceBankStatementLines({accountCode:'1000-CASH-NGN',lines:[{
      externalReference:'JAN-2026-BANK-02',transactionDate:'2026-01-20',description:'Late import',currency:'NGN',amount:50,
    }]},identity),error=>error.status===409)
    assert.throws(()=>finance.updateFinanceCashFlowClassification('4000-REVENUE-NGN','investing',identity),error=>error.status===409)
    assert.throws(()=>db.prepare('UPDATE finance_period_closes SET close_reason=? WHERE period_key=?').run('tamper','2026-01'),/immutable/)
    assert.throws(()=>db.prepare('DELETE FROM finance_period_closes WHERE period_key=?').run('2026-01'),/cannot be deleted/)
    assert.equal(finance.listFinancePeriodCloses().length,1)

    const currentPeriod=now.slice(0,7),periodStart=currentPeriod+'-01'
    const currentEnd=new Date(Date.UTC(Number(currentPeriod.slice(0,4)),Number(currentPeriod.slice(5,7)),0)).toISOString().slice(0,10)
    db.prepare(`INSERT INTO finance_period_closes(period_key,period_start,period_end,close_reason,closed_by,closed_at)
      VALUES(?,?,?,?,?,?)`).run(currentPeriod,periodStart,currentEnd,'Posting lock test',userId,now)
    assert.throws(()=>finance.createFinanceJournalEntry({description:'Blocked after close',currency:'NGN',idempotencyKey:'period-close-blocked-01',lines:[
      {accountCode:'1000-CASH-NGN',currency:'NGN',amount:1,side:'debit'},
      {accountCode:'4000-REVENUE-NGN',currency:'NGN',amount:1,side:'credit'},
    ]},identity),error=>error.status===409)
  }finally{
    try{const database=await import('../server/database/connection.js');database.closeDatabase()}catch{}
    if(previousDataDir===undefined)delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR=previousDataDir
    await rm(dataDir,{recursive:true,force:true})
  }
})

test('finance period close rejects malformed and future periods',async()=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'dreypella-period-validation-'))
  const previousDataDir=process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR=dataDir
  try{
    const database=await import('../server/database/connection.js')
    const finance=await import('../server/services/workspace-service.js')
    const db=await database.initializeDatabase()
    const userId=randomUUID(),now=new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId,userId+'@period-validation.test','Period Validation Test',now,now)
    const identity={user:{id:userId}}
    assert.throws(()=>finance.closeFinancePeriod('2026-13','Bad month',identity),/YYYY-MM/)
    const future=new Date();future.setUTCMonth(future.getUTCMonth()+2)
    const futureKey=future.toISOString().slice(0,7)
    assert.throws(()=>finance.closeFinancePeriod(futureKey,'Future close',identity),/after its final calendar day/)
  }finally{
    try{const database=await import('../server/database/connection.js');database.closeDatabase()}catch{}
    if(previousDataDir===undefined)delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR=previousDataDir
    await rm(dataDir,{recursive:true,force:true})
  }
})
