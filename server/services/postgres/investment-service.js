import { randomUUID } from 'node:crypto'
import { getPostgresDatabase } from '../../database/postgres-connection.js'

const ASSET_CLASSES=new Set(['equity','forex','metal','crypto','fixed_income','fund','commodity','other'])
const DECISION_ACTIONS=new Set(['buy','sell','hold','avoid','monitor'])
const RISK_LEVELS=new Set(['low','moderate','high','critical'])
function actorId(identity){if(!identity?.user?.id)throw new TypeError('Authenticated user identity is required.');return identity.user.id}
function requirePermission(identity,permission){const id=actorId(identity);if(!identity.user.permissions?.includes(permission))throw Object.assign(new Error('Permission denied.'),{status:403});return id}
function text(value,label,max=180){if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw new TypeError(label+' is required and must not exceed '+max+' characters.');return value.trim()}
function object(value,label){if(value===undefined||value===null)return {};if(typeof value!=='object'||Array.isArray(value))throw new TypeError(label+' must be a JSON object.');return value}
function array(value,label){if(value===undefined||value===null)return [];if(!Array.isArray(value)||value.length>100)throw new TypeError(label+' must be an array of at most 100 items.');return value}
function currency(value,label='Currency'){const result=text(value,label,3).toUpperCase();if(!/^[A-Z]{3}$/.test(result))throw new TypeError(label+' must be a three-letter currency code.');return result}
async function ensureAsset(db,id){const asset=await db.one('SELECT id,symbol,display_name FROM investment_assets WHERE id=$1',[id]);if(!asset)throw new TypeError('Investment asset not found.');return asset}

export async function getInvestmentOverview(identity){
  requirePermission(identity,'investment.intelligence.read')
  const db=getPostgresDatabase()
  const [assets,watchlists,researchNotes,decisions,valuations,positions]=await Promise.all([
    db.many(`SELECT a.id,a.symbol,a.display_name AS "displayName",a.asset_class AS "assetClass",a.exchange_code AS "exchangeCode",
      a.market_region AS "marketRegion",a.quote_currency AS "quoteCurrency",a.status,a.created_at AS "createdAt",
      latest.price AS "latestPrice",latest.quote_currency AS "latestQuoteCurrency",latest.observed_at AS "latestObservedAt",
      latest.stale_after AS "staleAfter"
      FROM investment_assets a LEFT JOIN LATERAL (
        SELECT price,quote_currency,observed_at,stale_after FROM investment_market_observations
        WHERE asset_id=a.id ORDER BY observed_at DESC LIMIT 1
      ) latest ON TRUE ORDER BY a.symbol,a.exchange_code`),
    db.many(`SELECT w.id,w.name,w.description,w.visibility,w.status,w.created_at AS "createdAt",
      count(i.asset_id)::int AS "assetCount" FROM investment_watchlists w
      LEFT JOIN investment_watchlist_items i ON i.watchlist_id=w.id
      WHERE w.status='active' AND (w.owner_id=$1 OR $2::boolean) GROUP BY w.id ORDER BY w.updated_at DESC LIMIT 100`,[identity.user.id,identity.user.permissions.includes('investment.intelligence.manage')]),
    db.many(`SELECT r.id,r.asset_id AS "assetId",a.symbol,a.display_name AS "assetName",r.author_id AS "authorId",
      u.display_name AS "authorName",r.title,r.thesis,r.fundamental_analysis_json AS "fundamentalAnalysis",
      r.technical_analysis_json AS "technicalAnalysis",r.risk_analysis_json AS "riskAnalysis",
      r.source_evidence_json AS "sourceEvidence",r.data_as_of AS "dataAsOf",r.confidence,r.status,
      r.reviewed_by AS "reviewedBy",r.reviewed_at AS "reviewedAt",r.review_reason AS "reviewReason",
      r.created_at AS "createdAt",r.updated_at AS "updatedAt"
      FROM investment_research_notes r JOIN investment_assets a ON a.id=r.asset_id
      JOIN users u ON u.id=r.author_id ORDER BY r.updated_at DESC LIMIT 100`),
    db.many(`SELECT d.id,d.asset_id AS "assetId",a.symbol,d.research_note_id AS "researchNoteId",
      d.requested_by AS "requestedBy",u.display_name AS "requestedByName",d.action,d.risk_level AS "riskLevel",
      d.proposed_amount AS "proposedAmount",d.currency,d.rationale,d.status,d.reviewed_by AS "reviewedBy",
      d.reviewed_at AS "reviewedAt",d.decision_reason AS "decisionReason",d.execution_reference AS "executionReference",
      d.created_at AS "createdAt",d.updated_at AS "updatedAt"
      FROM investment_decisions d JOIN investment_assets a ON a.id=d.asset_id
      JOIN users u ON u.id=d.requested_by ORDER BY d.created_at DESC LIMIT 100`),
    db.many(`SELECT v.id,v.asset_id AS "assetId",a.symbol,v.research_note_id AS "researchNoteId",
      v.methodology,v.fair_value AS "fairValue",v.valuation_currency AS "valuationCurrency",
      v.assumptions_json AS assumptions,v.source_evidence_json AS "sourceEvidence",v.data_as_of AS "dataAsOf",
      v.created_by AS "createdBy",u.display_name AS "createdByName",v.reviewed_by AS "reviewedBy",
      v.reviewed_at AS "reviewedAt",v.created_at AS "createdAt"
      FROM investment_valuations v JOIN investment_assets a ON a.id=v.asset_id
      JOIN users u ON u.id=v.created_by ORDER BY v.data_as_of DESC LIMIT 100`),
    db.many(`SELECT p.id,p.asset_id AS "assetId",a.symbol,p.broker_connection_id AS "brokerConnectionId",
      p.external_account_reference AS "externalAccountReference",p.external_position_reference AS "externalPositionReference",
      p.quantity,p.average_cost AS "averageCost",p.market_value AS "marketValue",p.currency,
      p.reconciliation_status AS "reconciliationStatus",p.as_of AS "asOf"
      FROM investment_portfolio_positions p JOIN investment_assets a ON a.id=p.asset_id
      ORDER BY p.as_of DESC LIMIT 200`),
  ])
  return {assets,watchlists,researchNotes,decisions,valuations,positions}
}

