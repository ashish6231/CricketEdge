const test = require('node:test');
const assert = require('node:assert/strict');
const { trackTossFlow } = require('../services/tossFlowTracker');
const { preTossFlowPick, tossFlowSignals, tossFlowPhase } = require('../utils/tossFlow.mjs');
const { predictTossWinner } = require('../utils/tossBetsPredictor.mjs');

const start = Date.parse('2026-12-26T16:00:00Z');
const t = start - 60 * 60_000;
function snapshot(minutes, a, b, extra = {}) {
  return {
    matchId: 'one', startTime: start, serverTime: t + minutes * 60_000,
    teamNames: ['Alpha', 'Beta'],
    teams: { Alpha: { pnlIfWins: 120 }, Beta: { pnlIfWins: -120 } },
    advancedMetrics: { team1: { back: a, lay: 0 }, team2: { back: b, lay: 0 } },
    ...extra,
  };
}
function tracker() {
  const states = new Map();
  return (s, info) => trackTossFlow(states, s.matchId, s, info, s.serverTime);
}

test('the flow pick is independent of positive P/L and never treats liabilities as cancellations', () => {
  const snap = snapshot(0, 0, 0, {
    advancedMetrics: {
      team1: { back: 3396663.87, lay: 39132.72 },
      team2: { back: 3422629.78, lay: 13031.88 },
    },
    advancedMetricsV2: { team1: { back: 1000000, lay: 1 }, team2: { back: 1, lay: 2 } },
  });
  const value = tossFlowSignals(snap);
  assert.deepEqual(value.overall.shares.map(x => +x.toFixed(2)), [49.62, 50.38]);
  assert.equal(value.pick.winner, 'Beta');
  assert.equal(value.fake, null);
  assert.equal(value.pnlLeader, 0);
  assert.equal(predictTossWinner(snap).winnerName, 'Alpha');
  assert.equal(tossFlowSignals({ ...snap, actualWinner: 'Alpha' }).pick.winner, 'Beta');
});

test('cancelled own Back and opposing Lay are paired exactly once and missing values remain unknown', () => {
  const snap = snapshot(0, 90, 110, {
    spoofing: { team1: { fakeBack: 20, fakeLay: 7 }, team2: { fakeBack: 60, fakeLay: 13 } },
    tossFlow: { removed: [300, 500] },
  });
  const value = tossFlowSignals(snap);
  assert.deepEqual(value.fake.shares, [33, 67]);
  assert.equal(value.estimated, false);
  assert.ok(value.pick.warnings.includes('Higher cancellations'));
  delete snap.spoofing.team1.fakeLay;
  delete snap.tossFlow;
  assert.equal(tossFlowSignals(snap).fake, null);
});

test('rolling amounts use cumulative deltas across reordered teams, including the preceding 5m', () => {
  const track = tracker();
  const a = track(snapshot(0, 1200, 500));
  assert.equal(a.tossFlow.five, null);
  const b = track(snapshot(5, 510, 1240, { teamNames: ['Beta', 'Alpha'] }));
  assert.deepEqual(b.tossFlow.five, [10, 40]);
  assert.equal(b.tossFlow.ten, null);
  const c = track(snapshot(10, 1250, 600));
  const signals = tossFlowSignals(c);
  assert.deepEqual(signals.five.values, [10, 90]);
  assert.deepEqual(signals.ten.values, [50, 100]);
  assert.deepEqual(signals.previous.values, [40, 10]);
  assert.equal(signals.reversal, true);
  assert.equal(signals.overall.leader, 0);
  assert.equal(signals.pick.winner, 'Beta');
  assert.equal(c.tossFlow.forecast.winner, 'Beta');
  assert.equal(track(snapshot(10, 1250, 600)).tossFlow.forecast.winner, 'Beta');
});

test('split windows fall back to all time, no activity is distinct from missing history', () => {
  const track = tracker();
  track(snapshot(0, 1000, 10));
  track(snapshot(5, 1100, 10));
  const split = tossFlowSignals(track(snapshot(10, 1100, 50)));
  assert.equal(split.reversal, true);
  assert.equal(split.pick.winner, 'Alpha');
  assert.equal(tossFlowSignals(track(snapshot(15, 1100, 50))).five.total, 0);
  assert.equal(tossFlowSignals(track(snapshot(17, 1200, 50))).five, null);
});

