const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { predictMatchWinner, DEFAULT_MATCH_MODE } = require('../utils/matchWinnerPredictor');
const { LEAGUE_MATCH_ALGORITHMS, getLeagueMatchAlgorithm } = require('../utils/normalLeagueMatchPredictor.mjs');
const records = JSON.parse(fs.readFileSync(require.resolve('../data/match_dataset.json'))).records;
const snapshot = {
  teamNames: ['India', 'Sri Lanka'],
  preMatchTotalBets: {team1:100,team2:300},
  preMatchVolume: { team1: {back: 100, lay: 30}, team2: {back: 20, lay: 5} },
  preMatchPnl: {team1: -40, team2: 40},
};

test('normal is the default and unknown prediction modes are rejected', () => {
  assert.equal(DEFAULT_MATCH_MODE, 'rules');
  // Cricket abstains pre-match without In-play P/L; with In-play P/L uses rules mode
  assert.equal(predictMatchWinner(snapshot), null);
  const prediction = predictMatchWinner({ ...snapshot, competitionName:'WBBL', inPlay: true, inPlayPnl: { team1: 100, team2: -50 } });
  assert.equal(prediction.mode, 'rules');
  assert.equal(prediction.modelScope, 'rules');
  assert.throws(() => predictMatchWinner(snapshot, { mode: 'historical-fit' }), /Unknown match prediction mode/);
});

test('registered league profiles are distinct and unknown leagues abstain', () => {
  assert.equal(LEAGUE_MATCH_ALGORITHMS.length, 56);
  assert.equal(new Set(LEAGUE_MATCH_ALGORITHMS.map(a => a.algorithmId)).size, LEAGUE_MATCH_ALGORITHMS.length);
  assert.equal(new Set(LEAGUE_MATCH_ALGORITHMS.map(a => a.parameters)).size, LEAGUE_MATCH_ALGORITHMS.length);
  for (const record of records) {
    const algorithm = getLeagueMatchAlgorithm(record.competitionName);
    const prediction = predictMatchWinner({...record.snapshot, competitionName: record.competitionName});
    if (!algorithm) assert.equal(prediction,null);
  }
});

test('Women’s T20I waits for P&L while tennis keeps its pre-match inputs', () => {
  assert.equal(predictMatchWinner({...snapshot, competitionName: 'Womens International Twenty20 Matches'}), null);
  assert.equal(predictMatchWinner({...snapshot, competitionName: "Women's Asia Cup T20"}), null);
  const tennisMens = predictMatchWinner({...snapshot, sport: 'tennis', competitionName: 'ATP Tour'});
  assert.equal(tennisMens.winner, 'Sri Lanka');
  const tennisWomens = predictMatchWinner({...snapshot, sport: 'tennis', competitionName: 'WTA Tour'});
  assert.equal(tennisWomens.winner, 'India');
});

test('known aliases resolve and unknown leagues abstain even on a reversal', () => {
  assert.equal(getLeagueMatchAlgorithm('ACC Mens Premier Cup'), getLeagueMatchAlgorithm("ACC Men's Premier Cup"));
  assert.equal(getLeagueMatchAlgorithm('CPL').league, 'Caribbean Premier League');
  const prediction = predictMatchWinner({...snapshot, competitionName: 'New Unregistered League', inPlay: true, inPlayPnl: { team1: 100, team2: -50 }});
  assert.equal(prediction,null);
});

