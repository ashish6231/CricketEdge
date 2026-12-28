import { isDrawOutcomeName } from '../utils/bookiePl.mjs'

export function canViewMarketSignals(role) {
  return role === 'admin' || role === 'superadmin'
}

export function bookmakerPreference(signals) {
  const name = signals?.bookieFavouriteOutcome
  return typeof name === 'string' && name.trim() ? name.trim() : null
}

// Only observation-time values belong here. Provider period fields may arrive later.
export const stages = {
  T1: '60 min before', T2: '30 min before', T3: 'Toss confirmed',
  T4: '5 min before', T5: '1 min before', T6: 'First live sample',
  T7: '1 over', T8: '3 overs',
}
export const tennisStages = {
  T1: stages.T1, T2: stages.T2, T3: '15 min before',
  T4: stages.T4, T5: stages.T5, T6: stages.T6,
}
export const tossMinutes = { T1: 120, T2: 90, T3: 60, T4: 50, T5: 40, T6: 35 }
export const tossStages = Object.fromEntries(Object.entries(tossMinutes).map(([stage, minutes]) =>
  [stage, minutes + ' min before match']))
const num = v => (typeof v === 'number' || typeof v === 'string' && v.trim()) && Number.isFinite(+v) ? +v : null
const ratio = (a,b,scale=1) => a != null && b > 0 ? scale*a/b : null
const diff = (a,b) => a == null || b == null ? null : a-b

export function marketReading(s, at, info = {}, crex = {}) {
  const names = s.teamNames || Object.keys(s.teams || {})
  const runners = Array.isArray(s.runners) ? s.runners : []
  const hasDraw = names.some(isDrawOutcomeName) || Object.keys(s.teams || {}).some(isDrawOutcomeName)
    || runners.some(r => r.status !== 'REMOVED' && isDrawOutcomeName(r.runnerName || r.name))
  const teams = names.map((name,i) => {
    const raw = s.teams?.[name]
    const key = 'team'+(i+1)
    const vol = s.advancedMetrics?.[key] ?? s.advancedMetricsV2?.[key]
    const back = num(vol?.back ?? s.marketAnalysis?.totalVolume?.[key]?.totalBackVol)
    const lay = num(vol?.lay ?? s.marketAnalysis?.totalVolume?.[key]?.totalLayVol)
    const quote = runners.find(r => r.status !== 'REMOVED' && (r.runnerName || r.name) === name)
    const backOdds = num(quote?.back ?? quote?.backPrice ?? quote?.ex?.availableToBack?.[0]?.price)
    const layOdds = num(quote?.lay ?? quote?.layPrice ?? quote?.ex?.availableToLay?.[0]?.price)
    return {
      name, pnl:num(raw?.pnlIfWins ?? s.backersPnl?.find(item=>item.runnerName===name)?.pnl), bets:num(raw?.totalBet ?? s.deepMetrics?.totals?.['totalBetTeam'+(i+1)]),
      back, lay, volume:back != null && lay != null ? back+lay : num(vol?.totalVolume),
      ratio:ratio(back,lay), backOdds:backOdds > 1 ? backOdds : null,
      layOdds:layOdds > 1 ? layOdds : null,
      trades:Array.isArray(raw?.trades) ? raw.trades.map(({price,type,size,updatedAt}) => ({price,type,size,updatedAt})) : null,
    }
  })
  for (const [field,share] of [['bets','load'],['volume','volumeShare']]) {
    const total = teams.every(t => t[field] != null) ? teams.reduce((a,t)=>a+t[field],0) : null
    for (const t of teams) t[share] = ratio(t[field],total,100)
  }
  const card = crex?.scorecard
  const signals = s.marketSignals || {}
  const volumeChecks = teams.map(t => {
    if (t.volume == null || !t.trades?.length) return null
    const sum = t.trades.reduce((total,trade)=>total+(num(trade.size) ?? NaN),0)
    return Math.abs(sum-t.volume)<=0.01
  })
  return {
    at, teams, hasDraw, volumeChecks, league:info.competitionName || s.competitionName, venue:info.crex?.venue || crex?.venue || s.venue,
    toss:crex?.tossText || card?.tossText || info.tossText || s.tossText,
    score:card ? [card.team1,card.team2].map(t => ({name:t?.name,overs:t?.overs,runs:t?.runs,wickets:t?.wickets})) : null,
    preMatchPnl:s.preMatchPnl, inPlayPnl:s.inPlayPnl, preMatchTotalBets:s.preMatchTotalBets, inPlayTotalBets:s.inPlayTotalBets,
    signals, bookmakerExposure:s.bookmakerExposure, syntheticSupport:s.syntheticSupport,
    netSupport:s.netSupport, sentimentScore:s.sentimentScore, trueMarketLoad:s.trueMarketLoad,
  }
}

