import { finiteNumber, getTradeStats, isDrawOutcomeName } from './bookiePl.mjs'
import { getCricketOverviewPnl, getSelectionBackersPnl } from './backersPnl.mjs'
import { providerStartTime, providerTimestamp } from './providerTotals.mjs'

export const TOSS_LOCK_MS = 35 * 60_000
const amount = value => {
  const n = finiteNumber(value)
  return n != null && n >= 0 ? n : null
}

export function tossFlowTime(snapshot) {
  const at = providerTimestamp(snapshot?.serverTime) ?? providerTimestamp(snapshot?.observedAt)
    ?? providerTimestamp(snapshot?.updatedAt)
  return at && at <= 8.64e15 ? at : null
}

// Use cumulative matched stakes. V2 contains liabilities. A price row's
// updatedAt is the last edit to the level, not the time of every fill.
export function tossStakes(snapshot) {
  const names = snapshot?.teamNames
  if (!Array.isArray(names) || names.length !== 2 || new Set(names).size !== 2
    || names.some(n => typeof n !== 'string' || !n.trim() || isDrawOutcomeName(n)) || snapshot.error || snapshot._seeded) return null
  const stakes = names.map((name, i) => {
    const volume = snapshot.advancedMetrics?.[`team${i + 1}`]
    const back = amount(volume?.back), lay = amount(volume?.lay)
    if (back != null && lay != null) return { back, lay }
    const rows = snapshot.teams?.[name]?.trades
    if (!Array.isArray(rows) || (!rows.length && !snapshot.tradesComplete)) return null
    const stats = getTradeStats(rows)
    return stats.invalid ? null : { back: stats.tBack, lay: stats.tLay }
  })
  return stakes.every(Boolean) ? stakes : null
}

export function flowAmounts(stakes) {
  if (!stakes) return null
  return [stakes[0].back + stakes[1].lay, stakes[1].back + stakes[0].lay]
}

function leader(values) {
  if (!values?.every(Number.isFinite) || Math.abs(values[0] - values[1]) < 1e-7) return null
  return values[0] > values[1] ? 0 : 1
}

export function flowSplit(values) {
  if (!Array.isArray(values) || values.length !== 2 || !values.every(n => Number.isFinite(n) && n >= 0)) return null
  const total = values[0] + values[1]
  if (!Number.isFinite(total)) return null
  const first = total ? 100 * values[0] / total : null
  return { values, total, shares: total ? [first, 100 - first] : null, leader: leader(values) }
}

// Only explicit cancellation fields qualify. Never infer a fake order from
// the difference between matched Back and Lay or from V2 exposure.
export function reportedCancellations(snapshot) {
  const source = snapshot.spoofingDetector ?? snapshot.spoofing ?? snapshot.fakeOrders
  const rows = snapshot.teamNames.map((name, i) => source?.[name] ?? source?.[`team${i + 1}`] ?? snapshot.teams?.[name])
  const totals = rows.map((row, i) => {
    const total = amount(row?.totalFake)
    if (total != null) return total
    const other = rows[1 - i]
    const back = amount(row?.fakeBack ?? row?.cancelledBack)
    const lay = amount(row?.oppFakeLay ?? row?.oppoFakeLay ?? other?.fakeLay ?? other?.cancelledLay)
    return back != null && lay != null ? back + lay : null
  })
  return flowSplit(totals)
}

/** A directional heuristic, not a calibrated win probability. 5m and 10m
 * overlap, and positive settlement often opposes momentum at even odds.
 * Don't turn correlated observations into independent votes. */
export function tossFlowSignals(snapshot) {
  const stakes = tossStakes(snapshot)
  if (!stakes) return null
  const names = snapshot.teamNames
  const history = snapshot.tossFlow
  const rows = getCricketOverviewPnl(snapshot)
  const pnl = names.map(name => getSelectionBackersPnl(rows, name))
  return momentumSignals({ ...history, names, stakes, pnl, cancelled: reportedCancellations(snapshot)?.values})
}

