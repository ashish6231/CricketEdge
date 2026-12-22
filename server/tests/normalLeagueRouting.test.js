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
  assert.equal(LEAGUE_MATCH_ALGORITHMS.length, 51);
  assert.equal(new Set(LEAGUE_MATCH_ALGORITHMS.map(a => a.algorithmId)).size, LEAGUE_MATCH_ALGORITHMS.length);
  assert.equal(new Set(LEAGUE_MATCH_ALGORITHMS.map(a => a.parameters)).size, LEAGUE_MATCH_ALGORITHMS.length);
  for (const record of records) {
    const algorithm = getLeagueMatchAlgorithm(record.competitionName);
    const prediction = predictMatchWinner({...record.snapshot, competitionName: record.competitionName});
    if (!algorithm) assert.equal(prediction,null);
  }
});

test('Women’s T20I abstains while tennis keeps its pre-match inputs', () => {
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

test('the reviewed counts select a direction only for a strict majority', async () => {
  const {leaguePnlRules} = require('../shared/leaguePnlRules.mjs');
  const {predictMatchStart, cricketPredictionView} = await import('../../frontend/src/utils/matchStartPredictor.js');
  const count = direction => leaguePnlRules.filter(r=>r.direction===direction).length;
  assert.deepEqual([count('loss'),count('profit'),count(null)], [17,23,11]);
  assert.equal(leaguePnlRules.reduce((sum,r)=>sum+r.samples,0),211);
  assert.equal(leaguePnlRules.filter(r=>!r.samples).length,2);
  for(const rule of leaguePnlRules) {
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
  for (const rule of leaguePnlRules) {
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
      assert.equal(predictMatchWinner({ ...s, preMatchPnl: null })?.winner, expected, competitionName);
      if (pick) {
        assert.equal(pick.winnerIdx, index);
        assert.equal(pick.pnlSameSignEvidence.comparison, rule.direction === 'loss' ? 'lower' : 'higher');
        assert.equal(pick.pnlReversalEvidence, undefined);
        assert.doesNotMatch(pick.condition, /historical wins/);
      }
    }
  }
});

test('same-sign picks respect the live state, ties, invalid readings and team indexes', () => {
  const s = { competitionName: 'WBBL', teamNames: ['A', 'The Draw', 'B'], status: 'live',
    inPlayPnl: { team1: '-0.004', team2: -999, team3: '-0.005' } };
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

test('generic in-play and old formula overrides cannot force a pick', () => {
  for(const competitionName of ['Oman D20', 'International T20', 'WT20I', 'South Africa T20 Challenge', 'Test Matches']) {
    const s={...snapshot,competitionName,status:'live',inPlayPnl:{team1:100,team2:-50},
      leagueFormula:{id:'high-back',locked:true,winner:'India'},aiPrediction:{winner:'India'}};
    assert.equal(predictMatchWinner(s),null);
  }
  const { getMatchRuleDirection, getTossPlRuleDirection }=require('../utils/normalLeagueMatchPredictor.mjs');
  for(const name of ['BBL','Twenty20 Big Bash 2026-27','Big Bash League','T20 Big Bash']){
    assert.equal(getMatchRuleDirection({competitionName:name}),'profit');
    assert.equal(getTossPlRuleDirection({competitionName:name}),'loss');
  }
  assert.equal(getMatchRuleDirection({competitionName:'Emirates D20 League 2026'}),'loss');
  assert.equal(getTossPlRuleDirection({competitionName:'Oman D20'}),'loss');
});
