const test = require('node:test');
const assert = require('node:assert/strict');

function stub(name, exports) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

test('startup waits for the session, publishes cricket before a slow tennis feed and serves cached lists immediately', async t => {
  let releaseSession, releaseTennis, releaseToss;
  const session = new Promise(resolve => { releaseSession = resolve; });
  const tennis = new Promise(resolve => { releaseTennis = resolve; });
  const toss = new Promise(resolve => { releaseToss = resolve; });
  let requests = 0;
  const jobs = [];
  class Adapter {
    async getMatches() { requests++; return [{ matchId: 'one', status: 'completed' }]; }
    async getSessionMatches() { return { matches: [] }; }
    async getTennisMatches() { return tennis; }
    async getTossMatches() { return toss; }
  }
  stub('../services/scraper-tennisliveload/adapter', Adapter);
  stub('../services/scraper-tennisliveload/session', {
    acquireSingletonLock: async () => true, isSingletonLeader: () => true, loadSavedSession: () => session,
  });
  stub('../services/feedHealth', { recordResult() {}, async persist() {} });
  stub('../services/socketService', { getConnectedClientsCount: () => 0 });
  stub('../services/normalizer/normalizer', { getTossMatches: () => [{ matchId: 'cached' }], getCricketMatches: () => [] });
  stub('../services/normalizer/queue', { getIngestQueue: () => ({
    add: async (_, data) => jobs.push(data.type),
  }) });
  const worker = require('../services/scraper-tennisliveload');
  t.after(() => { worker.stop(); releaseTennis([]); releaseToss([]); });
  const boot = worker.start();
  await worker.noteHttpView('cricket');
  assert.equal(requests, 0);
  releaseSession(true);
  await boot;
  const nextTurn = () => new Promise(resolve => setImmediate(resolve));
  assert.equal(await Promise.race([worker.noteHttpView('toss').then(() => 'cached'), nextTurn()]), 'cached');
  assert.equal(requests, 1);
  assert.ok(jobs.includes('cricket:matches'));
  assert.ok(jobs.includes('session:matches'));
  assert.ok(!jobs.includes('tennis:matches'));
  releaseTennis([]);
  releaseToss([]);
  await nextTurn();
  assert.ok(jobs.includes('tennis:matches'));
});
