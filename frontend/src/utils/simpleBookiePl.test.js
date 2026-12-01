import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { calcSimpleBookiePl, getSimpleBookiePl, getLiveInPlayPeriodPnl, getLastThreeMinBetsPnl, calcPnL, calcPnLByLevel, calcPnLDetailed, subtotalBySelection, getCounterpartyBookieScenarios, getPreMatchCounterpartyBookieScenarios } from './bookiePl.js'
import { capturePreMatchExposure } from '../../../server/utils/preMatchExposure.mjs'
const start = Date.parse('2026-11-01T08:00:00Z')
const trade = (type, size, price, time) => ({ type, size, price, updatedAt: time })
const fixture = () => ({
  teamNames: ['A', 'B'], startTime: start, serverTime: start + 600000, tradesComplete: true,
  teams: {
    A: { trades: [trade('back', 100, 3, start - 1), trade('lay', 20, 4, start - 1), trade('lay', 5, 3, start), trade('back', 10, 2.5, start + 420000)] },
    B: { trades: [trade('back', 30, 5, start - 1), trade('lay', 50, 2, start - 1), trade('back', 30, 5, start + 600000), trade('lay', 10, 2, start + 600000)] }
  }
})

test('simple P/L is own Lay STAKE minus own Back exposure, independent of other stakes and Lay liability', () => {
  assert.equal(calcSimpleBookiePl(200, 20), -180)
  const snap = fixture()
  assert.equal(getSimpleBookiePl(snap, 'A', 'B').pl1, -190)
  snap.teams.B.trades = [trade('lay', 99999, 99, start - 1)]
  assert.equal(getSimpleBookiePl(snap, 'A', 'B').pl1, -190)
})

test('overview keeps original provider simplePL and falls back to the identical raw-field formula', () => {
  const snap = fixture(); snap.deepMetrics = { simplePL: { team1_win: 123, team2_win: -456 }, raw: { A_back_expo: 200, A_lay_stake: 20 } }
  assert.equal(getSimpleBookiePl(snap, 'A', 'B').pl1, 123)
  delete snap.deepMetrics.simplePL
  assert.equal(getSimpleBookiePl(snap, 'A', 'B').pl1, -180)
  delete snap.deepMetrics
  assert.equal(getSimpleBookiePl(snap, 'A', 'B').pl1, -190)
})

test('pre-match, in-play and last 3 minutes use the same formula on their respective trades', () => {
  const snap = fixture()
  snap.preMatchPnl = { team1: 999, team2: 999 }; snap.inPlayPnl = { team1: 888, team2: 888 }; snap.threeMinPnl = { team1: 777, team2: 777 }
  const pre = getSimpleBookiePl(snap, 'A', 'B', null, { period: 'pre' })
  const live = getSimpleBookiePl(snap, 'A', 'B', null, { period: 'live' })
  const recent = getSimpleBookiePl(snap, 'A', 'B', null, { period: '3min' })
  assert.deepEqual(pre.byName, { A: -180, B: -70 })
  assert.deepEqual(live.byName, { A: -10, B: -110 })
  assert.deepEqual(recent.byName, { A: -15, B: -110 })
  assert.equal(pre.pl1 + live.pl1, getSimpleBookiePl(snap, 'A', 'B').pl1)
})

test('locked captures use their frozen exposure and stake after history rolls away and the formula is updated', () => {
  const snap = capturePreMatchExposure(fixture(), null, { now: start + 600000 })
  snap.preMatchCapture.pnl = { team1: 999999, team2: 999999 }
  snap.teams = { A: { trades: [] }, B: { trades: [] } }
  const pre = getSimpleBookiePl(snap, 'A', 'B', null, { period: 'pre' })
  assert.deepEqual(pre.byName, { A: -180, B: -70 })
  const restored = capturePreMatchExposure({ ...snap, serverTime: start + 3600000 }, snap, { now: start + 3600000 })
  assert.deepEqual(restored.preMatchCapture.pnl, { team1: -180, team2: -70 })
  assert.equal(restored.preMatchCapture.lockedAt, start + 600000)
})

