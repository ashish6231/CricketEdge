import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getMatchRuleDirection,
  lockMatchStartPrediction,
  getMatchStartExitAdvice,
  predictMatchStart,
} from './matchStartPredictor.js'

const teamA = 'Team Alpha'
const teamB = 'Team Beta'

test('locks the first match-start winner and never flips on later polling', () => {
  const first = {
    winnerName: teamA,
    winnerIdx: 0,
    reason: 'Fade Public Money',
    lockedAt: 'match_open',
  }
  const flipped = {
    winnerName: teamB,
    winnerIdx: 1,
    reason: 'Fade Public (MS confirms)',
  }

  const locked = lockMatchStartPrediction(first, null)
  assert.equal(locked.winnerName, teamA)

  const afterFlip = lockMatchStartPrediction(flipped, locked)
  assert.equal(afterFlip.winnerName, teamA)
  assert.equal(afterFlip.reason, 'Fade Public Money')
})

test('allows reason upgrade only when the locked winner stays the same', () => {
  const locked = {
    winnerName: teamA,
    winnerIdx: 0,
    reason: 'Fade Public Money',
    lockedAt: 'match_open',
  }
  const strongerSameWinner = {
    winnerName: teamA,
    winnerIdx: 0,
    reason: 'Fade Public (MS confirms)',
    confidence: { label: 'Very High' },
  }

  const updated = lockMatchStartPrediction(strongerSameWinner, locked)
  assert.equal(updated.winnerName, teamA)
  assert.equal(updated.reason, 'Fade Public (MS confirms)')
})

test('refreshes high-risk no-bet metadata on an older same-team session lock', () => {
  const locked = {
    winnerName: teamA,
    winnerIdx: 0,
    reason: 'Pre-Match Back Volume',
    lockedAt: 'match_open',
  }
  const current = {
    ...locked,
    risk: { tier: 'high', avoidEntry: true },
    preOdds: { t1: 1.75, t2: 2.48 },
    confidence: { calibrated: false, label: 'Uncalibrated' },
  }
  const updated = lockMatchStartPrediction(current, locked, { inPlay: true })
  assert.equal(updated.winnerName, teamA)
  assert.equal(updated.risk.avoidEntry, true)
  assert.deepEqual(updated.preOdds, { t1: 1.75, t2: 2.48 })
})

test('flags heavy underdog fade before entry when In-play P/L picks the underdog', () => {
  const snap = {
    teamNames: [teamA, teamB],
    teams: { [teamA]: { trades: [] }, [teamB]: { trades: [] } },
    preMatchVolume: { team1: { back: 5000, lay: 0 }, team2: { back: 100, lay: 0 } },
    preMatchTotalBets: { team1: 5000, team2: 100 },
    inPlay: true,
    inPlayPnl: { team1: -1000, team2: 1000 },
    marketSignals: {
      moreBettedTeam: teamB,
      prediction: { prediction: 'No Prediction' },
    },
  }

  snap.teams[teamA].trades = [{ type: 'back', price: 4.5, updatedAt: 1 }]
  snap.teams[teamB].trades = [{ type: 'back', price: 1.32, updatedAt: 2 }]

  const prediction = predictMatchStart(snap)
  assert.equal(prediction.winnerName, teamA)
  assert.equal(prediction.extremeDogFade, true)
})

test('shows live exit advice when opponent becomes a heavy decimal-odds favourite', () => {
  const advice = getMatchStartExitAdvice({
    lockedPick: { winnerName: teamA, winnerIdx: 0, preOdds: { t1: 2.8, t2: 1.45 } },
    inPlay: true,
    pickBackOdds: 3.2,
    opponentBackOdds: 1.3,
  })

  assert.ok(advice)
  assert.equal(advice.level, 'danger')
  assert.match(advice.message, /3\.20.*1\.30/i)
})

test('shows reversal as soon as the pre-match favourite flips sides', () => {
  const advice = getMatchStartExitAdvice({
    lockedPick: { winnerName: 'India Legends', winnerIdx: 0, preOdds: { t1: 1.75, t2: 2.48 } },
    inPlay: true,
    pickBackOdds: 2.1,
    opponentBackOdds: 1.9,
  })

  assert.ok(advice)
  assert.equal(advice.favouriteFlipped, true)
  assert.equal(advice.sharpMoveAgainst, true)
})

test('does not warn for ordinary live movement that stays with the locked pick', () => {
  const advice = getMatchStartExitAdvice({
    lockedPick: { winnerName: teamA, winnerIdx: 0, preOdds: { t1: 1.8, t2: 2.2 } },
    inPlay: true,
    pickBackOdds: 1.72,
    opponentBackOdds: 2.3,
  })
  assert.equal(advice, null)
})

