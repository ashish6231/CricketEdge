const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  TOSS_V4_VERSION,
  tossPredictionV4,
  buildTossV4InputFromSnapshot,
  predictTossV4FromSnapshot,
  buildPredictionLogRecord,
} = require('../utils/tossPredictionV4.mjs');
const { createTossPredictionLogStore } = require('../services/tossPredictionLogStore');

test('tossPredictionV4 computes the Bangladesh vs Sri Lanka specification example accurately', () => {
  const matchData = {
    teamA: {
      name: 'Bangladesh',
      ltp: 1.92,
      bestBack: 1.91,
      bestLay: 1.93,
      levels: [
        { price: 1.92, volume: 502.46 },
        { price: 1.93, volume: 318.36 },
        { price: 1.94, volume: 157.35 },
      ],
    },
    teamB: {
      name: 'Sri Lanka',
      ltp: 1.94,
      bestBack: 1.93,
      bestLay: 1.95,
      levels: [
        { price: 1.94, volume: 152.35 },
        { price: 1.95, volume: 9.36 },
        { price: 2.00, volume: 23.44 },
      ],
    },
    snapshots: [],
  };

  const res = tossPredictionV4(matchData);
  assert.equal(res.algorithm, 'Toss V4.0');
  assert.equal(res.algorithmVersion, TOSS_V4_VERSION);
  assert.equal(res.prediction, 'Bangladesh');
  assert.equal(res.winnerIdx, 0);
  assert.equal(res.forcedPick, true);
  assert.equal(res.availableFactors, 4);
  assert.equal(res.dataCoverage, 90.0);
  assert.ok(res.score.Bangladesh > 50 && res.score.Bangladesh < 52);
  assert.equal(Number((res.score.Bangladesh + res.score['Sri Lanka']).toFixed(2)), 100);
  assert.equal(res.confidence, 'Very Low');
  assert.equal(res.warning, 'Algorithmic score, not calibrated toss probability.');
});

test('tossPredictionV4 incorporates time-based price movement only with >= 2 valid timestamped snapshots', () => {
  const base = {
    teamA: { name: 'India', ltp: 1.9, levels: [{ price: 1.9, volume: 500 }] },
    teamB: { name: 'Australia', ltp: 2.1, levels: [{ price: 2.1, volume: 500 }] },
  };
  const noMovement = tossPredictionV4({
    ...base,
    snapshots: [{ timestamp: 1000, ltpA: 2.0, ltpB: 2.0 }],
  });
  assert.equal(noMovement.availableFactors, 3);
  assert.equal(noMovement.dataCoverage, 85);

  const withMovement = tossPredictionV4({
    ...base,
    snapshots: [
      { timestamp: 1000, ltpA: 2.1, ltpB: 1.9 },
      { timestamp: 60000, ltpA: 1.9, ltpB: 2.1 },
    ],
  });
  assert.equal(withMovement.availableFactors, 4);
  assert.equal(withMovement.dataCoverage, 95);
  assert.ok(withMovement.score.India > noMovement.score.India);
});

test('tossPredictionV4 handles tie-breaks, coverage confidence caps, and crossed books safely', () => {
  // Exact tie across all inputs -> alphabetical fallback with Very Low confidence
  const tied = tossPredictionV4({
    teamA: { name: 'Zebra', ltp: 2.0, levels: [{ price: 2.0, volume: 100 }] },
    teamB: { name: 'Alpha', ltp: 2.0, levels: [{ price: 2.0, volume: 100 }] },
  });
  assert.equal(tied.prediction, 'Alpha');
  assert.equal(tied.tieBreak, 'alphabetical-fallback');
  assert.equal(tied.confidence, 'Very Low');

  // Coverage < 50% caps confidence to Very Low even on huge score gap
  const lowCoverage = tossPredictionV4({
    teamA: { name: 'StrongFav', ltp: 1.2, levels: [] },
    teamB: { name: 'Underdog', ltp: 5.0, levels: [] },
  });
  assert.equal(lowCoverage.dataCoverage, 10);
  assert.equal(lowCoverage.confidence, 'Very Low');

  // Coverage 60% caps Strong/Very Strong down to Moderate
  const midCoverage = tossPredictionV4({
    teamA: { name: 'StrongFav', ltp: 1.2, levels: [{ price: 1.2, volume: 100 }] },
    teamB: { name: 'Underdog', ltp: 5.0, levels: [{ price: 5.0, volume: 100 }] },
  });
  const midCov60 = tossPredictionV4({
    teamA: { name: 'StrongFav', ltp: 1.2, bestBack: 1.19, bestLay: 1.21, levels: [{ price: 1.2, volume: 100 }] },
    teamB: { name: 'Underdog', ltp: 5.0, bestBack: 4.9, bestLay: 5.1, levels: [] },
    snapshots: [
      { timestamp: 1000, ltpA: 2.0, ltpB: 2.0 },
      { timestamp: 5000, ltpA: 1.2, ltpB: 5.0 },
    ],
  });
  assert.equal(midCov60.dataCoverage, 60);
  assert.equal(midCov60.confidence, 'Moderate');
  assert.ok(midCoverage.score.StrongFav > 50);

  // Crossed order book (bestLay < bestBack) is ignored rather than crashing or poisoning midpoint
  const crossed = tossPredictionV4({
    teamA: { name: 'A', ltp: 2.0, bestBack: 2.1, bestLay: 2.0, levels: [] },
    teamB: { name: 'B', ltp: 2.0, bestBack: 1.99, bestLay: 2.01, levels: [] },
  });
  assert.equal(crossed.factors.find(f => f.key === 'midpoint').available, false);
});

