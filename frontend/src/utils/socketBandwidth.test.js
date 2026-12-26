import { snapshotTime } from './liveRefresh.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { applyFeedDelta } from './feedDelta.js'
import { isCompleteMatchBundle, hasMatchReadings } from './matchBundle.js'

function browser(hidden = false, cache = new Map()) {
  const handlers = new Map(), documentHandlers = new Map()
  const document = { hidden, addEventListener: (event, fn) => documentHandlers.set(event, fn) }
  const socket = {
    connected: false, sent: [], connectCalls: 0, disconnectCalls: 0,
    io: {},
    on(event, fn) { handlers.set(event, [...(handlers.get(event) || []), fn]); return this },
    listeners(event) { return handlers.get(event) || [] },
    emit(event, data) { this.sent.push({ event, data }); return this },
    receive(event, data) { for (const fn of this.listeners(event)) fn(data) },
    connect() { this.connectCalls++; return this },
    disconnect() { this.disconnectCalls++; this.connected = false; this.receive('disconnect'); return this },
  }
  const storage = { getItem: key => cache.get(key) ?? null, setItem: (key, value) => cache.set(key, value),
    removeItem: key => cache.delete(key) }
  const source = readFileSync(new URL('../socket.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/^export /gm, '').replaceAll('import.meta.env', 'env')
  const context = { env: { DEV: false }, document,
    window: { location: { origin: 'https://offline.test' }, dispatchEvent() {} },
    localStorage: storage, sessionStorage: storage, CustomEvent: class {},
    applyFeedDelta, isCompleteMatchBundle, hasMatchReadings, snapshotTime,
    io: (_url, options) => { socket.auth = options.auth; socket.options = options; return socket },
  }
  vm.runInNewContext(`${source}\nthis.api = {getSocket, getMatchBundle, setMatchBundle, subscribeMatch, unsubscribeMatch, requestCricketFeed, releaseFeed, updateSocketAuth};`, context)
  const api = context.api
  api.getSocket()
  return { api, socket, document, visibility: () => documentHandlers.get('visibilitychange')() }
}

test('private market signals are not persisted or reused across accounts', () => {
  const cache = new Map([['_cx_matches', '["one","tennis"]'],
    ['_cx_b_tennis', JSON.stringify({ sport: 'tennis', cricket: { marketSignals: { riskTeam: "A" } } })],
    ['_cx_b_one', JSON.stringify({ cricket: { marketSignals: { riskTeam: "A" } } })]])
  const { api } = browser(false, cache)
  assert.equal(api.getMatchBundle('tennis'), null)
  assert.equal(cache.has('_cx_b_tennis'), false)
  api.setMatchBundle('tennis', { sport: 'tennis', cricket: { sport: 'tennis', syntheticSupport: {} } })
  assert.equal(cache.has('_cx_b_tennis'), false)
  assert.equal(api.getMatchBundle('one'), null)
  assert.equal(cache.has('_cx_b_one'), false)
  const restricted = { cricket: { trueMarketLoad: { heavierSide: "A" } } }
  api.setMatchBundle('flow', { cricket: { preMatchFlow: { five:[2,1] } } })
  assert.equal(cache.has('_cx_b_flow'), false)
  api.setMatchBundle('one', restricted)
  api.setMatchBundle('two', { cricket: { firstCricketPrediction: { pnlPreMatchEvidence: {} } } })
  assert.equal(api.getMatchBundle('one'), restricted)
  assert.equal(cache.has('_cx_b_one'), false)
  api.updateSocketAuth(null)
  assert.equal(api.getMatchBundle('flow'), null)
  assert.equal(api.getMatchBundle('one'), null)
  assert.equal(api.getMatchBundle('tennis'), null)
  assert.ok(api.getMatchBundle('two'))
  assert.ok(cache.has('_cx_b_two'))
})

test('initial connect, reconnect and tab resume restore exactly the currently active subscriptions', () => {
  const { api, socket, document, visibility } = browser()
  api.subscribeMatch('one')
  api.requestCricketFeed()
  assert.equal(socket.sent.length, 0)
  socket.connected = true
  socket.receive('connect')
  assert.deepEqual(socket.sent.map(event => event.event), ['feed:cricket', 'match:subscribe'])
  api.subscribeMatch('one')
  api.requestCricketFeed()
  assert.equal(socket.sent.length, 2)
  document.hidden = true
  visibility()
  assert.equal(socket.disconnectCalls, 1)
  api.unsubscribeMatch('one')
  document.hidden = false
  visibility()
  socket.connected = true
  socket.receive('connect')
  assert.equal(socket.sent.at(-1).event, 'feed:cricket')
  assert.equal(socket.sent.filter(event => event.event === 'match:subscribe').length, 1)
  api.releaseFeed('cricket')
  socket.disconnect()
  const count = socket.sent.length
  socket.connected = true
  socket.receive('connect')
  assert.equal(socket.sent.length, count)
})

test('delta delivery updates existing listeners locally and missing baselines request resync', () => {
  const { api, socket } = browser()
  socket.connected = true
  api.requestCricketFeed()
  const seen = []
  socket.on('cricket:matches', payload => seen.push(payload))
  socket.receive('cricket:matches', { matches: [{ matchId: 'one', price: 2 }], version: 1 })
  const count = socket.sent.length
  socket.receive('feed:delta', { feed: 'cricket', baseVersion: 1, version: 2, changed: [{ matchId: 'one', price: 1.5 }], removed: [] })
  assert.equal(seen.at(-1).matches[0].price, 1.5)
  assert.equal(socket.sent.length, count)
  socket.receive('feed:delta', { feed: 'cricket', baseVersion: 9, version: 10, changed: [], removed: [] })
  assert.equal(socket.sent.at(-1).event, 'feed:cricket')
  assert.equal(socket.sent.at(-1).data.force, true)
})

test('hidden initial tabs do not auto-connect; auth updates retain protocol capabilities', () => {
  const { api, socket, document, visibility } = browser(true)
  assert.equal(socket.options.autoConnect, false)
  api.updateSocketAuth('new-token')
  assert.equal(socket.connectCalls, 0)
  assert.equal(socket.auth.feedDeltas, true)
  document.hidden = false
  visibility()
  assert.equal(socket.connectCalls, 1)
})

test('a late socket bundle can update the session without reverting newer HTTP match values', () => {
  const { api, socket } = browser()
  const time = Date.now()
  api.setMatchBundle('one', { matchId: 'one', cricket: { serverTime: time, price: 2 }, session: { observedAt: time } })
  socket.receive('match:bundle', { matchId: 'one', cricket: { serverTime: time - 4000, price: 3 },
    session: { observedAt: time + 1000 } })
  assert.equal(api.getMatchBundle('one').cricket.price, 2)
  assert.equal(api.getMatchBundle('one').session.observedAt, time + 1000)
})

test('a later empty score header cannot erase cached market readings', () => {
  const { api, socket } = browser()
  const cricket = { teamNames: ['A', 'B'], preMatchPnl: { team1: 0, team2: 10 }, serverTime: Date.now() }
  api.setMatchBundle('one', { matchId: 'one', cricket })
  socket.receive('match:bundle', { matchId:'one', cricket:{teamNames: cricket.teamNames, serverTime: Date.now()+1000} })
  assert.equal(api.getMatchBundle('one').cricket, cricket)
})

test('partial cricket updates and temporary errors do not erase independent detail markets', () => {
  const {api} = browser()
  const toss = {serverTime: Date.now(), teamNames: ['Alpha','Beta']}
  api.setMatchBundle('one', {matchId:'one', cricket:{price:2}, toss, session:{trades:[1]}})
  for (const missing of [null, undefined, {error:'temporary'}]) {
    const next = api.setMatchBundle('one', { matchId:'one', cricket:{price:3}, toss:missing })
    assert.equal(next.cricket.price, 3)
    assert.equal(next.toss, toss)
    assert.deepEqual(next.session.trades, [1])
  }
})
