import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import './FinanceLedgerPanel.css'

type Account={code:string;name:string;currency:string;isCashAccount:boolean;cashFlowCategory:string}
type TrialBalance={asOf:string;balanced:boolean;accounts:{code:string;name:string;accountType:string;currency:string;debit:number;credit:number}[];totals:{currency:string;totalDebit:number;totalCredit:number;balanced:boolean}[]}
type Statement={currency:string;totalIncome:number;totalExpenses:number;netProfit:number}
type CashFlow={currency:string;operating:number;investing:number;financing:number;unclassified:number;openingCash:number;endingCash:number;netCashChange:number;classifiedCashChange:number;reconciliationDifference:number;balanceMovementDifference:number;reconciled:boolean;classificationComplete:boolean}
type BankLine={id:string;accountCode:string;accountName:string;externalReference:string;transactionDate:string;description:string;currency:string;amount:number;status:string;matchedJournalEntryId:string|null}
type Journal={id:string;entryNumber:number;description:string;currency:string;total:number;sourceType?:string;reversedByJournalEntryId?:string|null;reversalOfJournalEntryId?:string|null;lines:{accountCode:string;side:string;amount:number}[]}
type CsvLine={externalReference:string;transactionDate:string;description:string;amount:number;currency:string}
type PeriodClose={periodKey:string;periodStart:string;periodEnd:string;closeReason:string;closedAt:string}

async function request<T>(url:string,options?:RequestInit):Promise<T>{
  const response=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json',...(options?.headers||{})},...options})
  if(!response.ok){let message='Request failed.';try{message=(await response.json()).error||message}catch{};throw new Error(message)}
  return response.json() as Promise<T>
}

function parseCsv(source:string):CsvLine[]{
  const rows:string[][]=[]
  let row:string[]=[],cell='',quoted=false
  for(let i=0;i<source.length;i++){
    const char=source[i]
    if(quoted){
      if(char==='"'&&source[i+1]==='"'){cell+='"';i++}
      else if(char==='"')quoted=false
      else cell+=char
    }else if(char==='"')quoted=true
    else if(char===','){row.push(cell.trim());cell=''}
    else if(char==='\n'){row.push(cell.trim());if(row.some(value=>value!==''))rows.push(row);row=[];cell=''}
    else if(char!=='\r')cell+=char
  }
  if(quoted)throw new Error('The CSV contains an unterminated quoted field.')
  row.push(cell.trim());if(row.some(value=>value!==''))rows.push(row)
  if(rows.length<2)throw new Error('The CSV must contain a header row and at least one transaction.')
  const headers=rows[0].map(value=>value.replace(/^\uFEFF/,'').toLowerCase().replaceAll(/[ _-]/g,''))
  const index=(...names:string[])=>headers.findIndex(header=>names.includes(header))
  const ref=index('externalreference','reference','transactionid','id')
  const date=index('transactiondate','date','valuedate')
  const desc=index('description','details','narration','memo')
  const amount=index('amount','transactionamount')
  const currency=index('currency')
  if(ref<0||date<0||amount<0)throw new Error('CSV headers must include externalReference, transactionDate and amount. description and currency are optional.')
  return rows.slice(1).map((values,i)=>{
    const parsed=Number(values[amount])
    if(!values[ref]||!values[date]||!Number.isFinite(parsed)||parsed===0)throw new Error('Invalid reference, date or amount on CSV row '+(i+2)+'.')
    return {externalReference:values[ref],transactionDate:values[date],description:desc<0?'Bank statement transaction':values[desc]||'Bank statement transaction',amount:parsed,currency:currency<0?'':values[currency]||''}
  })
}

function latestClosablePeriod(){
  const now=new Date(),lastDay=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,0)).getUTCDate()
  const date=now.getUTCDate()>=lastDay?new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)):new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-1,1))
  return date.toISOString().slice(0,7)
}

function money(value:number,currency:string){
  try{return new Intl.NumberFormat('en-NG',{style:'currency',currency,maximumFractionDigits:2}).format(value)}
  catch{return currency+' '+value.toFixed(2)}
}

