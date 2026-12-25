import test from 'node:test'
import assert from 'node:assert/strict'
import { marketReading } from '../../../server/shared/cricketResearch.mjs'
import { marketEvidence } from './marketEvidence.js'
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