test('strict majorities keep their rules and undecided leagues use the chosen positive change', async () => {
  const {leaguePnlRules} = require('../shared/leaguePnlRules.mjs');
  const {predictMatchStart, cricketPredictionView} = await import('../../frontend/src/utils/matchStartPredictor.js');
  const reviewed = leaguePnlRules.filter(r=>!r.manual);
  assert.equal(reviewed.length,40);
  const count = direction => reviewed.filter(r=>r.direction===direction).length;
  assert.deepEqual([count('loss'),count('profit'),count(null)], [17,23,0]);
  assert.equal(leaguePnlRules.reduce((sum,r)=>sum+r.samples,0),211);
  const t20i = leaguePnlRules.find(r=>r.league==='International Twenty20 Matches');
  assert.deepEqual([t20i.positiveToNegative,t20i.negativeToPositive,t20i.id],[6,6,'pnl-positive-difference']);
  const defaults = leaguePnlRules.filter(r => r.manual && r.positiveToNegative != null &&
    r.positiveToNegative === r.negativeToPositive && r.league !== 'International Twenty20 Matches');
  assert.equal(defaults.length, 10);
  for (const rule of defaults) {
    const s = { ...snapshot, competitionName: rule.league, status: 'live',
      preMatchPnl:{team1:100,team2:-150}, inPlayPnl:{team1:90,team2:-120} };
    assert.equal(rule.id,'pnl-positive-difference',rule.league);
    assert.equal(predictMatchWinner(s).winner,'Sri Lanka',rule.league);
    assert.equal(cricketPredictionView({...s,status:'completed'}).prediction.winnerName,'Sri Lanka',rule.league);
    assert.equal(predictMatchWinner({...s,inPlayPnl:{team1:120,team2:-90}}),null,rule.league);
  }
  for(const rule of reviewed) {
    const competitionName=rule.league;
    const s={...snapshot,competitionName,status:'live',inPlayPnl:{team1:100,team2:-50}};
    const index = Math.sign(rule.positiveToNegative-rule.negativeToPositive);
    const expected = index===0 ? undefined : s.teamNames[index>0?1:0];
    const alg=getLeagueMatchAlgorithm(competitionName);
    assert.equal(alg.predict(s)?.winner,expected,competitionName);
    assert.equal(predictMatchWinner(s)?.winner,expected,competitionName);
    assert.equal(predictMatchStart(s)?.winnerName,expected,competitionName);
    assert.equal(cricketPredictionView(s).prediction?.winnerName,expected,competitionName);
    assert.equal(predictMatchWinner({...s,status:'completed',inPlay:true}),null,competitionName);
    assert.equal(predictMatchWinner({...s,inPlayPnl:s.preMatchPnl}),null,competitionName);
  }
});

test('every reviewed league compares two negative or two positive in-play readings by signed value', async () => {
  const { leaguePnlRules } = require('../shared/leaguePnlRules.mjs');
  const { predictMatchStart, cricketPredictionView } = await import('../../frontend/src/utils/matchStartPredictor.js');
  for (const rule of leaguePnlRules.filter(r => !r.manual)) {
    const competitionName = rule.league;
    const algorithm = getLeagueMatchAlgorithm(competitionName);
    for (const [team1, team2, lowerIndex] of [
      [-1200, -300, 0], [-300, -1200, 1], [950, 120, 1], [120, 950, 0],
    ]) {
      const s = { ...snapshot, competitionName, status: 'live', inPlayPnl: { team1, team2 } };
      const index = rule.direction === 'loss' ? lowerIndex : 1 - lowerIndex;
      const expected = rule.direction ? s.teamNames[index] : undefined;
      const pick = predictMatchWinner(s);
      assert.equal(pick?.winner, expected, competitionName);
      assert.equal(algorithm.predict(s)?.winner, expected, competitionName);
      assert.equal(predictMatchStart(s)?.winnerName, expected, competitionName);
      assert.equal(cricketPredictionView(s).prediction?.winnerName, expected, competitionName);
      assert.equal(predictMatchWinner({ ...s, preMatchPnl: null }), null, competitionName);
      if (pick) {
        assert.equal(pick.winnerIdx, index);
        assert.equal(pick.pnlSameSignEvidence.comparison, rule.direction === 'loss' ? 'lower' : 'higher');
        assert.equal(pick.pnlReversalEvidence, undefined);
        assert.doesNotMatch(pick.condition, /historical wins/);
      }
    }
  }
});

const silver = {
  competitionName: 'Pakistan National T20 Cup Silver',
  teamNames: ['Larkana Bulls', 'Islamabad Leopards'], status: 'live',
  preMatchPnl: { team1: 282.28, team2: -126.6829 },
  inPlayPnl: { team1: 321.2235, team2: -139.9687 },
};

