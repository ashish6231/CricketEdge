import { factors } from '../../../server/shared/cricketResearch.mjs'
import { finiteNumber, getTradeStats, isDrawOutcomeName, timestamp, tradeSide, tradeTimestamp } from './bookiePl.js'

const features = [
  ['trueLoad', 'True market load', 'totalSupport'],
  ['synthetic', 'Synthetic support', 'supportProduct'],
  ['net', 'Net support', 'netSupportValue'],
  ['sentiment', 'Sentiment', 'sentimentScore'],
  ['exposure', 'Net exposure', 'netExposure'],
]

function comparison([key, label, field], value, teams) {
  const pair = key === 'trueLoad' || key === 'exposure'
    ? [value?.team1, value?.team2] : [value?.teamA, value?.teamB]
  const mismatch = pair.some((part, i) => {
    const name = part?.teamName || part?.name
    return name && name !== teams[i]?.name
  })
  const values = pair.map(part => mismatch ? null : finiteNumber(part?.[field]))
  const [a, b] = values
  const complete = a != null && b != null && (key !== 'trueLoad' || (a >= 0 && b >= 0))
  // Signed balances and price counts are context. Neither identifies a favourite.
  const leader = key !== 'exposure' && complete && a !== b ? (a > b ? 0 : 1) : null
  const reported = value?.strongerTeam ?? value?.heavierSide
  const conflict = leader != null && reported && reported !== teams[leader]?.name
  return {
    key, label, values, value, leader: conflict ? null : leader,
    warning: mismatch ? 'Team names do not match this market.'
      : conflict ? 'The provider label disagrees with the measured values.' : null,
  }
}

export function marketEvidence(row) {
  const fields = factors(row)
  const teams = row.teams.filter(team => !isDrawOutcomeName(team.name)).slice(0, 2)
  const metrics = features.map(feature => comparison(feature, fields[feature[0]], teams))
  return { metrics, teams }
}

// Use the same saved T6 reading as the Match start tab, regardless of the selected tab.
export function matchStartWinner(history, teamNames, startTime) {
  const row = history?.rows?.find(r => r.stage === 'T6')
  const start = timestamp(startTime)
  if (!row?.teams || (start != null && timestamp(row.start) !== start)) return null
  const { teams, metrics } = marketEvidence(row)
  if (teams.length !== 2 || teams[0].name === teams[1].name ||
      !teams.every(t => t.name && teamNames?.includes(t.name))) return null
  const [a, b] = metrics.find(m => m.key === 'net').values
  if (a == null || b == null || a === b) return null
  return teams[a > b ? 0 : 1].name
}

// A checkpoint is one coherent provider reading. Never fill gaps in it with
// later trades, another fixture's values or the post-start provider summary.
export function preMatchReadings(row, history, startTime) {
  const start = timestamp(startTime ?? row.start)
  if (!start) return []
  const names = row.teams.map(team => team.name)
  const asOf = timestamp(row.at) ?? Infinity
  const byTime = new Map()
  for (const item of [...(history?.rows || []), history?.preMatch]) {
    if (!item || !/^(T[1-5]|P0)$/.test(item.stage) || timestamp(item.start) !== start) continue
    const at = timestamp(item.at)
    if (!at || at >= start || at > asOf || item.teams?.length !== names.length
      || !names.every(name => item.teams.some(t => t.name === name))) continue
    if (item.teams.some(t => t.trades?.some(trade => tradeTimestamp(trade) >= start))) continue
    if (!item.trueMarketLoad && !item.syntheticSupport && !item.netSupport && !item.sentimentScore
      && !item.bookmakerExposure && !item.teams.some(t => t.trades?.length)) continue
    byTime.set(at, item)
  }
  return [...byTime.values()].sort((a, b) => timestamp(b.at) - timestamp(a.at))
}

// Older fixtures may have no recorded checkpoints. The surviving price
// levels provide an estimate only. True market load uses a separate feed.
export function recordedPreMatch(row, startTime) {
  const start = timestamp(startTime ?? row.start)
  const asOf = timestamp(row.at) ?? Infinity
  if (!start || row.hasDraw || row.teams.length !== 2 || row.teams[0].name === row.teams[1].name) return null
  const teams = []
  for (const team of row.teams) {
    if (!Array.isArray(team.trades) || team.trades.some(t => !(tradeTimestamp(t) > 0))) return null
    const trades = team.trades.filter(t => tradeTimestamp(t) < start && tradeTimestamp(t) <= asOf)
    if (!trades.length) return null
    teams.push({ name: team.name, trades })
  }
  const stats = teams.map(team => getTradeStats(team.trades))
  if (stats.some(s => s.invalid)) return null
  const syntheticSupport = {}, netSupport = {}, sentimentScore = {}, bookmakerExposure = {}
  for (const [i, own] of stats.entries()) {
    const other = stats[1 - i]
    const side = i ? 'teamB' : 'teamA'
    const legs = [...teams[i].trades.filter(t => tradeSide(t) === 'back'),
      ...teams[1 - i].trades.filter(t => tradeSide(t) === 'lay')]
    const tradeCount = legs.length
    const averageOdds = tradeCount ? legs.reduce((sum, t) => sum + Number(t.price), 0) / tradeCount : 0
    const averageSize = tradeCount ? (own.tBack + other.tLay) / tradeCount : 0
    syntheticSupport[side] = { tradeCount, averageOdds, averageSize, supportProduct: averageOdds * averageSize }
    netSupport[side] = { netSupportValue: own.tBack + other.tLay - own.tLayLiab }
    sentimentScore[side] = { sentimentScore: own.tBack - own.tLay + other.tLay - other.tLayLiab }
    bookmakerExposure['team' + (i + 1)] = { teamName: teams[i].name, backExposure: own.tBackLiab,
      layExposure: own.tLayLiab, netExposure: own.tBackLiab - own.tLayLiab }
  }
  return { teams, syntheticSupport, netSupport, sentimentScore, bookmakerExposure }
}
