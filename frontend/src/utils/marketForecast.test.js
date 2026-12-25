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
