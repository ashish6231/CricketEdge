import {timestamp,tradeTimestamp} from './bookiePl.js'

const key=value=>String(value||'').toLowerCase().replace(/\bwomen\b/g,'w').replace(/[^a-z0-9]/g,'')
const terminal=status=>/^(closed|settled|ended|completed|verified)$/i.test(String(status||''))

export function parseTossWinnerFromText(text) {
  if (typeof text !== 'string') return null
  const candidate = text.match(/toss\s+winner\s*[:-]\s*(.+?)(?:\s*\(|\s+(?:opt|chose|elected|and)\b|$)/i)?.[1]
    ?? text.match(/^(.+?)\s+(?:(?:have|has)\s+)?won\s+(?:the\s+)?toss\b/i)?.[1]
    ?? text.match(/^(.+?)\s+(?:opt(?:ed)?|chose|elected)\b/i)?.[1]
  return candidate ? candidate.trim() : null
}

function resolveTossResult(snapshot, tossInfo, names) {
  const aliases = names.map(name => new Set([key(name)]))
  for (const card of [snapshot?.crex?.scorecard, tossInfo?.crex?.scorecard]) {
    for (const team of [card?.team1, card?.team2]) {
      const index = names.findIndex(name => key(name) === key(team?.name))
      if (index >= 0 && team?.shortName) aliases[index].add(key(team.shortName))
    }
  }
  const resolve = value => {
    const matches = names.filter((_, i) => aliases[i].has(key(value)))
    return matches.length === 1 ? matches[0] : null
  }
  for (const source of [snapshot, tossInfo]) {
    if (!source) continue
    if (/^no\s*result$/i.test(String(source.actualWinner || '').trim())) return { winner: null, resultText: null }
    const reported = resolve(source.actualWinner)
    if (reported) return { winner: reported, resultText: null }
    for (const text of [source.tossText, source.crex?.scorecard?.tossText, source.crex?.tossText]) {
      const winner = resolve(parseTossWinnerFromText(text))
      if (winner) return { winner, resultText: text }
    }
  }
  const settled = (Array.isArray(snapshot?.runners) ? snapshot.runners : []).filter(runner => runner?.status === 'WINNER')
  const winner = settled.length === 1 ? resolve(settled[0].runnerName || settled[0].name || settled[0].team) : null
  return { winner, resultText: null }
}

export function getRealTossWinner(match = {}, teamNames = []) {
  return resolveTossResult(match, null, teamNames.length ? teamNames : match.teamNames || []).winner
}

/** Both actualWinner fields must come from toss-market records. */
export function getTossMarketStatus(snapshot,matchInfo={},now=Date.now()) {
  const names=Array.isArray(snapshot?.teamNames)?snapshot.teamNames:[]
  const {winner,resultText} = resolveTossResult(snapshot, matchInfo, names)
  const sourceTime=timestamp(snapshot?.serverTime ?? snapshot?.observedAt ?? snapshot?.updatedAt)
  const tradeTimes=names.flatMap(name=>{
    const rows=snapshot?.teams?.[name]?.trades
    return (Array.isArray(rows)?rows:[]).map(tradeTimestamp).filter(time=>time!=null && time<=now)
  })
  return {winner,resultText,resultReported:!!winner,
    closed:!!winner || terminal(snapshot?.marketStatus) || terminal(snapshot?.status) || terminal(matchInfo?.status),
    sourceTime,lastTradeTime:tradeTimes.length?Math.max(...tradeTimes):null,
    stale:sourceTime==null || now-sourceTime>120000}
}

export const formatTossTime=value=>value==null?'Unavailable':new Date(value).toLocaleString('en-IN',{
  timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short',
})+' IST'
