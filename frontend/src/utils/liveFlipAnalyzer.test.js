import test from 'node:test'
import assert from 'node:assert/strict'
import { processTeamData } from './selectionVolume.js'
import { analyzeLadderPressure, analyzeLiveFlip, buildOddsZoneProfile, computeRollingWindows } from './liveFlipAnalyzer.js'

const now = Date.parse('2026-12-12T10:00:00Z')
const min = 60_000

test('detects 10x -> 2x fake drift / bookie recovery bounce cleanly', () => {
  const t1 = 'India'
  const t2 = 'New Zealand'
  const snapshot = {
    teamNames: [t1, t2],
    serverTime: now,
    inPlay: true,
    teams: {
      [t1]: {
        trades: [
          { type: 'back', price: 1.12, size: 300_000, updatedAt: now - 20 * min },
          { type: 'back', price: 1.18, size: 120_000, updatedAt: now - 10 * min },
          { type: 'lay', price: 1.55, size: 12_000, updatedAt: now - 4 * min },
          { type: 'back', price: 1.88, size: 55_000, updatedAt: now - 90_000 },
          { type: 'back', price: 1.76, size: 38_000, updatedAt: now - 25_000 },
        ],
      },
      [t2]: {
        trades: [
          { type: 'back', price: 9.8, size: 22_000, updatedAt: now - 20 * min },
          { type: 'back', price: 6.4, size: 8_000, updatedAt: now - 4 * min },
          { type: 'back', price: 2.25, size: 1_500, updatedAt: now - 100_000 },
          { type: 'lay', price: 2.08, size: 14_000, updatedAt: now - 50_000 },
          { type: 'lay', price: 2.06, size: 9_000, updatedAt: now - 20_000 },
        ],
      },
    },
    runners: [
      {
        runnerName: t1,
        back: 1.75,
        lay: 1.77,
        ex: {
          availableToBack: [{ price: 1.75, size: 4_000 }],
          availableToLay: [{ price: 1.77, size: 35_000 }, { price: 1.8, size: 25_000 }],
        },
      },
      {
        runnerName: t2,
        back: 2.06,
        lay: 2.1,
        ex: {
          availableToBack: [{ price: 2.06, size: 28_000 }, { price: 2.0, size: 22_000 }],
          availableToLay: [{ price: 2.1, size: 3_500 }],
        },
      },
    ],
  }

  const t1Graph = processTeamData(t1, snapshot.teams[t1], snapshot.runners[0])
  const t2Graph = processTeamData(t2, snapshot.teams[t2], snapshot.runners[1])

  const result = analyzeLiveFlip({
    snapshot,
    t1,
    t2,
    t1Graph,
    t2Graph,
    t1Odds: { back: 1.75, lay: 1.77 },
    t2Odds: { back: 2.06, lay: 2.1 },
    bookiePl1: 140_000,
    bookiePl2: -195_000,
  })

  assert.equal(result.anchor.name, t1)
  assert.equal(result.challenger.name, t2)
  assert.equal(result.driftedFromLongshot, true)
  assert.equal(result.verdictCode, 'TRAP_BOUNCE')
  assert.ok(result.bounceRiskPct >= 60, `Expected bounce risk >= 60, got ${result.bounceRiskPct}`)
  assert.equal(result.headingLowTeam.name, t1)
  assert.ok(result.reasons.length >= 2)
  assert.match(result.headline, /Fake Drop/)
  assert.equal(result.rateMove.lowTeam, t1)
  assert.equal(result.winnerLean.teamName, t1)
  assert.equal(result.actionGuide.tone, 'bounce')
})