export async function createInvestmentAsset(input,identity){
  const actor=requirePermission(identity,'investment.intelligence.manage')
  const symbol=text(input?.symbol,'Asset symbol',24).toUpperCase()
  if(!/^[A-Z0-9._-]+$/.test(symbol))throw new TypeError('Asset symbol contains unsupported characters.')
  const displayName=text(input?.displayName,'Asset name')
  const assetClass=String(input?.assetClass||'')
  if(!ASSET_CLASSES.has(assetClass))throw new TypeError('Unsupported asset class.')
  const exchangeCode=typeof input?.exchangeCode==='string'?input.exchangeCode.trim().slice(0,24).toUpperCase():''
  const marketRegion=typeof input?.marketRegion==='string'?input.marketRegion.trim().slice(0,32).toUpperCase():''
  const quoteCurrency=currency(input?.quoteCurrency,'Quote currency')
  const id=randomUUID(),now=new Date().toISOString(),db=getPostgresDatabase()
  await db.execute(
    `INSERT INTO investment_assets(id,symbol,display_name,asset_class,exchange_code,market_region,quote_currency,status,created_by,created_at,updated_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,'active',$8,$9,$9)`,
    [id,symbol,displayName,assetClass,exchangeCode,marketRegion,quoteCurrency,actor,now],
  )
  return {id,symbol,displayName,assetClass,exchangeCode,marketRegion,quoteCurrency,status:'active',createdAt:now}
}

export async function createInvestmentResearchNote(input,identity){
  const author=requirePermission(identity,'investment.intelligence.manage')
  const assetId=text(input?.assetId,'Asset ID',120),title=text(input?.title,'Research title')
  const thesis=text(input?.thesis,'Investment thesis',20000)
  const fundamental=object(input?.fundamentalAnalysis,'Fundamental analysis')
  const technical=object(input?.technicalAnalysis,'Technical analysis')
  const risk=object(input?.riskAnalysis,'Risk analysis')
  const evidence=array(input?.sourceEvidence,'Source evidence')
  const dataAsOf=input?.dataAsOf?new Date(input.dataAsOf):null
  if(dataAsOf&&!Number.isFinite(dataAsOf.getTime()))throw new TypeError('Research data timestamp is invalid.')
  const confidence=input?.confidence===undefined||input?.confidence===null?null:Number(input.confidence)
  if(confidence!==null&&(!Number.isFinite(confidence)||confidence<0||confidence>100))throw new TypeError('Confidence must be between 0 and 100.')
  const db=getPostgresDatabase(),id=randomUUID(),now=new Date().toISOString()
  await ensureAsset(db,assetId)
  await db.execute(
    `INSERT INTO investment_research_notes(id,asset_id,author_id,title,thesis,fundamental_analysis_json,technical_analysis_json,
     risk_analysis_json,source_evidence_json,data_as_of,confidence,status,created_at,updated_at)
     VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11,'draft',$12,$12)`,
    [id,assetId,author,title,thesis,db.json(fundamental),db.json(technical),db.json(risk),db.json(evidence),dataAsOf?.toISOString()||null,confidence,now],
  )
  return {id,assetId,authorId:author,title,thesis,status:'draft',confidence,dataAsOf:dataAsOf?.toISOString()||null,createdAt:now}
}

