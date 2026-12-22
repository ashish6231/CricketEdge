const test = require('node:test');
const assert = require('node:assert/strict');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');
const { predictNormalLeagueMatch, getLeagueMatchAlgorithm, LEAGUE_MATCH_ALGORITHMS } = require('../utils/normalLeagueMatchPredictor.mjs');
const categories = [
  'Womens International Twenty20 Matches', 'Womens One Day Internationals', 'Womens Test Matches',
  'Asian Games Women', 'CSA Womens Pro50', 'CSA Womens T20', 'Canada Super 60 Women',
  'Metro Bank Womens One Day Cup', 'The Hundred - Womens', "Women's Asia Cup T20",
  "Women's Caribbean Premier League", "Women's One Day Matches", "Women's T20 County Cup",
  "Women's National Cricket League", "Women's T20 Spring Challenge",
  'WNCL', 'WCPL', 'WPL', 'WT20I', 'WODI', 'WomensT20', 'ICC Womens T20 World Cup 2026',
];
const input = competitionName => ({ competitionName, teamNames: ['Alpha', 'Beta'], preMatchTotalBets: { team1: 100, team2: 300 } });

const {createWomensProviderTotalProfile}=require('../utils/providerTotalMatchPredictor.mjs');
const live=competitionName=>({...input(competitionName),teamNames:['Alpha W','Beta W'],
  status:'live',preMatchPnl:{team1:1,team2:-5},inPlayPnl:{team1:-40,team2:60}});

test('the historical lower-total profile remains separate from live predictions', () => {
  for(const category of categories){
    const baseline=createWomensProviderTotalProfile(category,'historical');
    const s=input(category);
    assert.equal(baseline.predict(s).winner,'Alpha');
    assert.equal(baseline.predict({...s,preMatchTotalBets:{team1:300,team2:0}}).winner,'Beta');
    for(const predict of [predictMatchWinner,predictNormalLeagueMatch])assert.equal(predict(s),null);
  }
});

test('women’s team labels distinguish Big Bash feeds without applying a generic fallback', () => {
  for (const names of [['India Women', 'England Women'], ['India W', 'England W'], ['IND-W', 'ENG-W']]) {
    assert.equal(predictMatchWinner({...live('Big Bash League'),teamNames:names}).winner,names[0]);
    assert.equal(predictMatchWinner({...live('Test Matches'),teamNames:names}).winner,names[1]);
    assert.equal(predictMatchWinner({...live('Womens Test Matches'),teamNames:names}),null);
  }
  assert.equal(predictMatchWinner({...live('Big Bash League'),teamNames:['Alpha','Beta']}).winner,'Beta');
});

test('without live P&L, no combination of totals and volumes produces a winner', () => {
  for (const category of categories) for (const totals of [undefined, { team1: 0, team2: 0 }, { team1: 10, team2: 10 },
    { team1: 10 }, { team1: 10, team2: null }, { team1: -1, team2: 10 }, { team1: '', team2: 10 }, { team1: NaN, team2: 10 }]) {
    assert.equal(predictMatchWinner({
      ...input(category), preMatchTotalBets: totals,
      preMatchVolume: { team1: { back: 100, lay: 0 }, team2: { back: 10, lay: 0 } },
      preMatchPnl: { team1: 100, team2: -100 }, deepMetrics: { totals: { team1: 999, team2: 1 } }
    }), null, category);
  }
});

test('women’s categories follow their own saved direction, including ties', () => {
  for(const competitionName of ['WBBL',"Women's Asia Cup T20","Women's One Day Matches",'Canada Super 60 Women','WNCL']){
    assert.equal(predictMatchWinner(live(competitionName)).winner,'Alpha W',competitionName);
  }
  for(const competitionName of ['WT20I','WCPL','WODI','Asian Games Women','CSA Womens T20',"Women's T20 Spring Challenge"]){
    const s=live(competitionName);
    const pick=predictMatchWinner(s);
    assert.equal(pick.winner,'Beta W',competitionName);
    assert.deepEqual(pick,predictMatchWinner({...s,actualWinner:'Alpha W',preMatchTotalBets:undefined,
      marketSignals:{prediction:{prediction:'Alpha W'}},preMatchProviderTotals:{team1:50,team2:0}}));
    assert.equal(getLeagueMatchAlgorithm(competitionName).algorithmId,pick.algorithmId);
  }
  for(const competitionName of ['WPL','The Hundred - Womens','Womens Test Matches']){
    assert.equal(predictMatchWinner(live(competitionName)),null,competitionName);
  }
  const women=LEAGUE_MATCH_ALGORITHMS.filter(r=>/women/i.test(r.league));
  assert.ok(women.length>=10);
  assert.equal(new Set(women.map(r=>r.algorithmId)).size,women.length);
});

test('the frontend replaces a stale women’s provider-total lock', async () => {
  const {predictMatchStart,lockMatchStartPrediction}=await import('../../frontend/src/utils/matchStartPredictor.js');
  const current=predictMatchStart(live('WCPL'));
  assert.equal(current.winnerName,'Beta W');
  assert.equal(current.signals.length,2);
  const old={winnerName:'Alpha W',profileVersion:'womens-higher-prematch-provider-total-v2'};
  assert.equal(lockMatchStartPrediction(current,old,{inPlay:true}).winnerName,'Beta W');
});
