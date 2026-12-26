const test = require('node:test');
const assert = require('node:assert/strict');
const { readPreMatchFlow, observeMatchFlow } = require('../utils/preMatchFlow.mjs');
const rows = new Map();
const redis = require.resolve('../shared/redis');
require.cache[redis] = { id: redis, filename: redis, loaded: true, exports: {
  getCacheRedisClient: () => ({ get: key => rows.get(key), set: (key, value) => rows.set(key, value) }),
} };
const { createProviderTotalStore } = require('../services/providerTotalStore');

const start = Date.parse('2026-12-26T16:00:00Z');
function snap(minutes, a, b, extra = {}) {
  return {
    matchId: 'one', startTime: start, serverTime: start + minutes * 60000,
    teamNames: ['Alpha', 'Beta'], status: 'upcoming',
    teams: { Alpha: { pnlIfWins: 110 }, Beta: { pnlIfWins: -120 } },
    advancedMetrics: { team1: { back: a, lay: 0 }, team2: { back: b, lay: 0 } },
    ...extra,
  };
}
function tracker() {
  const store = createProviderTotalStore();
  return (s, options = {}) => store.attach(s, { matchId:s.matchId, now:s.serverTime, flowObservation:{}, ...options });
}

test('pre-match windows survive kickoff, reversed teams, later trades, result and restart', async () => {
  const track = tracker();
  await track(snap(-11, 1000, 200));
  await track(snap(-6, 1040, 210));
  const current = snap(-1, 1050, 300, { spoofing:{ team1:{totalFake: 33}, team2:{totalFake: 67} } });
  const last = await track(current);
  const {signals} = readPreMatchFlow(last, current.serverTime);
  assert.deepEqual(signals.five.values, [10, 90]);
  assert.deepEqual(signals.ten.values, [50, 100]);
  assert.equal(signals.reversal, true);
  assert.deepEqual(signals.fake.shares, [33, 67]);
  assert.equal(signals.pick.winner, 'Beta');
  assert.ok(signals.pick.warnings.includes('P/L points the other way'));
  const stale = await track(snap(-2, 4000, 500));
  assert.deepEqual(stale.preMatchFlow, last.preMatchFlow);
  const live = await track(snap(0, 9999, 301));
  assert.deepEqual(live.preMatchFlow, last.preMatchFlow);
  const ended = await tracker()(snap(120, 310, 25000, { teamNames:['Beta','Alpha'], status:'ended',
    actualWinner:'Alpha', fakeOrders:{ team1:{totalFake:90}, team2:{totalFake:10} } }));
  const locked = readPreMatchFlow(ended, ended.serverTime);
  assert.equal(locked.phase, 'closed');
  assert.equal(locked.signals.pick.winner, 'Beta');
  assert.deepEqual(locked.signals.pnl, [-120,110]);
  assert.deepEqual(locked.signals.fake.shares, [67,33]);
  assert.deepEqual(locked.signals.five.values, [90,10]);
  assert.equal(readPreMatchFlow({...ended, startTime:start+500},ended.serverTime).signals, undefined);
  assert.equal(readPreMatchFlow({...ended, matchId:'other'},ended.serverTime).signals, undefined);
});

test('toss does not lock match flow, but early play closes it even if metadata regresses', async () => {
  const track = tracker();
  const update = (m, a, b, crex) => track(snap(m, a, b, {matchId:'early'}), {flowObservation:{crex}});
  const pre = await update(-10, 10, 20, { statusText:'Alpha won the toss' });
  assert.ok(pre.preMatchFlow);
  const early = await update(-9, 80, 20, {scorecard:{status:'live'}});
  assert.equal(early.preMatchFlowClosed,true);
  const after = await update(-5, 500, 25);
  assert.equal(readPreMatchFlow(after, after.serverTime).signals.pick.winner,'Beta');
  assert.deepEqual(after.preMatchFlow, pre.preMatchFlow);
});

test('live totals and price-level edits cannot become a pre-match pick', () => {
  for (const extra of [{status:'in-play'}, {inPlay:true}, {actualWinner:'Beta'}, {crex:{score1:{overs:'0.1'}}},
    {startTime:null}, {capturedAt:start}, {serverTime:start}, {_seeded:true}, {sport:'tennis'},
    {teamNames:['Alpha','Beta','Draw']}, {runners:[{runnerName:'The Draw'}]}]) {
    assert.equal(observeMatchFlow(snap(-1,10,20,extra),start-60000),null);
  }
  assert.equal(observeMatchFlow(snap(-1,10,20),start),null);
  assert.equal(readPreMatchFlow(snap(1, 10, 20),start+60000).signals,undefined);
  assert.equal(readPreMatchFlow(snap(-1, 10, 10),start-60000).signals.pick,null);
});

test('replay uses only dedicated pre-match fields and skips ambiguous identical periods', () => {
  const s = snap(90, 10, 900, {actualWinner:'Beta', preMatchVolume:{team1:{back:90,lay:10},team2:{back:10,lay:30}},
    preMatchPnl:{team1:-40,team2:60}, spoofing:{team1:{totalFake:10},team2:{totalFake:20}}});
  const {replay, signals} = readPreMatchFlow(s,s.serverTime);
  assert.equal(replay,true);
  assert.deepEqual(signals.overall.values,[120,20]);
  assert.equal(signals.pick.winner,'Alpha');
  assert.deepEqual(signals.pnl,[-40,60]);
  for (const field of ['five','ten','reversal','fake']) assert.equal(signals[field],null);
  assert.equal(readPreMatchFlow({...s,inPlayVolume:s.preMatchVolume},s.serverTime).signals,undefined);
  assert.equal(readPreMatchFlow({...s,preMatchFlowClosed:true},s.serverTime).signals,undefined);
});

test('read-only requests, tennis and toss never collect match samples', async () => {
  const track = tracker();
  for (const options of [{flowObservation:null},{market:'tennis'},{market:'toss'}]) {
    assert.equal((await track(snap(-10,100,200,{matchId:'distinct'}),options)).preMatchFlow,undefined);
  }
  const next = await track(snap(-5,110,240,{matchId:'distinct'}));
  assert.equal(next.preMatchFlow.five,null);
});
