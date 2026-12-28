const test = require('node:test');
const assert = require('node:assert/strict');
const { stageKeys, researchCadence, createResearchStore, tennisObservation, tossObservation } = require('../services/cricketResearch');
const { marketReading, quality, movements } = require('../shared/cricketResearch.mjs');

const startTime=Date.parse('2026-12-26T10:15:00Z');
const pre={status:'upcoming',startTime};
const live={...pre,status:'in-play'};
const sample={
  teamNames:['A','B'],
  teams:{
    A:{pnlIfWins:-20,totalBet:10,trades:[{type:'back',price:2,size:50}]},
    B:{pnlIfWins:0,totalBet:30,trades:[{type:'lay',price:3,size:10}]},
  },
  advancedMetrics:{team1:{back:40,lay:10},team2:{back:10,lay:0}},
  marketSignals:{moreBettedTeam:'B',prediction:{prediction:'A'},supportConfidence:0},
  trueMarketLoad:{team1:{totalSupport:0,supportPercentage:50},team2:{totalSupport:0,supportPercentage:50}},
};

test('fixed windows are bounded and independent of prediction lock or room',()=>{
  for (const [minutes,stage] of [[60,'T1'],[30,'T2'],[5,'T4'],[1,'T5']]) {
    const at=startTime-minutes*60000;
    assert.ok(researchCadence(pre,at)>0);
    assert.deepEqual(stageKeys(pre,sample,null,at-1),[]);
    assert.deepEqual(stageKeys(pre,sample,null,at+10000),[stage]);
    assert.deepEqual(stageKeys(pre,sample,null,at+60000),[]);
  }
  assert.deepEqual(stageKeys(pre,sample,{tossText:'Toss Winner: A (opt to Bat)'},startTime-25*60000),['T3']);
  assert.deepEqual(stageKeys(pre,sample,{tossText:'Toss pending'},startTime-25*60000),[]);
  assert.deepEqual(stageKeys(live,sample,{status:'completed'},startTime),[]);
  assert.equal(researchCadence({...live,status:'completed'},startTime),0);
});

test('tennis captures timed checkpoints and the first live sample without cricket milestones',()=>{
  assert.equal(tennisObservation(pre,startTime-62*60000).nextAt, startTime-60*60000);
  const detail = {tossText:'Toss Winner: A',scorecard:{team1:{overs:'1.0'}}};
  for (const [index, minutes] of [60,30,15,5,1].entries()) {
    const at = startTime - minutes * 60000;
    assert.deepEqual(stageKeys(pre,sample,detail,at,'tennis'),['T'+(index+1)]);
    assert.deepEqual(stageKeys(pre,sample,detail,at+60000,'tennis'),[]);
  }
  assert.deepEqual(stageKeys(live,sample,detail,startTime,'tennis'),['T6']);
  assert.deepEqual(stageKeys(pre,{...sample, inPlay:true},null,startTime-5000,'tennis'),['T6']);
  assert.deepEqual(stageKeys({...live,status:'completed'},sample,null,startTime,'tennis'),[]);
});

test('six toss windows use scheduled match time and stop at an early toss result', () => {
  const minutes = [120, 90, 60, 50, 40, 35];
  for (const [i, before] of minutes.entries()) {
    const at = startTime - before * 60000;
    const stage = 'T' + (i + 1);
    assert.deepEqual(tossObservation(pre, at - 1), { nextAt: at });
    assert.deepEqual(stageKeys(pre, sample, null, at, 'toss'), [stage]);
    assert.deepEqual(stageKeys(pre, sample, null, at + 59999, 'toss'), [stage]);
    assert.deepEqual(stageKeys(pre, sample, null, at + 60000, 'toss'), []);
    for (const closed of [{ actualWinner: 'A' }, { status: 'ended' }, { inPlay: true },
      { tossText: 'B won the toss' }, { status: 'void' }, { marketStatus: 'CLOSED' }, { runners: [{ status: 'WINNER' }] }]) {
      assert.deepEqual(stageKeys(pre, { ...sample, ...closed }, null, at, 'toss'), []);
      assert.deepEqual(tossObservation({ ...pre, ...closed }, at), {});
    }
  }
  assert.deepEqual(stageKeys(pre, sample, null, startTime - 300000, 'toss'), []);
  assert.deepEqual(stageKeys(live, sample, null, startTime, 'toss'), []);
});