test('Tennis uses higher frozen provider total even without In-play P/L', () => {
  const prediction = predictMatchStart({
    sport: 'tennis',
    competitionName: 'ATP Tour',
    teamNames: [teamA, teamB],
    preMatchTotalBets: { team1: 100, team2: 300 },
  })
  assert.equal(prediction.winnerName, teamB)
  assert.equal(prediction.providerTotalEvidence.selection, 'higher')
  assert.equal(prediction.signals.length, 1)
  assert.equal(prediction.condition, 'Higher pre-match provider total')
  const oldLock = { ...prediction, winnerName: teamA, winnerIdx: 0, condition: undefined }
  const restored = lockMatchStartPrediction(prediction, oldLock, { inPlay: true })
  assert.equal(restored.winnerName, teamA)
  assert.equal(restored.condition, prediction.condition)
})

test('Cricket abstains pre-match when In-play P/L has no values yet', () => {
  const prediction = predictMatchStart({
    sport: 'cricket',
    competitionName: 'World Championship of Legends T20',
    teamNames: [teamA, teamB],
    preMatchVolume: { team1: { back: 100, lay: 10 }, team2: { back: 40, lay: 80 } },
    preMatchTotalBets: { team1: 80, team2: 160 },
    preMatchPnl: { team1: 25, team2: -40 },
    inPlayPnl: { team1: 0, team2: 0 },
  })
  assert.equal(prediction, null)
})


test('empty frozen start volumes cannot be replaced by later trade flow', () => {
  const snap = { teamNames: [teamA, teamB], preMatchVolume: { team1: { back: 0, lay: 0 }, team2: { back: 0, lay: 0 } }, teams: { [teamA]: { trades: [{ type: 'back', size: 10000, price: 1.01, updatedAt: 999 }] }, [teamB]: { trades: [] } } }
  assert.equal(predictMatchStart(snap), null)
})


test('normal match-start and backend agree for every retained match and league', async () => {
  const { readFileSync } = await import('node:fs')
  const { createRequire } = await import('node:module')
  const require = createRequire(import.meta.url)
  const { predictMatchWinner } = require('../../../server/utils/matchWinnerPredictor.js')
  const records = JSON.parse(readFileSync(new URL('../../../server/data/match_dataset.json', import.meta.url))).records
  for (const r of records) {
    const snapshot = { ...r.snapshot, competitionName: r.competitionName }
    const backend = predictMatchWinner(snapshot), frontend = predictMatchStart(snapshot)
    assert.equal(frontend?.winnerName, backend?.winner, `Different picks: ${r.matchId}`)
    assert.equal(frontend?.algorithmId, backend?.algorithmId)
    if (frontend) assert.equal(frontend.modelScope, 'rules')
  }
})

test('an obsolete algorithm lock is discarded while the current algorithm stays locked', () => {
  const current = { winnerName: teamA, predictorVersion: 'normal-v3', algorithmId: 'league-a' }
  const obsolete = { winnerName: teamB, predictorVersion: 'historical-v2', algorithmId: 'league-b' }
  assert.equal(lockMatchStartPrediction(current, obsolete).winnerName, teamA)
  assert.equal(lockMatchStartPrediction({ ...current, winnerName: teamB }, current).winnerName, teamA)
})

test('a changed league profile invalidates a previous prediction lock', () => {
  const current = { winnerName: teamA, predictorVersion: 'v5', algorithmId: 'league-a', profileVersion: 'profile-new' }
  const previous = { ...current, winnerName: teamB, profileVersion: 'profile-old' }
  assert.equal(lockMatchStartPrediction(current, previous).winnerName, teamA)
  assert.equal(lockMatchStartPrediction({ ...current, winnerName: teamB }, current).winnerName, teamA)
})

test('lower In-play P/L (Loss rule) predicts while live, when flagged, and after completion; cancelled abstains', () => {
  const base = {
    competitionName: 'European Cricket Series',
    teamNames: ['Brescia Lions', 'Roma Gladiators'],
    preMatchTotalBets: { team1: 284572.03, team2: 284529.03 },
    inPlayPnl: { team1: -79.66, team2: 84.49 },
  }
  const livePick = predictMatchStart({ ...base, inPlay: true })
  assert.equal(livePick.winnerName, 'Brescia Lions')
  assert.equal(livePick.ruleDirection, 'loss')
  assert.equal(predictMatchStart({ ...base, inPlay: false, status: 'ended' }).winnerName, 'Brescia Lions')
  assert.equal(predictMatchStart({ ...base, inPlay: false, useInPlayPnl: true }).winnerName, 'Brescia Lions')
  assert.equal(predictMatchStart({ ...base, inPlay: false, status: 'cancelled' }), null)
})