test('old packets, other IDs, reschedules and stake resets cannot fabricate a window', () => {
  const track = tracker();
  track(snapshot(0, 10, 20));
  track(snapshot(-2, 90, 100));
  assert.equal(track(snapshot(5, 60, 40, { matchId: 'two' })).tossFlow.five, null);
  assert.deepEqual(track(snapshot(5, 60, 40)).tossFlow.five, [50, 20]);
  assert.equal(track(snapshot(10, 55, 90)).tossFlow.five, null);
  assert.equal(track(snapshot(15, 100, 90, { startTime: start + 120000 })).tossFlow.five, null);
});

test('estimated removals require stable visible prices and exclude matched fills', () => {
  const track = tracker();
  const runner = (name, backSize, laySize, back = 1.99) => ({ name, back, lay: 2, backSize, laySize });
  track(snapshot(0, 100, 90), { runners: [runner('Alpha', 50, 100), runner('Beta', 100, 100)] });
  const next = track(snapshot(0.1, 110, 90), { runners: [runner('Beta', 80, 60), runner('Alpha', 50, 70)] });
  const signal = tossFlowSignals(next);
  assert.deepEqual(signal.fake.values, [40, 40]);
  assert.equal(signal.estimated, true);
  const changed = track(snapshot(0.2, 110, 90), { runners: [runner('Alpha', 10, 20, 1.98), runner('Beta', 40, 10)] });
  assert.deepEqual(changed.tossFlow.removed, [40, 40]);
});

test('post-cutoff snapshots and outcomes cannot rewrite or create a pre-toss forecast', () => {
  const track = tracker();
  const prior = track(snapshot(24, 400, 10)).tossFlow.forecast;
  assert.equal(prior.winner, 'Alpha');
  assert.deepEqual(track(snapshot(25, 400, 2000)).tossFlow.forecast, prior);
  assert.deepEqual(track(snapshot(50, 400, 4000, { status: 'ended', actualWinner: 'Beta' })).tossFlow.forecast, prior);
  assert.equal(tracker()(snapshot(26, 300, 100)).tossFlow.forecast, undefined);
  assert.equal(tracker()(snapshot(3, 300, 100, { actualWinner: 'Beta' })).tossFlow.forecast, undefined);
  assert.equal(tossFlowPhase(snapshot(0, 100, 90), false, t + 180000), 'stale');
});

test('losing the result flag on a later packet cannot reopen a closed market', () => {
  const track = tracker();
  const early = track(snapshot(0, 40, 20)).tossFlow.forecast;
  track(snapshot(1, 50, 100, { marketStatus: 'SETTLED' }));
  const next = track(snapshot(2, 10, 200));
  assert.equal(tossFlowPhase(next, false, next.serverTime), 'closed');
  assert.deepEqual(next.tossFlow.forecast, early);
});

test('invalid, tied and incomplete inputs never produce a default winner', () => {
  assert.equal(tossFlowSignals(snapshot(0, 10, 10)).pick, null);
  assert.equal(tossFlowSignals(snapshot(0, 0, 0)).pick, null);
  assert.equal(tossFlowSignals(snapshot(0, null, 10)), null);
  assert.equal(tossFlowSignals(snapshot(0, 20, 30, { _seeded: true })), null);
  assert.equal(tossFlowSignals(snapshot(0, 20, 30, { teamNames: ['Alpha', 'Beta', 'Draw'] })), null);
});

test('only pre-cutoff, timestamped captures can replay a lean after a restart', () => {
  const end = snapshot(80, 1000, 20, { actualWinner: 'Alpha', status: 'ended' });
  const early = {
    mode: 'pre-match', state: 'locked', lockedAt: t, observedAt: t, exposureSource: 'recorded',
    teamNames: ['Beta', 'Alpha'], startTime: start,
    volume: { team1: { back: 250, lay: 0 }, team2: { back: 100, lay: 40 } },
  };
  const replay = changes => preTossFlowPick({ ...end, preMatchCapture: { ...early, ...changes } });
  assert.equal(replay({}).winner, 'Beta');
  assert.equal(replay({}).replay, true);
  assert.equal(replay({ lockedAt: start - 15000 }), null);
  assert.equal(replay({ observedAt: start + 15000 }), null);
  assert.equal(replay({ teamNames: ['India', 'Beta'] }), null);
  assert.equal(replay({ startTime: start - 30000 }), null);
  assert.equal(replay({ capturedAfterStart: true }), null);
});
