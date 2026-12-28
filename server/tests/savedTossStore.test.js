const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createSavedTossStore, getDefaultSavedTossStore } = require('../services/savedTossStore');

test('default savedTossStore loads all saved toss dataset records and enriches verified results', () => {
  const store = getDefaultSavedTossStore();
  const summaries = store.listSummaries();
  assert.ok(summaries.length >= 139, `expected >= 139 saved toss matches, got ${summaries.length}`);

  const sample = store.getSummary('35901908');
  assert.ok(sample);
  assert.equal(sample.status, 'ended');
  assert.equal(sample.inPlay, false);
  assert.equal(sample.actualWinner, 'Guyana Amazon Warriors');
  assert.match(sample.tossText, /Guyana Amazon Warriors won the toss/i);
  assert.ok(sample.tossLoad?.available);
  assert.ok(sample.totalMatched > 0);

  const snap = store.getSnapshot('35901908');
  assert.ok(snap);
  assert.equal(store.getTossResult('35901908', { actualWinner: 'Jamaica Kingsmen' }).actualWinner, sample.actualWinner);
  assert.equal(snap.status, 'ended');
  assert.equal(snap.actualWinner, 'Guyana Amazon Warriors');
  assert.ok(Array.isArray(snap.teamNames) && snap.teamNames.length === 2);
});

test('savedTossStore persists newly ended toss snapshots to endedCacheFile and reloads them', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cricedge-saved-toss-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const cacheFile = path.join(dir, 'ended_toss_cache.json');

  const store = createSavedTossStore({
    datasetFile: path.join(dir, 'missing_dataset.json'),
    verifiedResultsFile: path.join(dir, 'missing_verified.json'),
    endedCacheFile: cacheFile,
    persistDefaultInTests: true,
  });
  assert.deepEqual(store.listSummaries(), []);

  const saved = store.saveEndedToss(
    {
      matchId: '999001',
      matchName: 'India v New Zealand',
      competitionName: 'International Twenty20 Matches',
      status: 'ended',
      startTime: 1793000000000,
    },
    {
      teamNames: ['India', 'New Zealand'],
      tossFlow: { forecast: { winner: 'India' } },
      advancedMetrics: {
        team1: { back: 2400, lay: 78.81 },
        team2: { back: 1280, lay: 407.55 },
      },
      teams: {
        India: { pnlIfWins: -200, trades: [{ type: 'back', price: 1.98, size: 2400, updatedAt: 10 }] },
        'New Zealand': { pnlIfWins: 250, trades: [{ type: 'back', price: 2.02, size: 1280, updatedAt: 11 }] },
      },
    },
  );
  assert.equal(saved, true);
  await store.flushEndedCache();
  assert.equal(Object.hasOwn(store.getSnapshot('999001'), 'tossFlow'), false);
  assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(cacheFile, 'utf8'))['999001'].snapshot, 'tossFlow'), false);

  const reloaded = createSavedTossStore({
    datasetFile: path.join(dir, 'missing_dataset.json'),
    verifiedResultsFile: path.join(dir, 'missing_verified.json'),
    endedCacheFile: cacheFile,
    persistDefaultInTests: true,
  });
  const summary = reloaded.getSummary('999001');
  assert.ok(summary);
  assert.equal(summary.matchName, 'India v New Zealand');
  assert.equal(summary.status, 'ended');
  assert.ok(reloaded.getSnapshot('999001')?.teams?.India);
});

test('getTossMatchesPayload and getMatchBundlePayload include saved completed toss matches for guests', async () => {
  const dataCacheId = require.resolve('../services/dataCache');
  const originalDataCache = require.cache[dataCacheId];
  const payloadServiceId = require.resolve('../services/matchPayloadService');
  const originalPayloadService = require.cache[payloadServiceId];
  delete require.cache[payloadServiceId];

  require.cache[dataCacheId] = {
    id: dataCacheId,
    filename: dataCacheId,
    loaded: true,
    exports: {
      getCricketMatches: () => [{ matchId: 'parent-only', status: 'ended', actualWinner: 'Beta' }],
      getTossMatches: () => [
        { matchId: 'live-1', matchName: 'Alpha v Beta', competitionName: 'IPL', status: 'live', inPlay: true },
      ],
      getTossSnapshot: async id => id === 'parent-only' ? {teamNames: ['Alpha', 'Beta']} : null,
      getCricketSnapshot: async id => id === 'parent-only' ? { teamNames: ['Alpha', 'Beta'] } : null,
      getSessionTrades: async () => null,
      getSessionMatches: () => [],
      getCrexDetail: id => id === 'parent-only' ? { scorecard: {} } : null,
      getTossMatchesUpdatedAt: () => new Date().toISOString(),
    },
  };

  try {
    const { getTossMatchesPayload, getMatchBundlePayload } = require('../services/matchPayloadService');
    const feed = await getTossMatchesPayload();
    assert.equal(feed.matches[0].matchId, 'live-1');
    assert.ok(feed.matches.length >= 140);
    assert.ok(feed.matches.some(m => m.matchId === '35901908' && m.status === 'ended'));

    const guestBundle = await getMatchBundlePayload('35901908', null, 'toss');
    assert.ok(guestBundle);
    assert.equal(guestBundle.error, undefined);
    assert.ok(guestBundle.toss);
    assert.equal(guestBundle.toss.actualWinner, 'Guyana Amazon Warriors');
    const parentOnly = await getMatchBundlePayload('parent-only', null, 'toss');
    assert.ok(parentOnly.toss);
    assert.equal(parentOnly.toss.actualWinner, undefined);
  } finally {
    if (originalDataCache) require.cache[dataCacheId] = originalDataCache;
    else delete require.cache[dataCacheId];
    if (originalPayloadService) require.cache[payloadServiceId] = originalPayloadService;
    else delete require.cache[payloadServiceId];
  }
});
