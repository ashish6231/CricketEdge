import { factors } from '../../../server/shared/cricketResearch.mjs'
import { finiteNumber, getTradeStats, isDrawOutcomeName, timestamp, tradeSide, tradeTimestamp } from './bookiePl.js'

const features = [
  ['trueLoad', 'True market load', 'totalSupport', 'true market load'],
  ['synthetic', 'Synthetic support', 'supportProduct', 'synthetic support'],
  ['net', 'Net support', 'netSupportValue', 'net support'],
  ['sentiment', 'Sentiment', 'sentimentScore', 'sentiment'],
  ['exposure', 'Net exposure', 'netExposure'],
]

function comparison([key, label, field, term], value, teams) {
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
  const leader = term && complete && a !== b ? (a > b ? 0 : 1) : null
  const reported = value?.strongerTeam ?? value?.heavierSide
  const conflict = leader != null && reported && reported !== teams[leader]?.name
  return {
    key, label, term, values, value, leader: conflict ? null : leader,
    warning: mismatch ? 'Team names do not match this market.'
      : conflict ? 'The provider label disagrees with the measured values.' : null,
  }
}

const list = new Intl.ListFormat('en', { type: 'conjunction', style: 'long' })

// Describe disagreements without treating related support measures as extra votes.
function insight(teams, metrics, fields, tennis) {
  const byTeam = teams.map((_, i) => metrics.filter(m => m.leader === i).map(m => m.term))
  const known = name => name && teams.some(team => team.name === name)
  if (byTeam.length === 2 && byTeam.every(group => group.length)) {
    const text = byTeam.map((group, i) => {
      const subject = list.format(group)
      return subject[0].toUpperCase() + subject.slice(1) + (group.length === 1 ? ' favours ' : ' favour ') + teams[i].name + '.'
    })
    return { title: 'Support is split', text: text.join(' '), split: true }
  }
  if (known(fields.most) && known(fields.favourite) && fields.most !== fields.favourite) {
    return {
      title: 'Crowd and bookmaker disagree', split: true,
      text: `Most bets are on ${fields.most}. The bookmaker prefers a win for ${fields.favourite}.`,
    }
  }
  const i = byTeam.findIndex(group => group.length >= 2)
  if (i !== -1) {
    return { title: 'Support is aligned', text: `${teams[i].name} ${tennis ? 'leads' : 'lead'} on ${list.format(byTeam[i])}.` }
  }
  return null
}

export function marketEvidence(row, tennis = false) {
  const fields = factors(row)
  const teams = row.teams.filter(team => !isDrawOutcomeName(team.name)).slice(0, 2)
  const metrics = features.map(feature => comparison(feature, fields[feature[0]], teams))
  const summary = row.hasDraw || row.teams.length !== 2 || row.teams[0].name === row.teams[1].name
    ? null : insight(row.teams, metrics, fields, tennis)
  return { fields, metrics, summary, teams }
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
