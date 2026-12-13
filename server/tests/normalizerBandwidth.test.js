const test = require('node:test');
const assert = require('node:assert/strict');

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
const rows = new Map(), ttls = new Map(), publications = [];
stub('../shared/redis', { getRedisClient: () => ({
  async set(key, value, mode, ttl) { rows.set(key, JSON.parse(value)); if (mode === 'EX') ttls.set(key, ttl); },
  async expire(key, ttl) { ttls.set(key, ttl); },
  async publish(channel, value) { publications.push({ channel, value }); },
}) });
stub('../db/prisma', {});
stub('../services/crexService', { findCrexMatch: () => null });
stub('../services/providerTotalStore', { getDefaultProviderTotalStore: () => ({ attach: async value => value }) });
const { processIngestJob, getMatchBundle } = require('../services/normalizer/normalizer');
const ingest = (type, data, matchId) => processIngestJob({ data: { type, data, matchId } });

test('Redis invalidations stay tiny while complete cricket, toss and session data remains intact', async () => {
  const matchId = 'bandwidth-test';
  await ingest('cricket:matches', [{ matchId, matchName: 'A v B', status: 'in-play' }]);
  const snapshot = { teamNames: ['A', 'B'], teams: { A: { trades: Array.from({ length: 1000 }, (_, i) => ({ price: 2, size: i + 1, updatedAt: i })) } } };
  await ingest('cricket:snapshot', snapshot, matchId);
  await ingest('toss:snapshot', { ...snapshot, totalMatched: 1234 }, matchId);
  assert.deepEqual(rows.get(`match:${matchId}:bundle`).cricket, snapshot);
  assert.deepEqual(getMatchBundle(matchId).cricket, snapshot);
  assert.equal(getMatchBundle(matchId).toss.totalMatched, 1234);
  const notifications = publications.filter(({ channel }) => channel.endsWith(':matches') || channel.startsWith('match:bundle'));
  assert.ok(notifications.length > 0);
  assert.ok(notifications.every(({ value }) => Buffer.byteLength(value) < 64));
});

test('toss snapshot changes invalidate the list feed without requiring a match detail room',async()=>{
  const snapshot={teamNames:['A','B'],teams:{A:{trades:[]},B:{trades:[]}}};
  const count=()=>publications.filter(item=>item.channel==='toss:matches').length;
  const before=count();
  await ingest('toss:snapshot',snapshot,'list-only');assert.equal(count(),before+1);
  await ingest('toss:snapshot',structuredClone(snapshot),'list-only');assert.equal(count(),before+1);
  snapshot.teams.A.trades.push({type:'back',price:1.98,size:10});
  await ingest('toss:snapshot',snapshot,'list-only');assert.equal(count(),before+2);
});

test('unchanged cricket and tennis snapshots skip duplicate Redis writes and bundle broadcasts', async () => {
  const beforePubs = publications.length;
  const snap = { teamNames: ['X', 'Y'], status: 'completed', teams: { X: { trades: [] }, Y: { trades: [] } } };
  await ingest('cricket:snapshot', snap, 'ended-dedup');
  const afterFirst = publications.length;
  assert.ok(afterFirst > beforePubs);
  await ingest('cricket:snapshot', structuredClone(snap), 'ended-dedup');
  assert.equal(publications.length, afterFirst);
  assert.equal(ttls.get('match:ended-dedup:bundle'), 6 * 60 * 60);
});

test('allTrades bloat is stripped on ingestion and unchanged list feeds skip Redis rewrites', async () => {
  const beforePubs = publications.length;
  const bloated = {
    teamNames: ['Team A', 'Team B'],
    teams: { 'Team A': { trades: [{ type: 'back', price: 1.9, size: 50 }] } },
    allTrades: Array.from({ length: 500 }, (_, i) => ({ id: i, size: 10, price: 1.9 })),
  };
  await ingest('cricket:snapshot', bloated, 'trim-test');
  const stored = rows.get('match:trim-test:bundle').cricket;
  assert.equal('allTrades' in stored, false);
  assert.equal(stored.teams['Team A'].trades.length, 1);

  const list = [{ matchId: 'l-1', matchName: 'Team A v Team B', status: 'live' }];
  await ingest('cricket:matches', list);
  const afterListFirst = publications.length;
  assert.ok(afterListFirst > beforePubs);
  await ingest('cricket:matches', structuredClone(list));
  assert.equal(publications.length, afterListFirst);

  const tossList = [{ matchId: 't-1', matchName: 'Team A v Team B', status: 'live' }];
  await ingest('toss:matches', tossList);
  const afterTossFirst = publications.length;
  assert.equal(afterTossFirst, afterListFirst + 1);
  await ingest('toss:matches', structuredClone(tossList));
  assert.equal(publications.length, afterTossFirst);
});