test('pre-match formula rejects old locks made from live data and never copies overview P/L', () => {
  const snap = fixture()
  snap.deepMetrics = { simplePL: { team1_win: 1000000, team2_win: 2000000 } }
  const contaminated = capturePreMatchExposure(snap, null, { now: start + 600000 }).preMatchCapture
  contaminated.version = 1; contaminated.mode = 'after-start'; contaminated.exposure.team1.backExposure = 999999
  snap.preMatchCapture = contaminated
  assert.deepEqual(getSimpleBookiePl(snap, 'A', 'B', null, { period: 'pre' }).byName, { A: -180, B: -70 })
  snap.teams.A.trades = snap.teams.A.trades.filter(row => row.updatedAt >= start)
  snap.teams.B.trades = snap.teams.B.trades.filter(row => row.updatedAt >= start)
  const resolved = capturePreMatchExposure(snap, contaminated, { now: start + 600000 })
  assert.equal(resolved.preMatchCapture.state, 'waiting')
  assert.deepEqual(getSimpleBookiePl(resolved, 'A', 'B', null, { period: 'pre' }).byName, { A: null, B: null })
  assert.equal(getSimpleBookiePl(snap, 'A', 'B').pl1, 1000000)
})

test('each tab uses its own reported Lay stake with its own priced Back exposure', () => {
  const snap = fixture()
  snap.preMatchVolume = { team1: { back: 100, lay: 40 }, team2: { back: 30, lay: 60 } }
  snap.inPlayVolume = { team1: { back: 10, lay: 12 }, team2: { back: 30, lay: 15 } }
  snap.threeMinVolume = { team1: { back: 10, lay: 2 }, team2: { back: 30, lay: 3 } }
  assert.deepEqual(getSimpleBookiePl(snap, 'A', 'B', null, { period: 'pre' }).byName, { A: -160, B: -60 })
  assert.deepEqual(getSimpleBookiePl(snap, 'A', 'B', null, { period: 'live' }).byName, { A: -3, B: -105 })
  assert.deepEqual(getSimpleBookiePl(snap, 'A', 'B', null, { period: '3min' }).byName, { A: -13, B: -117 })
})

test('future trades and pre-kickoff entries cannot leak into the 3-minute live window', () => {
  const snap = fixture(); snap.serverTime = start + 120000
  snap.teams.A.trades = [trade('lay', 25, 2, start - 1), trade('back', 10, 3, start), trade('lay', 999, 9, start + 120001)]
  assert.equal(getSimpleBookiePl(snap, 'A', 'B', null, { period: '3min' }).pl1, -20)
})

test('missing prices, timestamps, scopes and ledgers stay unavailable rather than borrowing current P/L', () => {
  for (const corrupt of [s => delete s.teams.A.trades, s => delete s.teams.A.trades[0].updatedAt,
  s => s.teams.A.trades[2].price = 1, s => delete s.startTime, s => delete s.serverTime]) {
    const snap = fixture(); corrupt(snap); snap.deepMetrics = { simplePL: { team1_win: 12345 } }
    assert.equal(getSimpleBookiePl(snap, 'A', 'B', null, { period: 'live' }).pl1, null)
  }
  for (const [a, b] of [[null, 20], [200, undefined], [-1, 20], [200, ''], [Infinity, 20]]) assert.equal(calcSimpleBookiePl(a, b), null)
})

test('Draw ordering keeps every selection P/L attached to its own stakes and matched prices', () => {
  const snap = fixture(); snap.teamNames = ['B', 'The Draw', 'A']; snap.teams['The Draw'] = { trades: [trade('back', 10, 5, start - 1), trade('lay', 5, 9, start - 1)] }
  const result = getSimpleBookiePl(snap, 'A', 'B', 'The Draw', { period: 'pre' })
  assert.deepEqual(result.byName, { A: -180, B: -70, 'The Draw': -35 })
})

test('original overview formula reproduces the saved provider raw fields', () => {
  const data = JSON.parse(readFileSync(new URL('../../../server/data/match_dataset.json', import.meta.url)))
  let checked = 0
  for (const { snapshot: snap } of data.records) {
    if (!snap?.deepMetrics?.simplePL || !snap.deepMetrics.raw) continue
    for (const [field, prefix] of [['team1_win', 'A'], ['team2_win', 'B']]) {
      const expected = calcSimpleBookiePl(snap.deepMetrics.raw[`${prefix}_back_expo`], snap.deepMetrics.raw[`${prefix}_lay_stake`])
      if (expected == null || snap.deepMetrics.simplePL[field] == null) continue
      assert.ok(Math.abs(expected - snap.deepMetrics.simplePL[field]) < .00001)
      checked++
    }
  }
  assert.ok(checked > 100)
})

