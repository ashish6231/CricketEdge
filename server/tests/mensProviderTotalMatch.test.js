const test = require('node:test');
const assert = require('node:assert/strict');
const {predictMatchWinner} = require('../utils/matchWinnerPredictor');
const {LEAGUE_MATCH_ALGORITHMS,predictNormalLeagueMatch,PREDICTOR_VERSION} = require('../utils/normalLeagueMatchPredictor.mjs');
const {isWomensCompetition,createMensProviderTotalProfile} = require('../utils/providerTotalMatchPredictor.mjs');
const men = LEAGUE_MATCH_ALGORITHMS.filter(algorithm => !isWomensCompetition(algorithm.league));
const input = competitionName => ({competitionName,teamNames:['Alpha','Beta'],preMatchTotalBets:{team1:100,team2:300}});

test('the historical higher-total profile remains distinct from live match predictions', () => {
  assert.ok(men.length >= 25);
  for(const {league} of men){
    const baseline=createMensProviderTotalProfile(league,'historical');
    const snap=input(league);
    assert.equal(baseline.predict(snap).winner,'Beta',league);
    assert.equal(baseline.predict({...snap,preMatchTotalBets:{team1:300,team2:0}}).winner,'Alpha');
    for(const predict of [predictMatchWinner,predictNormalLeagueMatch]){
      assert.equal(predict(snap),null,league);
      assert.equal(predict({...snap,inPlay:true,inPlayPnl:{team1:2,team2:-3}}),null,league);
    }
  }
});

test('unregistered leagues cannot default to totals or to a generic loss rule', () => {
  for (const name of ['New Mens League','CSA Division 3','']) {
    assert.equal(predictMatchWinner({...input(name),inPlay:true,
      preMatchPnl:{team1:1,team2:-2},inPlayPnl:{team1:-1,team2:2}}),null);
  }
});

test('activity, live trades and labels never override a qualifying prediction', () => {
  for(const {league} of men) {
    const snap={...input(league),status:'live',preMatchPnl:{team1:20,team2:-10},inPlayPnl:{team1:-8,team2:100}};
    const changed={...snap,actualWinner:'Alpha',inPlayTotalBets:{team1:999999,team2:0},
      preMatchVolume:{team1:{back:123,lay:15,total:1},team2:{back:19,lay:40,total:99999}},
      marketSignals:{prediction:{prediction:'Alpha'}},deepMetrics:{totals:{team1:999999,team2:1}}};
    assert.deepEqual(predictMatchWinner(changed),predictMatchWinner(snap),league);
  }
});

test('saved observations follow the selected difference, same-sign or reversal rule', () => {
  const records = require('../data/match_dataset.json').records;
  let picks=0;
  for(const record of records){
    const s={...record.snapshot,competitionName:record.competitionName,status:'live'};
    const {team1:a,team2:b}=s.preMatchPnl??{}, {team1:c,team2:d}=s.inPlayPnl??{};
    const pick=predictMatchWinner(s);
    if(!pick)continue;
    if (pick.pnlDifferenceEvidence) {
      assert.ok((c-a)*(d-b)<0,record.matchId);
      assert.equal(pick.winner,s.teamNames[((c-a)>0)===(pick.ruleDirection==='profit')?0:1]);
    } else if (c*d>0) {
      assert.notEqual(c,d,record.matchId);
      assert.ok(pick.pnlSameSignEvidence,record.matchId);
    } else {
      assert.ok(a*b<0 && a*c<0 && b*d<0,record.matchId);
      assert.ok(pick.pnlReversalEvidence,record.matchId);
    }
    if(!pick.pnlDifferenceEvidence) assert.equal(pick.winner,s.teamNames[(c>d)===(pick.ruleDirection==='profit')?0:1]);
    assert.equal(pick.predictorVersion,PREDICTOR_VERSION);
    picks++;
  }
  assert.ok(picks>0);
});
