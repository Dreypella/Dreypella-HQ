import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

test('posted finance journals reverse through a linked immutable correcting entry',async()=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'dreypella-finance-reversal-'))
  const previousDataDir=process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR=dataDir
  try{
    const database=await import('../server/database/connection.js')
    const finance=await import('../server/services/workspace-service.js')
    const db=await database.initializeDatabase()
    const userId=randomUUID(),now=new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId,userId+'@finance-reversal.test','Finance Reversal Test',now,now)
    const identity={user:{id:userId}}
    const original=finance.createFinanceJournalEntry({description:'Duplicate customer receipt',currency:'NGN',idempotencyKey:'finance-reversal-original-01',lines:[
      {accountCode:'1000-CASH-NGN',currency:'NGN',amount:750,side:'debit'},
      {accountCode:'4000-REVENUE-NGN',currency:'NGN',amount:750,side:'credit'},
    ]},identity)
    const reversal=finance.reverseFinanceJournalEntry(original.id,'Duplicate entry posted in error',identity)
    assert.equal(reversal.originalJournalEntryId,original.id)
    assert.ok(reversal.reversalJournalEntryId)
    assert.notEqual(reversal.reversalJournalEntryId,original.id)
    assert.equal(reversal.reversalEntry.sourceType,'system')
    assert.equal(reversal.reversalEntry.sourceReference,original.id)
    assert.deepEqual(reversal.reversalEntry.lines.map(line=>({accountCode:line.accountCode,side:line.side,amount:line.amount})),[
      {accountCode:'1000-CASH-NGN',side:'credit',amount:750},
      {accountCode:'4000-REVENUE-NGN',side:'debit',amount:750},
    ])
    const statement=finance.importFinanceBankStatementLines({accountCode:'1000-CASH-NGN',lines:[{
      externalReference:'BANK-REVERSAL-ORIGINAL-01',transactionDate:now.slice(0,10),description:'Statement item for reversed receipt',currency:'NGN',amount:750,
    }]},identity)
    assert.equal(statement.imported,1)
    assert.throws(()=>finance.reconcileFinanceBankStatementLine(statement.lines[0].id,original.id,identity),/has not been reversed/)
    const repeat=finance.reverseFinanceJournalEntry(original.id,'Duplicate entry posted in error',identity)
    assert.equal(repeat.reversalJournalEntryId,reversal.reversalJournalEntryId)
    assert.throws(()=>finance.reverseFinanceJournalEntry(original.id,'Different reason',identity),error=>error.status===409)
    assert.throws(()=>finance.reverseFinanceJournalEntry(reversal.reversalJournalEntryId,'Attempt reverse reversal',identity),error=>error.status===409)
    assert.equal(finance.getFinanceAccountBalances().find(account=>account.code==='1000-CASH-NGN').netBalance,0)
    assert.equal(finance.getFinanceAccountBalances().find(account=>account.code==='4000-REVENUE-NGN').netBalance,0)
    const listed=finance.listFinanceJournalEntries(20)
    assert.equal(listed.find(entry=>entry.id===original.id).reversedByJournalEntryId,reversal.reversalJournalEntryId)
    assert.equal(listed.find(entry=>entry.id===reversal.reversalJournalEntryId).reversalOfJournalEntryId,original.id)
    assert.throws(()=>db.prepare('UPDATE finance_journal_reversals SET reason=? WHERE original_journal_entry_id=?').run('tamper',original.id),/immutable/)
  }finally{
    try{const database=await import('../server/database/connection.js');database.closeDatabase()}catch{}
    if(previousDataDir===undefined)delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR=previousDataDir
    await rm(dataDir,{recursive:true,force:true})
  }
})