export async function createInvestmentDecision(input,identity){
  const actor=requirePermission(identity,'investment.intelligence.manage')
  const assetId=text(input?.assetId,'Asset ID',120),action=String(input?.action||''),riskLevel=String(input?.riskLevel||'')
  if(!DECISION_ACTIONS.has(action))throw new TypeError('Unsupported investment decision action.')
  if(!RISK_LEVELS.has(riskLevel))throw new TypeError('Unsupported risk level.')
  const rationale=text(input?.rationale,'Decision rationale',10000)
  const amount=input?.proposedAmount===undefined||input?.proposedAmount===null||input?.proposedAmount===''?null:Number(input.proposedAmount)
  if(amount!==null&&(!Number.isFinite(amount)||amount<=0))throw new TypeError('Proposed amount must be a positive number.')
  const quoteCurrency=amount===null?null:currency(input?.currency)
  const researchNoteId=input?.researchNoteId?text(input.researchNoteId,'Research note ID',120):null
  const db=getPostgresDatabase(),id=randomUUID(),now=new Date().toISOString()
  await ensureAsset(db,assetId)
  if(researchNoteId&&!await db.one('SELECT id FROM investment_research_notes WHERE id=$1 AND asset_id=$2',[researchNoteId,assetId]))throw new TypeError('Research note does not belong to the selected asset.')
  await db.execute(
    `INSERT INTO investment_decisions(id,asset_id,research_note_id,requested_by,action,risk_level,proposed_amount,currency,rationale,status,created_at,updated_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending_approval',$10,$10)`,
    [id,assetId,researchNoteId,actor,action,riskLevel,amount,quoteCurrency,rationale,now],
  )
  return {id,assetId,action,riskLevel,proposedAmount:amount,currency:quoteCurrency,status:'pending_approval',executionReference:null,createdAt:now}
}

export async function reviewInvestmentDecision(input,identity){
  const reviewer=requirePermission(identity,'investment.intelligence.approve')
  const id=text(input?.decisionId,'Decision ID',120),decision=String(input?.decision||'')
  if(!['approve','reject'].includes(decision))throw new TypeError('Decision review must be approve or reject.')
  const reason=text(input?.reason,'Review reason',2000)
  const db=getPostgresDatabase(),now=new Date().toISOString()
  return db.transaction(async tx=>{
    const row=await tx.one('SELECT id,status,action,requested_by FROM investment_decisions WHERE id=$1 FOR UPDATE',[id])
    if(!row)throw new TypeError('Investment decision not found.')
    if(row.status!=='pending_approval')throw new TypeError('Only pending investment decisions can be reviewed.')
    if(row.requested_by===reviewer)throw Object.assign(new Error('The decision requester cannot approve or reject their own investment decision.'),{status:403})
    const status=decision==='approve'?'approved':'rejected'
    await tx.execute('UPDATE investment_decisions SET status=$1,reviewed_by=$2,reviewed_at=$3,decision_reason=$4,updated_at=$3 WHERE id=$5',[status,reviewer,now,reason,id])
    return {id,status,reviewedBy:reviewer,reviewedAt:now,decisionReason:reason,executionReference:null}
  })
}

export async function createInvestmentValuation(input,identity){
  const actor=requirePermission(identity,'investment.intelligence.manage')
  const assetId=text(input?.assetId,'Asset ID',120),methodology=text(input?.methodology,'Valuation methodology',120)
  const fairValue=Number(input?.fairValue)
  if(!Number.isFinite(fairValue)||fairValue<0)throw new TypeError('Fair value must be a non-negative number.')
  const valuationCurrency=currency(input?.valuationCurrency,'Valuation currency')
  const dataAsOf=new Date(input?.dataAsOf)
  if(!Number.isFinite(dataAsOf.getTime()))throw new TypeError('Valuation data timestamp is invalid.')
  const assumptions=object(input?.assumptions,'Valuation assumptions'),evidence=array(input?.sourceEvidence,'Valuation evidence')
  const researchNoteId=input?.researchNoteId?text(input.researchNoteId,'Research note ID',120):null
  const db=getPostgresDatabase(),id=randomUUID(),now=new Date().toISOString()
  await ensureAsset(db,assetId)
  if(researchNoteId&&!await db.one('SELECT id FROM investment_research_notes WHERE id=$1 AND asset_id=$2',[researchNoteId,assetId]))throw new TypeError('Research note does not belong to the selected asset.')
  await db.execute(
    `INSERT INTO investment_valuations(id,asset_id,research_note_id,methodology,fair_value,valuation_currency,assumptions_json,
     source_evidence_json,data_as_of,created_by,created_at)
     VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11)`,
    [id,assetId,researchNoteId,methodology,fairValue,valuationCurrency,db.json(assumptions),db.json(evidence),dataAsOf.toISOString(),actor,now],
  )
  return {id,assetId,researchNoteId,methodology,fairValue,valuationCurrency,dataAsOf:dataAsOf.toISOString(),createdBy:actor,createdAt:now}
}

