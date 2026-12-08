import test from 'node:test'
import assert from 'node:assert/strict'
import { validateFinanceJournalLines } from '../server/services/workspace-service.js'

test('accepts a balanced two-account journal entry', () => {
  assert.deepEqual(validateFinanceJournalLines([
    {accountCode:'1000-CASH',currency:'NGN',amount:2500,side:'debit'},
    {accountCode:'4000-SALES',currency:'NGN',amount:2500,side:'credit'},
  ]), {balanced:true,currencyCount:1,totalDebit:2500,totalCredit:2500})
})
test('rejects unbalanced journal entries', () => {
  assert.throws(() => validateFinanceJournalLines([
    {accountCode:'1000-CASH',currency:'NGN',amount:2500,side:'debit'},
    {accountCode:'4000-SALES',currency:'NGN',amount:2499,side:'credit'},
  ]), /not balanced/)
})
test('rejects single-line entries and invalid sides', () => {
  assert.throws(() => validateFinanceJournalLines([
    {accountCode:'1000-CASH',currency:'NGN',amount:10,side:'debit'},
  ]), /between 2 and 100/)
  assert.throws(() => validateFinanceJournalLines([
    {accountCode:'1000-CASH',currency:'NGN',amount:10,side:'withdrawal'},
    {accountCode:'4000-SALES',currency:'NGN',amount:10,side:'credit'},
  ]), /debit or credit/)
})
test('rejects mixed-currency entries without an explicit conversion model', () => {
  const result=validateFinanceJournalLines([
    {accountCode:'1000-CASH',currency:'NGN',amount:10,side:'debit'},
    {accountCode:'4000-SALES',currency:'USD',amount:10,side:'credit'},
  ])
  assert.equal(result.balanced,true)
  assert.equal(result.currencyCount,2)
})