test('general Cricket ignores pre-match ledger when In-play P/L is live and refreshes stale locks', () => {
  const snapshot = {
    sport: 'cricket',
    competitionName: 'Caribbean Premier League',
    teamNames: ['Guyana Amazon Warriors', 'Trinbago Knight Riders'],
    preMatchExposure: {
      team1: { backStake: 77.6, layStake: 0, backExposure: 77.6, layExposure: 0 },
      team2: { backStake: 100, layStake: 100, backExposure: 15.78, layExposure: 0 },
    },
    status: 'live',
    inPlay: true,
    inPlayPnl: { team1: 500, team2: -1000 },
  }

  const prediction = predictMatchStart(snapshot)
  assert.equal(prediction.winnerName, 'Trinbago Knight Riders')
  assert.equal(prediction.ruleDirection, 'loss')
  assert.equal(prediction.inPlayPnlEvidence.team1, 500)
  assert.equal(prediction.inPlayPnlEvidence.team2, -1000)
  assert.equal(prediction.signals[0].label, 'In-play P/L')
  assert.equal(lockMatchStartPrediction(prediction, { winnerName: 'Guyana Amazon Warriors' }, { inPlay: true }).winnerName, 'Trinbago Knight Riders')
})

test('International match predictions use the selected pre-match data', () => {
  const pred = predictMatchStart({
    sport: 'cricket',
    competitionName: 'International Twenty20 Matches',
    preMatchVolume: { team1:{back:5,lay:25}, team2:{back:20,lay:1} },
    teamNames: ['India', 'England'],
    inPlay: true,
    inPlayPnl: { team1: 4200, team2: -1900 },
  })
  assert.equal(pred.winnerName, 'India')
  assert.equal(pred.formulaId, 'high-stake')
  assert.equal(pred.signals[0].sublabel, 'Higher pre-match Back + Lay')

  const odiSnap = {
    sport: 'cricket',
    competitionName: 'One Day Internationals',
    preMatchVolume: { team1:{lay:30}, team2:{lay:10} },
    teamNames: ['Australia', 'England'],
    inPlay: true,
    inPlayPnl: { team1: 500, team2: -1000 },
  }
  assert.equal(getMatchRuleDirection(odiSnap), null)
  const odiPred = predictMatchStart(odiSnap)
  assert.equal(odiPred.winnerName, 'England')
  assert.equal(odiPred.formulaId, 'low-lay')
  assert.match(odiPred.signals[0].sublabel, /Lower pre-match Lay/)
  assert.equal(lockMatchStartPrediction(odiPred, {
    winnerName: 'Australia', ruleDirection: 'profit',
  }, { inPlay: true }).winnerName, 'England')

  const unofficialSnap = {
    sport: 'cricket',
    competitionName: 'Unofficial International Matches',
    teamNames: ['India A', 'Australia A'],
    inPlay: true,
    inPlayPnl: { team1: -1100, team2: 2600 },
  }
  assert.equal(getMatchRuleDirection(unofficialSnap), 'profit')
  const unofficialPred = predictMatchStart(unofficialSnap)
  assert.equal(unofficialPred.winnerName, 'Australia A')
  assert.equal(unofficialPred.ruleDirection, 'profit')
  assert.match(unofficialPred.signals[0].sublabel, /Higher In-play P\/L/)
})

test('Profit-rule leagues refresh live and ended predictions from current rules', () => {
  for (const competitionName of ['Syed Mushtaq Ali Trophy Elite 2026', 'Syed Mushtaq Ali Trophy Elite', 'SMAT Elite', 'Unofficial International Matches']) {
    const snapshot = {
      competitionName,
      teamNames: [teamA, teamB],
      status: 'live',
      inPlay: true,
      inPlayPnl: { team1: -120, team2: 80 },
    }
    const current = predictMatchStart(snapshot)
    assert.equal(current.winnerName, teamB)
    assert.equal(current.ruleDirection, 'profit')
    assert.equal(getMatchRuleDirection(snapshot), 'profit')
    assert.equal(lockMatchStartPrediction(current, {
      winnerName: teamA, winnerIdx: 0, ruleDirection: 'loss',
    }, { inPlay: true }).winnerName, teamB)
    const ended = predictMatchStart({
      ...snapshot,
      status: 'completed',
      inPlay: false,
      inPlayPnl: { team1: 90, team2: -40 },
      aiPrediction: { winner: teamB, winnerName: teamB, ruleDirection: 'loss' },
    })
    assert.equal(ended.winnerName, teamA)
    assert.equal(lockMatchStartPrediction(ended, {
      winnerName: teamB, winnerIdx: 1, ruleDirection: 'loss',
    }, { inPlay: true }).winnerName, teamA)
  }
})