test('toss history keeps the earliest reading, separate from match IDs and cricket milestones', async () => {
  const writes = [];
  const db = {
    async $executeRaw(_sql, ...args) { if (args.length) writes.push(args); },
    async $queryRaw(_sql, id, start) {
      return writes.filter(r => r[0] === id && r[1] === start).map(r => ({ payload: r[4] }));
    },
  };
  const store = createResearchStore(db, 'toss');
  const snapshot = { ...sample, matchId: 'same', threeMinPnl: { team1: 0, team2: null },
    supportMetrics: { team1: {support: 48.6} }, preMatchVolume: {team1:{total: 0}},
    threeMinVolume: { team1: { back: 700 } }, syntheticSupport: { teamA: { supportProduct: 23 } },
    netSupport: { teamA: {netSupportValue: 130} }, sentimentScore: { teamA: {sentimentScore: -23} },
    bookmakerExposure: {team1:{netExposure: 70}} };
  const at = startTime - 60 * 60000;
  await store.observe('same', pre, {...snapshot,serverTime:at}, null, at + 65000);
  await store.observe('same', pre, {...snapshot,startTime:startTime+60000}, null, at);
  await store.observe('other', pre, snapshot, null, at);
  assert.equal(writes.length, 0);
  await createResearchStore(db).observe('same', pre, sample, null, at);
  for (const m of [120,90,60,50,40,35]) {
    const time = startTime - m * 60000;
    await store.observe('same', pre, snapshot, null, time);
    await store.observe('same', pre, { ...snapshot, threeMinPnl: null }, null, time + 2000);
  }
  assert.equal(writes.filter(r=>r[0]==='toss:same').length, 6);
  const history = await createResearchStore(db, 'toss').history('same', startTime);
  assert.deepEqual(history.rows.map(r=>r.stage), ['T1','T2','T3','T4','T5','T6']);
  assert.equal(history.preMatch, undefined);
  assert.equal(history.movements.length, 5);
  assert.ok(history.movements.every(m => !m.label));
  assert.deepEqual(history.movements.map(m=>m.minutes), [30,30,10,10,5]);
  const saved = history.rows[2];
  assert.equal(saved.at, at);
  assert.deepEqual(saved.threeMinPnl, snapshot.threeMinPnl);
  assert.deepEqual(saved.threeMinVolume, snapshot.threeMinVolume);
  assert.deepEqual(saved.signals, snapshot.marketSignals);
  for (const key of ['syntheticSupport','netSupport','trueMarketLoad','bookmakerExposure','sentimentScore','supportMetrics','preMatchVolume']) {
    assert.deepEqual(saved[key], snapshot[key]);
  }
  assert.equal(saved.teams[0].trades[0].size, 50);
  assert.deepEqual((await store.history('same', startTime + 60000)).rows, []);
});

test('tennis and cricket with the same ID keep separate readings and movement labels',async()=>{
  const rows = [];
  const db = {
    async $executeRaw(_sql,...args) { if(args.length) rows.push(args); },
    async $queryRaw(_sql,id,start) {
      return rows.filter(r=>r[0]===id && r[1]===start).map(r=>({payload:r[4]}));
    },
  };
  const cricket = createResearchStore(db);
  const tennis = createResearchStore(db,'tennis');
  await cricket.observe('same',pre,sample,null,startTime-60*60000);
  for (const minutes of [30,15]) await tennis.observe('same',pre,sample,null,startTime-minutes*60000);
  await tennis.observe('same',live,sample,null,startTime+1000);
  await tennis.observe('same',live,sample,null,startTime+2000);
  const history = await tennis.history('same',startTime);
  assert.deepEqual(history.rows.map(r=>r.stage),['T2','T3','T6']);
  assert.equal(history.rows[2].at,startTime+1000);
  assert.equal(history.movements[0].label,undefined);
  assert.deepEqual((await cricket.history('same',startTime)).rows.map(r=>r.stage),['T1']);
});

test('first innings only, never fabricate missed over boundaries',()=>{
  const keys=(a,b,target)=>stageKeys(live,sample,{scorecard:{team1:{overs:a},team2:{overs:b},target}},startTime);
  assert.deepEqual(keys('(1.0)','Yet To Bat'),['T6','T7']);
  assert.deepEqual(keys(null,'3.0'),['T6','T8']);
  assert.deepEqual(keys('3.1',null),['T6']);
  assert.deepEqual(keys('20.0','1.0'),['T6']);
  assert.deepEqual(keys(null,'1.0',180),['T6']);
});

test('missing, conflicting and zero metrics have distinct coverage',()=>{
  const row=marketReading(sample,startTime);
  const flags=quality(row);
  assert.equal(row.teams[0].load,25);
  assert.equal(row.teams[0].ratio,4);
  assert.equal(row.teams[1].ratio,null);
  assert.equal(flags.trueLoad,'zero');
  assert.equal(flags.exposure,'missing');
  assert.equal(flags.confidence,'zero');
  assert.equal(flags.prediction,'present');
  assert.equal(flags.most,'present');
  assert.equal(flags.trades,'nonzero');
  row.signals.riskTeam='C';
  row.volumeChecks[1]=false;
  assert.equal(quality(row).risk,'unmatched');
  assert.equal(quality(row).trades,'mismatch');
});