test('live in-play period P/L uses live simplePL minus preMatchPnl when in-play/ended for match odds', () => {
  assert.deepEqual(
    getLiveInPlayPeriodPnl({
      totalPnlValues: [185360.81, -5076.25],
      preMatchPnlValues: [8598.39, -6175.77],
      inPlayPnlValues: [35099.41, -28725.06],
      isToss: false,
      isLiveOrEnded: true,
    }).map(v => Number(v.toFixed(2))),
    [176762.42, 1099.52],
  )
  // Upcoming matches and toss markets keep provider inPlayPnl
  assert.deepEqual(
    getLiveInPlayPeriodPnl({
      totalPnlValues: [1000, -500],
      preMatchPnlValues: [800, -400],
      inPlayPnlValues: [10, -20],
      isToss: false,
      isLiveOrEnded: false,
    }),
    [10, -20],
  )
  assert.deepEqual(
    getLiveInPlayPeriodPnl({
      totalPnlValues: [1000, -500],
      preMatchPnlValues: [800, -400],
      inPlayPnlValues: [10, -20],
      isToss: true,
      isLiveOrEnded: true,
    }),
    [10, -20],
  )
})

test('last 3 minutes P/L computes from trailing 3-minute bets and falls back when none exist', () => {
  const base = fixture()
  base.serverTime = start + 420000
  base.threeMinPnl = { team1: 777, team2: 888 }
  // At start+420s, trailing 3m [240s, 420s] only contains A back 10 @ 2.5 (-15) and B empty (0)
  assert.deepEqual(getLastThreeMinBetsPnl(base, 'A', 'B'), [-15, 0])

  // Historical ended snapshot with no trades inside [asOf - 180s, asOf] preserves provider threeMinPnl
  base.serverTime = start + 1200000
  assert.deepEqual(getLastThreeMinBetsPnl(base, 'A', 'B'), [777, 888])
})