test('detects genuine 10x -> 1.8x favourite flip when heavy recent Back load absorbs tight odds', () => {
  const t1 = 'Sydney Sixers'
  const t2 = 'Perth Scorchers'
  const snapshot = {
    teamNames: [t1, t2],
    serverTime: now,
    inPlay: true,
    teams: {
      [t1]: {
        trades: [
          { type: 'back', price: 1.15, size: 240_000, updatedAt: now - 15 * min },
          { type: 'lay', price: 1.85, size: 22_000, updatedAt: now - 120_000 },
          { type: 'lay', price: 2.12, size: 34_000, updatedAt: now - 40_000 },
        ],
      },
      [t2]: {
        trades: [
          { type: 'back', price: 8.6, size: 15_000, updatedAt: now - 15 * min },
          { type: 'back', price: 2.24, size: 42_000, updatedAt: now - 140_000 },
          { type: 'back', price: 2.02, size: 58_000, updatedAt: now - 85_000 },
          { type: 'back', price: 1.86, size: 66_000, updatedAt: now - 35_000 },
          { type: 'back', price: 1.82, size: 48_000, updatedAt: now - 10_000 },
          { type: 'lay', price: 1.9, size: 12_000, updatedAt: now - 50_000 },
        ],
      },
    },
    runners: [
      {
        runnerName: t1,
        back: 2.14,
        lay: 2.18,
        ex: {
          availableToBack: [{ price: 2.14, size: 26_000 }],
          availableToLay: [{ price: 2.18, size: 4_000 }],
        },
      },
      {
        runnerName: t2,
        back: 1.81,
        lay: 1.83,
        ex: {
          availableToBack: [{ price: 1.81, size: 5_000 }],
          availableToLay: [{ price: 1.83, size: 42_000 }],
        },
      },
    ],
  }

  const t1Graph = processTeamData(t1, snapshot.teams[t1], snapshot.runners[0])
  const t2Graph = processTeamData(t2, snapshot.teams[t2], snapshot.runners[1])

  const result = analyzeLiveFlip({
    snapshot,
    t1,
    t2,
    t1Graph,
    t2Graph,
    t1Odds: { back: 2.14, lay: 2.18 },
    t2Odds: { back: 1.81, lay: 1.83 },
    bookiePl1: 60_000,
    bookiePl2: -90_000,
  })

  assert.equal(result.verdictCode, 'FLIP_CONFIRMED')
  assert.ok(result.flipScore >= 64, `Expected flipScore >= 64, got ${result.flipScore}`)
  assert.equal(result.headingLowTeam.name, t2)
  assert.ok(result.challenger.zones.under230Pct > 85)
  assert.match(result.headline, /Real Flip/)
  assert.equal(result.rateMove.lowTeam, t2)
  assert.equal(result.winnerLean.teamName, `${t1} (Bookie)`)
  assert.equal(result.winnerLean.edgeLabel, 'Bookie Risk · Flip Threat')
  assert.equal(result.actionGuide.tone, 'flip')
})

test('builds accurate odds-zone concentration and rolling windows across paused matches', () => {
  const zones = buildOddsZoneProfile([
    { price: 1.15, back: 600, lay: 200, traded: 800 },
    { price: 1.75, back: 100, lay: 100, traded: 200 },
    { price: 2.4, back: 80, lay: 20, traded: 100 },
    { price: 6.0, back: 90, lay: 10, traded: 100 },
  ])
  assert.equal(zones.totalTraded, 1200)
  assert.equal(zones.byKey.ultraLow.total, 800)
  assert.equal(Math.round(zones.byKey.ultraLow.pctOfTeam), 67)
  assert.equal(zones.peakPrice, 1.15)
  assert.equal(zones.under230Total, 1000)

  const windows = computeRollingWindows([
    { timestamp: now - 4 * min, price: 3.0, volume: 100, backVol: 100, layVol: 0 },
    { timestamp: now - 2 * min, price: 2.5, volume: 200, backVol: 150, layVol: 50 },
    { timestamp: now - 20_000, price: 2.0, volume: 300, backVol: 250, layVol: 50 },
  ], now)
  assert.equal(windows['1m'].totalVol, 300)
  assert.equal(windows['3m'].totalVol, 500)
  assert.equal(windows['5m'].totalVol, 600)
  assert.ok(windows['1m'].surgeVs5m > 2)
})

test('falls back to provider 3m metrics cleanly when trades lack timestamps', () => {
  const snapshot = {
    teamNames: ['Alpha', 'Beta'],
    inPlay: true,
    threeMinVolume: {
      team1: { back: 1200, lay: 300, total: 1500 },
      team2: { back: 500, lay: 2000, total: 2500 },
    },
    threeMinPnl: { team1: -400, team2: 650 },
    teams: {
      Alpha: { trades: [{ type: 'back', price: 1.25, size: 4000 }] },
      Beta: { trades: [{ type: 'lay', price: 3.8, size: 1200 }] },
    },
  }
  const t1Graph = processTeamData('Alpha', snapshot.teams.Alpha)
  const t2Graph = processTeamData('Beta', snapshot.teams.Beta)
  const result = analyzeLiveFlip({
    snapshot,
    t1: 'Alpha',
    t2: 'Beta',
    t1Graph,
    t2Graph,
    t1Odds: { back: 1.25, lay: 1.26 },
    t2Odds: { back: 3.8, lay: 3.9 },
  })
  assert.equal(result.useProvider3m, true)
  assert.equal(result.rollingComparison.find(r => r.key === '3m').team1.backVol, 1200)
  assert.equal(result.rollingComparison.find(r => r.key === '3m').team2.layVol, 2000)
})

