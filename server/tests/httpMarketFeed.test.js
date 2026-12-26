const test = require('node:test');
const assert = require('node:assert/strict');

function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const matchId = '36464112';
const fixture = { matchId, status: 'live', inPlay: true, matchName: 'Sydney Sixers v Brisbane Heat',
  startTime: Date.now() - 100 * 60000 };
let available = false;
let requests = 0;
class Adapter {
  async getMatches() { return available ? [fixture] : []; }
  async getSessionMatches() { return []; }
  async getTennisMatches() { return []; }
  async getTossMatches() { return []; }
  async getOdds() { return null; }
  async getSnapshot(id) {
    requests++;
    return { matchId: id, ...fixture, serverTime: Date.now(), teamNames: ['Sydney Sixers', 'Brisbane Heat'],
      teams: { 'Sydney Sixers': { trades: [{ type: 'back', size: 123, price: 2 }] },
        'Brisbane Heat': { trades: [{ type: 'lay', size: 20, price: 1.8 }] } } };
  }
}
const redis = { async set() {}, async publish() {}, async expire() {} };
const pass = (_req, _res, next) => next();
stub('../shared/redis', { getRedisClient: () => redis });
stub('../db/prisma', { siteSettings: {} });
stub('../services/crexService', { findCrexMatch: () => null });
stub('../services/providerTotalStore', { getDefaultProviderTotalStore: () => ({ attach: async value => value }) });
stub('../services/scraper-tennisliveload/adapter', Adapter);
stub('../services/scraper-tennisliveload/session', {
  isSingletonLeader: () => true, acquireSingletonLock: async () => true, loadSavedSession: async () => {},
});
stub('../services/normalizer/queue', { getIngestQueue: () => ({
  add: (_name, data) => require('../services/normalizer/normalizer').processIngestJob({ data }),
}) });
stub('../services/feedHealth', { recordResult() {}, async persist() {} });
stub('../services/socketService', { getConnectedClientsCount: () => 0, getActiveSubscribedMatchIds: () => [] });
stub('../middleware/auth', {
  optionalAuth: pass, verifyToken: pass, assertTelegramMembership: pass, requireFeatureSubscription: () => pass,
  assertFeatureAccess: () => true,
});
process.env.INGESTION_ENABLED = 'true';
const router = require('../routes/cricket');
const worker = require('../services/scraper-tennisliveload');

function list() {
  return new Promise((resolve, reject) => {
    const req = { method: 'GET', url: '/cricket/matches', headers: {}, query: {} };
    const res = {
      vary() {}, set(key, value) { this[key] = value; },
      json(body) { resolve({ body, cache: this['Cache-Control'] }); },
    };
    router.handle(req, res, error => reject(error || new Error('Route missing')));
  });
}

test('HTTP list wakes a sleeping worker with zero sockets and shows a late-innings market', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  t.after(worker.stop);
  await worker.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 0);
  available = true;
  const { body, cache } = await list();
  assert.match(cache, /no-store/);
  const card = body.matches.find(item => item.matchId === matchId);
  assert.ok(card?.snapshotAt);
  assert.ok(card.totalMatched > 0);
  assert.equal(requests, 1);
  await list();
  assert.equal(requests, 1);
  t.mock.timers.tick(2999);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 1);
  t.mock.timers.tick(1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 2);
  const next = await list();
  assert.equal(next.body.matches[0].snapshotAt - card.snapshotAt, 3000);
});