export default function FinanceLedgerPanel({canManage}:{canManage:boolean}){
  const [accounts,setAccounts]=useState<Account[]>([])
  const [newAccount,setNewAccount]=useState({code:'',name:'',accountType:'asset',currency:'NGN',isCashAccount:false,cashFlowCategory:'unclassified'})
  const [trial,setTrial]=useState<TrialBalance|null>(null)
  const [profit,setProfit]=useState<Statement[]>([])
  const [cashFlow,setCashFlow]=useState<CashFlow[]>([])
  const [lines,setLines]=useState<BankLine[]>([])
  const [journals,setJournals]=useState<Journal[]>([])
  const [periodCloses,setPeriodCloses]=useState<PeriodClose[]>([])
  const [periodKey,setPeriodKey]=useState(latestClosablePeriod)
  const [periodReason,setPeriodReason]=useState('')
  const [selectedAccount,setSelectedAccount]=useState('')
  const [csvLines,setCsvLines]=useState<CsvLine[]>([])
  const [matchChoices,setMatchChoices]=useState<Record<string,string>>({})
  const [reverseTarget,setReverseTarget]=useState('')
  const [reverseReason,setReverseReason]=useState('')
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const today=new Date().toISOString().slice(0,10)
  const from=today.slice(0,4)+'-01-01'
  const query=new URLSearchParams({from,to:today}).toString()
  const cashAccounts=useMemo(()=>accounts.filter(account=>account.isCashAccount),[accounts])
  const load=useCallback(async()=>{
    setError('')
    try{
      const [accountData,trialData,pnlData,cashData,lineData,journalData,periodData]=await Promise.all([
        request<{accounts:Account[]}>('/api/finance/accounts'),
        request<{report:TrialBalance}>('/api/finance/reports/trial-balance?to='+today),
        request<{report:{statements:Statement[]}}>('/api/finance/reports/profit-and-loss?'+query),
        request<{report:{statements:CashFlow[]}}>('/api/finance/reports/cash-flow?'+query),
        request<{lines:BankLine[]}>('/api/finance/reconciliation/statement-lines?limit=500'),
        request<{entries:Journal[]}>('/api/finance/journals?limit=200'),
        request<{periods:PeriodClose[]}>('/api/finance/period-closes'),
      ])
      setAccounts(accountData.accounts);setTrial(trialData.report);setProfit(pnlData.report.statements);setCashFlow(cashData.report.statements)
      setLines(lineData.lines);setJournals(journalData.entries);setPeriodCloses(periodData.periods)
      setSelectedAccount(current=>current||accountData.accounts.find(account=>account.isCashAccount)?.code||'')
    }catch(e){setError(e instanceof Error?e.message:'Finance reports could not be loaded.')}
    finally{setLoading(false)}
  },[query,today])
  useEffect(()=>{void load()},[load])

  async function createAccount(event:FormEvent){
    event.preventDefault();if(saving)return
    setSaving(true);setError('');setNotice('')
    try{
      const result=await request<{account:Account}>('/api/finance/accounts',{method:'POST',body:JSON.stringify(newAccount)})
      setNotice(result.account.code+' · '+result.account.name+' ('+result.account.currency+') account created.')
      setNewAccount({code:'',name:'',accountType:'asset',currency:'NGN',isCashAccount:false,cashFlowCategory:'unclassified'})
      await load()
    }catch(e){setError(e instanceof Error?e.message:'Finance account could not be created.')}
    finally{setSaving(false)}
  }

  async function updateCashFlowCategory(accountCode:string,category:string){
    setSaving(true);setError('');setNotice('')
    try{
      await request('/api/finance/accounts/cash-flow-classification',{
        method:'PATCH',body:JSON.stringify({accountCode,category}),
      })
      setNotice('Cash-flow classification updated. The report has been refreshed.')
      await load()
    }catch(e){setError(e instanceof Error?e.message:'Cash-flow classification could not be updated.')}
    finally{setSaving(false)}
  }

  async function selectCsv(event:ChangeEvent<HTMLInputElement>){
    const input=event.currentTarget
    const file=input.files?.[0]
    setCsvLines([]);setError('');setNotice('')
    if(!file)return
    try{setCsvLines(parseCsv(await file.text()))}
    catch(e){setError(e instanceof Error?e.message:'Could not read this CSV file.')}
    input.value=''
  }

  async function importCsv(event:FormEvent){
    event.preventDefault();if(!selectedAccount||!csvLines.length||saving)return
    setSaving(true);setError('');setNotice('')
    try{
      const result=await request<{result:{imported:number;duplicates:number}}>('/api/finance/reconciliation/import',{method:'POST',body:JSON.stringify({accountCode:selectedAccount,lines:csvLines})})
      setNotice(result.result.imported+' transaction(s) imported; '+result.result.duplicates+' duplicate(s) skipped.')
      setCsvLines([]);await load()
    }catch(e){setError(e instanceof Error?e.message:'Statement import failed.')}
    finally{setSaving(false)}
  }

  async function matchLine(line:BankLine){
    const journalEntryId=matchChoices[line.id]
    if(!journalEntryId||saving)return
    setSaving(true);setError('');setNotice('')
    try{
      await request('/api/finance/reconciliation/statement-lines/'+encodeURIComponent(line.id)+'/match',{method:'PATCH',body:JSON.stringify({journalEntryId})})
      setNotice('Statement transaction reconciled successfully.');await load()
    }catch(e){setError(e instanceof Error?e.message:'Reconciliation failed.')}
    finally{setSaving(false)}
  }

  async function closePeriod(event:FormEvent){
    event.preventDefault();if(!periodReason.trim()||saving)return
    setSaving(true);setError('');setNotice('')
    try{
      await request('/api/finance/period-closes',{method:'POST',body:JSON.stringify({periodKey,reason:periodReason.trim()})})
      setNotice('Accounting period '+periodKey+' closed. New postings and historical classification changes for that period are blocked.')
      setPeriodReason('');await load()
    }catch(e){setError(e instanceof Error?e.message:'Period close failed.')}
    finally{setSaving(false)}
  }

  async function reverseJournal(entryId:string){
    if(!reverseReason.trim()||saving)return
    setSaving(true);setError('');setNotice('')
    try{
      await request('/api/finance/journals/'+encodeURIComponent(entryId)+'/reverse',{method:'POST',body:JSON.stringify({reason:reverseReason.trim()})})
      setNotice('Correcting reversal journal posted. The original entry remains unchanged.')
      setReverseTarget('');setReverseReason('');await load()
    }catch(e){setError(e instanceof Error?e.message:'Journal reversal failed.')}
    finally{setSaving(false)}
  }

  function eligibleJournals(line:BankLine){
    const amountMinor=Math.round(line.amount*100)
    return journals.filter(entry=>!entry.reversedByJournalEntryId&&entry.currency===line.currency&&entry.lines.reduce((sum,item)=>sum+(item.accountCode===line.accountCode?(item.side==='debit'?1:-1)*Math.round(item.amount*100):0),0)===amountMinor)
  }

  return <section className="hq-finance-ledger" aria-label="Finance ledger and bank reconciliation">
    <div className="hq-finance-ledger-heading"><div><span className="eyebrow">GENERAL LEDGER · LIVE POSTED ENTRIES</span><h2>Financial statements</h2><p>Year-to-date posted ledger activity through {today}. Values remain separated by currency.</p></div><button type="button" className="hq-secondary" onClick={()=>{setLoading(true);void load()}} disabled={loading}>Refresh reports</button></div>
    {error&&<div className="hq-module-error" role="alert">{error}</div>}
    {notice&&<div className="hq-finance-notice" role="status">{notice}</div>}
    {loading?<p className="hq-empty">Loading ledger reports…</p>:<>
      <div className="hq-finance-report-grid">
        <article><h3>Trial balance</h3><strong>{trial?.balanced?'Balanced':'Review required'}</strong><small>As of {trial?.asOf}</small>{trial?.totals.map(item=><p key={item.currency}>{item.currency}: Dr {money(item.totalDebit,item.currency)} · Cr {money(item.totalCredit,item.currency)}</p>)}</article>
        <article><h3>Profit & loss · YTD</h3>{profit.length?profit.map(item=><div key={item.currency}><strong>{item.currency}</strong><p>Income {money(item.totalIncome,item.currency)}</p><p>Expenses {money(item.totalExpenses,item.currency)}</p><b>Net profit {money(item.netProfit,item.currency)}</b></div>):<small>No posted income or expense in this period.</small>}</article>
        <article><h3>Cash flow · YTD</h3>{cashFlow.length?cashFlow.map(item=><div key={item.currency}><strong>{item.currency}</strong><p>Operating {money(item.operating,item.currency)}</p><p>Investing {money(item.investing,item.currency)}</p><p>Financing {money(item.financing,item.currency)}</p>{item.unclassified!==0&&<p>Unclassified {money(item.unclassified,item.currency)}</p>}<p>Opening cash {money(item.openingCash,item.currency)}</p><b>Net cash change {money(item.netCashChange,item.currency)}</b><p>Closing cash {money(item.endingCash,item.currency)}</p><small>{item.reconciled?'Cash movement reconciles to ledger balances.':'Cash movement does not reconcile to ledger balances.'}</small>{!item.reconciled&&<small className="hq-finance-warning">Difference {money(item.reconciliationDifference,item.currency)} — investigate before relying on this report.</small>}{!item.classificationComplete&&<small className="hq-finance-warning">Some movements are unclassified. Assign cash-flow categories before final reporting.</small>}</div>):<small>No posted cash movement in this period.</small>}</article>
      </div>
      <details className="hq-finance-accounts"><summary>View account-level trial balance</summary><div className="hq-finance-table-wrap"><table><thead><tr><th>Account</th><th>Type</th><th>Currency</th><th>Debit</th><th>Credit</th></tr></thead><tbody>{trial?.accounts.map(account=><tr key={account.code}><td>{account.code} · {account.name}</td><td>{account.accountType}</td><td>{account.currency}</td><td>{money(account.debit,account.currency)}</td><td>{money(account.credit,account.currency)}</td></tr>)}</tbody></table></div></details>
      {canManage&&<section className="hq-finance-account-create"><div><h3>Multi-currency chart of accounts</h3><p>Create separate ledger accounts for NGN, USD, EUR or another three-letter currency. Reports and balances remain separated by currency; no exchange-rate conversion is implied.</p></div><form onSubmit={createAccount}>
        <label>Account code<input value={newAccount.code} onChange={event=>setNewAccount(current=>({...current,code:event.target.value.toUpperCase()}))} maxLength={40} placeholder="1000-CASH-EUR" required /></label>
        <label>Account name<input value={newAccount.name} onChange={event=>setNewAccount(current=>({...current,name:event.target.value}))} maxLength={120} placeholder="Cash and bank — EUR" required /></label>
        <label>Account type<select value={newAccount.accountType} onChange={event=>setNewAccount(current=>({...current,accountType:event.target.value,isCashAccount:event.target.value==='asset'?current.isCashAccount:false}))}><option value="asset">Asset</option><option value="liability">Liability</option><option value="equity">Equity</option><option value="income">Income</option><option value="expense">Expense</option></select></label>
        <label>Currency code<input value={newAccount.currency} onChange={event=>setNewAccount(current=>({...current,currency:event.target.value.toUpperCase()}))} minLength={3} maxLength={3} pattern="[A-Z]{3}" placeholder="NGN" required /></label>
        <label className="hq-finance-cash-toggle"><input type="checkbox" checked={newAccount.isCashAccount} disabled={newAccount.accountType!=='asset'} onChange={event=>setNewAccount(current=>({...current,isCashAccount:event.target.checked}))}/> Cash / bank account</label>
        {!newAccount.isCashAccount&&<label>Cash-flow category<select value={newAccount.cashFlowCategory} onChange={event=>setNewAccount(current=>({...current,cashFlowCategory:event.target.value}))}><option value="unclassified">Unclassified</option><option value="operating">Operating</option><option value="investing">Investing</option><option value="financing">Financing</option></select></label>}
        <button type="submit" disabled={saving}>{saving?'Creating…':'Create ledger account'}</button>
      </form></section>}
      {canManage&&<section className="hq-finance-period-close"><div><h3>Cash-flow account classification</h3><p>Classify non-cash accounts so cash movements are reported correctly. Changes are blocked when a related accounting period has been closed.</p></div><div className="hq-finance-table-wrap"><table><thead><tr><th>Account</th><th>Currency</th><th>Cash-flow category</th></tr></thead><tbody>{accounts.filter(account=>!account.isCashAccount).map(account=><tr key={account.code}><td>{account.code} · {account.name}</td><td>{account.currency}</td><td><select aria-label={'Cash-flow category for '+account.code} value={account.cashFlowCategory} disabled={saving} onChange={event=>void updateCashFlowCategory(account.code,event.target.value)}><option value="unclassified">Unclassified</option><option value="operating">Operating</option><option value="investing">Investing</option><option value="financing">Financing</option></select></td></tr>)}</tbody></table></div></section>}
      <section className="hq-finance-period-close"><div><h3>Accounting period controls</h3><p>Closed periods cannot receive new postings. Imported bank transactions must be reconciled before closure.</p></div>
        {canManage&&<form onSubmit={closePeriod}><label>Period to close<input type="month" value={periodKey} max={latestClosablePeriod()} onChange={event=>setPeriodKey(event.target.value)} required/></label><label>Close reason<input value={periodReason} onChange={event=>setPeriodReason(event.target.value)} maxLength={1000} placeholder="Confirm review and close rationale" required/></label><button type="submit" disabled={saving||!periodReason.trim()}>Close accounting period</button></form>}
        <div className="hq-finance-period-list">{periodCloses.length?periodCloses.map(period=><article key={period.periodKey}><strong>{period.periodKey}</strong><span>{period.periodStart} to {period.periodEnd}</span><small>{period.closeReason}</small><small>Closed {new Date(period.closedAt).toLocaleString()}</small></article>):<p className="hq-empty">No accounting periods have been closed.</p>}</div>
      </section>
      <details className="hq-finance-accounts"><summary>Posted journal entries ({journals.length})</summary><div className="hq-finance-journal-list">
        {journals.map(entry=><article key={entry.id}><div><strong>#{entry.entryNumber} · {entry.description}</strong><small>{entry.currency} {entry.total.toFixed(2)} · {entry.sourceType||'manual'}</small>
          {entry.reversedByJournalEntryId&&<small>Reversed by journal {entry.reversedByJournalEntryId}</small>}
          {entry.reversalOfJournalEntryId&&<small>Correcting reversal of journal {entry.reversalOfJournalEntryId}</small>}
        </div>
        {canManage&&!entry.reversedByJournalEntryId&&!entry.reversalOfJournalEntryId&&(reverseTarget===entry.id?
          <div className="hq-finance-reverse-form"><input value={reverseReason} onChange={event=>setReverseReason(event.target.value)} maxLength={1000} placeholder="Reason for reversal (required)"/><button type="button" disabled={saving||!reverseReason.trim()} onClick={()=>void reverseJournal(entry.id)}>Post correcting entry</button><button type="button" className="hq-secondary" onClick={()=>{setReverseTarget('');setReverseReason('')}}>Cancel</button></div>:
          <button type="button" className="hq-secondary" onClick={()=>{setReverseTarget(entry.id);setReverseReason('')}}>Reverse entry</button>)}
      </article>)}
      {journals.length===0&&<p className="hq-empty">No posted journal entries yet.</p>}
      </div></details>
      <section className="hq-bank-reconciliation"><div className="hq-finance-ledger-heading"><div><h2>Bank statement reconciliation</h2><p>Import a CSV, then match each transaction to an exact posted cash movement in the ledger.</p></div></div>
        {canManage?<form className="hq-bank-import" onSubmit={importCsv}><label>Cash / bank account<select value={selectedAccount} onChange={e=>setSelectedAccount(e.target.value)} required><option value="">Select account</option>{cashAccounts.map(account=><option key={account.code} value={account.code}>{account.code} · {account.name} ({account.currency})</option>)}</select></label><label>Bank statement CSV<input type="file" accept=".csv,text/csv" onChange={event=>void selectCsv(event)} /></label><small>Required CSV columns: externalReference, transactionDate, amount. Optional: description, currency. Positive amounts are deposits; negative amounts are withdrawals.</small>{csvLines.length>0&&<><p>{csvLines.length} transaction(s) ready to import.</p><button type="submit" disabled={saving}>{saving?'Importing…':'Import statement transactions'}</button></>}</form>:<p className="hq-empty">You have read-only finance access. A finance manager must import and reconcile statements.</p>}
        <div className="hq-bank-lines"><div className="hq-bank-lines-heading"><strong>Imported transactions</strong><span>{lines.filter(line=>line.status==='unmatched').length} unmatched · {lines.filter(line=>line.status==='reconciled').length} reconciled</span></div>
          {lines.length===0?<p className="hq-empty">No bank statement transactions imported yet.</p>:lines.map(line=><article key={line.id}><div><strong>{line.description}</strong><small>{line.accountCode} · {line.transactionDate} · Ref {line.externalReference}</small></div><b>{money(line.amount,line.currency)}</b><span className={'hq-bank-status '+(line.status==='reconciled'?'is-reconciled':'')}>{line.status}</span>
            {line.status==='unmatched'&&canManage&&<div className="hq-bank-match"><select value={matchChoices[line.id]||''} onChange={e=>setMatchChoices(current=>({...current,[line.id]:e.target.value}))}><option value="">Select exact matching journal entry</option>{eligibleJournals(line).map(entry=><option key={entry.id} value={entry.id}>#{entry.entryNumber} · {entry.description} · {money(entry.total,entry.currency)}</option>)}</select><button type="button" disabled={saving||!matchChoices[line.id]} onClick={()=>void matchLine(line)}>Match transaction</button></div>}
            {line.status==='reconciled'&&<small>Matched to journal entry {line.matchedJournalEntryId}</small>}
          </article>)}
        </div>
      </section>
    </>}
  </section>
}
