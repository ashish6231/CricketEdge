import results from '../data/league_rules.json' with { type: 'json' }
import { finiteNumber } from '../utils/bookiePl.mjs'
import { providerStartTime } from '../utils/providerTotals.mjs'
import { leagueInfo, matchTeams } from './leagueFormulas.mjs'
import { isScorecardFinal } from './cricketResult.mjs'

// Reversal counts are from the 22 Dec 2026 review of decided matches.
// Manual rules take priority without changing the historical counts.
export const PNL_VERSION = 'match-v32-period-pnl-20261225'
const NEGATIVE_DIFFERENCE = 'pnl-negative-difference'
const POSITIVE_DIFFERENCE = 'pnl-positive-difference'
const manualRules = new Map([
  [NEGATIVE_DIFFERENCE, { direction: 'loss', label: 'Negative P&L change' }],
  [POSITIVE_DIFFERENCE, { direction: 'profit', label: 'Positive P&L change' }],
  ['pnl-negative-prematch', { direction: 'loss', label: 'Negative pre-match P&L', preMatchOnly: true }],
  ['pnl-positive-prematch', { direction: 'profit', label: 'Positive pre-match P&L', preMatchOnly: true }],
])
const signedChange = new Intl.NumberFormat('en-US', {
  signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2,
})

const rules = new Map()
for (const [name, { positiveToNegative, negativeToPositive, manualRule, mixedSignFallback }] of Object.entries(results)) {
  const { key, name: league } = leagueInfo(name)
  if (rules.has(key)) throw new Error('Duplicate P&L rule for ' + league)
  const noHistory = manualRule != null && positiveToNegative === undefined && negativeToPositive === undefined
  if (!noHistory && ![positiveToNegative, negativeToPositive].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error('Invalid P&L win counts for ' + name)
  }
  const samples = noHistory ? 0 : positiveToNegative + negativeToPositive
  if (manualRule != null) {
    const definition = manualRules.get(manualRule)
    if (!definition) throw new Error('Unknown P&L rule for ' + league)
    rules.set(key, Object.freeze({ key, league, id: manualRule, ...definition, manual: true,
      samples, positiveToNegative, negativeToPositive }))
    continue
  }
  const wins = Math.max(positiveToNegative, negativeToPositive)
  const direction = positiveToNegative === negativeToPositive ? null
    : positiveToNegative > negativeToPositive ? 'loss' : 'profit'
  const id = !direction ? null : direction === 'loss' ? 'pnl-positive-to-negative' : 'pnl-negative-to-positive'
  const label = !direction ? null : direction === 'loss' ? 'P&L + → −' : 'P&L − → +'
  if (mixedSignFallback != null && (mixedSignFallback !== POSITIVE_DIFFERENCE || direction !== 'profit')) {
    throw new Error('Invalid mixed-sign fallback for ' + league)
  }
  rules.set(key, Object.freeze({ key, league, id, direction, label, samples, wins, mixedSignFallback,
    positiveToNegative, negativeToPositive }))
}
export const leaguePnlRules = Object.freeze([...rules.values()])

export function getLeaguePnlRule(snapshot) {
  const { key } = leagueInfo(snapshot?.competitionName, snapshot)
  return rules.get(key) || null
}

