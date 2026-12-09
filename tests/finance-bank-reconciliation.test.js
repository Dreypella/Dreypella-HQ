import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

test('bank statement imports are idempotent and reconcile only exact posted cash movements', async () => {
  const dataDir=await mkdtemp(path.join(tmpdir(),'dreypella-bank-recon-'))
  const previousDataDir=process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR=dataDir
  try {
    const database=await import('../server/database/connection.js')
    const finance=await import('../server/services/workspace-service.js')
    const db=await database.initializeDatabase()
    const userId=randomUUID(),now=new Date().toISOString(),today=now.slice(0,10)
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId,userId+'@bank-recon.test','Bank Reconciliation Test',now,now)
    const identity={user:{id:userId}}
    const entry=finance.createFinanceJournalEntry({description:'Bank receipt',currency:'NGN',idempotencyKey:'bank-recon-journal-01',lines:[
      {accountCode:'1000-CASH-NGN',currency:'NGN',amount:250,side:'debit'},
      {accountCode:'4000-REVENUE-NGN',currency:'NGN',amount:250,side:'credit'},
    ]},identity)
    const statement={accountCode:'1000-CASH-NGN',lines:[{
      externalReference:'BANK-REF-0001',transactionDate:today,description:'Customer bank transfer',currency:'NGN',amount:250,
    }]}
    const imported=finance.importFinanceBankStatementLines(statement,identity)
    assert.equal(imported.imported,1)
    assert.equal(imported.duplicates,0)
    const duplicate=finance.importFinanceBankStatementLines(statement,identity)
    assert.equal(duplicate.imported,0)
    assert.equal(duplicate.duplicates,1)
    assert.throws(()=>finance.importFinanceBankStatementLines({...statement,lines:[{...statement.lines[0],amount:251}]},identity),error=>error.status===409)
    const line=imported.lines[0]
    assert.equal(line.status,'unmatched')
    assert.throws(()=>finance.reconcileFinanceBankStatementLine(line.id,randomUUID(),identity),/posted journal entry/)
    const matched=finance.reconcileFinanceBankStatementLine(line.id,entry.id,identity)
    assert.equal(matched.status,'reconciled')
    assert.equal(matched.matchedJournalEntryId,entry.id)
    assert.throws(()=>finance.reconcileFinanceBankStatementLine(line.id,entry.id,identity),error=>error.status===409)
    assert.throws(()=>db.prepare('UPDATE finance_bank_statement_lines SET description=? WHERE id=?').run('tampered',line.id),/immutable/)
    assert.equal(finance.listFinanceBankStatementLines({accountCode:'1000-CASH-NGN',status:'unmatched'}).length,0)
  } finally {
    try{const database=await import('../server/database/connection.js');database.closeDatabase()}catch{}
    if(previousDataDir===undefined)delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR=previousDataDir
    await rm(dataDir,{recursive:true,force:true})
  }
})

test('bank statement imports reject non-cash accounts and malformed transaction dates', async () => {
  const dataDir=await mkdtemp(path.join(tmpdir(),'dreypella-bank-invalid-'))
  const previousDataDir=process.env.DREYPELLA_DATA_DIR
  process.env.DREYPELLA_DATA_DIR=dataDir
  try {
    const database=await import('../server/database/connection.js')
    const finance=await import('../server/services/workspace-service.js')
    const db=await database.initializeDatabase()
    const userId=randomUUID(),now=new Date().toISOString()
    db.prepare(`INSERT INTO users(id,email,display_name,password_hash,password_salt,password_algorithm,status,must_change_password,created_at,updated_at)
      VALUES(?,?,?,'test-hash','test-salt','scrypt','active',0,?,?)`)
      .run(userId,userId+'@bank-invalid.test','Bank Validation Test',now,now)
    const identity={user:{id:userId}}
    assert.throws(()=>finance.importFinanceBankStatementLines({accountCode:'4000-REVENUE-NGN',lines:[{
      externalReference:'INVALID-REF',transactionDate:now.slice(0,10),description:'Wrong account',currency:'NGN',amount:10,
    }]},identity),/cash or bank account/)
    assert.throws(()=>finance.importFinanceBankStatementLines({accountCode:'1000-CASH-NGN',lines:[{
      externalReference:'INVALID-DATE',transactionDate:'2026-02-31',description:'Bad date',currency:'NGN',amount:10,
    }]},identity),/YYYY-MM-DD/)
  } finally {
    try{const database=await import('../server/database/connection.js');database.closeDatabase()}catch{}
    if(previousDataDir===undefined)delete process.env.DREYPELLA_DATA_DIR
    else process.env.DREYPELLA_DATA_DIR=previousDataDir
    await rm(dataDir,{recursive:true,force:true})
  }
})
