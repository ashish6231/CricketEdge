import results from '../data/league_rules.json' with { type: 'json' }
import { finiteNumber } from '../utils/bookiePl.mjs'
import { leagueInfo, matchTeams } from './leagueFormulas.mjs'

// Frozen 22 Dec 2026 review. Each row counts decided matches where BOTH sides
// crossed zero in opposite directions. The majority direction is the pick.
// Excludes backup-only matches, draws, no-results and unconfirmed winners.
export const PNL_VERSION = 'match-v24-pnl-same-sign-20261222'

const rules = new Map()
for (const [name, { positiveToNegative, negativeToPositive }] of Object.entries(results)) {
  if (![positiveToNegative, negativeToPositive].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error('Invalid P&L win counts for ' + name)
  }
  const { key, name: league } = leagueInfo(name)
  const samples = positiveToNegative + negativeToPositive
  const wins = Math.max(positiveToNegative, negativeToPositive)
  const direction = positiveToNegative === negativeToPositive ? null
    : positiveToNegative > negativeToPositive ? 'loss' : 'profit'
  const id = !direction ? null : direction === 'loss' ? 'pnl-positive-to-negative' : 'pnl-negative-to-positive'
  const label = !direction ? null : direction === 'loss' ? 'P&L + → −' : 'P&L − → +'
  if (rules.has(key)) throw new Error('Duplicate P&L rule for ' + league)
  rules.set(key, Object.freeze({ key, league, id, direction, label, samples, wins,
    positiveToNegative, negativeToPositive }))
}
export const leaguePnlRules = Object.freeze([...rules.values()])

export function getLeaguePnlRule(snapshot) {
  const { key } = leagueInfo(snapshot?.competitionName, snapshot)
  return rules.get(key) || null
}

const statusKey = v => String(v ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-')
function matchState(s) {
  const states = [s?.status, s?.crex?.status, s?.crex?.scorecard?.status].map(statusKey)
  if (states.some(v => /^(cancelled|canceled|abandoned|no-result)$/.test(v))) return 'cancelled'
  if (states.some(v => /^(ended|verified|pending|completed|closed|finished|result|settled)$/.test(v))) return 'ended'
  if (/^(upcoming|pre-match|prematch|scheduled|not-started)$/.test(states[0])) return 'waiting'
  if (s?.inPlay === true || s?.inplay === true || states.some(v => /^(live|in-play|inplay)$/.test(v))) return 'live'
  return 'waiting'
}

export function hasMatchInPlayState(s, { allowEnded = false } = {}) {
  const state = matchState(s)
  return state === 'live' || (allowEnded && state === 'ended')
}

// Use signed in-play P&L directly. Only mixed signs need pre-match readings
// to confirm that both teams crossed zero.
export function evaluateLeaguePnl(s) {
  const rule = getLeaguePnlRule(s)
  const skip = message => ({ rule, message, prediction: null })
  if (!s || s.error || s._seeded || (s.sport && statusKey(s.sport) !== 'cricket')) return skip('Waiting for match data')
  const state = matchState(s)
  if (state === 'cancelled' || state === 'ended') return skip('Match closed')
  if (!rule?.samples) return skip('No decided reversals for this league')
  if (!rule.direction) return skip('League history is tied (' + rule.positiveToNegative + '–' + rule.negativeToPositive + ')')
  if (state !== 'live') return skip('Waiting for live play')
  const teams = matchTeams(s)
  if (!teams) return skip('Waiting for both teams')
  const readings = teams.map(name => {
    const index = s.teamNames.indexOf(name)
    const key = 'team' + (index + 1)
    return { name, index, pre: finiteNumber(s.preMatchPnl?.[key]), live: finiteNumber(s.inPlayPnl?.[key]) }
  })
  const [a, b] = readings
  if (a.live == null || b.live == null) return skip('Waiting for both in-play P&Ls')
  if (a.live === b.live) return skip('In-play P&Ls are equal')
  if (a.live === 0 || b.live === 0) return skip('Waiting for two non-zero in-play P&Ls')
  const sameSign = Math.sign(a.live) === Math.sign(b.live)
  if (!sameSign) {
    if (a.pre == null || b.pre == null) return skip('Waiting for both pre-match P&Ls')
    if (!readings.every(r => Math.sign(r.pre) === -Math.sign(r.live))) {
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
  return { rule, message: condition, prediction: {
    winner: chosen.name, winnerIdx: chosen.index, ruleDirection: rule.direction,
    condition, reason: chosen.name + ' matched ' + condition + ' in ' + rule.league,
    formulaId: rule.id,
    algorithmId: 'cricket-' + rule.key + '-' + rule.id, algorithmStrategy: rule.id,
    algorithmLeague: rule.league, leagueRegistered: true, inputTiming: 'in-play-pnl',
    profileVersion: PNL_VERSION, predictorVersion: PNL_VERSION, mode: 'rules', modelScope: 'rules',
    confidenceCalibrated: false,
    // The saved win counts describe reversals only.
    ...(sameSign ? {
      tier: 'LEAGUE_PNL_SAME_SIGN', ruleFamily: 'league-pnl-same-sign',
      confidence: 'Uncalibrated same-sign rule', trainingSamples: 0, validation: 'unvalidated',
      pnlSameSignEvidence: { readings, comparison: lower ? 'lower' : 'higher' },
    } : {
      tier: 'LEAGUE_PNL_REVERSAL', ruleFamily: 'league-pnl-reversal',
      confidence: 'Uncalibrated league history', trainingSamples: rule.samples, validation: 'historical-only',
      pnlReversalEvidence: { readings, historicalWins: rule.wins, decided: rule.samples },
    }),
  } }
}
