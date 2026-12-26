import test from 'node:test'
import assert from 'node:assert/strict'
import { marketReading } from '../../../server/shared/cricketResearch.mjs'
import { marketEvidence, preMatchReadings, recordedPreMatch } from './marketEvidence.js'
import { marketForecast, pickThreshold } from './marketForecast.js'

const split = marketReading({
  teamNames: ['Walton', 'Blue Star'],
  marketSignals: { mostBettedTeam: 'Walton', riskTeam: 'Walton', bookieFavouriteOutcome: 'Blue Star',
    prediction: { prediction: 'Walton' }, supportConfidence: 8.08 },
  bookmakerExposure: { team1: { netExposure: 30645.41 }, team2: { netExposure: -4696.13 } },
  trueMarketLoad: { team1: { totalSupport: 60 }, team2: { totalSupport: 40 } },
  syntheticSupport: { teamA: { supportProduct: 70 }, teamB: { supportProduct: 35 } },
  netSupport: { teamA: { netSupportValue: -50 }, teamB: { netSupportValue: 240 } },
  sentimentScore: { teamA: { sentimentScore: 150 }, teamB: { sentimentScore: 350 } },
})

test('separates opposing support indicators from the prediction and signed exposure', () => {
  const { metrics, summary } = marketEvidence(split)
  assert.equal(summary.split, true)
  assert.match(summary.text, /True market load and synthetic support favour Walton/)
  assert.match(summary.text, /Net support and sentiment favour Blue Star/)
  assert.deepEqual(metrics.map(m => m.leader), [0, 0, 1, 1, null])
  assert.deepEqual(metrics.find(m => m.key === 'exposure').values, [30645.41, -4696.13])
  assert.equal(marketForecast(split).pick, 'Walton')
})

test('blank, tied, conflicting or incorrectly named values never get a leader', () => {
  const row = { ...split, signals: {},
    trueMarketLoad: { team1: { totalSupport: 0 }, team2: { totalSupport: 0 }, heavierSide: 'Walton' },
    syntheticSupport: { ...split.syntheticSupport, strongerTeam: 'Blue Star' },
    netSupport: { teamA: { netSupportValue: '' }, teamB: { netSupportValue: 90 } },
    sentimentScore: { teamA: { sentimentScore: 20 }, teamB: { sentimentScore: 20 } },
    bookmakerExposure: { team1: { teamName: 'Blue Star', netExposure: 15 }, team2: { netExposure: 500 } },
  }
  const { summary, metrics } = marketEvidence(row)
  assert.equal(summary, null)
  assert.ok(metrics.every(m => m.leader === null))
  assert.ok(metrics[1].warning)
  assert.ok(metrics[4].warning)
  assert.deepEqual(metrics[4].values, [null, null])
})

test('insights handle agreement, public disagreement, sparse and multi-outcome markets', () => {
  const aligned = { ...split, signals: {}, netSupport: null, sentimentScore: null }
  assert.match(marketEvidence(aligned).summary.text, /Walton lead on true market load and synthetic support/)
  assert.match(marketEvidence({ ...aligned, signals: split.signals }).summary.title, /Crowd and bookmaker disagree/)
  assert.equal(marketEvidence({ ...aligned, hasDraw: true }).summary, null)
  assert.equal(marketEvidence(marketReading({ teamNames: [] })).summary, null)
})

test('the nearest pick threshold only appears for a two-signal majority', () => {
  assert.deepEqual(pickThreshold(marketForecast(split)), { label: 'support', minimum: 55, margin: 5 })
  const teams = split.teams.map((team, i) => ({ ...team, backOdds: [1.87, 2.15][i] }))
  assert.equal(pickThreshold(marketForecast({ ...split, teams })), null)
  assert.equal(pickThreshold(marketForecast({ ...split, teams, signals: {} })).minimum, 52)
  assert.equal(pickThreshold(marketForecast({ ...split, signals: {} })), null)
  assert.equal(pickThreshold(marketForecast({ ...split, hasDraw: true })), null)
})

const start = Date.parse('2026-12-26T07:05:00Z')
const live = { ...split, at: start + 60000 }
const point = (stage, before) => ({ ...split, start, at: start - before, stage })

test('pre-match comparison uses the newest eligible snapshot and retains earlier options', () => {
  const rows = [point('T4', 300000), point('T5', 59000), point('T3', 1250000),
    point('T6', 4000), point('T2', 0), point('T1', -1)]
  const preMatch = point('P0', 2000)
  const saved = preMatchReadings(live, { rows, preMatch }, start)
  assert.deepEqual(saved.map(r => r.stage), ['P0', 'T5', 'T4', 'T3'])
  assert.deepEqual(preMatchReadings(live, { rows }, start).map(r => r.stage), ['T5', 'T4', 'T3'])
  assert.deepEqual(preMatchReadings(live, { rows }, start + 1000), [])
  assert.deepEqual(preMatchReadings({ ...live, teams: [{ name: 'Other' }, live.teams[1]] }, { rows }, start), [])
  assert.deepEqual(preMatchReadings(live, { rows: [{ ...rows[0], teams: split.teams.map(t =>
    ({ ...t, trades: [{ updatedAt: start }] })) }] }, start), [])
  assert.deepEqual(preMatchReadings(live, { rows: [point('T5', 2000)], preMatch }, start), [preMatch])
})

test('recorded comparison excludes kickoff and later trades and never copies the live provider load', () => {
  const trade = (type, price, size, updatedAt = start - 1) => ({ type, price, size, updatedAt })
  const row = { ...live, teams: [
    { name: 'Walton', trades: [trade('back', 2, 100), trade('lay', 3, 10), trade('back', 2, 9000, start)] },
    { name: 'Blue Star', trades: [trade('back', 3, 40), trade('lay', 4, 20), trade('lay', 2, 9000, start + 1)] },
  ] }
  const pre = recordedPreMatch(row, start)
  assert.deepEqual(pre.teams.map(t => t.trades.length), [2, 2])
  assert.deepEqual(marketEvidence(pre).metrics.map(m => m.values),
    [[null, null], [180, 75], [100, -10], [50, 10], [80, 20]])
  assert.equal(pre.signals, undefined)
  assert.equal(recordedPreMatch({ ...row, hasDraw: true }, start), null)
  assert.equal(recordedPreMatch(row, null), null)
  assert.equal(recordedPreMatch({ ...row, teams: [row.teams[0], { name: 'Other', trades: [] }] }, start), null)
  assert.equal(row.teams[0].trades.length, 3)
})