test('Silver picks the negative change without a zero crossing across server and frontend', async () => {
  const { cricketPredictionView, predictMatchStart, lockMatchStartPrediction } =
    await import('../../frontend/src/utils/matchStartPredictor.js');
  const pick = predictMatchWinner(silver);
  assert.equal(pick.winner, 'Islamabad Leopards');
  assert.equal(pick.winnerIdx, 1);
  assert.equal(pick.formulaId, 'pnl-negative-difference');
  assert.equal(pick.validation, 'unvalidated');
  assert.equal(pick.pnlReversalEvidence, undefined);
  assert.deepEqual(getLeagueMatchAlgorithm('Pakistan National T20 Cup (Silver) 2026').predict(silver), pick);
  const view = cricketPredictionView(silver);
  assert.equal(view.prediction.winnerName, pick.winner);
  assert.equal(view.message, 'Negative P&L change (-13.29 vs +38.94)');
  assert.deepEqual(predictMatchStart(silver), view.prediction);
  assert.deepEqual(view.prediction.signals.map(s => [s.label, s.v1, s.v2]), [
    ['Pre-match P&L', '+282.28', '-126.6829'],
    ['In-play P&L', '+321.2235', '-139.9687'],
    ['P&L change', '+38.9435', '-13.2858'],
  ]);
  const opposite = { ...silver, inPlayPnl: { team1: 200, team2: -90 } };
  assert.equal(predictMatchWinner(opposite).winner, 'Larkana Bulls');
  assert.equal(lockMatchStartPrediction(predictMatchStart(opposite), view.prediction).winnerName, 'Islamabad Leopards');
  assert.equal(lockMatchStartPrediction(null, view.prediction), view.prediction);
  const swapped = { ...silver, teamNames: ['Islamabad Leopards', 'The Draw', 'Larkana Bulls'],
    preMatchPnl: { team1: '-126.6829', team3: 282.28 }, inPlayPnl: { team1: -139.9687, team3: '321.2235' } };
  assert.equal(predictMatchWinner(swapped).winnerIdx, 0);
});

test('Silver needs opposite changes, an open match and both periods, and stays league-specific', () => {
  for (const fields of [
    { inPlayPnl: { team1: 280, team2: -140 } }, { inPlayPnl: { team1: 320, team2: -100 } },
    { inPlayPnl: { team1: 282.28, team2: -140 } }, { inPlayPnl: { team1: 320 } },
    { preMatchPnl: null }, { preMatchPnl: {team1: NaN, team2: 100} },
    { status: 'upcoming' }, { status: 'completed', inPlay: true }, { crex: { status: 'ended' } },
    { competitionName: 'Pakistan National T20 Cup' }, { competitionName: 'Pakistan National T20 Cup Gold' },
    { competitionName: "Pakistan National Women's T20 Cup" }, { competitionName: 'WBBL' },
  ]) assert.equal(predictMatchWinner({ ...silver, ...fields }), null);
});