const statusKey = v => String(v ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-')
const scheduled = /^(upcoming|pre-match|prematch|scheduled|not-started)$/
function matchState(s) {
  const states = [s?.status, s?.crex?.status, s?.crex?.scorecard?.status].map(statusKey)
  if (states.some(v => /^(cancelled|canceled|abandoned|no-result)$/.test(v))) return 'cancelled'
  if (isScorecardFinal(s) || isScorecardFinal(s?.crex)) return 'ended'
  if (scheduled.test(states[0])) return 'waiting'
  if (s?.inPlay === true || s?.inplay === true || states.some(v => /^(live|in-play|inplay)$/.test(v))) return 'live'
  return 'waiting'
}

export function hasMatchInPlayState(s, { allowEnded = false } = {}) {
  const state = matchState(s)
  return state === 'live' || (allowEnded && state === 'ended')
}

function makePick(rule, chosen, condition, evidence) {
  return { rule, message: condition, prediction: {
    winner: chosen.name, winnerIdx: chosen.index, ruleDirection: rule.direction,
    condition, reason: chosen.name + ' matched ' + condition + ' in ' + rule.league,
    formulaId: rule.id,
    algorithmId: 'cricket-' + rule.key + '-' + rule.id, algorithmStrategy: rule.id,
    algorithmLeague: rule.league, leagueRegistered: true, inputTiming: 'in-play-pnl',
    profileVersion: PNL_VERSION, predictorVersion: PNL_VERSION, mode: 'rules', modelScope: 'rules',
    confidenceCalibrated: false, ...evidence,
  } }
}

export function leaguePnlEvidence(pick) {
  return pick?.pnlPreMatchEvidence || pick?.pnlDifferenceEvidence || pick?.pnlSameSignEvidence || pick?.pnlReversalEvidence
}

// A live pick belongs to a fixture, never to a screen position or a team index.
export function recordedCricketPick(s, pick = s?.firstCricketPrediction) {
  if (!pick || !s?.matchId || pick.matchId !== String(s.matchId) ||
      !Number.isFinite(pick.lockedAt) || pick.lockedAt <= 0 ||
      pick.leagueKey !== leagueInfo(s.competitionName, s).key) return null
  const teams = matchTeams(s)
  const readings = leaguePnlEvidence(pick)?.readings
  if (!teams?.includes(pick.winner) || !Array.isArray(readings) || readings.length !== 2 ||
      !teams.every(name => readings.some(r => r?.name === name))) return null
  return { ...pick, winnerIdx: s.teamNames.indexOf(pick.winner) }
}

export function captureCricketPick(s, now = Date.now()) {
  if (!s?.matchId || matchState(s) !== 'live') return null
  const live = { ...s }
  delete live.firstCricketPrediction
  const { rule, prediction } = evaluateLeaguePnl(live)
  if (!prediction) return null
  return { ...prediction, matchId: String(s.matchId), leagueKey: rule.key, lockedAt: now }
}

// This is a display hint about P&L movement, independent of the saved team pick.
export const TIE_PNL_LIMIT_PERCENT = 1
const tieTolerance = TIE_PNL_LIMIT_PERCENT / 100 + Number.EPSILON

function periodReadings(s) {
  return matchTeams(s)?.map(name => {
    const index = s.teamNames.indexOf(name)
    const key = 'team' + (index + 1)
    return { name, index, pre: finiteNumber(s.preMatchPnl?.[key]), live: finiteNumber(s.inPlayPnl?.[key]) }
  })
}

function similarAmounts(a, b) {
  // Opposing teams can have equal exposure with opposite signs. Use the larger
  // amount as the baseline so swapping the team order leaves the gap unchanged.
  const left = Math.abs(a)
  const right = Math.abs(b)
  return Math.abs(left - right) <= Math.max(left, right) * tieTolerance
}

function hasTieSignal(readings) {
  if (!readings?.every(({ pre, live }) => pre != null && pre !== 0 && live != null &&
    Math.abs(live - pre) <= Math.abs(pre) * tieTolerance)) return false
  const [a, b] = readings
  return similarAmounts(a.pre, b.pre) && similarAmounts(a.live, b.live)
}

// Stored live picks are authoritative. Only the display path can calculate
// an unrecorded pick from saved periods after the match has ended.
export function evaluateLeaguePnl(s, { forCard = false } = {}) {
  const rule = getLeaguePnlRule(s)
  const skip = message => ({ rule, message, prediction: null })
  if (!s || s.error || s._seeded || (s.sport && statusKey(s.sport) !== 'cricket')) return skip('Waiting for match data')
  const state = matchState(s)
  if (state === 'cancelled') return skip('Match cancelled')
  const saved = recordedCricketPick(s)
  if (saved) return { rule, message: saved.condition, prediction: saved,
    tiePossible: forCard && state !== 'waiting' && hasTieSignal(periodReadings(s)) }
  if (state === 'ended' && !forCard) return skip('Match closed')
  if (!rule?.id && !rule?.samples) return skip('No decided reversals for this league')
  if (!rule.direction) return skip('League history is tied (' + rule.positiveToNegative + '–' + rule.negativeToPositive + ')')
  // Pre-match previews can change until captureCricketPick locks the first live reading.
  const preview = state === 'waiting' && rule.preMatchOnly
  if (state === 'waiting' && !preview) {
    // The two periods can arrive before a delayed status update.
    const start = providerStartTime(s)
    if (!forCard || !s.inPlayPnl || (start == null ? scheduled.test(statusKey(s.status)) : start > Date.now())) {
      return skip('Waiting for live play')
    }
  }
  if (!forCard && !preview && Object.hasOwn(s, 'firstCricketPrediction')) return skip('Waiting for the first live signal')
  const readings = periodReadings(s)
  if (!readings) return skip('Waiting for both teams')
  const view = evaluateReadings(readings, rule)
  if (forCard) view.tiePossible = !preview && hasTieSignal(readings)
  if (view.prediction && state !== 'live' && !preview) view.prediction.inputTiming = 'saved-period-pnl'
  return view
}

function pickByChange(rule, readings) {
  const changes = readings.map(r => ({ ...r, change: r.live - r.pre }))
  const falling = changes.find(r => r.change < 0)
  const rising = changes.find(r => r.change > 0)
  if (!falling || !rising || changes.some(r => !Number.isFinite(r.change))) {
    return { rule, message: 'One team’s P&L must fall and the other’s must rise', prediction: null }
  }
  const positive = rule.direction === 'profit'
  const [chosen, other] = positive ? [rising, falling] : [falling, rising]
  const label = positive ? 'Positive P&L change' : 'Negative P&L change'
  const condition = label + ' (' + signedChange.format(chosen.change) + ' vs ' + signedChange.format(other.change) + ')'
  return makePick(rule, chosen, condition, {
    tier: 'LEAGUE_PNL_DIFFERENCE', ruleFamily: 'league-pnl-difference',
    algorithmStrategy: positive ? POSITIVE_DIFFERENCE : NEGATIVE_DIFFERENCE,
    confidence: 'Manual league rule', trainingSamples: 0, validation: 'unvalidated',
    pnlDifferenceEvidence: { readings: changes },
  })
}

function evaluateReadings(readings, rule) {
  const skip = message => ({ rule, message, prediction: null })
  const [a, b] = readings
  if (rule.preMatchOnly) {
    if (a.pre == null || b.pre == null) return skip('Waiting for both pre-match P&Ls')
    const positive = rule.direction === 'profit'
    const candidates = readings.filter(r => positive ? r.pre > 0 : r.pre < 0)
    if (candidates.length !== 1) return skip(`Exactly one team must have ${positive ? 'positive' : 'negative'} pre-match P&L`)
    return makePick(rule, candidates[0], rule.label, {
      tier: 'LEAGUE_PNL_PREMATCH', ruleFamily: 'league-pnl-prematch', inputTiming: 'prematch-pnl',
      confidence: 'Manual league rule', trainingSamples: 0, validation: 'unvalidated',
      pnlPreMatchEvidence: { readings: readings.map(({ name, index, pre }) => ({ name, index, pre })) },
    })
  }
  if (a.live == null || b.live == null) return skip('Waiting for both in-play P&Ls')
  if (a.pre == null || b.pre == null) return skip('Waiting for both pre-match P&Ls')
  if (a.live === b.live) return skip('In-play P&Ls are equal')
  if (a.live === 0 || b.live === 0) return skip('Waiting for two non-zero in-play P&Ls')
  if (rule.manual) {
    if (rule.id === POSITIVE_DIFFERENCE && (a.pre === 0 || b.pre === 0)) return skip('Waiting for two non-zero pre-match P&Ls')
    return pickByChange(rule, readings)
  }

  const sameSign = Math.sign(a.live) === Math.sign(b.live)
  if (!sameSign) {
    if (!readings.every(r => Math.sign(r.pre) === -Math.sign(r.live))) {
      if (rule.mixedSignFallback === POSITIVE_DIFFERENCE && a.pre !== 0 && b.pre !== 0) {
        return pickByChange(rule, readings)
      }
      return skip('Mixed signs require both teams to cross zero')
    }
  }

  // The lower signed value is more negative or less positive. With a double
  // reversal it is always the team that moved from positive to negative.
  const lower = rule.direction === 'loss'
  const chosen = (lower ? a.live < b.live : a.live > b.live) ? a : b
  const comparison = lower ? 'Lower' : 'Higher'
  const condition = sameSign
    ? (a.live < 0 ? 'Both negative' : 'Both positive') + ' · ' + comparison + ' in-play P&L'
    : rule.label + ' (' + rule.wins + '/' + rule.samples + ' historical wins)'
  return makePick(rule, chosen, condition, sameSign ? {
    tier: 'LEAGUE_PNL_SAME_SIGN', ruleFamily: 'league-pnl-same-sign',
    confidence: 'Uncalibrated same-sign rule', trainingSamples: 0, validation: 'unvalidated',
    pnlSameSignEvidence: { readings, comparison: lower ? 'lower' : 'higher' },
  } : {
    tier: 'LEAGUE_PNL_REVERSAL', ruleFamily: 'league-pnl-reversal',
    confidence: 'Uncalibrated league history', trainingSamples: rule.samples, validation: 'historical-only',
    pnlReversalEvidence: { readings, historicalWins: rule.wins, decided: rule.samples },
  })
}