// The provider's period summaries can be empty before settlement. Keep
// them as reported, separate from the time we actually observed the market.
export function tossReading(snapshot, at, info = {}) {
  const row = marketReading(snapshot, at, info)
  return {
    ...row,
    supportMetrics: snapshot.supportMetrics,
    preMatchVolume: snapshot.preMatchVolume, inPlayVolume: snapshot.inPlayVolume,
    threeMinPnl: snapshot.threeMinPnl, threeMinTotalBets: snapshot.threeMinTotalBets,
    threeMinVolume: snapshot.threeMinVolume,
  }
}

export const factorLabels = {
  favourite:'Bookie favourite outcome', most:'Most betted team', risk:'Risk team', trap:'Market trap',
  confidence:'Support confidence', exposure:'Bookmaker exposure', synthetic:'Synthetic support',
  net:'Net support', sentiment:'Sentiment score', trueLoad:'True market load', trades:'Odds-wise trades', prediction:'Provider prediction',
}

export function factors(r) {
  const m = r.signals || {}
  return {
    favourite:bookmakerPreference(m), most:m.mostBettedTeam || m.moreBettedTeam,
    risk:m.riskTeam, trap:m.trap, confidence:m.supportConfidence,
    exposure:r.bookmakerExposure, synthetic:r.syntheticSupport, net:r.netSupport,
    sentiment:r.sentimentScore, trueLoad:r.trueMarketLoad, trades:r.teams.map(t=>t.trades),
    prediction:m.prediction,
  }
}

// Test the actual measurements, not labels, odds or fallback 50/50 percentages.
export function quality(r) {
  const f = factors(r)
  const pair = (obj,field) => [obj?.teamA?.[field],obj?.teamB?.[field]]
  const checks = {
    exposure:[f.exposure?.team1?.netExposure,f.exposure?.team2?.netExposure],
    synthetic:pair(f.synthetic,'supportProduct'), net:pair(f.net,'netSupportValue'),
    sentiment:pair(f.sentiment,'sentimentScore'), trueLoad:[f.trueLoad?.team1?.totalSupport,f.trueLoad?.team2?.totalSupport],
    confidence:[f.confidence], trades:f.trades.map(rows=>rows?.length ? rows.reduce((n,t)=>n+Math.abs(num(t.size) ?? NaN),0) : null),
  }
  return Object.fromEntries(Object.keys(f).map(k=>{
    if (k==='trades' && r.volumeChecks?.includes(false)) return [k,'mismatch']
    if (checks[k]) {
      const values = checks[k].map(num)
      return [k, values.some(v=>v==null) ? 'missing' : values.some(v=>v!==0) ? 'nonzero' : 'zero']
    }
    const label = k==='prediction' ? f[k]?.prediction ?? f[k] : k==='trap' ? f[k]?.level ?? f[k] : f[k]
    return [k, typeof label!=='string' || !label.trim() ? 'missing' :
      k==='trap' || r.teams.some(t=>t.name===label) ? 'present' : 'unmatched']
  }))
}

export function movements(rows, closing, sport = 'cricket') {
  const sorted = [...rows].sort((a,b)=>a.at-b.at)
  const result = []
  const add = (from,to,label) => {
    if (!from || !to || to.at<=from.at) return
    const minutes=(to.at-from.at)/60000
    const teams=to.teams.map(t=>{
      const prev=from.teams.find(p=>p.name===t.name)
      const volume=diff(t.volume,prev?.volume)
      return {name:t.name, pnl:diff(t.pnl,prev?.pnl), reversal:t.pnl*prev?.pnl<0 ? (t.pnl>0?'− → +':'+ → −') : null,
        volume, perMinute:ratio(volume,minutes), load:diff(t.load,prev?.load), ratio:diff(t.ratio,prev?.ratio)}
    })
    result.push({from:from.stage,to:to.stage,label,minutes,teams})
  }
  const byStage=Object.fromEntries(sorted.map(r=>[r.stage,r]))
  const impact = sport === 'toss' ? {} : sport === 'tennis' ? { T6:'Opening impact' }
    : {T3:'Toss impact',T6:'Opening impact',T7:'First over impact',T8:'Third over impact'}
  const required=sport === 'toss' ? {} : {T6:'T5',T7:'T6',T8:'T7'}
  sorted.forEach((r,i)=>{
    const prev=sorted.slice(0,i).reverse().find(item=>item.at<r.at)
    if (!prev) return
    add(prev,r,(!required[r.stage] || required[r.stage]===prev.stage) ? impact[r.stage] : null)
    if (required[r.stage] && required[r.stage]!==prev.stage) add(byStage[required[r.stage]],r,impact[r.stage])
  })
  if (closing) add(byStage.T4,{...closing,stage:'Close'},'Last 5 min · pre-match')
  for (const row of result) {
    const previous=result.find(p=>p.to===row.from)
    for (const t of row.teams) t.rateChange=diff(t.perMinute,previous?.teams.find(p=>p.name===t.name)?.perMinute)
  }
  return result
}
