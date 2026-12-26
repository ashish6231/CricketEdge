import { finiteNumber, isDrawOutcomeName } from './bookiePl.mjs'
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

// Never reconstruct rolling windows from the last update time of an odds
// level. Historical period totals only support the overall direction.
function replay(s) {
  const c = s.preMatchCapture
  if (c?.state === 'locked' && c.mode === 'pre-match' && !c.capturedAfterStart && sameFixture(s, c) &&
      [c.observedAt, c.lockedAt].every(t => t > 0 && t < providerStartTime(s))) {
    const keys = s.teamNames.map(name => sides[c.teamNames.indexOf(name)])
    const stakes = keys.map(key => c.volume?.[key])
    if (validStakes(stakes) && stakes.some(v => v.back + v.lay > 0)) {
      const pnl = keys.map((key, i) => {
        const e = c.exposure?.[key], other = stakes[1 - i]
        if (![e?.backExposure, e?.layExposure].every(Number.isFinite) || e.backComplete === false || e.layComplete === false) return null
        return -e.backExposure + e.layExposure + other.back - other.lay
      })
      return { stakes, pnl, at: c.observedAt }
    }
  }
  const stakes = volumes(s.preMatchVolume)
  if (!validStakes(stakes)) return null
  const live = volumes(s.inPlayVolume)
  if (stakes.every((v, i) => v.back === live[i].back && v.lay === live[i].lay)) return null
  return { stakes, pnl: sides.map(k => finiteNumber(s.preMatchPnl?.[k])) }
}

export function readPreMatchFlow(s, now = Date.now()) {
  const phase = matchFlowPhase(s, now)
  if (phase !== 'closed' && phase !== 'open') return { phase }
  const saved = savedMatchFlow(s, s.preMatchFlow)
  // An early live start makes a scheduled-time-only historical capture unsafe.
  const reading = saved ?? (phase === 'open' ? observeMatchFlow(s, now)
    : !s.preMatchFlowClosed && now >= providerStartTime(s) ? replay(s) : null)
  if (!reading) return { phase }
  return { phase, at: reading.at, replay: !saved && phase === 'closed',
    signals: momentumSignals({ ...reading, names: s.teamNames }) }
}
