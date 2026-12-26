import test from 'node:test'
import assert from 'node:assert/strict'
import { marketReading } from '../../../server/shared/cricketResearch.mjs'
import { marketForecast } from './marketForecast.js'

const at = Date.parse('2026-12-24T13:00:00Z')
const base = {
  teamNames: ['Alpha', 'Beta'],
  teams: { Alpha: { totalBet: 10 }, Beta: { totalBet: 30 } },
  runners: [{ name: 'Beta', back: 2.5 }, { runnerName: 'Alpha', backPrice: 1.65 }],
  advancedMetrics: { team1: { back: 60, lay: 20 }, team2: { back: 10, lay: 10 } },
  marketSignals: { prediction: { prediction: 'Beta' }, trap: { level: 'high' } },
}
const reading = (fields = {}, time = at) => marketReading({ ...base, ...fields }, time)

test('normalizes paired odds and counts opposing lays with direct backs', () => {
  const result = marketForecast(reading())
  assert.equal(result.pick, 'Alpha')
  assert.equal(result.agree, 2)
  assert.equal(result.trap, 'high')
  assert.equal(result.provider, 'Beta')
  assert.deepEqual(result.support.shares, [70, 30])
  assert.deepEqual(result.load.shares, [25, 75])
  assert.ok(Math.abs(result.odds.shares[0] - 100 * 2.5 / (1.65 + 2.5)) < 1e-8)
  assert.equal(marketForecast(reading({ marketSignals: { prediction: 'Alpha' } })).agree, 3)
})

test('no prediction from a single signal, split votes, or a narrowly balanced market', () => {
  const split = marketForecast(reading({ runners: [] }))
  assert.equal(split.pick, null)
  assert.equal(split.signals.length, 2)
  const one = marketForecast(reading({ runners: [], marketSignals: { prediction: { prediction: 'Third team' } } }))
  assert.equal(one.pick, null)
  assert.equal(one.provider, null)
  assert.equal(one.signals.length, 1)
  const close = marketForecast(reading({
    runners: [{ name: 'Alpha', back: 2.01 }, { name: 'Beta', back: 1.98 }],
    netSupport: { teamA: { netSupportValue: 48 }, teamB: { netSupportValue: 52 } },
  }))
  assert.equal(close.signals.length, 1)
  assert.equal(close.pick, null)
})

test('related support metrics count once and zero or invalid measurements cannot cast votes', () => {
  const trueMarketLoad = { team1: { totalSupport: 0 }, team2: { totalSupport: 0 }, heavierSide: 'Alpha' }
  const netSupport = { teamA: { netSupportValue: '20' }, teamB: { netSupportValue: '80' } }
  const result = marketForecast(reading({ trueMarketLoad, netSupport, runners: [] }))
  assert.equal(result.pick, 'Beta')
  assert.equal(result.support.label, 'Net support')
  assert.equal(result.signals.length, 2)
  const unavailable = marketForecast(reading({
    trueMarketLoad, advancedMetrics: null, runners: [], teams: {},
    netSupport: { teamA: { netSupportValue: -5 }, teamB: { netSupportValue: 20 } },
    marketSignals: { supportConfidence: 100, moreBettedTeam: 'Alpha', riskTeam: 'Alpha' },
  }))
  assert.equal(unavailable.signals.length, 0)
  assert.equal(unavailable.support, null)
  assert.equal(unavailable.load, null)
  assert.equal(unavailable.pick, null)
})

test('requires consistent quotes or two timely back trades from the selected reading', () => {
  const ladder = (price, updatedAt, size = 10) => ({ trades: [{ price, updatedAt, type: 'back', size }] })
  const tradeReading = (time, price = 2.5, size = 10) => reading({
    runners: [], advancedMetrics: null, teams: { Alpha: ladder(1.65, at - 1000), Beta: ladder(price, time, size) },
  }, new Date(at).toISOString())
  assert.equal(marketForecast(tradeReading(at)).odds.side, 0)
  assert.equal(marketForecast(tradeReading(at + 1)).odds, null)
  assert.equal(marketForecast(tradeReading(at - 301000)).odds, null)
  assert.equal(marketForecast(tradeReading(at, 1.1)).odds, null)
  assert.equal(marketForecast(tradeReading(at, 2.5, 0)).odds, null)
  const mismatch = reading({ runners: [], teams: { Alpha: ladder(1.65, at), Beta: ladder(2.5, at) } })
  assert.equal(marketForecast(mismatch).mismatch, true)
  assert.equal(marketForecast(mismatch).support, null)
  assert.equal(marketForecast(mismatch).odds, null)
})

