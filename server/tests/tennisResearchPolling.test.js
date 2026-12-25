const test = require('node:test');
const assert = require('node:assert/strict');

function stub(name, exports) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

test('idle tennis polling captures due checkpoints with matching quotes and skips unrelated fixtures', async t => {
  const startTime = Date.now() + 15 * 60000 - 5000;
  const jobs = [], fetched = [];
  let finish;
  const done = new Promise(resolve => { finish = resolve; });
  class Adapter {
    async getMatches() { return []; }
    async getTossMatches() { return []; }
    async getSessionMatches() { return []; }
    async getTennisMatches() {
      return [
        { matchId: 'due', startTime, status: 'upcoming' },
        { matchId: 'live', startTime: startTime - 1200000, status: 'live' },
        { matchId: 'later', startTime: startTime + 600000, status: 'upcoming' },
        { matchId: 'finished', startTime, status: 'completed' },
      ];
    }
    async getTennisSnapshot(id) {
      fetched.push(id);
      return { teamNames: ['A', 'B'], teams: { A: { totalBet: 10 }, B: { totalBet: 20 } } };
    }
    async getOdds(id) {
      return { runners: [{ runnerName: 'B', back: 1.6 }, { runnerName: id === 'due' ? 'A' : 'C', back: 2.6 }] };
    }
  }
  stub('../services/scraper-tennisliveload/adapter', Adapter);
  stub('../services/scraper-tennisliveload/session', {
    loadSavedSession: async () => true, acquireSingletonLock: async () => true, isSingletonLeader: () => true,
  });
  stub('../services/socketService', { getConnectedClientsCount: () => 0 });
  stub('../services/normalizer/normalizer', { getMatchBundle: () => null });
  stub('../services/normalizer/queue', { getIngestQueue: () => ({ async add(_, job) {
    if (job.type === 'tennis:snapshot') jobs.push(job);
    if (jobs.length === 2) finish();
  } }) });
  const worker = require('../services/scraper-tennisliveload');
  t.after(() => worker.stop());
  await worker.start();
  let timer;
  t.after(() => clearTimeout(timer));
  await Promise.race([done, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Missing tennis observations')), 1000);
  })]);
  assert.deepEqual(fetched.sort(), ['due', 'live']);
  const due = jobs.find(job => job.matchId === 'due');
  assert.equal(due.fixture.startTime, startTime);
  assert.equal(due.data.runners[0].runnerName, 'B');
  assert.equal(jobs.find(job => job.matchId === 'live').data.runners, undefined);
});
