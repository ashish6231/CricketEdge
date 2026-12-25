import { finiteNumber, isDrawOutcomeName, timestamp, tradeSide, tradeTimestamp } from './bookiePl.js'

// These are decision thresholds for the card, not calibrated win probabilities.
export const ODDS_MIN = 52
export const SUPPORT_MIN = 55
export const TRADE_MINUTES = 5

function split(label, values, threshold = Infinity) {
  const [a, b] = values.map(finiteNumber)
  if (a == null || b == null || a < 0 || b < 0 || !(a + b > 0) || !Number.isFinite(a + b)) return null
  const shares = [100 * (a / (a + b)), 100 * (b / (a + b))]
  return { label, shares, side: shares.findIndex(value => value >= threshold) }
}

// Only one support measure can vote. A lay on the other outcome backs this
// side in a two-outcome market. Never use the provider's default 50/50 labels.
function supportFor(row) {
  const [a, b] = row.teams
  const load = [row.trueMarketLoad?.team1, row.trueMarketLoad?.team2]
  if (load.every((t, i) => !t?.name || t.name === row.teams[i].name)) {
    const measured = split('True support', load.map(t => t?.totalSupport), SUPPORT_MIN)
    if (measured) return measured
  }
  const net = split('Net support', [row.netSupport?.teamA?.netSupportValue, row.netSupport?.teamB?.netSupportValue], SUPPORT_MIN)
  if (net) return net
  const stakes = [a.back, a.lay, b.back, b.lay]
  if (row.volumeChecks?.includes(false) || !stakes.every(n => Number.isFinite(n) && n >= 0)) return null
  return split('Back / lay support', [a.back + b.lay, b.back + a.lay], SUPPORT_MIN)
}

function recentBack(team, at) {
  let last = null
  for (const trade of team.trades || []) {
    const time = tradeTimestamp(trade)
    if (time == null || time > at || at - time > TRADE_MINUTES * 60000 || (last && time <= last.time)) continue
    if (tradeSide(trade) === 'back' && finiteNumber(trade.size) > 0 && finiteNumber(trade.price) > 1) {
      last = { time, price: Number(trade.price) }
    }
  }
  return last?.price
}

function oddsFor(row) {
  const at = timestamp(row.at)
  const quoted = row.teams.every(t => t.backOdds > 1)
  if (!quoted && (!at || row.volumeChecks?.includes(false))) return null
  const prices = row.teams.map(t => quoted ? t.backOdds : recentBack(t, at))
  if (!prices.every(p => p > 1 && Number.isFinite(p))) return null
  const implied = prices.map(p => 1 / p)
  // Reject inconsistent pairs instead of normalising unrelated market prices.
  const total = implied[0] + implied[1]
  if (total < 0.9 || total > 1.1) return null
  return split(quoted ? 'Implied by odds' : 'Matched odds', implied, ODDS_MIN)
}

function supportChange(row, history, support) {
  const at = timestamp(row.at)
  if (!support || !at) return null
  const previous = history.filter(r => {
    const time = timestamp(r.at)
    return time && time < at && !r.hasDraw && r.teams.length === 2 &&
      row.teams.every(t => r.teams.some(p => p.name === t.name))
  }).sort((a, b) => timestamp(b.at) - timestamp(a.at))[0]
  if (!previous) return null
  const before = supportFor(previous)
  if (before?.label !== support.label) return null
  const index = previous.teams.findIndex(t => t.name === row.teams[0].name)
  const delta = support.shares[0] - before.shares[index]
  if (Math.abs(delta) < 0.1) return null
  return { stage: previous.stage, team: row.teams[delta > 0 ? 0 : 1].name, points: Math.abs(delta) }
}

// If exactly two inputs agree, losing either one removes the majority.
// Show the nearest percentage threshold while holding the other inputs fixed.
export function pickThreshold({ pick, agree, side, support, odds }) {
  if (!pick || agree !== 2) return null
  const candidates = [
    { metric: support, label: 'support', minimum: SUPPORT_MIN },
    { metric: odds, label: 'implied probability', minimum: ODDS_MIN },
  ]
  return candidates.filter(item => item.metric?.side === side)
    .map(({ metric, label, minimum }) => ({ label, minimum, margin: metric.shares[side] - minimum }))
    .sort((a, b) => a.margin - b.margin)[0] ?? null
}

// Score only the selected observation. History is context, never a vote.
// In particular, neither a later match result nor the league pick is an input.
export function marketForecast(row, history = []) {
  const names = row.teams.map(t => t.name)
  if (row.hasDraw || names.length !== 2 || !names.every(Boolean) || names[0] === names[1] || names.some(isDrawOutcomeName)) {
    return { unsupported: true, pick: null }
  }
  const odds = oddsFor(row)
  const support = supportFor(row)
  const provider = row.signals?.prediction
  const providerSide = names.indexOf(provider?.prediction ?? provider)
  const signals = [
    { label: 'Odds', side: odds?.side },
    { label: 'Support', side: support?.side },
    { label: 'Provider', side: providerSide },
  ].filter(s => s.side >= 0)
  const side = [0, 1].find(i => signals.filter(s => s.side === i).length >= 2)
  const pick = names[side] ?? null
  const agree = signals.filter(s => s.side === side).length
  const trap = String(row.signals?.trap?.level ?? row.signals?.trap ?? '').toLowerCase()
  return {
    names, pick, side, signals, agree, odds, support, provider: names[providerSide] ?? null,
    load: split('Bet share', row.teams.map(t => t.bets)),
    change: supportChange(row, history, support),
    trap: ['high', 'medium'].includes(trap) ? trap : null,
    mismatch: row.volumeChecks?.includes(false) ?? false,
  }
}