test('movement follows team names and excludes current, future and unrelated checkpoints', () => {
  const prev = { ...reading({ teamNames: ['Beta', 'Alpha'] }, at - 30000), stage: 'T3' }
  const future = { ...reading({}, at + 2000), stage: 'T6' }
  const unrelated = { ...reading({ teamNames: ['West', 'East'] }, at - 1000), stage: 'T4' }
  const selected = { ...reading(), stage: 'T5' }
  const result = marketForecast(selected, [future, unrelated, selected, prev])
  assert.equal(result.pick, 'Alpha')
  assert.deepEqual(result.change, { stage: 'T3', team: 'Alpha', points: 40 })
  assert.equal(marketForecast(prev, [future, selected, prev]).change, null)
  assert.equal(marketForecast({ ...selected, actualWinner: 'Beta', aiPrediction: { winner: 'Beta' } }).pick, 'Alpha')
  assert.equal(marketForecast(reading({netSupport: {teamA:{netSupportValue: 30},teamB:{netSupportValue: 70}}}),[prev]).change, null)
})

test('abstains for draw markets even when the draw is only in the runner list', () => {
  for (const row of [reading({ teamNames: ['Alpha', 'Beta', 'Draw'] }),
    reading({ runners: [...base.runners, { name: 'The Draw' }] }),
    reading({ teams: { ...base.teams, Draw: {} } }), reading({ teamNames: [] })]) {
    assert.equal(marketForecast(row).pick, null)
    assert.equal(marketForecast(row).unsupported, true)
  }
})

const trade = (price, size, ms, type = 'back') => ({ price, size, updatedAt: at + ms, type })
const priceMoves = {
  Alpha: { trades: [trade(1.65, 50000, -50, 'lay'), trade(2, 25000, -100)] },
  Beta: { trades: [trade(1.90, 10000, -120), trade(2.5, 15000, -50, 'lay')] },
}
const scoreReading = (teams = priceMoves) => reading({ teams, advancedMetrics: null })

test('Combined Score uses each side’s own matched share and never votes on the market pick', () => {
  const row = reading({ teams: priceMoves, advancedMetrics: {
    team1: { back: 25000, lay: 50000 }, team2: { back: 10000, lay: 15000 },
  } })
  const result = marketForecast(row)
  const { sides, leader } = result.combined.latest
  assert.equal(leader, 0)
  assert.deepEqual(sides.map(s => s.share), [75, 25])
  assert.equal(sides[0].score.toFixed(2), '39.77')
  assert.equal(sides[1].score, 0)
  assert.equal(result.pick, 'Beta')
  assert.equal(result.agree, 2)
  assert.equal(result.signals.length, 3)
})

test('pre-match excludes the start instant and latest stops at the selected checkpoint', () => {
  const teams = {
    Alpha: { trades: [...priceMoves.Alpha.trades, trade(2.5, 5000, -10)] },
    Beta: { trades: [trade(1.6, 20000, -10), ...priceMoves.Beta.trades, trade(9, 999999, 1)] },
  }
  const row = scoreReading(teams)
  const { pre, latest } = marketForecast(row, [], at - 10).combined
  assert.deepEqual(pre, marketForecast(scoreReading()).combined.latest)
  assert.equal(latest.leader, 1)
  assert.equal(latest.sides[1].current, 1.6)
  assert.equal(latest.sides[1].share, 36)
  const checkpoint = { ...row, start: at - 10, stage: 'T6' }
  assert.deepEqual(marketForecast(checkpoint, [reading({}, at + 5000)], at + 500).combined.pre, pre)
})

test('Combined Score distinguishes missing or conflicting data from genuine zeroes and ties', () => {
  const alpha = trades => marketForecast(scoreReading({ ...priceMoves, Alpha: { trades } })).combined.latest
  const trades = priceMoves.Alpha.trades
  assert.equal(alpha([trades[0]]), null)
  assert.equal(alpha([...trades, trade(2.1, 1, -100)]), null)
  assert.equal(alpha([...trades, trade(1.7, 1, -50)]), null)
  assert.equal(alpha([...trades, trade(1.65, 1, -50)]).leader, 0)
  assert.equal(marketForecast(reading({ teams: priceMoves })).combined.latest, null)
  const flat = alpha([trade(2, 3, -100), trade(2, 2, -20)])
  assert.equal(flat.leader, null)
  assert.deepEqual(flat.sides.map(s => s.score), [0, 0])
  const tie = marketForecast(scoreReading({ Alpha: priceMoves.Alpha, Beta: priceMoves.Alpha })).combined.latest
  assert.equal(tie.leader, null)
  assert.ok(tie.sides[0].score > 0)
})