test('ladder pressure distinguishes back-floor support from lay-wall ceiling', () => {
  const strongSupport = analyzeLadderPressure(
    [
      { price: 1.98, back: 500, lay: 0 },
      { price: 2.0, back: 0, lay: 12000 },
    ],
    { back: 1.98, lay: 2.0 },
    { backVol: 8000, layVol: 1500 },
  )
  const strongCeiling = analyzeLadderPressure(
    [
      { price: 1.98, back: 18000, lay: 0 },
      { price: 2.0, back: 0, lay: 400 },
    ],
    { back: 1.98, lay: 2.0 },
    { backVol: 1000, layVol: 9000 },
  )
  assert.ok(strongSupport.lowGoingScore > 75)
  assert.ok(strongCeiling.lowGoingScore < 25)
})

test('Asli Book stays on Bookie Profit Side even when other team has higher matched volume churn', () => {
  const snapshot = {
    teamNames: ['Team A', 'Team B'],
    inPlay: true,
    deepMetrics: { totals: { team1: 120_000, team2: 40_000 } },
    teams: {
      'Team A': {
        trades: [
          { type: 'back', price: 2.0, size: 70_000, updatedAt: now - 5 * min },
          { type: 'lay', price: 2.02, size: 10_000, updatedAt: now - min },
        ],
      },
      'Team B': {
        trades: [
          { type: 'back', price: 1.98, size: 150_000, updatedAt: now - 5 * min },
          { type: 'lay', price: 2.0, size: 150_000, updatedAt: now - min },
        ],
      },
    },
  }
  const t1Graph = processTeamData('Team A', snapshot.teams['Team A'])
  const t2Graph = processTeamData('Team B', snapshot.teams['Team B'])
  const result = analyzeLiveFlip({
    snapshot,
    t1: 'Team A',
    t2: 'Team B',
    t1Graph,
    t2Graph,
    t1Odds: { back: 1.98, lay: 2.0 },
    t2Odds: { back: 1.98, lay: 2.0 },
    bookieScenarios: {
      mode: 'levels',
      rows: [
        { winner: 'Team A', bookie: 80_000 },
        { winner: 'Team B', bookie: -120_000 },
      ],
    },
  })
  assert.equal(result.winnerLean.teamName, 'Team A')
  assert.equal(result.winnerLean.edgeLabel, 'Bookie +Profit Side')
  assert.equal(result.bookieBook.available, true)
  assert.equal(result.bookieBook.pl1, 80_000)
  assert.equal(result.bookieBook.pl2, -120_000)

  const fromArray = analyzeLiveFlip({
    snapshot,
    t1: 'Team A',
    t2: 'Team B',
    t1Graph,
    t2Graph,
    backersPnl: [{ runnerName: 'Team A', pnl: 80_000 }, { runnerName: 'Team B', pnl: -120_000 }],
  })
  assert.equal(fromArray.bookieBook.pl1, 80_000)
  assert.equal(fromArray.bookieBook.pl2, -120_000)
})

test('falls back cleanly to Match Load provider totals when Bookie P/L is unavailable', () => {
  const snapshot = {
    teamNames: ['Team A', 'Team B'],
    inPlay: true,
    teams: {
      'Team A': { trades: [{ type: 'back', price: 2.0, size: 50_000, updatedAt: now - min }] },
      'Team B': { trades: [{ type: 'back', price: 2.0, size: 50_000, updatedAt: now - min }] },
    },
  }
  const t1Graph = processTeamData('Team A', snapshot.teams['Team A'])
  const t2Graph = processTeamData('Team B', snapshot.teams['Team B'])
  const result = analyzeLiveFlip({
    snapshot,
    t1: 'Team A',
    t2: 'Team B',
    t1Graph,
    t2Graph,
    providerTotals: [300_000, 100_000],
    marketMoney: [50_000, 50_000],
  })
  assert.equal(result.bookieBook.available, false)
  assert.equal(result.winnerLean.teamName, 'Team A')
  assert.equal(result.winnerLean.edgeLabel, '75% Match Load')
  assert.equal(Math.round(result.providerMatchLoad.share1), 75)
})