test('buildTossV4InputFromSnapshot rejects MATCH_WINNER and builds traded ladder without duplicating Back+Lay', () => {
  assert.equal(buildTossV4InputFromSnapshot({
    teamNames: ['A', 'B'],
    marketType: 'MATCH_WINNER',
    teams: { A: { trades: [{ type: 'back', price: 2, size: 100 }] }, B: { trades: [{ type: 'back', price: 2, size: 100 }] } },
  }), null);

  const snap = {
    teamNames: ['India', 'New Zealand'],
    advancedMetrics: { team1: { back: 99999, lay: 99999 }, team2: { back: 99999, lay: 99999 } },
    teams: {
      India: {
        trades: [
          { type: 'back', price: 1.92, size: 100, updatedAt: 1000 },
          { type: 'lay', price: 1.92, size: 50, updatedAt: 2000 },
        ],
      },
      'New Zealand': {
        trades: [
          { type: 'back', price: 2.04, size: 80, updatedAt: 1500 },
        ],
      },
    },
  };
  const input = buildTossV4InputFromSnapshot(snap);
  assert.deepEqual(input.teamA.levels, [{ price: 1.92, volume: 150 }]);
  assert.deepEqual(input.teamB.levels, [{ price: 2.04, volume: 80 }]);
  assert.equal(input.teamA.ltp, 1.92);
  assert.equal(input.snapshots.length, 2);

  const pred = predictTossV4FromSnapshot(snap);
  assert.equal(pred.prediction, 'India');
});

test('Section 8 tossPredictionLogStore persists prediction records and updates actual toss results', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cricedge-v4-log-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const logFile = path.join(dir, 'toss_prediction_logs.json');

  const store = createTossPredictionLogStore({ logFile, persistDefaultInTests: true });
  const liveSnap = {
    matchId: 'match_001',
    teamNames: ['Bangladesh', 'Sri Lanka'],
    runners: [
      { runnerName: 'Bangladesh', back: 1.91, lay: 1.93 },
      { runnerName: 'Sri Lanka', back: 1.93, lay: 1.95 },
    ],
    teams: {
      Bangladesh: {
        trades: [
          { type: 'back', price: 1.92, size: 502.46, updatedAt: 1000 },
          { type: 'back', price: 1.93, size: 318.36, updatedAt: 2000 },
          { type: 'back', price: 1.94, size: 157.35, updatedAt: 3000 },
        ],
      },
      'Sri Lanka': {
        trades: [
          { type: 'back', price: 1.94, size: 152.35, updatedAt: 1500 },
          { type: 'back', price: 1.95, size: 9.36, updatedAt: 2500 },
          { type: 'lay', price: 2.0, size: 23.44, updatedAt: 3500 },
        ],
      },
    },
  };

  const pendingRow = store.recordFromSnapshot('match_001', liveSnap);
  assert.equal(pendingRow.algorithm_version, 'V4.0');
  assert.equal(pendingRow.predicted_team, 'Bangladesh');
  assert.equal(pendingRow.result, 'pending');
  assert.equal(pendingRow.actual_toss_winner, null);

  const settledRow = store.recordFromSnapshot('match_001', {
    ...liveSnap,
    status: 'ended',
    actualWinner: 'Bangladesh',
  });
  assert.equal(settledRow.actual_toss_winner, 'Bangladesh');
  assert.equal(settledRow.result, 'win');
  await store.flush();

  const reloaded = createTossPredictionLogStore({ logFile, persistDefaultInTests: true });
  assert.equal(reloaded.getRecord('match_001').result, 'win');

  const sampleLog = buildPredictionLogRecord({
    matchId: 'm2',
    result: { prediction: 'India', score: { India: 55, England: 45 }, confidence: 'Moderate' },
    actualTossWinner: 'England',
  });
  assert.equal(sampleLog.result, 'loss');
});

test('pure graph Toss V4 generalizes chronologically without competition-specific fitting', () => {
  const td = require('../data/toss_dataset.json');
  const vt = require('../data/verified_toss_results.json');
  const vtMap = new Map(vt.matches.map(m => [String(m.matchId), m]));
  const rows = [];
  for (const record of td.records) {
    const actual = vtMap.get(String(record.matchId))?.actualWinner || record.actualWinner;
    if (!actual || /^no\s*result$/i.test(actual)) continue;
    const pred = predictTossV4FromSnapshot(record.snapshot);
    const sameLeagueBlind = predictTossV4FromSnapshot(record.snapshot, { competition: record.competitionName });
    assert.equal(pred?.prediction, sameLeagueBlind?.prediction);
    rows.push({
      startTime: record.startTime || 0,
      ok: String(pred?.prediction || '').trim().toLowerCase() === String(actual).trim().toLowerCase(),
      diff: pred?.scoreDifference || 0,
    });
  }
  rows.sort((a, b) => a.startTime - b.startTime);
  const wins = rows.filter(r => r.ok).length;
  const holdout = rows.slice(Math.floor(rows.length * 0.7));
  const holdWins = holdout.filter(r => r.ok).length;
  const highConf = rows.filter(r => r.diff > 3);
  const highConfWins = highConf.filter(r => r.ok).length;
  assert.equal(rows.length, 136);
  assert.ok(wins >= 84, `Expected >= 84 wins out of 136, got ${wins}`);
  assert.ok(holdWins >= 23, `Expected >= 23 wins on chronological 30% holdout (${holdout.length}), got ${holdWins}`);
  assert.ok(highConf.length > 0 && (highConfWins / highConf.length) >= 0.7, 'Expected >= 70% win rate when scoreDifference > 3');
});
