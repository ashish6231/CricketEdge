import test from 'node:test'
import assert from 'node:assert/strict'

import {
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

test('flags heavy underdog fade before entry', () => {
  const snap = {
    teamNames: [teamA, teamB],
    teams: { [teamA]: { trades: [] }, [teamB]: { trades: [] } },
    preMatchVolume: { team1: { back: 5000, lay: 0 }, team2: { back: 100, lay: 0 } },
    preMatchTotalBets: { team1: 5000, team2: 100 },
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

test('India vs England uses higher frozen provider total only', async () => {
  const { readFileSync } = await import('node:fs')
  const records = JSON.parse(readFileSync(new URL('../../../server/data/match_dataset.json', import.meta.url))).records
  const record = records.find(row => String(row.matchId) === '36147996')
  assert.ok(record, 'retained India Legends vs England Legends record is missing')
  const prediction = predictMatchStart({ ...record.snapshot, startTime: record.startTime })
  assert.equal(prediction.winnerName, 'England Legends')
  assert.equal(record.snapshot.marketSignals.prediction.prediction, 'England Legends')
  assert.equal(prediction.algorithmDisagreesMarket, false)
  assert.equal(prediction.providerTotalEvidence.selection, 'higher')
  assert.equal(Math.round(prediction.providerTotalEvidence.team2 / (prediction.providerTotalEvidence.team1 + prediction.providerTotalEvidence.team2) * 100), 75)
  assert.equal(prediction.providerTotalEvidence.signalCount, 1)
  assert.equal(prediction.signals.length, 1)
  assert.equal(prediction.risk.tier, 'medium')
  assert.equal(prediction.risk.avoidEntry, undefined)
  assert.equal(prediction.preOdds.t1, null, 'in-play India trades must not be used as pre-match odds')
})

test('a registered league rule is medium risk unless a concrete danger condition exists', () => {
  const prediction = predictMatchStart({
    competitionName: 'World Championship of Legends T20',
    teamNames: [teamA, teamB],
    preMatchVolume: { team1: { back: 100, lay: 10 }, team2: { back: 40, lay: 80 } },
    preMatchTotalBets: { team1: 80, team2: 160 },
    preMatchPnl: { team1: 25, team2: -40 },
  })
  assert.equal(prediction.winnerName, teamB)
  assert.equal(prediction.risk.tier, 'medium')
})


test('historical-fit match-start mode is explicit and does not present a calibrated probability', () => {
  const snap = {
    teamNames: [teamA, teamB], competitionName: 'Unknown league',
    preMatchVolume: { team1: {back: 100, lay: 20}, team2: {back: 10, lay: 3} },
    preMatchPnl: {team1: -50, team2: 75},
  }
  const prediction = predictMatchStart(snap, {mode: 'historical-fit'})
  assert.equal(prediction.timing, 'historical_fit')
  assert.equal(prediction.validation, 'in-sample')
  assert.equal(prediction.confidence.calibrated, false)
  assert.equal(prediction.confidence.pct, 'Uncalibrated')
  assert.equal(predictMatchStart({...snap, preMatchVolume: {team1: {back:0, lay:0},team2: {back:0,lay:0}}}, {mode: 'historical-fit'}), null)
})


test('empty frozen start volumes cannot be replaced by later trade flow', () => {
 const snap={teamNames:[teamA,teamB],preMatchVolume:{team1:{back:0,lay:0},team2:{back:0,lay:0}},teams:{[teamA]:{trades:[{type:'back',size:10000,price:1.01,updatedAt:999}]},[teamB]:{trades:[]}}}
 assert.equal(predictMatchStart(snap),null)
})


test('normal match-start and backend agree for every retained match and league', async () => {
  const {readFileSync} = await import('node:fs')
  const {createRequire} = await import('node:module')
  const require = createRequire(import.meta.url)
  const {predictMatchWinner} = require('../../../server/utils/matchWinnerPredictor.js')
  const records = JSON.parse(readFileSync(new URL('../../../server/data/match_dataset.json', import.meta.url))).records
  for (const r of records) {
    const snapshot = {...r.snapshot, competitionName: r.competitionName}
    const backend = predictMatchWinner(snapshot), frontend = predictMatchStart(snapshot)
    assert.equal(frontend?.winnerName, backend?.winner, `Different picks: ${r.matchId}`)
    assert.equal(frontend?.algorithmId, backend?.algorithmId)
    if (frontend) assert.equal(frontend.modelScope, 'rules')
  }
})

test('an obsolete algorithm lock is discarded while the current algorithm stays locked', () => {
  const current = {winnerName: teamA, predictorVersion: 'normal-v3', algorithmId: 'league-a'}
  const obsolete = {winnerName: teamB, predictorVersion: 'historical-v2', algorithmId: 'league-b'}
  assert.equal(lockMatchStartPrediction(current, obsolete).winnerName, teamA)
  assert.equal(lockMatchStartPrediction({...current, winnerName: teamB}, current).winnerName, teamA)
})

test('a changed league profile invalidates a previous prediction lock', () => {
  const current = { winnerName: teamA, predictorVersion: 'v5', algorithmId: 'league-a', profileVersion: 'profile-new' }
  const previous = { ...current, winnerName: teamB, profileVersion: 'profile-old' }
  assert.equal(lockMatchStartPrediction(current, previous).winnerName, teamA)
  assert.equal(lockMatchStartPrediction({ ...current, winnerName: teamB }, current).winnerName, teamA)
})

test('higher positive in-play P/L overrides pre-match totals while live, when flagged, and after completion', () => {
  const base = {
    competitionName: 'European Cricket Series',
    teamNames: ['Brescia Lions', 'Roma Gladiators'],
    preMatchTotalBets: { team1: 284572.03, team2: 284529.03 },
    inPlayPnl: { team1: -79.66, team2: 84.49 },
  }
  assert.equal(predictMatchStart({ ...base, inPlay: true }).winnerName, 'Roma Gladiators')
  assert.equal(predictMatchStart({ ...base, inPlay: false, status: 'ended' }).winnerName, 'Roma Gladiators')
  assert.equal(predictMatchStart({ ...base, inPlay: false, useInPlayPnl: true }).winnerName, 'Roma Gladiators')
  assert.equal(predictMatchStart({ ...base, inPlay: false, status: 'cancelled' }).winnerName, 'Brescia Lions')
})

test('pre-match ledger exposure overrides an opposing in-play pick and stale lock', () => {
  const startTime = Date.parse('2026-11-29T08:00:00Z')
  const snapshot = {
    sport: 'cricket',
    competitionName: 'One Day Internationals',
    teamNames: ['Australia', 'England'],
    startTime,
    status: 'live',
    inPlay: true,
    inPlayPnl: { team1: -1000, team2: 1000 },
    preMatchExposure: {
      team1: { backStake: 77.6, layStake: 0, backExposure: 77.6, layExposure: 0 },
      team2: { backStake: 100, layStake: 100, backExposure: 15.78, layExposure: 0 },
    },
    preMatchPeriod: {
      volume: { team1: { back: 77.6, lay: 0 }, team2: { back: 100, lay: 100 } },
    },
    teams: {
      Australia: { trades: [{ type: 'lay', price: 2, size: 10000, updatedAt: startTime + 1000 }] },
      England: { trades: [{ type: 'back', price: 2, size: 10000, updatedAt: startTime + 1000 }] },
    },
  }

  const prediction = predictMatchStart(snapshot)
  assert.equal(prediction.winnerName, 'Australia')
  assert.equal(prediction.preMatchBookieExposureEvidence.team1, -77.6)
  assert.ok(Math.abs(prediction.preMatchBookieExposureEvidence.team2 - 61.82) < 1e-8)
  assert.equal(prediction.signals[0].label, 'Pre-match Bookie Exposure odd wise')
  assert.equal(lockMatchStartPrediction(prediction, { winnerName: 'England' }, { inPlay: true }).winnerName, 'Australia')
})
