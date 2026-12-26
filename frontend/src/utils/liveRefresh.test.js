import test from 'node:test'
import assert from 'node:assert/strict'
import { watchLiveUpdates, mergeMarketCards, mergeMarketFeed } from './liveRefresh.js'

const sample = n => ({ serverTime: 1798270000000 + n * 1000, n })
function setup(t, load, initial = null) {
  const page = new EventTarget()
  const events = new EventTarget()
  const seen = [], errors = []
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const updates = watchLiveUpdates({
    page, events, initial, load,
    apply: data => seen.push(data.n),
    onError: error => errors.push(error.message),
  })
  t.after(updates.stop)
  const tick = async ms => {
    await Promise.resolve()
    t.mock.timers.tick(ms)
    await new Promise(resolve => setImmediate(resolve))
  }
  return { page, events, seen, errors, tick, ...updates }
}

test('without socket delivery a cached view keeps refreshing through failure and recovery', async t => {
  let n = 0
  const flow = setup(t, () => {
    if (++n === 2) throw new Error('offline')
    return sample(n)
  }, sample(0))
  await flow.tick(250)
  await flow.tick(3000)
  await flow.tick(3000)
  assert.deepEqual(flow.seen, [1, 3])
  assert.deepEqual(flow.errors, ['offline'])
})

test('active pushes defer HTTP, then silence resumes it even with a connected socket', async t => {
  let requests = 0
  const flow = setup(t, () => { requests++; return sample(3) })
  flow.push(sample(1))
  await flow.tick(2000)
  flow.push(sample(2))
  await flow.tick(2000)
  assert.equal(requests, 0)
  await flow.tick(1000)
  assert.deepEqual(flow.seen, [1, 2, 3])
})

test('hidden views pause, resume and reconnect immediately, then release all listeners', async t => {
  let n = 0
  const flow = setup(t, () => sample(++n))
  const visibility = hidden => {
    flow.page.hidden = hidden
    flow.page.dispatchEvent(new Event('visibilitychange'))
  }
  visibility(true)
  await flow.tick(35000)
  assert.equal(n, 0)
  visibility(false)
  await flow.tick(0)
  flow.events.dispatchEvent(new Event('online'))
  await flow.tick(0)
  flow.stop()
  flow.events.dispatchEvent(new Event('pageshow'))
  visibility(false)
  await flow.tick(30000)
  assert.deepEqual(flow.seen, [1, 2])
})

test('overlapping resume and late HTTP or stale replicas cannot undo a newer price', async t => {
  let resolve, requests = 0
  const flow = setup(t, () => new Promise(done => { requests++; resolve = done }))
  await flow.tick(250)
  flow.events.dispatchEvent(new Event('online'))
  assert.equal(requests, 1)
  flow.push(sample(5))
  resolve(sample(4))
  await flow.tick(3000)
  resolve(sample(3))
  await flow.tick(3000)
  assert.equal(requests, 3)
  flow.stop()
  resolve(sample(6))
  await flow.tick(0)
  assert.deepEqual(flow.seen, [5])
})

test('new fixture metadata can arrive with an older market, and real volume corrections are allowed', () => {
  const first = [{ matchId: '1', inPlay: true, totalMatched: 200, snapshotAt: 20 }]
  const stale = [{ ...first[0], totalMatched: 150, snapshotAt: 10, score: '42/1' }]
  const merged = mergeMarketCards(first, stale)
  assert.deepEqual(merged, [{ ...first[0], score: '42/1' }])
  const corrected = [{ ...stale[0], snapshotAt: 30 }]
  assert.deepEqual(mergeMarketCards(merged, corrected), corrected)
})

test('three-second cadence includes network time and skips busy ticks', async t => {
  let done, calls = 0
  const flow = setup(t, () => new Promise(resolve => { calls++; done = resolve }))
  await flow.tick(250)
  await flow.tick(900)
  done(sample(1))
  await flow.tick(2099)
  assert.equal(calls, 1)
  await flow.tick(1)
  assert.equal(calls, 2)
  await flow.tick(3000)
  assert.equal(calls, 2)
  done(sample(2))
  await flow.tick(3000)
  assert.equal(calls, 3)
  done(sample(3))
  await flow.tick(0)
  assert.deepEqual(flow.seen, [1, 2, 3])
})

test('older fixture list still contributes a newer price without reverting scores or reviving removed cards', async t => {
  const current = { ...sample(2), matches: [
    { matchId: 'open', snapshotAt: 50, totalMatched: 120, score: '163/6' },
    { matchId: 'closed', status: 'completed', totalMatched: 90 },
  ] }
  const lagged = { ...sample(1), matches: [
    { matchId: 'open', snapshotAt: 60, totalMatched: 140, score: '123/4' },
    { matchId: 'closed', snapshotAt: 70, totalMatched: 40 },
    { matchId: 'removed', snapshotAt: 70 },
  ] }
  let seen = current
  const flow = watchLiveUpdates({
    page: new EventTarget(), events: new EventTarget(), initial: current,
    load: () => lagged, apply: () => assert.fail('do not revert list metadata'),
    onOlder: payload => { seen = mergeMarketFeed(seen, payload, true) },
  })
  t.after(flow.stop)
  flow.push(lagged)
  assert.deepEqual(seen, { ...current, matches: [
    { ...current.matches[0], snapshotAt: 60, totalMatched: 140 }, current.matches[1],
  ] })
  assert.equal(mergeMarketFeed(seen, lagged, true), seen)
})

test('leaving, hiding and resuming cannot deliver a late request to a different view', async t => {
  const calls = []
  const flow = setup(t, signal => new Promise(resolve => calls.push({ signal, resolve })))
  await flow.tick(250)
  flow.page.hidden = true
  flow.page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(calls[0].signal.aborted, true)
  flow.page.hidden = false
  flow.page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(calls.length, 2)
  calls[1].resolve(sample(2))
  calls[0].resolve(sample(3))
  await flow.tick(0)
  assert.deepEqual(flow.seen, [2])
  flow.events.dispatchEvent(new Event('market-refresh'))
  assert.equal(calls.length, 3)
  flow.stop()
  assert.equal(calls[2].signal.aborted, true)
  calls[2].resolve(sample(4))
  await flow.tick(0)
  assert.deepEqual(flow.seen, [2])
})
