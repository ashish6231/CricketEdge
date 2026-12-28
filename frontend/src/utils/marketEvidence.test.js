import test from 'node:test'
import assert from 'node:assert/strict'
import { marketReading } from '../../../server/shared/cricketResearch.mjs'
import { marketEvidence, matchStartWinner, preMatchReadings, recordedPreMatch } from './marketEvidence.js'

const split = marketReading({
  teamNames: ['Walton', 'Blue Star'],
  bookmakerExposure: { team1: { netExposure: 30645.41 }, team2: { netExposure: -4696.13 } },
  trueMarketLoad: { team1: { totalSupport: 60 }, team2: { totalSupport: 40 } },
  syntheticSupport: { teamA: { supportProduct: 70 }, teamB: { supportProduct: 35 } },
  netSupport: { teamA: { netSupportValue: -50 }, teamB: { netSupportValue: 240 } },
  sentimentScore: { teamA: { sentimentScore: 150 }, teamB: { sentimentScore: 350 } },
})

test('separates opposing support indicators from signed exposure', () => {
  const { metrics } = marketEvidence(split)
  assert.deepEqual(metrics.map(m => m.leader), [0, 0, 1, 1, null])
  assert.deepEqual(metrics.find(m => m.key === 'exposure').values, [30645.41, -4696.13])
})

test('blank, tied, conflicting or incorrectly named values never get a leader', () => {
  const row = { ...split,
    trueMarketLoad: { team1: { totalSupport: 0 }, team2: { totalSupport: 0 }, heavierSide: 'Walton' },
    syntheticSupport: { ...split.syntheticSupport, strongerTeam: 'Blue Star' },
    netSupport: { teamA: { netSupportValue: '' }, teamB: { netSupportValue: 90 } },
    sentimentScore: { teamA: { sentimentScore: 20 }, teamB: { sentimentScore: 20 } },
    bookmakerExposure: { team1: { teamName: 'Blue Star', netExposure: 15 }, team2: { netExposure: 500 } },
  }
  const { metrics } = marketEvidence(row)
  assert.ok(metrics.every(m => m.leader === null))
  assert.ok(metrics[1].warning)
  assert.ok(metrics[4].warning)
  assert.deepEqual(metrics[4].values, [null, null])
})

const start = Date.parse('2026-12-26T07:05:00Z')
const live = { ...split, at: start + 60000 }
const point = (stage, before) => ({ ...split, start, at: start - before, stage })

test('match start winner uses the higher signed T6 net support, independent of later readings and team order', () => {
  const names = ['Fortune', 'Seven Rings Cement']
  const reading = (stage, a, b) => ({
    stage, start, teams: names.map(name => ({ name })),
    netSupport: { teamA: { netSupportValue: a }, teamB: { netSupportValue: b } },
  })
  const history = {
    preMatch: reading('P0', 7000, 100),
    rows: [reading('T5', 80, 10), reading('T6', 1550.87, 7856.74), reading('T7', 9000, 200), reading('T8', 80, 30)],
  }
  assert.equal(matchStartWinner(history, names, start), 'Seven Rings Cement')
  assert.equal(matchStartWinner(history, [...names].reverse(), start), 'Seven Rings Cement')
  assert.equal(matchStartWinner({ rows: [reading('T6', '-4', -50)] }, names, start), 'Fortune')
  assert.equal(matchStartWinner({ rows: [reading('T6', 0, -1)] }, names, start), 'Fortune')
  assert.equal(matchStartWinner(history, names, start + 1000), null)
  assert.equal(matchStartWinner(history, ['Other', names[1]], start), null)
})

test('match start winner is absent for a missing T6, tied support or incomplete team values', () => {
  const names = split.teams.map(t => t.name)
  assert.equal(matchStartWinner(null, names, start), null)
  assert.equal(matchStartWinner({ rows: [point('T5', 2000), point('T7', -60000)] }, names, start), null)
  for (const teamA of [null, { netSupportValue: '' }, { netSupportValue: 3 },
    { netSupportValue: 7, name: 'Other' }, { netSupportValue: Infinity }]) {
    const netSupport = { teamA, teamB: { netSupportValue: 3 } }
    assert.equal(matchStartWinner({ rows: [{ ...point('T6', -500), netSupport }] }, names, start), null)
  }
})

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