test('BBL alone uses rising P&L as a fallback when mixed signs stay on their original sides', async () => {
  const { cricketPredictionView, predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  const input = {
    sport:'cricket', status:'live', competitionName:'Twenty20 Big Bash',
    teamNames:['Sydney Sixers', 'Melbourne Renegades'],
    preMatchPnl:{team1:-56831.5313, team2:95713.0574}, inPlayPnl:{team1:-363256.431,team2:677530.0499},
  };
  const pick = predictMatchWinner(input);
  assert.equal(pick.winner,'Melbourne Renegades');
  assert.equal(pick.algorithmStrategy,'pnl-positive-difference');
  assert.equal(pick.validation,'unvalidated');
  assert.equal(pick.pnlReversalEvidence,undefined);
  assert.equal(predictMatchStart(input).winnerName,pick.winner);
  assert.equal(predictMatchWinner({...input, competitionName:'BBL 2026-27', inPlayPnl:{team1:-29000,team2:54000}}).winner,'Sydney Sixers');
  for (const competitionName of ['ILT20','WBBL','ODI']) assert.equal(predictMatchWinner({...input,competitionName}),null);
  for (const inPlayPnl of [{team1:-1000,team2:100000},{team1:-60000,team2:90000},input.preMatchPnl]) {
    assert.equal(predictMatchWinner({...input,inPlayPnl}),null);
  }
  for (const fixture of [input,silver]) {
    const ended = { ...fixture, status:'completed', aiPrediction:{winner:fixture.teamNames[0]}, actualWinner:fixture.teamNames[0] };
    const view = cricketPredictionView(ended);
    assert.equal(view.prediction.winnerName,fixture.teamNames[1]);
    assert.equal(view.prediction.timing,'saved');
    assert.equal(view.prediction.lockedAt,null);
    assert.equal(predictMatchStart(ended),null);
    assert.equal(predictMatchWinner(ended),null);
    for (const fields of [{_seeded:true},{preMatchPnl:null},{status:'cancelled'},{inPlayPnl:null},
      {crex:{scorecard:{status:'abandoned'}}}]) {
      assert.equal(cricketPredictionView({...ended,...fields}).prediction,null);
    }
  }
});

test('same-sign picks respect the live state, ties, invalid readings and team indexes', () => {
  const s = { competitionName: 'WBBL', teamNames: ['A', 'The Draw', 'B'], status: 'live',
    preMatchPnl:{team1:4,team3:-5}, inPlayPnl: { team1: '-0.004', team2: -999, team3: '-0.005' } };
  assert.equal(predictMatchWinner(s).winnerIdx, 2);
  for (const team3 of [0, '-0.004', null, undefined, false, 'bad', Infinity, NaN]) {
    assert.equal(predictMatchWinner({ ...s, inPlayPnl: { ...s.inPlayPnl, team3 } }), null);
  }
  for (const change of [{ status:'upcoming' }, { status:'ended' }, { crex:{ status:'completed' } },
    { competitionName:'Unreviewed League' }, { sport:'toss' }, { _seeded:true }]) {
    assert.equal(predictMatchWinner({ ...s, ...change }), null);
  }
});

test('a live flag never bypasses an ended scorecard, cancellation or invalid data', () => {
  const live={...snapshot,competitionName:'BBL',inPlay:true,inPlayPnl:{team1:100,team2:-50}};
  assert.equal(predictMatchWinner(live).winner,'India');
  assert.equal(predictMatchWinner({...live,crex:{status:'live',statusText:'Sri Lanka won the toss'}}).winner,'India');
  assert.equal(predictMatchWinner({...live,crex:{status:'live',statusText:'IND Won by 5 wickets'}}),null);
  assert.equal(predictMatchWinner({...live,crex:{scorecard:{runningBall:{outcomeText:'Match Ended'}}}}),null);
  for(const status of ['upcoming','ended','verified','closed','pending','cancelled','abandoned','no result']) {
    assert.equal(predictMatchWinner({...live,status}),null);
  }
  for(const change of [{crex:{status:'live',scorecard:{status:'completed'}}},{_seeded:true},{error:'stale'},
    {teamNames:['A','A']},{teamNames:['A','B','C']},{teamNames:['','B']}]) {
    assert.equal(predictMatchWinner({...live,...change}),null);
  }
  for(const field of ['preMatchPnl','inPlayPnl']) for(const key of ['team1','team2']) {
    for(const value of [0,null,undefined,NaN,Infinity,true,'', '  ',{},[], 'bad']) {
      assert.equal(predictMatchWinner({...live,[field]:{...live[field],[key]:value}}),null);
    }
  }
  assert.equal(predictMatchWinner({...live,teamNames:['A','The Draw','B'],
    preMatchPnl:{team1:'3',team2:-5,team3:'-4'},inPlayPnl:{team1:'-1',team2:9,team3:'0.001'}}).winnerIdx,2);
});

test('Vijay Hazare Trophy selects the single negative pre-match P&L independently of live play', async () => {
  const { cricketPredictionView, predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  const fixture = {
    competitionName: 'Vijay Hazare Trophy', teamNames: ['Mumbai', 'Hyderabad Cc'],
    preMatchPnl: { team1: -1168.7962, team2: 4304.7125 }, status: 'upcoming', firstCricketPrediction: null,
  };
  const pick = predictMatchWinner(fixture);
  assert.equal(pick.winner, 'Mumbai');
  assert.equal(pick.formulaId, 'pnl-negative-prematch');
  assert.equal(pick.inputTiming, 'prematch-pnl');
  assert.equal(pick.validation, 'unvalidated');
  assert.deepEqual(getLeagueMatchAlgorithm('Vijay Hazare Trophy 2026-27').predict(fixture), pick);
  const view = cricketPredictionView(fixture);
  assert.deepEqual(predictMatchStart(fixture), view.prediction);
  assert.deepEqual(view.prediction.signals.map(s => [s.label, s.v1, s.v2]), [
    ['Pre-match P&L', '-1,168.7962', '+4,304.7125'],
  ]);
  const live = { ...fixture, status: 'live', inPlayPnl: { team1: 900, team2: -500 } };
  assert.equal(cricketPredictionView(live).prediction.winnerName, 'Mumbai');
  const ended = { ...live, status: 'ended', actualWinner: 'Hyderabad Cc' };
  assert.equal(cricketPredictionView(ended).prediction.winnerName, 'Mumbai');
  assert.equal(predictMatchWinner(ended), null);
  const swapped = { ...fixture, teamNames: ['Hyderabad Cc', 'The Draw', 'Mumbai'],
    preMatchPnl: { team1: 0, team2: -999, team3: '-3.25' } };
  assert.equal(predictMatchWinner(swapped).winnerIdx, 2);
  for (const preMatchPnl of [null, {team1:-4}, {team1:'bad',team2:-1}, {team1:-2,team2:-1},
    {team1:2,team2:1}, {team1:0,team2:0}]) {
    assert.equal(cricketPredictionView({ ...live, preMatchPnl }).prediction, null);
  }
  for (const fields of [{ status:'cancelled' }, { _seeded:true }, { competitionName:'Unknown' }]) {
    assert.equal(cricketPredictionView({ ...fixture, ...fields }).prediction, null);
  }
});

test('D3 Trophy T20 picks the only team with positive pre-match P&L even when its live P&L falls', async () => {
  const { cricketPredictionView, predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  const fixture = {
    competitionName: 'D3 Trophy T20', teamNames: ['Walton', 'Fortune'], status: 'upcoming',
    preMatchPnl: { team1: -22.6792, team2: '13.9662' },
  };
  const pick = predictMatchWinner(fixture);
  assert.equal(pick.winner, 'Fortune');
  assert.equal(pick.winnerIdx, 1);
  assert.equal(pick.formulaId, 'pnl-positive-prematch');
  assert.equal(pick.ruleDirection, 'profit');
  assert.equal(pick.inputTiming, 'prematch-pnl');
  assert.deepEqual(getLeagueMatchAlgorithm('D3 Trophy T20 2026').predict(fixture), pick);
  const live = { ...fixture, status: 'live', inPlayPnl: { team1: 100, team2: -90 } };
  assert.deepEqual(predictMatchWinner(live), pick);
  assert.deepEqual(predictMatchStart(live).signals.map(s => [s.label, s.v1, s.v2]), [
    ['Pre-match P&L', '-22.6792', '+13.9662'],
  ]);
  assert.equal(cricketPredictionView({ ...fixture, status: 'ended' }).prediction.winnerName, 'Fortune');
  assert.equal(predictMatchWinner({ ...fixture, preMatchPnl: { team1: 1.85, team2: 0 } }).winner, 'Walton');
  for (const preMatchPnl of [null, { team1: 2 }, { team1: 'bad', team2: 1 }, { team1: 2, team2: 1 },
    { team1: -2, team2: -1 }, { team1: -2, team2: 0 }]) {
    assert.equal(cricketPredictionView({ ...live, preMatchPnl }).prediction, null);
  }
});

test('Oman D20 selects the positive change even when the in-play balance is negative', async () => {
  const { cricketPredictionView } = await import('../../frontend/src/utils/matchStartPredictor.js');
  for (const competitionName of ['Oman D20', 'Oman D20 League 2026']) {
    const s = { ...snapshot, competitionName, status:'live', inPlayPnl:{ team1:-20, team2:10 } };
    const pick = predictMatchWinner(s);
    assert.equal(pick.formulaId, 'pnl-positive-difference');
    assert.equal(pick.winner, 'India');
    assert.equal(cricketPredictionView({ ...s, status:'completed' }).prediction.winnerName, 'India');
    assert.equal(predictMatchWinner({ ...s, inPlayPnl:{ team1:-70, team2:50 } }).winner, 'Sri Lanka');
    assert.equal(predictMatchWinner({ ...s, inPlayPnl:{ team1:-20, team2:50 } }), null);
  }
});

test('generic in-play and old formula overrides cannot force a pick', () => {
  const s={...snapshot,competitionName:'Unknown League',status:'live',inPlayPnl:{team1:100,team2:-50},
    leagueFormula:{id:'high-back',locked:true,winner:'India'},aiPrediction:{winner:'India'}};
  assert.equal(predictMatchWinner(s),null);
  const { getMatchRuleDirection, getTossPlRuleDirection }=require('../utils/normalLeagueMatchPredictor.mjs');
  for(const name of ['BBL','Twenty20 Big Bash 2026-27','Big Bash League','T20 Big Bash']){
    assert.equal(getMatchRuleDirection({competitionName:name}),'profit');
    assert.equal(getTossPlRuleDirection({competitionName:name}),null);
  }
  assert.equal(getMatchRuleDirection({competitionName:'Emirates D20 League 2026'}),'loss');
  assert.equal(getMatchRuleDirection({competitionName:'Oman D20'}),'profit');
  assert.equal(getTossPlRuleDirection({competitionName:'Oman D20'}),'profit');
});
