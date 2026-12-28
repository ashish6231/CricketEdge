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

test('cricket keeps its own cancellation estimates and prefers reported Back and opposing Lay', async () => {
  const track = tracker();
  const runner = (name, backSize, laySize) => ({ name, back: 1.99, lay: 2, backSize, laySize });
  const matchId = 'quotes';
  await track(snap(-12, 100, 90, {matchId, runners: [runner('Alpha', 50, 100), runner('Beta', 100, 100)]}));
  const next = await track(snap(-11, 110, 90, {matchId, runners: [runner('Beta', 80, 60), runner('Alpha', 50, 70)]}));
  const estimate = readPreMatchFlow(next, next.serverTime).signals;
  assert.deepEqual(estimate.fake.values, [40, 40]);
  assert.equal(estimate.estimated, true);
  const update = await track(snap(-10, 110, 90, {matchId,
    spoofing: { team1: { fakeBack: 20, fakeLay: 7 }, team2: { fakeBack: 60, fakeLay: 13 } },
  }));
  const reported = readPreMatchFlow(update, update.serverTime).signals;
  assert.deepEqual(reported.fake.values, [33, 67]);
  assert.equal(reported.estimated, false);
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

test('Perth and Melbourne use the same shared close despite different local exposure and provider totals', () => {
  const teamNames = ['Perth Scorchers', 'Melbourne Stars'];
  const s = snap(90, 1, 999999, {teamNames, actualWinner:teamNames[1],
    preMatchVolume:{team1:{back:143642.54,lay:130898.94},team2:{back:5371.51,lay:6793.75}},
    preMatchPnl:{team1:-9015.42,team2:15847.07}});
  const local = {...s, preMatchCapture:{state:'locked', mode:'pre-match', teamNames, startTime:start,
    observedAt:start-242612142, lockedAt:start-242611983,
    volume:{team1:{back:377.13,lay:957.66},team2:{back:18.63,lay:22.43}}}};
  const preMatch = {stage:'P0', start, at:start-10539, teams:[
    {name:teamNames[1],back:23950.88,lay:12044.09,pnl:130409.74},
    {name:teamNames[0],back:537092.83,lay:384725.75,pnl:-64947.07},
  ]};
  for (const input of [s, local]) {
    assert.equal(readPreMatchFlow(input,s.serverTime,{rows:[]}).signals,undefined);
    const result=readPreMatchFlow(input,s.serverTime,{preMatch,rows:[]});
    assert.equal(result.replay,true);
    assert.equal(result.at,preMatch.at);
    assert.equal(result.signals.pick.winner,teamNames[0]);
    assert.deepEqual(result.signals.overall.shares.map(n=>n.toFixed(2)),['57.33','42.67']);
    assert.deepEqual(result.signals.pnl,[-64947.07,130409.74]);
    for (const field of ['five','ten','reversal','fake']) assert.equal(result.signals[field],null);
  }
});

test('reject unsafe checkpoints and use only a complete earlier observation of this fixture', () => {
  const s = snap(2, 500, 1);
  const teams=[{name:'Alpha',back:10,lay:0},{name:'Beta',back:50,lay:1}];
  const base={start,at:start-5000,teams,stage:'P0'};
  const earlier={...base,stage:'T4',at:start-290000};
  for (const changes of [{stage:'T6'}, {at:start}, {receivedAt:start}, {start:start+1}, {matchId:'different'},
    {teams:[teams[0],{...teams[1],name:'Other'}]}, {score:[{overs:'0.1'}]}, {hasDraw:true},
    {teams:[teams[0],{...teams[1],lay:null}]}, {teams:[teams[0],{...teams[1],trades:[{updatedAt:start}]}]}]) {
    const result=readPreMatchFlow(s,s.serverTime,{rows:[earlier],preMatch:{...base,...changes}});
    assert.equal(result.stage,'T4');
    assert.equal(result.signals.pick.winner,'Beta');
  }
  assert.equal(readPreMatchFlow({...s,preMatchFlowClosed:true},s.serverTime,{preMatch:base}).signals,undefined);
  const earlyLive = {...base, stage:'T6', at:start-60000};
  const local = observeMatchFlow(snap(-2, 1000, 2), start-120000);
  const early = readPreMatchFlow({...s, preMatchFlow:local}, s.serverTime, {rows:[earlyLive,earlier],preMatch:base});
  assert.equal(early.stage,'T4');
  assert.equal(early.signals.pick.winner,'Beta');
  assert.equal(readPreMatchFlow({...s, preMatchFlow:local},s.serverTime,{rows:[]}).signals,undefined);
});

test('read-only requests, tennis and toss never collect match samples', async () => {
  const track = tracker();
  for (const options of [{flowObservation:null},{market:'tennis'},{market:'toss'}]) {
    assert.equal((await track(snap(-10,100,200,{matchId:'distinct'}),options)).preMatchFlow,undefined);
  }
  const next = await track(snap(-5,110,240,{matchId:'distinct'}));
  assert.equal(next.preMatchFlow.five,null);
});
