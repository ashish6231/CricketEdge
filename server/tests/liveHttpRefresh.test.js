const test = require('node:test');
const assert = require('node:assert/strict');
const { createHttpMarketDemand } = require('../services/httpMarketDemand');
const { createLiveRefresh } = require('../services/liveSnapshot');

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const calls = [];
const matchId = '36464112';
const info = { matchId, matchName: 'Sydney Sixers v Brisbane Heat', status: 'in-play', inPlay: true };
const sample = (id, totalMatched, serverTime) => ({
  matchId: id, totalMatched, serverTime, teamNames: ['Sydney Sixers', 'Brisbane Heat'],
  teams: { 'Sydney Sixers': { trades: [{ type: 'back', price: 2, size: totalMatched }] }, 'Brisbane Heat': { trades: [] } },
});
class Adapter {
  async getSnapshot(id) { calls.push(['cricket', id]); return sample(id, 200, Date.now()); }
  async getTennisSnapshot(id) { calls.push(['tennis', id]); return sample(id, 300, Date.now()); }
  async getSessionTrades(id) { calls.push(['session', id]); return { matchId: id, trades: [{ size: 400 }] }; }
  async getOdds() { return null; }
}
const redis = { async set() {}, async publish() {}, async expire() {} };
stub('../shared/redis', { getRedisClient: () => redis });
stub('../db/prisma', { siteSettings: {} });
stub('../services/crexService', { findCrexMatch: () => null });
stub('../services/providerTotalStore', { getDefaultProviderTotalStore: () => ({ attach: async value => value }) });
stub('../services/scraper-tennisliveload/adapter', Adapter);
stub('../services/scraper-tennisliveload/session', { isSingletonLeader: () => true });
stub('../services/normalizer/queue', { getIngestQueue: () => ({ isMock: true }) });
stub('../services/feedHealth', { recordResult() {}, async persist() {} });
const normalizer = require('../services/normalizer/normalizer');
const cache = require('../services/dataCache');
const ingest = (type, data, id) => normalizer.processIngestJob({ data: { type, data, matchId: id } });
process.env.INGESTION_ENABLED = 'true';

test('HTTP viewers wake idle feeds and expire without needing a disconnect event', () => {
  let time = 0;
  const demand = createHttpMarketDemand(() => time);
  assert.equal(demand.record('cricket', matchId), true);
  time += 10000;
  assert.equal(demand.record('cricket', matchId), false);
  demand.record('toss');
  time += 34000;
  assert.equal(demand.watching('toss'), true);
  assert.deepEqual(demand.cricketIds(), [matchId]);
  time += 1001;
  assert.equal(demand.active(), false);
  assert.deepEqual(demand.cricketIds(), []);
});

test('HTTP detail awaits fresh local normalization, shares requests and rejects a late snapshot', async () => {
  await ingest('cricket:matches', [info]);
  const old = sample(matchId, 100, Date.now() - 60000);
  await ingest('cricket:snapshot', old, matchId);
  assert.equal((await cache.getCricketSnapshot(matchId)).totalMatched, 100);
  assert.deepEqual(calls, []);
  const reads = await Promise.all(Array.from({ length: 8 }, () => cache.getCricketSnapshot(matchId, info)));
  assert.equal(calls.length, 1);
  assert.ok(reads.every(data => data.totalMatched === 200));
  await ingest('cricket:snapshot', old, matchId);
  assert.equal((await cache.getCricketSnapshot(matchId, info)).totalMatched, 200);
  assert.equal(calls.length, 1);
});

test('tennis and session details refresh existing cache entries, while replica reads never scrape', async () => {
  await ingest('tennis:snapshot', sample('ten', 10, Date.now() - 60000), 'ten');
  await ingest('session:trades', { trades: [{ size: 10 }] }, matchId);
  process.env.INGESTION_ENABLED = 'false';
  try {
    assert.equal((await cache.getSessionTrades(matchId, info)).trades[0].size, 10);
    assert.equal((await cache.getTennisSnapshot('ten', { ...info, matchId: 'ten' })).totalMatched, 10);
  } finally {
    process.env.INGESTION_ENABLED = 'true';
  }
  const tennis = await cache.getTennisSnapshot('ten', { ...info, matchId: 'ten' });
  const session = await cache.getSessionTrades(matchId, info);
  assert.equal(tennis.totalMatched, 300);
  assert.equal(session.trades[0].size, 400);
  assert.ok(session.observedAt);
});

test('failed upstream requests retain cache, throttle bursts and allow a later retry', async () => {
  let time = Date.now(), count = 0;
  const refresh = createLiveRefresh({ now: () => time, fetch: async () => { count++; throw new Error('offline'); } });
  const check = () => refresh('cricket', matchId, info, { serverTime: time - 30000 });
  await Promise.all([check(), check()]);
  await check();
  assert.equal(count, 1);
  time += 10000;
  await check();
  assert.equal(count, 2);
});

test('a new active-market read is due on the next three-second tick', async () => {
  let now = Date.now(), calls = 0;
  const refresh = createLiveRefresh({ now: () => now, fetch: async () => { calls++; } });
  const check = data => refresh('cricket', matchId, info, data);
  await check({ serverTime: now - 60000 });
  const sample = { serverTime: now + 300 };
  now += 1000;
  await check(sample);
  assert.equal(calls, 1);
  now += 2000;
  await check(sample);
  assert.equal(calls, 2);
});