test('movements align by team and use pre-start close, with no live leakage',()=>{
  const stage=(stage,minutes,volume,pnl)=>({stage,at:startTime+minutes*60000,teams:[{name:'A',volume,pnl},{name:'B',pnl:0}]});
  const a=stage('T4',-5,100,-4),b=stage('T5',-1,140,5),c=stage('T6',1,180,0);
  b.teams.reverse();
  const rows=movements([c,b,a],stage('P0',-0.2,145,8));
  assert.equal(rows[0].teams[1].reversal,'− → +');
  assert.equal(rows[0].teams[1].pnl,9);
  assert.equal(rows[1].teams[0].rateChange,10);
  assert.equal(rows[1].teams[0].load,null);
  assert.equal(rows[2].teams[0].volume,45);
  assert.equal(movements([a,c]).length,1);
  assert.equal(movements([a,c])[0].label,null);
});

test('duplicate stage observations do not rewrite history, failed writes retry',async()=>{
  const db={writes:[],async $executeRaw(sql,...args){
    if(!args.length)return;
    if(!this.retry){this.retry=true;throw Error('unavailable');}
    this.writes.push(args);
  }};
  const store=createResearchStore(db);
  await assert.rejects(store.observe('1',pre,sample,null,startTime-300000));
  await store.observe('1',pre,sample,null,startTime-298000);
  await store.observe('1',pre,sample,null,startTime-297000);
  assert.equal(db.writes.length,1);
  assert.equal(JSON.parse(db.writes[0][4]).stage,'T4');
});

test('cricket keeps the pre-start close with provider values and ladders separate from T5 and live readings',async()=>{
  const saved=new Map();
  const store=createResearchStore({
    async $executeRaw(_sql,...args) { if(args.length) saved.set(args[2],args[4]); },
    async $queryRaw() { return [...saved.values()].map(payload=>({payload})); },
  });
  await store.observe('42',pre,sample,null,startTime-59000);
  const last={...sample,trueMarketLoad:{team1:{totalSupport:175},team2:{totalSupport:25}}};
  await store.observe('42',pre,last,null,startTime-1000);
  await store.observe('42',live,sample,null,startTime+1000);
  const history=await store.history('42',startTime);
  assert.deepEqual(history.rows.map(r=>r.stage),['T5','T6']);
  assert.equal(history.preMatch.at,startTime-1000);
  assert.equal(history.preMatch.trueMarketLoad.team1.totalSupport,175);
  assert.equal(history.preMatch.teams[0].trades[0].size,50);
  assert.equal(history.rows[0].trueMarketLoad.team1.totalSupport,0);
  saved.set('P0',JSON.stringify({stage:'P0',at:startTime-2000,start:startTime,teams:[]}));
  assert.equal((await store.history('42',startTime)).preMatch,undefined);
});

test('shared close preserves the exact momentum windows and rejects a delayed pre-start message',async()=>{
  const { readPreMatchFlow, observeMatchFlow } = require('../utils/preMatchFlow.mjs');
  const saved = new Map();
  const store = createResearchStore({
    async $executeRaw(_sql,...args) { if (args.length) saved.set(args[2],args[4]); },
    async $queryRaw() { return [...saved.values()].map(payload=>({payload})); },
  });
  const at = startTime - 11000;
  const snapshot = {...sample,...pre,matchId:'42',serverTime:at};
  const flow = {...observeMatchFlow(snapshot,at),five:[1,20],ten:[3,25]};
  await store.observe('42',pre,snapshot,null,at,{...snapshot,preMatchFlow:flow});
  await store.observe('42',pre,{...snapshot,serverTime:startTime-500},null,startTime+1);
  const history = await store.history('42',startTime);
  assert.equal(history.preMatch.receivedAt,at);
  const reading = readPreMatchFlow({...snapshot,...live},startTime+1000,history);
  assert.equal(reading.at,at);
  assert.equal(reading.replay,false);
  assert.equal(reading.signals.pick.winner,'B');
  assert.deepEqual(reading.signals.five.values,[1,20]);
  assert.deepEqual(reading.signals.ten.values,[3,25]);
});

test('a cached toss from a different fixture cannot trigger T3',async()=>{
  const db={calls:0,async $executeRaw(){this.calls++;}};
  const store=createResearchStore(db);
  const at=startTime-25*60000;
  const detail={fixtureTossText:null,tossText:'Toss Winner: B',scorecard:{tossText:'Toss Winner: B'}};
  await store.observe('2',pre,sample,detail,at);
  assert.equal(db.calls,0);
  await store.observe('2',pre,sample,{...detail,fixtureTossText:'Toss Winner: A'},at);
  assert.equal(db.calls,2);
});