test('calcPnL and calcPnLByLevel compute takers vs bookie counterparty P/L including multi-way markets', () => {
  const rough = calcPnL([
    { name: 'Dubai Capitals', back: 2481231.12, lay: 3627924.89, price: 1.68 },
    { name: 'Gulf Giants', back: 5061610.64, lay: 2767941.63, price: 2.44 },
  ])
  assert.equal(rough.length, 2)
  assert.ok(Math.abs(rough[0].takers + 3073420.89) < 0.5)
  assert.ok(Math.abs(rough[0].bookie - 3073420.89) < 0.5)
  assert.ok(Math.abs(rough[1].takers - 4449577.14) < 0.5)
  assert.ok(Math.abs(rough[1].bookie + 4449577.14) < 0.5)

  const byLevel = calcPnLByLevel([
    { name: 'Team A', levels: [{ price: 2.0, back: 100, lay: 40 }, { price: 1.5, back: 60, lay: 20 }] },
    { name: 'Team B', levels: [{ price: 3.0, back: 50, lay: 10 }] },
    { name: 'The Draw', levels: [{ price: 5.0, back: 10, lay: 5 }] },
  ])
  assert.equal(byLevel.length, 3)
  // A wins: +(100*1 - 40*1) + (60*0.5 - 20*0.5) + (-50+10) + (-10+5) = 60 + 20 - 40 - 5 = 35 takers => -35 bookie
  assert.equal(byLevel[0].takers, 35)
  assert.equal(byLevel[0].bookie, -35)

  const snap = fixture()
  const scenarios = getCounterpartyBookieScenarios(snap, ['A', 'B'])
  assert.equal(scenarios.mode, 'levels')
  assert.equal(scenarios.rows.length, 2)
  assert.equal(scenarios.rows[0].takers, -scenarios.rows[0].bookie)

  const detailedInput = [
    {
      name: 'Dubai Capitals', levels: [
        { price: 1.96, back: 976.20, lay: 0 },
        { price: 1.97, back: 25.94, lay: 0 },
        { price: 2.00, back: 24.27, lay: 39.55 },
        { price: 2.04, back: 0, lay: 756.20 },
      ]
    },
    {
      name: 'Gulf Giants', levels: [
        { price: 1.96, back: 847.82, lay: 0 },
        { price: 1.97, back: 110.10, lay: 0 },
        { price: 2.00, back: 74.22, lay: 0 },
        { price: 2.04, back: 0, lay: 821.00 },
      ]
    },
  ]
  const detailed0 = calcPnLDetailed(detailedInput, 0)
  const detailed2 = calcPnLDetailed(detailedInput, 0.02)
  assert.equal(detailed0.length, 2)
  assert.equal(detailed0[0].rows.length, 8)
  const dubaiRow0 = detailed0[0].rows[0]
  assert.ok(Math.abs(dubaiRow0.bookiePnL - -(976.20 * 0.96)) < 0.01)
  const subs = subtotalBySelection(detailed0[0].rows)
  assert.ok(Math.abs(subs['Dubai Capitals'] + subs['Gulf Giants'] - detailed0[0].bookieTotal) < 0.01)
  if (detailed0[0].bookieTotal > 0) assert.ok(Math.abs(detailed2[0].bookieTotal - detailed0[0].bookieTotal * 0.98) < 0.01)
  if (detailed0[1].bookieTotal > 0) assert.ok(Math.abs(detailed2[1].bookieTotal - detailed0[1].bookieTotal * 0.98) < 0.01)

  // Single-sided toss market still computes per-odd levels when allowSingleSideLevels is enabled
  const singleSideToss = {
    teamNames: ['Namibia', 'South Africa'],
    teams: {
      Namibia: { trades: [{ type: 'back', price: 2, size: 100 }, { type: 'lay', price: 2, size: 20 }] },
      'South Africa': { trades: [] },
    },
  }
  assert.equal(getCounterpartyBookieScenarios(singleSideToss, ['Namibia', 'South Africa']).mode, 'unavailable')
  const tossRes = getCounterpartyBookieScenarios(singleSideToss, ['Namibia', 'South Africa'], {}, { allowSingleSideLevels: true })
  assert.equal(tossRes.mode, 'levels')
  assert.equal(tossRes.rows[0].bookie, -80)
  assert.equal(tossRes.rows[1].bookie, 80)

  // Pre-match Bookie Exposure excludes in-play trades (< startTime only)
  const preLevels = getPreMatchCounterpartyBookieScenarios(snap, ['A', 'B'])
  assert.equal(preLevels.mode, 'levels')
  // Pre-match trades on A: back 100@3 (takers +200 if A wins, -100 if B), lay 20@4 (-60 if A, +20 if B)
  // Pre-match trades on B: back 30@5 (-30 if A, +120 if B), lay 50@2 (+50 if A, -50 if B)
  // A wins => takers = 200 - 60 - 30 + 50 = 160 => bookie = -160
  // B wins => takers = -100 + 20 + 120 - 50 = -10 => bookie = +10
  assert.equal(preLevels.rows[0].bookie, -160)
  assert.equal(preLevels.rows[1].bookie, 10)

  // Pre-match ledger fallback when pre-match trades rolled off after kickoff
  const preLedger = getPreMatchCounterpartyBookieScenarios({
    teamNames: ['A', 'B'],
    startTime: start,
    teams: { A: { trades: [trade('back', 999, 2, start + 5000)] }, B: { trades: [trade('back', 999, 2, start + 5000)] } },
    preMatchVolume: { team1: { back: 100, lay: 20 }, team2: { back: 30, lay: 50 } },
    preMatchTotalBets: { team1: 250, team2: 140 }, // backExp A = 250-50 = 200, backExp B = 140-20 = 120
    preMatchPnl: { team1: -160, team2: 10 },       // layExp A = -160+200-30+50 = 60, layExp B = 10+120-100+20 = 50
  }, ['A', 'B'])
  assert.equal(preLedger.mode, 'exposure')
  assert.equal(preLedger.rows[0].bookie, -160)
  assert.equal(preLedger.rows[1].bookie, 10)

  // Pre-match estimate fallback when only preMatchVolume and quotes exist
  const preEst = getPreMatchCounterpartyBookieScenarios({
    teamNames: ['A', 'B'],
    preMatchVolume: { team1: { back: 100, lay: 0 }, team2: { back: 0, lay: 50 } },
  }, ['A', 'B'], { A: 2, B: 2 })
  assert.equal(preEst.mode, 'estimate')
  assert.equal(preEst.rows[0].bookie, -150)
  assert.equal(preEst.rows[1].bookie, 150)
})