export async function createInvestmentObservation(input,identity){
  const actor=requirePermission(identity,'investment.intelligence.manage')
  const assetId=text(input?.assetId,'Asset ID',120),sourceCode=text(input?.sourceCode,'Market data source',80)
  const price=Number(input?.price)
  if(!Number.isFinite(price)||price<0)throw new TypeError('Observed price must be non-negative.')
  const quoteCurrency=currency(input?.quoteCurrency)
  const observedAt=new Date(input?.observedAt),staleAfter=new Date(input?.staleAfter)
  if(!Number.isFinite(observedAt.getTime())||!Number.isFinite(staleAfter.getTime())||staleAfter<observedAt)throw new TypeError('Observation and expiry timestamps are invalid.')
  const rawEvidence=object(input?.rawEvidence,'Raw evidence')
  const sourceReference=typeof input?.sourceReference==='string'?input.sourceReference.trim().slice(0,500):null
  const db=getPostgresDatabase(),id=randomUUID(),recordedAt=new Date().toISOString()
  await ensureAsset(db,assetId)
  await db.execute(
    `INSERT INTO investment_market_observations(id,asset_id,source_code,source_reference,price,quote_currency,observed_at,stale_after,raw_evidence_json,recorded_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,
    [id,assetId,sourceCode,sourceReference,price,quoteCurrency,observedAt.toISOString(),staleAfter.toISOString(),db.json(rawEvidence),recordedAt],
  )
  return {id,assetId,sourceCode,sourceReference,price,quoteCurrency,observedAt:observedAt.toISOString(),staleAfter:staleAfter.toISOString(),recordedAt,recordedBy:actor}
}


export async function createInvestmentWatchlist(input,identity){
  const owner=requirePermission(identity,'investment.intelligence.manage')
  const name=text(input?.name,'Watchlist name',120)
  const description=typeof input?.description==='string'?input.description.trim().slice(0,2000):''
  const visibility=String(input?.visibility||'private')
  if(visibility!=='private')throw new TypeError('Only private watchlists are enabled until department/group membership scopes are certified.')
  const db=getPostgresDatabase(),id=randomUUID(),now=new Date().toISOString()
  await db.execute(
    `INSERT INTO investment_watchlists(id,name,description,owner_id,visibility,status,created_at,updated_at)
     VALUES($1,$2,$3,$4,'private','active',$5,$5)`,
    [id,name,description,owner,now],
  )
  return {id,name,description,ownerId:owner,visibility:'private',status:'active',createdAt:now}
}

export async function addInvestmentWatchlistItem(input,identity){
  const userId=requirePermission(identity,'investment.intelligence.manage')
  const watchlistId=text(input?.watchlistId,'Watchlist ID',120),assetId=text(input?.assetId,'Asset ID',120)
  const notes=typeof input?.notes==='string'?input.notes.trim().slice(0,2000):''
  const db=getPostgresDatabase(),now=new Date().toISOString()
  const watchlist=await db.one('SELECT id,owner_id FROM investment_watchlists WHERE id=$1 AND status=\'active\'',[watchlistId])
  if(!watchlist)throw new TypeError('Active investment watchlist not found.')
  if(watchlist.owner_id!==userId)throw Object.assign(new Error('Only the watchlist owner may add assets.'),{status:403})
  await ensureAsset(db,assetId)
  await db.execute(
    `INSERT INTO investment_watchlist_items(watchlist_id,asset_id,added_by,added_at,notes)
     VALUES($1,$2,$3,$4,$5) ON CONFLICT(watchlist_id,asset_id) DO UPDATE SET notes=EXCLUDED.notes`,
    [watchlistId,assetId,userId,now,notes],
  )
  return {watchlistId,assetId,addedBy:userId,addedAt:now,notes}
}
