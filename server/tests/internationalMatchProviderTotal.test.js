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
  test(predict.name+' ignores frozen totals in tied and unsupported international competitions', () => {
    for (const competitionName of [league, 'T20I', 'International T20 Matches', 'Womens International Twenty20 Matches',
      'WT20I','Test Matches','Women’s Test Matches',"ICC Men's T20 WC Asia Qualifier",'ICC Womens T20 World Cup 2026']) {
      const snap={...live,competitionName};
      assert.equal(predict(snap),null,competitionName);
      assert.equal(predict({...snap,preMatchProviderTotals:{team1:300,team2:0},preMatchVolume:{
        team1:{back:100,lay:3},team2:{back:5,lay:300}}}),null);
    }
  });
}

test('an exact competition takes precedence over general international labels', () => {
  for (const competitionName of ['ODI','WODI','Womens One Day Internationals',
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
  assert.equal(predictMatchStart({...live,aiPrediction:old}),null);
});
