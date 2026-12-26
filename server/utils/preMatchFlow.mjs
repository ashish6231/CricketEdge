import { finiteNumber, isDrawOutcomeName, tradeTimestamp } from './bookiePl.mjs'
import { isScorecardFinal } from '../shared/cricketResult.mjs'
import { getCricketOverviewPnl, getSelectionBackersPnl } from './backersPnl.mjs'
import { providerStartTime, providerTimestamp } from './providerTotals.mjs'
import { momentumSignals, reportedCancellations, tossFlowTime, tossStakes } from './tossFlow.mjs'

const sides = ['team1', 'team2']
const validStakes = pair => Array.isArray(pair) && pair.length === 2 &&
  pair.every(v => [v?.back, v?.lay].every(n => Number.isFinite(n) && n >= 0))
const volumes = source => sides.map(key => ({
  back: finiteNumber(source?.[key]?.back), lay: finiteNumber(source?.[key]?.lay),
}))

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
  const at = tossFlowTime(s) ?? providerTimestamp(s.capturedAt)
  if (matchFlowPhase(s, now) !== 'open' || !at || at >= providerStartTime(s) || Math.abs(now - at) > 120000) return null
  const stakes = tossStakes(s) ?? volumes(s.preMatchVolume)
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
