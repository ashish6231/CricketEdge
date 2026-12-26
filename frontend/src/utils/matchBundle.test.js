import test from 'node:test'
import assert from 'node:assert/strict'
import { hasTossSnapshot, isCompleteMatchBundle, hasMatchReadings } from './matchBundle.js'

test('a completed fixture header still needs a market, including after a zero reading', () => {
  const fixture = { status: 'completed', teamNames: ['A', 'B'], serverTime: Date.now() }
  assert.equal(hasMatchReadings({ ...fixture, teams: { A: { trades: [] } } }), false)
  assert.equal(hasMatchReadings({ ...fixture, _seeded: true, teams: { A: { totalBet: 123 } } }), false)
  assert.equal(hasMatchReadings({ ...fixture, preMatchPnl: { team1: 0, team2: 0 } }), true)
  assert.equal(hasMatchReadings({ ...fixture, teams: { A: { trades: [{ size: 2 }] } } }), true)
})

test('lightweight match notification is not treated as a complete bundle', () => {
  assert.equal(isCompleteMatchBundle({ matchId: '123' }), false)
})

test('full bundle with explicit market keys is accepted', () => {
  assert.equal(isCompleteMatchBundle({ matchId: '123', cricket: null, toss: null, session: null, crex: null }), true)
})

test('toss snapshot must exist and be error-free', () => {
  assert.equal(hasTossSnapshot({ matchId: '123', toss: { teamNames: ['A', 'B'] } }), true)
  assert.equal(hasTossSnapshot({ matchId: '123', toss: { error: 'missing' } }), false)
  assert.equal(hasTossSnapshot({ matchId: '123' }), false)
})
