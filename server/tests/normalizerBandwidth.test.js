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
const picks = new Map();
stub('../db/prisma', { siteSettings: {
  async createMany({ data:[row] }) { picks.set(row.key, row); return { count:1 }; },
  async findUnique({ where }) { return picks.get(where.key); },
} });
stub('../services/crexService', { findCrexMatch: () => null });
const inMemoryTotals = require('../services/providerTotalStore').createProviderTotalStore();
const passThrough = { attach: async value => value };
let providerTotals = passThrough;
stub('../services/providerTotalStore', { getDefaultProviderTotalStore: () => providerTotals });
const { processIngestJob, getMatchBundle } = require('../services/normalizer/normalizer');
const ingest = (type, data, matchId) => processIngestJob({ data: { type, data, matchId } });

test('cricket ingestion publishes the pre-match reading and freezes it on early live status', async t => {
  providerTotals = inMemoryTotals;
  t.after(() => { providerTotals = passThrough; });
  const matchId = 'flow-integration';
  const now = Date.now();
  const fixture = { startTime: now + 600000, status: 'upcoming' };
  const send = (status, serverTime, back) => processIngestJob({ data: {
    type: 'cricket:snapshot', matchId, fixture: { ...fixture, status },
    data: { teamNames:['Alpha', 'Beta'], serverTime,
      advancedMetrics: { team1:{back,lay:5}, team2:{back:200,lay:6} } },
  } });
  await send('upcoming', now, 10);
  const capture = rows.get('match:' + matchId + ':bundle').cricket.preMatchFlow;
  assert.equal(capture.stakes[0].back, 10);
  await send('live', now + 1000, 900);
  const live = rows.get('match:' + matchId + ':bundle').cricket;
  assert.deepEqual(live.preMatchFlow, capture);
  assert.equal(live.preMatchFlowClosed, true);
  assert.equal(live.advancedMetrics.team1.back, 900);
});

test('Redis invalidations stay tiny while complete cricket, toss and session data remains intact', async () => {
  const matchId = 'bandwidth-test';
  await ingest('cricket:matches', [{ matchId, matchName: 'A v B', status: 'in-play' }]);
  const snapshot = { teamNames: ['A', 'B'], teams: { A: { trades: Array.from({ length: 1000 }, (_, i) => ({ price: 2, size: i + 1, updatedAt: i })) } } };
  await ingest('cricket:snapshot', snapshot, matchId);
  await ingest('toss:snapshot', { ...snapshot, totalMatched: 1234 }, matchId);
  const expected = { ...snapshot, matchId, competitionName:'Other', firstCricketPrediction:null };
  assert.deepEqual(rows.get(`match:${matchId}:bundle`).cricket, expected);
  assert.deepEqual(getMatchBundle(matchId).cricket, expected);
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

test('repeated toss readings keep the provider data without a rolling prediction in Redis or memory', async () => {
  const id = 'toss-market';
  const at = Date.now();
  const reading = (age, a, b) => ({
    matchId: id, serverTime: at - age * 60000, startTime: at + 7200000,
    teamNames: ['Alpha', 'Beta'], advancedMetrics: { team1: { back: a, lay: 0 }, team2: { back: b, lay: 0 } },
    marketSignals: { riskTeam: 'Alpha' },
  });
  await ingest('toss:snapshot', reading(10, 200, 100), id);
  await ingest('toss:snapshot', reading(5, 225, 110), id);
  const latest = reading(0, 230, 175);
  await ingest('toss:snapshot', { ...latest, tossFlow: { forecast: { winner: 'Beta' } } }, id);
  assert.deepEqual(getMatchBundle(id).toss, latest);
  assert.deepEqual(rows.get('match:' + id + ':toss'), latest);
  assert.deepEqual(rows.get('match:' + id + ':bundle').toss, latest);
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

test('ingestion saves the first rule pick without any open match page and publishes it on later ticks', async () => {
  const matchId = 'first-live';
  const info = { matchId, matchName: 'Alpha v Beta', status: 'live', competitionName: 'WBBL' };
  await ingest('cricket:matches', [info]);
  const sample = { teamNames: ['Alpha','Beta'], preMatchPnl:{team1:2,team2:-4}, inPlayPnl: { team1:-8, team2:-3 } };
  await ingest('cricket:snapshot', sample, matchId);
  const pick = getMatchBundle(matchId).cricket.firstCricketPrediction;
  assert.equal(pick.winner, 'Alpha');
  await ingest('cricket:matches', [{ ...info, status:'completed' }]);
  await ingest('cricket:snapshot', { ...sample, inPlayPnl:{ team1:-1, team2:-10 } }, matchId);
  assert.deepEqual(rows.get(`match:${matchId}:bundle`).cricket.firstCricketPrediction, pick);
  assert.equal(picks.size, 1);
});