export function momentumSignals({ names, stakes, pnl, five: recent, ten: longer, removed, cancelled }) {
  const overall = flowSplit(flowAmounts(stakes))
  if (!overall) return null
  const five = flowSplit(recent)
  const ten = flowSplit(longer)
  const previous = five && ten ? flowSplit(ten.values.map((v, i) => v - five.values[i])) : null
  const reversal = previous?.leader != null && five?.leader != null ? previous.leader !== five.leader : null
  const reported = flowSplit(cancelled)
  const fake = reported ?? flowSplit(removed)
  const estimated = Boolean(fake && !reported)
  const pnlLeader = Math.max(...pnl) > 0 ? leader(pnl) : null

  // Use recent direction when available. During a reversal, wait for the
  // new leader to take the 10m window before overriding the full market.
  let side = overall.leader, basis = 'Overall momentum'
  const split = five?.leader != null && ten?.leader != null && five.leader !== ten.leader
  if (!split && five?.leader != null) {
    side = five.leader
    basis = ten?.leader != null ? '5m and 10m agree' : 'Last 5 minutes'
  } else if (!split && ten?.leader != null) {
    side = ten.leader
    basis = 'Last 10 minutes'
  } else if (split) basis = 'Recent windows split · overall momentum'

  const warnings = []
  if (reversal) warnings.push('Momentum reversed')
  if (side != null && pnlLeader != null && side !== pnlLeader) warnings.push('P/L points the other way')
  if (side != null && fake?.leader === side) warnings.push(estimated ? 'Higher estimated cancellations' : 'Higher cancellations')
  const pick = side == null || !overall.total ? null : { winner: names[side], basis, warnings }
  return { names, stakes, overall, five, ten, previous, reversal, fake, estimated, pnl, pnlLeader, pick }
}

export function tossFlowPhase(snapshot, closed, now = Date.now()) {
  const states = [snapshot?.marketStatus, snapshot?.status].map(s => String(s ?? '').trim().toLowerCase())
  if (states.some(s => /^(cancelled|canceled|abandoned|void)$/.test(s))) return 'void'
  if (closed || snapshot?.tossFlow?.closed || states.some(s => /^(closed|settled|ended|completed|finished|verified|result)$/.test(s))
    || snapshot?.actualWinner || snapshot?.tossText || snapshot?.crex?.tossText
    || (Array.isArray(snapshot?.runners) && snapshot.runners.some(r => r?.status === 'WINNER'))) return 'closed'
  const start = providerStartTime(snapshot)
  const at = tossFlowTime(snapshot)
  if (!at || !start) return 'unknown'
  if (Math.max(now, at) >= start - TOSS_LOCK_MS) return 'locked'
  return Math.abs(now - at) > 120_000 ? 'stale' : 'open'
}

// After a cold start a locked stake capture may be the only evidence from
// before the toss. A reconstruction must never be called a recorded pick.
export function preTossFlowPick(snapshot) {
  const names = snapshot.teamNames
  const start = providerStartTime(snapshot)
  if (!start || !Array.isArray(names) || names.length !== 2) return null
  const cutoff = start - TOSS_LOCK_MS
  const saved = snapshot.tossFlow?.forecast
  if (names.includes(saved?.winner) && saved.at > 0 && saved.at < cutoff) return saved
  const capture = snapshot.preMatchCapture
  if (capture?.state !== 'locked' || capture.mode !== 'pre-match' || capture.capturedAfterStart
    || capture.exposureSource !== 'recorded' || providerStartTime(capture) !== start
    || !(capture.lockedAt > 0 && capture.lockedAt < cutoff && capture.observedAt > 0 && capture.observedAt < cutoff)
    || !names.every(n => capture.teamNames?.includes(n))) return null
  const stakes = names.map(name => capture.volume?.[`team${capture.teamNames.indexOf(name) + 1}`])
  if (stakes.some(v => ![v?.back, v?.lay].every(n => Number.isFinite(n) && n >= 0))) return null
  const side = leader(flowAmounts(stakes))
  return side == null ? null : {
    winner: names[side], basis: 'Overall momentum', warnings: [], at: capture.observedAt, replay: true,
  }
}
