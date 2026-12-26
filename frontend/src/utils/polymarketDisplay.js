const numbers = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
export const signalLabels = { strong: 'Strong', moderate: 'Moderate', close: 'Close call', threeWay: 'Three-way' }
export const skipLabels = { empty: 'No trades', thin: 'Too few trades', stale: 'Stale price', gap: 'Too close', other: 'Missing data' }
const odds = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 3 })
const time = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })
const dateTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export const stamp = (value, short = false) => value && Number.isFinite(+new Date(value))
  ? (short ? time : dateTime).format(new Date(value)) + ' IST' : '—'
export const amount = value => value == null ? '—' : numbers.format(value)
export const price = value => value == null ? '—' : odds.format(value)
export const percent = value => value == null ? '—' : value.toFixed(1) + '%'
export const title = s => ['nba', 'mlb', 'nhl', 'nfl', 'ufc'].includes(s)
  ? s.toUpperCase() : s.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase())

export function coversView(match, view) {
  if (view === 'toss') return Boolean(match.toss)
  if (view === 'session') return Boolean(match.sessions?.length)
  if (view === 'other') return Boolean(match.other?.length)
  return Boolean(match.outcomes?.length)
}

export function tossCoverageMessage(matches, status) {
  if (status === 'completed') return ''
  const states = status === 'all' ? ['live', 'upcoming'] : [status]
  if (matches.some(m => m.toss && states.includes(m.state))) return ''
  return 'No toss markets listed for ' + states.join(' or ') + ' matches right now.'
}

export function teamIndex(row, teams) {
  const index = teams.findIndex(team => team.toLowerCase() === row.name.toLowerCase())
  return index < 0 ? 2 : index
}

export const money = value => value == null ? '—' : '$' + amount(value)
export const cents = value => value == null ? '—' : amount(value * 100) + '¢'

export function summariseTrades(runners, trades, start, period = 'all') {
  const cutoff = Date.parse(start)
  const sides = runners.map(row => ({
    ...row, buy: 0, sell: 0, total: 0, usd: 0, levels: new Map(), trades: [],
  }))
  let total = 0
  for (const t of trades) {
    if (period !== 'all' && (period === 'pre' ? t.at >= cutoff : t.at < cutoff)) continue
    const row = sides[t.index]
    if (!row) continue
    if (!row.levels.has(t.price)) {
      row.levels.set(t.price, { price: t.price, buy: 0, sell: 0, total: 0, usd: 0, count: 0 })
    }
    const level = row.levels.get(t.price)
    const key = t.side === 'BUY' ? 'buy' : 'sell'
    for (const target of [level, row]) {
      target[key] += t.size
      target.total += t.size
      target.usd += t.price * t.size
    }
    level.count++
    total += t.size
    row.trades.push(t)
  }
  return sides.map(row => ({
    ...row, share: total > 0 ? 100 * row.total / total : null,
    buyShare: row.total > 0 ? 100 * row.buy / row.total : null,
    levels: [...row.levels.values()].sort((a, b) => b.price - a.price),
  }))
}
