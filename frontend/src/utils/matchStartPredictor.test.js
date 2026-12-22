import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getMatchRuleDirection,
  cricketPredictionView,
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

test('odds and bets alone cannot trigger a cricket prediction', () => {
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
  assert.equal(prediction, null)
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

test('cricket view follows the live crossing and clears stale session picks', () => {
  const base = {
    competitionName: 'European Cricket Series', teamNames: [teamA, teamB], inPlay: true,
    preMatchPnl: { team1: 3, team2: -8 }, inPlayPnl: { team1: -79.66, team2: 84.49 },
  }
  const current = predictMatchStart(base)
  assert.equal(current.winnerName, teamA)
  assert.equal(current.timing, 'in_play')
  assert.equal(current.ruleDirection, 'loss')
  assert.equal(current.confidence.calibrated, false)
  assert.deepEqual(current.signals.map(s=>[s.label,s.v1,s.v2]),[
    ['Pre-match P&L','+3','-8'],['In-play P&L','-79.66','+84.49'],
  ])
  assert.deepEqual(cricketPredictionView(base).prediction, current)
  assert.equal(lockMatchStartPrediction(current, { winnerName:teamB }).winnerName, teamA)
  for(const update of [{status:'ended'}, {status:'cancelled'}, {inPlayPnl:base.preMatchPnl},
    {inPlay:false,useInPlayPnl:true}, {preMatchPnl:null}]) {
    const next=predictMatchStart({...base,...update})
    assert.equal(next,null)
    assert.equal(lockMatchStartPrediction(next,current),null)
  }
})

test('same-sign comparison follows the latest in-play readings and clears on a tie', () => {
  const input = { competitionName:'BBL', teamNames:[teamA,teamB], inPlay:true }
  const get = (team1, team2) => predictMatchStart({ ...input, inPlayPnl:{team1,team2} })
  const first = get(-100, -300)
  assert.equal(first.winnerName, teamA)
  assert.deepEqual(first.signals.map(s=>[s.label, s.v1, s.v2]), [['In-play P&L','-100','-300']])
  assert.match(first.condition, /Both negative · Higher in-play P&L/)
  const next = get(200, 400)
  assert.equal(lockMatchStartPrediction(next, first).winnerName, teamB)
  assert.equal(lockMatchStartPrediction(get(200, 200), next), null)
  assert.equal(lockMatchStartPrediction(get(0, 200), next), null)
  assert.equal(lockMatchStartPrediction(get(-200, 200), next), null)
})

test('tied league, unavailable fields and a match outside live play explain the absent pick', () => {
  const input={competitionName:'ODI',teamNames:[teamA,teamB],inPlay:true}
  assert.match(cricketPredictionView(input).message,/both in-play P&Ls/)
  assert.match(cricketPredictionView({...input,inPlayPnl:{team1:40,team2:-20}}).message,/both pre-match P&Ls/)
  assert.match(cricketPredictionView({...input,inPlay:false}).message,/live play/)
  assert.match(cricketPredictionView({...input,competitionName:'T20I'}).message,/6–6/)
  assert.match(cricketPredictionView({...input,competitionName:'Unknown'}).message,/No decided/)
  assert.match(cricketPredictionView({...input,status:'completed'}).message,/closed/)
})

test('ODI ignores the previous Lay formula and clears its previous lock', () => {
  const snap={competitionName:'ODI',teamNames:['Australia','England'],inPlay:true,
    preMatchVolume:{team1:{lay:30},team2:{lay:10}},
    preMatchPnl:{team1:-5,team2:10},inPlayPnl:{team1:500,team2:-1000}}
  assert.equal(getMatchRuleDirection(snap),'profit')
  const next=predictMatchStart(snap)
  assert.equal(next.winnerName,'Australia')
  assert.equal(next.formulaId,'pnl-negative-to-positive')
  assert.equal(lockMatchStartPrediction(next,{winnerName:'England',formulaId:'low-lay'}).winnerName,'Australia')
})
