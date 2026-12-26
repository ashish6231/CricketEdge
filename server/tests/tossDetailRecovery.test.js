const test = require('node:test');
const assert = require('node:assert/strict');
const { createTossDetailRefresh } = require('../services/tossSnapshotRefresher');

function stub(name, exports) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const matchId = '36464112';
const info = { matchId, marketId: '1.267249771', matchName: 'Sydney Sixers v Brisbane Heat', status: 'upcoming' };
const snapshot = id => ({ matchId: id, teamNames: ['Sydney Sixers', 'Brisbane Heat'],
  serverTime: new Date().toISOString(), teams: { 'Sydney Sixers': { trades: [{ price: 2, size: 15 }] }, 'Brisbane Heat': { trades: [] } } });
const requests = [];
const pass = (_req, _res, next) => next();
process.env.INGESTION_ENABLED = 'true';
process.env.REDIS_URL = '';
stub('../db/prisma', { siteSettings: {} });
stub('../middleware/auth', {
  optionalAuth: pass, verifyToken: pass, assertTelegramMembership: pass, requireFeatureSubscription: () => pass,
  assertFeatureAccess: (req, res) => {
    if (req.user?.role === 'admin') return true;
    res.status(403).json({});
    return false;
  },
});
stub('../services/crexService', {});
stub('../services/providerTotalStore', { getDefaultProviderTotalStore: () => ({ attach: async value => value }) });
stub('../services/savedTossStore', { getDefaultSavedTossStore: () => ({
  getSummary: id => id === 'saved' ? { matchId: id, status: 'ended' } : null,
  getSnapshot: id => id === 'saved' ? snapshot(id) : null,
  listSummaries: () => [], getTossResult: () => ({}),
}) });
stub('../services/scraper-tennisliveload', { adapter: {
  async getTossSnapshot(id) { requests.push(id); return snapshot(id); },
} });

const normalizer = require('../services/normalizer/normalizer');
const router = require('../routes/cricket');
const { getMatchBundlePayload, getTossMatchesPayload } = require('../services/matchPayloadService');
function detail(id, role = 'admin') {
  return new Promise((resolve, reject) => {
    const req = { method: 'GET', url: '/toss/match/' + id, headers: {}, user: role ? { role } : null };
    const res = {
      locals: {}, statusCode: 200, status(code) { this.statusCode = code; return this; },
      set() { return this; }, json(body) { resolve({ status: this.statusCode, body }); },
    };
    router.handle(req, res, error => reject(error || new Error('Route missing')));
  });
}

test('HTTP toss detail recovers without a socket, including a cold start and market ID links', async () => {
  assert.equal((await detail('36459113', null)).status, 401);
  assert.equal((await detail('saved', null)).status, 200);
  assert.deepEqual(requests, []);
  assert.equal((await detail('36459113')).status, 200);
  await normalizer.processIngestJob({ data: { source: 'tll', type: 'toss:matches',
    data: [info, { ...info, matchId: '36460841', marketId: 'other' }] } });
  await getTossMatchesPayload();
  assert.equal((await detail(matchId, null)).status, 401);
  assert.equal((await detail(matchId, 'free')).status, 403);
  assert.equal((await detail('unknown')).status, 404);
  assert.deepEqual(requests, ['36459113']);
  const [a, b] = await Promise.all([detail(info.marketId), detail(matchId)]);
  assert.equal(a.status, 200);
  assert.deepEqual(a.body.teamNames, ['Sydney Sixers', 'Brisbane Heat']);
  assert.equal(b.body.teams['Sydney Sixers'].trades[0].size, 15);
  assert.equal(normalizer.getMatchBundle(matchId).toss.matchId, matchId);
  assert.equal((await detail(matchId)).status, 200);
  assert.deepEqual(requests, ['36459113', matchId]);
  process.env.INGESTION_ENABLED = 'false';
  try { assert.equal((await detail('36460841')).status, 404); }
  finally { process.env.INGESTION_ENABLED = 'true'; }
  const bundle = await getMatchBundlePayload('36460841', { role: 'admin' }, 'toss');
  assert.equal(bundle.toss.matchId, '36460841');
  assert.deepEqual(requests, ['36459113', matchId, '36460841']);
});

test('stale toss refresh retains good data on errors and retries without accepting a different match', async () => {
  let now = Date.now(), calls = 0, cached = null;
  const refresh = createTossDetailRefresh({
    now: () => now, readCached: () => cached,
    fetchSnapshot: async id => {
      calls++;
      if (calls === 1) return snapshot('different');
      if (calls === 2) throw new Error('network down');
      return { ...snapshot(id), serverTime: now };
    },
    ingestSnapshot: async (_, data) => { cached = data; },
  });
  assert.ok((await refresh(matchId, info, null)).error);
  assert.equal(cached, null);
  await refresh(matchId, info, null);
  assert.equal(calls, 1);
  cached = { ...snapshot(matchId), serverTime: now };
  now += 15000;
  assert.equal(await refresh(matchId, info, cached), cached);
  now += 15000;
  assert.equal((await refresh(matchId, info, cached)).serverTime, now);
  assert.equal(calls, 3);
});

test('a missing market stays a 404 on retry and a newer concurrent snapshot wins', async () => {
  let cached = null, calls = 0;
  const refresh = createTossDetailRefresh({
    readCached: () => cached,
    fetchSnapshot: async id => {
      calls++;
      if (id === 'missing') return { upstreamStatus: 404, error: 'HTTP 404' };
      cached = snapshot(id);
      return { ...snapshot(id), serverTime: Date.now() - 60000 };
    },
    ingestSnapshot: async () => assert.fail('An older snapshot should not be ingested'),
  });
  for (let i = 0; i < 2; i++) assert.equal((await refresh('missing', info, null)).notFound, true);
  assert.equal(calls, 1);
  assert.equal(await refresh(matchId, info, null), cached);
});

test('slow toss reads return last good data while a single pending refresh fills the cache', async () => {
  let finish, calls = 0;
  let cached = { ...snapshot(matchId), serverTime: Date.now() - 60000 };
  const refresh = createTossDetailRefresh({
    waitMs: 15, readCached: () => cached,
    fetchSnapshot: () => { calls++; return new Promise(resolve => { finish = resolve; }); },
    ingestSnapshot: async (_, value) => { cached = value; },
  });
  const results = await Promise.all([refresh(matchId, info, cached), refresh(matchId, info, cached)]);
  assert.deepEqual(results, [cached, cached]);
  assert.equal(calls, 1);
  const fresh = snapshot(matchId);
  finish(fresh);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await refresh(matchId, info, cached), fresh);
  assert.equal(calls, 1);
});

test('a transient toss error is retryable on the next 3 second check', async () => {
  let at = Date.now(), calls = 0;
  const refresh = createTossDetailRefresh({
    now: () => at, readCached: () => null,
    fetchSnapshot: async id => ++calls === 1 ? { error: 'offline' } : snapshot(id),
    ingestSnapshot: async () => {},
  });
  assert.ok((await refresh(matchId, info, null)).error);
  at += 3000;
  assert.equal((await refresh(matchId, info, null)).matchId, matchId);
});
