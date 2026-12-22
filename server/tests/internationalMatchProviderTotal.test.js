const test = require('node:test');
const assert = require('node:assert/strict');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');
const { predictNormalLeagueMatch, getLeagueMatchAlgorithm } = require('../utils/normalLeagueMatchPredictor.mjs');
const league = 'International Twenty20 Matches';
const categories = ['International Twenty20 Matches','One Day Internationals','Test Matches',
  'Womens International Twenty20 Matches','Womens One Day Internationals','Unofficial International Matches'];
const input = {competitionName:league,teamNames:['India','West Indies'],preMatchTotalBets:{team1:100,team2:300}};

const live={...input, status:'live',preMatchPnl:{team1:-500,team2:300},inPlayPnl:{team1:200,team2:-100}};

for (const predict of [predictMatchWinner,predictNormalLeagueMatch]) {
  test(predict.name+' ignores frozen totals in unsupported international competitions', () => {
    for (const competitionName of ['Women’s Test Matches',"ICC Men's T20 WC Asia Qualifier",'ICC Womens T20 World Cup 2026']) {
      const snap={...live,competitionName};
      assert.equal(predict(snap),null,competitionName);
      assert.equal(predict({...snap,preMatchProviderTotals:{team1:300,team2:0},preMatchVolume:{
        team1:{back:100,lay:3},team2:{back:5,lay:300}}}),null);
    }
  });
}

test('men’s T20Is follow the positive P&L change even when both final readings have the same sign', async () => {
  const { cricketPredictionView, predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  for (const competitionName of [league, 'T20I', 'International T20 Matches', "Men’s T20I 2026"]) {
    const fixture = { ...live, competitionName, teamNames:['India','Sri Lanka'],
      preMatchPnl:{team1:-24848.9823,team2:102041.809}, inPlayPnl:{team1:4068.7885,team2:8.931} };
    const pick = predictMatchWinner(fixture);
    assert.equal(pick.winner,'India');
    assert.equal(pick.formulaId,'pnl-positive-difference');
    assert.equal(pick.trainingSamples,0);
    assert.equal(pick.condition,'Positive P&L change (+28,917.77 vs -102,032.88)');
    assert.equal(getLeagueMatchAlgorithm(competitionName).predict(fixture).winner,'India');
    assert.equal(predictMatchStart(fixture).winnerName,'India');
    const closed = {...fixture, crex:{status:'completed', statusText:'IND Won by 5 wickets'}};
    assert.equal(predictMatchWinner(closed),null);
    assert.equal(cricketPredictionView(closed).prediction.winnerName,'India');
    assert.equal(cricketPredictionView(closed).prediction.timing,'saved');
    // The lower signed in-play P&L can still have the only positive change.
    const opposite = { ...fixture, preMatchPnl:{team1:500,team2:-900}, inPlayPnl:{team1:400,team2:-200} };
    assert.equal(predictMatchWinner(opposite).winner,'Sri Lanka');
    assert.equal(predictMatchWinner({...opposite, inPlayPnl:{team1:400,team2:-901}}),null);
    assert.equal(predictMatchWinner({...opposite, inPlayPnl:{team1:501,team2:-200}}),null);
    assert.equal(predictMatchWinner({...opposite, inPlayPnl:{team1:500,team2:-200}}),null);
    assert.equal(predictMatchWinner({...fixture, preMatchPnl:null}),null);
  }
});

test('Grade B takes the negative change while regular T20Is take the positive change', async () => {
  const { cricketPredictionView } = await import('../../frontend/src/utils/matchStartPredictor.js');
  const fixture = { ...live, teamNames:['Thailand','Philippines'],
    preMatchPnl:{team1:-9.6487,team2:60.4738}, inPlayPnl:{team1:-48.8986,team2:168.8938} };
  for (const competitionName of ['International Twenty20 Matches Grade B','International T20 Grade B','T20I Grade B']) {
    const s = { ...fixture, competitionName };
    const pick = predictMatchWinner(s);
    assert.equal(pick.formulaId,'pnl-negative-difference');
    assert.equal(pick.winner,'Thailand');
    assert.equal(pick.condition,'Negative P&L change (-39.25 vs +108.42)');
    assert.equal(cricketPredictionView({ ...s,status:'completed' }).prediction.winnerName,'Thailand');
    // The negative change may belong to the team with a positive in-play balance.
    assert.equal(predictMatchWinner({ ...s,inPlayPnl:{team1:-5,team2:45} }).winner,'Philippines');
  }
  assert.equal(predictMatchWinner(fixture).winner,'Philippines');
});

test('an exact competition takes precedence over general international labels', () => {
  for (const competitionName of ['ODI','WODI','Womens One Day Internationals','Test Matches','WT20I','Womens International Twenty20 Matches',
    'ICC Cricket World Cup League 2','Unofficial International Matches']) {
    const s={...live,competitionName};
    const pick=predictMatchWinner(s);
    assert.equal(pick.winner,'India');
    assert.equal(pick.algorithmId,getLeagueMatchAlgorithm(competitionName).algorithmId);
    assert.equal(pick.ruleDirection,'profit');
    assert.equal(pick.confidenceCalibrated,false);
    assert.deepEqual(predictMatchWinner({...s,preMatchTotalBets:undefined,
      preMatchProviderTotals:{team1:100,team2:200},actualWinner:'West Indies'}),pick);
  }
  for(const competitionName of ['ICC Cricket World Cup Qualifier',"ICC Women's Emerging Nations Trophy 2026"]){
    assert.equal(predictMatchWinner({...live,competitionName}).winner,'West Indies',competitionName);
  }
});

test('international matches with mixed signs require both original P&L periods, even if a total exists', () => {
  for(const competitionName of categories) for(const field of ['preMatchPnl','inPlayPnl']) {
    const s={...live,competitionName,preMatchProviderTotals:{team1:400,team2:100}};
    for(const bad of [undefined,{}, {team1:-2}, {team1:NaN,team2:1}, {team1:0,team2:-1}]){
      assert.equal(predictMatchWinner({...s,[field]:bad}),null,competitionName);
    }
    assert.equal(predictMatchWinner({...s,teamNames:['India',' India ']}),null);
  }
});

test('a stale pre-match lock cannot supply or override a live international pick', async () => {
  const {predictMatchStart,lockMatchStartPrediction} = await import('../../frontend/src/utils/matchStartPredictor.js');
  const current=predictMatchStart({...live,competitionName:'ODI'});
  assert.equal(current.winnerName,'India');
  assert.deepEqual(current.signals.map(s=>s.label),['Pre-match P&L','In-play P&L']);
  const old={winnerName:'West Indies',profileVersion:'league-v1-d09f91f0465c'};
  assert.equal(lockMatchStartPrediction(current,old,{inPlay:true}).winnerName,'India');
  assert.equal(predictMatchStart({...live,aiPrediction:old}).winnerName,'India');
});
