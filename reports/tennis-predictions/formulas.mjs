import { calcSimpleBookiePl, finiteNumber, timestamp } from '../../server/utils/bookiePl.mjs'
import { hasCompleteExposure, isPreMatchCapture } from '../../server/utils/preMatchExposure.mjs'

// Use ONE observation for both runners. Outer snapshot totals can change after
// the capture locks, even when preMatchProviderTotalsCapturedAt is unchanged.
const metrics = {
  back: s => s.backStake,
  lay: s => s.layStake,
  volume: s => s.backStake + s.layStake,
  total: s => s.providerTotal,
  pnl: s => calcSimpleBookiePl(s.backExposure, s.layStake),
  net: s => s.backExposure - s.layExposure,
  support: (s, other) => s.backStake + other.layStake,
  settlement: (s, other) => other.backStake - other.layStake - s.backExposure + s.layExposure,
  backRate: s => s.backExposure / s.backStake,
  layRate: s => s.layExposure / s.layStake,
  blendedRate: s => (s.backExposure + s.layExposure) / (s.backStake + s.layStake),
}
export const rules = Object.keys(metrics).flatMap(key => ['high-', 'low-'].map(prefix => prefix + key))

export function direction(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a - b) < 1e-6) return 0
  return a > b ? 1 : -1
}

// +1 means the first player has more, -1 the second. A missing signal abstains.
export function measure(match, listedStart = null) {
  const c = match?.preMatchCapture
  const start = timestamp(match?.startTime)
  const names = match?.teamNames
  if (match?.market !== 'tennis' || match.error || match._seeded || !start ||
      !Array.isArray(names) || names.length !== 2 || names.some(n => typeof n !== 'string' || !n.trim()) ||
      names[0].trim().toLowerCase() === names[1].trim().toLowerCase() ||
      !isPreMatchCapture(c, start) || c.state !== 'locked' || !Array.isArray(c.teamNames) || c.teamNames.length !== 2 ||
      !names.every(n => c.teamNames.includes(n)) || !hasCompleteExposure(c.exposure, c.teamNames, c.volume)) return null
  const observed = timestamp(c.observedAt), locked = timestamp(c.lockedAt)
  if (!(observed > 0 && locked > 0)) return null
  const sides = names.map(name => {
    const key = 'team' + (1 + c.teamNames.indexOf(name))
    const e = c.exposure[key]
    return {
      backStake: finiteNumber(e.backStake), layStake: finiteNumber(e.layStake),
      backExposure: finiteNumber(e.backExposure), layExposure: finiteNumber(e.layExposure),
      providerTotal: finiteNumber(c.providerTotals?.[key]),
    }
  })
  if (sides.some(s => !(s.backStake > 0 && s.layStake > 0 && s.backExposure > 0 && s.layExposure > 0))) return null
  const signals = {}
  for (const [key, fn] of Object.entries(metrics)) {
    signals[key] = key === 'total' && sides.some(s => s.providerTotal == null || s.providerTotal < 0)
      ? 0 : direction(fn(sides[0], sides[1]), fn(sides[1], sides[0]))
  }
  const asOf = Math.max(observed, locked)
  let group = 'unverified'
  if (c.capturedAfterStart === false && asOf < start) {
    group = listedStart && asOf < listedStart ? 'early' : 'time-conflict'
  } else if (c.capturedAfterStart === true && locked >= start && c.exposureSource === 'provider-period-ledger') {
    group = 'replay'
  }
  return { group, signals, asOf }
}

export function pick(signals, id) {
  if (!rules.includes(id)) return 0
  const [side, key] = id.split('-')
  const value = signals?.[key]
  return value === 1 || value === -1 ? (side === 'high' ? value : -value) : 0
}

// Research use only. No automatic fall-through to a late or live observation.
export function predict(match, listedStart, rule = 'low-layRate') {
  if (/^(cancelled|canceled|abandoned|retired|walkover)$/i.test(String(match?.status || '').trim())) return null
  const observation = measure(match, timestamp(listedStart))
  if (observation?.group !== 'early') return null
  const side = pick(observation.signals, rule)
  return side ? match.teamNames[side === 1 ? 0 : 1] : null
}

export function score(rows, rule) {
  let wins = 0, n = 0
  for (const row of rows) {
    const side = typeof rule === 'function' ? rule(row) : pick(row.signals, rule)
    if (Math.abs(side) !== 1 || Math.abs(row.winner) !== 1) continue
    n++
    if (side === row.winner) wins++
  }
  const z = 1.96
  const center = wins + z*z/2
  const spread = n ? z * Math.sqrt(wins*(1-wins/n) + z*z/4) : 0
  return { wins, n, lower: n ? (center-spread)/(n+z*z) : 0, upper: n ? (center+spread)/(n+z*z) : 1 }
}

export function rank(rows) {
  return rules.map(id => ({ id, ...score(rows, id) }))
    .sort((a,b) => b.lower - a.lower || b.n - a.n)
}

export function leaders(rows) {
  const candidates = rank(rows).filter(r => r.n >= Math.max(5, rows.length / 2))
  return candidates.filter(r => r.lower === candidates[0].lower && r.n === candidates[0].n).map(r => r.id)
}

export function select(rows) {
  return leaders(rows)[0] ?? null
}
