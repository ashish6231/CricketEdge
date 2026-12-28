const test = require('node:test');
const assert = require('node:assert/strict');

function stub(name, exports) {
  const id = require.resolve(name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

test('an idle worker wakes on the toss schedule and saves the reading even before a list is cached', async t => {
  const startTime = Date.parse('2026-12-30T10:00:00Z');
  const due = startTime - 120 * 60000;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: due - 5000 });
  const calls = [], writes = [];
  let dropList = false;
  class Adapter {
    async getMatches() { return []; }
    async getSessionMatches() { return []; }
    async getTennisMatches() { return []; }
    async getTossMatches() {
      if (dropList) return {error: 'temporarily unavailable'};
      return [{ matchId: '123', startTime, status: 'upcoming' },
        { matchId: '456', startTime: startTime + 3600000, status: 'upcoming' }];
    }
    async getTossSnapshot(matchId) {
      calls.push(matchId);
      return { matchId, teamNames: ['A', 'B'], serverTime: new Date().toISOString(),
        teams: { A: { totalBet: 15 }, B: { totalBet: 23 } },
        marketSignals: { mostBettedTeam: 'B' }, threeMinPnl: {team1: -10, team2: 7} };
    }
  }
  stub('../services/scraper-tennisliveload/adapter', Adapter);
  stub('../services/scraper-tennisliveload/session', {
    acquireSingletonLock: async () => true, isSingletonLeader: () => true, loadSavedSession: async () => true,
  });
  stub('../services/feedHealth', { recordResult() {}, async persist() {} });
  stub('../services/socketService', { getConnectedClientsCount: () => 0 });
  stub('../services/crexService', {});
  stub('../services/providerTotalStore', { getDefaultProviderTotalStore: () => ({attach: async data => data}) });
  stub('../shared/redis', { getRedisClient: () => ({ async set() {}, async publish() {}, async expire() {} }) });
  stub('../db/prisma', { async $executeRaw(_sql, ...args) { if (args.length) writes.push(args); } });
  stub('../services/normalizer/queue', { getIngestQueue: () => ({
    async add(_, data) {
      if (data.type === 'toss:snapshot') {
        await require('../services/normalizer/normalizer').processIngestJob({data});
      }
    },
  }) });
  const worker = require('../services/scraper-tennisliveload');
  t.after(worker.stop);
  const advance = async ms => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };
  await worker.start();
  await advance(0);
  assert.deepEqual(calls, []);
  await advance(5000);
  assert.deepEqual(calls, ['123']);
  assert.deepEqual(writes[0].slice(0, 4), ['toss:123', startTime, 'T1', due]);
  const row = JSON.parse(writes[0][4]);
  assert.equal(row.signals.mostBettedTeam, 'B');
  assert.equal(row.threeMinPnl.team1, -10);
  await advance(15000);
  assert.equal(writes.length, 1);
  await advance(45000);
  dropList = true;
  await advance(29 * 60000);
  assert.equal(writes.length, 1);
  dropList = false;
  await advance(15000);
  assert.deepEqual(writes[1].slice(0, 4), ['toss:123', startTime, 'T2', due + 30 * 60000 + 15000]);
});
