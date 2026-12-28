import { finiteNumber, getTradeStats, isDrawOutcomeName, tradeTimestamp } from './bookiePl.mjs'
import { isScorecardFinal } from '../shared/cricketResult.mjs'
import { getCricketOverviewPnl, getSelectionBackersPnl } from './backersPnl.mjs'
import { providerStartTime, providerTimestamp } from './providerTotals.mjs'

const sides = ['team1', 'team2']
const validStakes = pair => Array.isArray(pair) && pair.length === 2 &&
  pair.every(v => [v?.back, v?.lay].every(n => Number.isFinite(n) && n >= 0))
const volumes = source => sides.map(key => ({
  back: finiteNumber(source?.[key]?.back), lay: finiteNumber(source?.[key]?.lay),
}))

const amount = value => {
  const n = finiteNumber(value)
  return n != null && n >= 0 ? n : null
}

function observationTime(snapshot) {
  const at = providerTimestamp(snapshot?.serverTime) ?? providerTimestamp(snapshot?.observedAt)
    ?? providerTimestamp(snapshot?.updatedAt)
  return at && at <= 8.64e15 ? at : null
}

// Use cumulative matched stakes. V2 contains liabilities. A price row's
// updatedAt is the last edit to the level, not the time of every fill.
function matchedStakes(snapshot) {
  const names = snapshot?.teamNames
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

function flowSplit(values) {
  if (!Array.isArray(values) || values.length !== 2 || !values.every(n => Number.isFinite(n) && n >= 0)) return null
  const total = values[0] + values[1]
  if (!Number.isFinite(total)) return null
  const first = total ? 100 * values[0] / total : null
  return { values, total, shares: total ? [first, 100 - first] : null, leader: leader(values) }
}

// Only explicit cancellation fields qualify. Never infer a fake order from
// the difference between matched Back and Lay or from V2 exposure.
function reportedCancellations(snapshot) {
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
function momentumSignals({ names, stakes, pnl, five: recent, ten: longer, removed, cancelled }) {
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

export function matchFlowPhase(s, now = Date.now()) {
  const names = s?.teamNames
  if (!s || s.error || s._seeded || (s.sport && s.sport !== 'cricket') ||
      !Array.isArray(names) || names.length !== 2 || new Set(names).size !== 2 ||
      names.some(n => typeof n !== 'string' || !n.trim() || isDrawOutcomeName(n)) ||
      s.numberOfRunners > 2 || Object.keys(s.teams || {}).some(isDrawOutcomeName) ||
      s.runners?.some?.(r => isDrawOutcomeName(r?.runnerName || r?.name || r?.team))) return 'unsupported'
  const start = providerStartTime(s)
  const crex = s.crex
  const states = [s.status, s.marketStatus, crex?.status, crex?.scorecard?.status].map(v => String(v || '').trim())
  if (states.some(v => /^(cancelled|canceled|abandoned|void|no[ _-]result)$/i.test(v))) return 'void'
  if (!start) return 'unknown'
  if (now >= start || s.inPlay || s.inplay || s.actualWinner || s.preMatchFlowClosed ||
      [s.serverTime, s.observedAt, s.capturedAt].some(t => providerTimestamp(t) >= start) ||
      /after-start/i.test(s.inputTiming) || isScorecardFinal(s) || isScorecardFinal(crex) ||
      states.some(v => /^(live|in[ _-]?play|closed|settled|ended|completed|finished|verified|pending|result)$/i.test(v)) ||
      s.runners?.some?.(r => r?.status === 'WINNER') ||
      [crex?.score1, crex?.score2, crex?.scorecard, crex?.runningBall].some(v => Number(v?.overs) > 0)) return 'closed'
  return 'open'
}

// Called only for a fresh, pre-kickoff observation. Store the inputs so the
// analysis and the pick always refer to the same two teams and instant.
export function observeMatchFlow(s, now) {
  const at = observationTime(s) ?? providerTimestamp(s.capturedAt)
  if (matchFlowPhase(s, now) !== 'open' || !at || at >= providerStartTime(s) || Math.abs(now - at) > 120000) return null
  const stakes = matchedStakes(s) ?? volumes(s.preMatchVolume)
  if (!validStakes(stakes) || !stakes.some(v => v.back + v.lay > 0)) return null
  const rows = getCricketOverviewPnl(s)
  const pnl = s.teamNames.map((name, i) => getSelectionBackersPnl(rows, name) ?? finiteNumber(s.preMatchPnl?.[sides[i]]))
  return { matchId: String(s.matchId), teamNames: s.teamNames, startTime: providerStartTime(s),
    at, capturedAt: now, stakes, pnl, cancelled: reportedCancellations(s)?.values ?? null }
}

function sameFixture(s, record) {
  return providerStartTime(s) != null && providerStartTime(s) === providerStartTime(record) &&
    Array.isArray(record.teamNames) && record.teamNames.length === 2 &&
    Array.isArray(s.teamNames) && s.teamNames.length === 2 && s.teamNames.every(n => record.teamNames.includes(n))
}

export function savedMatchFlow(s, record) {
  if (!record || String(s.matchId) !== record.matchId || !sameFixture(s, record) ||
      ![record.at, record.capturedAt].every(t => Number.isFinite(t) && t > 0 && t < record.startTime) ||
      !validStakes(record.stakes) || !Array.isArray(record.pnl) || record.pnl.length !== 2) return null
  if (s.teamNames[0] === record.teamNames[0]) return record
  const aligned = { ...record, teamNames: s.teamNames }
  for (const field of ['stakes', 'pnl', 'five', 'ten', 'removed', 'cancelled']) {
    if (Array.isArray(record[field])) aligned[field] = [...record[field]].reverse()
  }
  return aligned
}

// Read one whole checkpoint from the match-scoped research history. An
// instance's first exposure capture and undated period totals are not a close.
function checkpoint(s, history, cutoff) {
  const start = providerStartTime(s)
  if (!history || (s.preMatchFlowClosed && cutoff === start)) return null
  const candidates = [history.preMatch, ...(history.rows || [])]
    .filter(row => row && /^(P0|T[1-5])$/.test(row.stage))
    .sort((a, b) => b.at - a.at)
  for (const row of candidates) {
    if (row.start !== start || !Number.isFinite(row.at) || row.at <= 0 || row.at >= cutoff ||
        (row.matchId != null && String(row.matchId) !== String(s.matchId)) ||
        (row.receivedAt != null && !(row.receivedAt > 0 && row.receivedAt < cutoff)) ||
        row.hasDraw || row.score?.some(t => Number(t?.overs) > 0 || Number(t?.runs) > 0 || Number(t?.wickets) > 0) ||
        row.teams?.length !== 2 || row.teams.some(t => t.trades?.some(trade => tradeTimestamp(trade) >= cutoff))) continue
    const teams = s.teamNames.map(name => row.teams.find(team => team.name === name))
    if (teams.some(t => !t)) continue
    const recorded = savedMatchFlow(s, row.preMatchFlow)
    if (recorded?.at === row.at && recorded.capturedAt < cutoff) return { ...recorded, stage: row.stage }
    if (Object.hasOwn(row, 'preMatchFlow')) continue
    // Older rows only have cumulative stakes. Never infer 5m/10m windows
    // from live trades or merge in a different worker's rolling samples.
    const stakes = teams.map(({ back, lay }) => ({ back, lay }))
    if (!validStakes(stakes) || !stakes.some(v => v.back + v.lay > 0)) continue
    return { at: row.at, stage: row.stage, stakes, pnl: teams.map(t => finiteNumber(t.pnl)), replay: true }
  }
  return null
}

function closedReading(s, history, saved, now) {
  const start = providerStartTime(s)
  let cutoff = start
  // Early live checkpoints can only shorten the eligible period. Their
  // prices, stakes, scores and the eventual result never enter the pick.
  for (const row of history?.rows || []) {
    if (/^T[678]$/.test(row.stage) && row.start === start && row.at > 0 && row.at < cutoff) cutoff = row.at
  }
  if (history && (now >= start || cutoff < start)) return checkpoint(s, history, cutoff)
  return saved
}

export function readPreMatchFlow(s, now = Date.now(), history) {
  const phase = matchFlowPhase(s, now)
  if (phase !== 'closed' && phase !== 'open') return { phase }
  const saved = savedMatchFlow(s, s.preMatchFlow)
  const reading = phase === 'open' ? saved ?? observeMatchFlow(s, now)
    : closedReading(s, history, saved, now)
  if (!reading) return { phase }
  return { phase, at: reading.at, stage: reading.stage, replay: Boolean(reading.replay),
    signals: momentumSignals({ ...reading, names: s.teamNames }) }
}
