import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchExnessDailyPnl, exnessPositions } from '../server/services/trading-reconciliation-service.js'

const connection={provider:'exness',external_account_id:'123456789',credentials_ciphertext:'test'}
const limits={limits:{rest:{methods:[{http_method:'GET',path:'/v1/history/accounts/:account_id/deals',limits:{history_range_days:7,history_age_days:30}}]}}}

test('Exness daily P&L follows every history cursor and separates realized P&L, commissions, fees and swaps',async()=>{
  const calls=[]
  const now=new Date('2026-12-15T14:00:00.000Z')
  const request=async(_connection,method,path)=>{
    calls.push({method,path})
    if(path.endsWith('/limits'))return limits
    if(path.includes('cursor='))return {items:[
      {event_time:'2026-12-15T10:00:00.000Z',deal:{deal_id:'3',type:'swap_fee',profit:{amount:'-1.50',currency:'USD'}}},
      {event_time:'2026-12-15T11:00:00.000Z',deal:{deal_id:'4',type:'admin_fee',profit:{amount:'-1.20',currency:'USD'}}},
      {event_time:'2026-12-15T12:00:00.000Z',deal:{deal_id:'5',type:'balance'}},
    ],has_more:false}
    return {items:[
      {event_time:'2026-12-15T08:00:00.000Z',deal:{deal_id:'1',type:'open',commission:'-2.00'}},
      {event_time:'2026-12-15T09:00:00.000Z',deal:{deal_id:'2',type:'close',profit:{amount:'50.00',currency:'USD'},commission:'-3.00'}},
    ],has_more:true,next_cursor:'opaque-cursor'}
  }
  const result=await fetchExnessDailyPnl(request,connection,now,'USD')
  assert.equal(result.dailyPnlComplete,true)
  assert.equal(result.realisedDayPnl,50)
  assert.equal(result.feesDay,6.2)
  assert.equal(result.swapsDay,1.5)
  assert.equal(result.dealCount,5)
  assert.equal(result.pages,2)
  assert.ok(calls[0].path.endsWith('/limits'))
  assert.match(calls[1].path,/from=2026-12-15T00%3A00%3A00.000Z/)
  assert.equal(calls[2].path,'/v1/history/accounts/123456789/deals?cursor=opaque-cursor&limit=200')
})

test('Exness daily P&L remains incomplete for unclassified, duplicate, out-of-window or missing cursor evidence',async()=>{
  const now=new Date('2026-12-15T14:00:00.000Z')
  const unknown=await fetchExnessDailyPnl(async(_connection,_method,path)=>path.endsWith('/limits')?limits:({items:[
    {event_time:'2026-12-15T12:00:00.000Z',deal:{deal_id:'x',type:'unsupported_provider_event',profit:{amount:'5',currency:'USD'}}}
  ],has_more:false}),connection,now,'USD')
  assert.equal(unknown.dailyPnlComplete,false)
  assert.deepEqual(unknown.unclassifiedDealTypes,['unsupported_provider_event'])
  const exnessDollar=await fetchExnessDailyPnl(async(_connection,_method,path)=>path.endsWith('/limits')?limits:({items:[{event_time:'2026-12-15T12:00:00.000Z',deal:{deal_id:'exd',type:'exness_dollar',profit:{amount:'5',currency:'USD'}}}],has_more:false}),connection,now,'USD')
  assert.equal(exnessDollar.dailyPnlComplete,true)
  const missingCursor=await fetchExnessDailyPnl(async(_connection,_method,path)=>path.endsWith('/limits')?limits:({items:[],has_more:true}),connection,now,'USD')
  assert.equal(missingCursor.dailyPnlComplete,false)
  const duplicate=await fetchExnessDailyPnl(async(_c,_m,path)=>path.endsWith('/limits')?limits:path.includes('cursor=')
    ? {items:[{event_time:'2026-12-15T12:00:00.000Z',deal:{deal_id:'dup',type:'open'}}],has_more:false}
    : {items:[{event_time:'2026-12-15T11:00:00.000Z',deal:{deal_id:'dup',type:'open'}}],has_more:true,next_cursor:'page2'},connection,now,'USD')
  assert.equal(duplicate.dailyPnlComplete,false)
})

test('Exness positions normalize only recognized symbols and validated directional volumes',()=>{
  const positions=exnessPositions([
    {position_id:'2001',direction:'buy',instrument:'EURUSD',volume:'0.10',open_price:'1.08000'},
    {position_id:'2002',direction:'sell',instrument:'XAUUSD',volume:'0.02',open_price:'2650.00',current_price:'2651.00'},
  ],'USD')
  assert.equal(positions[0].market,'forex')
  assert.equal(positions[0].side,'long')
  assert.equal(positions[1].market,'metals')
  assert.equal(positions[1].side,'short')
  assert.equal(positions[1].markPrice,2651)
  assert.throws(()=>exnessPositions([{position_id:'3',direction:'buy',instrument:'US30',volume:'1',open_price:'100'}],'USD'),/category is not verified/)
  assert.throws(()=>exnessPositions([{position_id:'4',direction:'hold',instrument:'EURUSD',volume:'1',open_price:'1'}],'USD'),/valid instrument/)
})


test('Exness daily P&L refuses to certify history outside account-specific API limits',async()=>{
  const now=new Date('2026-12-15T14:00:00.000Z')
  let historyCalled=false
  const result=await fetchExnessDailyPnl(async(_connection,_method,path)=>{
    if(path.endsWith('/limits'))return {limits:{rest:{methods:[{http_method:'GET',path:'/v1/history/accounts/:account_id/deals',limits:{history_range_days:1,history_age_days:0}}]}}}
    historyCalled=true
    return {items:[],has_more:false}
  },connection,now,'USD')
  assert.equal(result.dailyPnlComplete,false)
  assert.equal(result.incompleteReason,'HISTORY_LIMITS_INSUFFICIENT')
  assert.equal(historyCalled,false)
})
