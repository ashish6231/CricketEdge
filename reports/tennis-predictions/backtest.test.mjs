import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { analyze, cutoff, localSplit, readFixtures, report } from './backtest.mjs'
import { leaders, measure, pick, predict, rules, score, select } from './formulas.mjs'

const startTime = Date.UTC(2026,11,16)
function fixture() {
  const teamNames = ['Player A','Player B']
  return {
    market:'tennis', startTime, teamNames,
    preMatchCapture: {
      version:3, state:'locked', mode:'pre-match', startTime, teamNames,
      observedAt:startTime-120000, lockedAt:startTime-110000, capturedAfterStart:false,
      providerTotals:{ team1:90, team2:60 },
      exposure:{
        team1:{ backStake:40, layStake:15, backExposure:70, layExposure:30 },
        team2:{ backStake:20, layStake:20, backExposure:45, layExposure:10 },
      },
    },
  }
}

test('lower Lay exposure per unit and higher volume use only the locked ledger', () => {
  const m = fixture()
  m.inPlayPnl = {team1:-90,team2:5000}
  m.winner = 'Player A'
  m.preMatchProviderTotals = {team1:1,team2:500}
  m.liveOdds = {team1:1.01,team2:100}
  assert.equal(predict(m,startTime),'Player B')
  assert.equal(predict(m,startTime,'high-volume'),'Player A')
  assert.equal(predict(m,startTime,'low-total'),'Player B')
  assert.equal(predict({...m,teamNames:[...m.teamNames].reverse()},startTime),'Player B')
  for (const rule of rules) {
    const original = measure(m,startTime)
    const reversed = measure({...m,teamNames:[...m.teamNames].reverse()},startTime)
    assert.equal(pick(original.signals,rule)+pick(reversed.signals,rule),0)
  }
})

test('skip incomplete, tied, cancelled and unverified inputs', () => {
  const m = fixture()
  assert.equal(predict(m),null)
  assert.equal(predict({...m,status:'cancelled'},startTime),null)
  assert.equal(predict({...m,market:'cricket'},startTime),null)
  assert.equal(predict({...m,teamNames:['Player B','Player B']},startTime),null)
  for (const patch of [{state:'waiting'}, {lockedAt:null}, {teamNames:['Player A','Other']}, {startTime:startTime-100}]) {
    assert.equal(predict({...m,preMatchCapture:{...m.preMatchCapture,...patch}},startTime),null)
  }
  for (const n of [0,null,Infinity,-4,'',7.5]) {
    m.preMatchCapture.exposure.team1.layExposure=n
    assert.equal(predict(m,startTime),null)
  }
})

test('neither a late lock nor a late observation is classified as early', () => {
  const m = fixture()
  assert.equal(measure(m,startTime-120000).group,'time-conflict')
  m.preMatchCapture.observedAt=startTime
  assert.equal(predict(m,startTime),null)
  Object.assign(m.preMatchCapture,{capturedAfterStart:true,lockedAt:startTime,exposureSource:'provider-period-ledger'})
  assert.equal(measure(m,startTime).group,'replay')
  assert.equal(predict(m,startTime),null)
})

test('respect minimum support and never split fixtures with a simultaneous start', () => {
  const rows = Array.from({length:8},(_,start)=>({start,signals:{back:1,lay:1},winner:1}))
  assert.equal(select(rows.slice(0,4)),null)
  assert.deepEqual(leaders(rows),['high-back','high-lay'])
  assert.equal(localSplit(rows).test.n,3)
  rows[4].start=5
  assert.equal(localSplit(rows),null)
})

test('holdout outcomes and replay rows cannot influence tournament or pooled selection', () => {
  const fixtures=readFixtures()
  const a=analyze(fixtures)
  const b=analyze(fixtures.map(r=>r.start>=cutoff || r.group!=='early' ? {...r,winner:-r.winner} : r))
  assert.equal(a.selected,b.selected)
  assert.deepEqual(a.perEvent,b.perEvent)
  assert.equal(a.routed.wins+b.routed.wins,a.routed.n)
  assert.ok(a.test.every(r=>r.secondSource && r.locked>=cutoff))
  assert.ok(a.train.every(r=>r.listed<cutoff))
})

test('frozen evidence reproduces the report, with ties excluded from the denominator', () => {
  const fixtures=readFixtures()
  const {test:later,selected,train,replay,final,study}=analyze(fixtures)
  assert.deepEqual([fixtures.length,final.length,train.length,later.length,replay.length,study.length],[1068,966,103,66,300,46])
  const {wins,n}=score(later,selected)
  assert.deepEqual([selected,wins,n],['low-layRate',44,62])
  assert.equal(report(fixtures),readFileSync(new URL('results.md',import.meta.url),'utf8'))
})
