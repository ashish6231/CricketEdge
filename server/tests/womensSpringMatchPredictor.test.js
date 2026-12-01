const test = require('node:test');
const assert = require('node:assert/strict');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');
const { getLeagueMatchAlgorithm, predictNormalLeagueMatch } = require('../utils/normalLeagueMatchPredictor.mjs');
const WOMENS_SPRING_LEAGUE = "Women's T20 Spring Challenge";
const snapshot = { competitionName: WOMENS_SPRING_LEAGUE, teamNames: ['Hobart Hurricanes W', 'ACT Meteors W'],
  preMatchTotalBets: { team1: 100, team2: 400 } };

test('Spring aliases select the single lower-provider-total rule without volume requirements', () => {
  const spring = getLeagueMatchAlgorithm(WOMENS_SPRING_LEAGUE);
  assert.ok(Object.isFrozen(spring.profile));
  assert.match(spring.profile.profileVersion, /lower-prematch-provider-total-v3$/);
  for (const name of [WOMENS_SPRING_LEAGUE, 'Women’s T20 Spring Challenge 2026', 'Womens Spring T20', 'Women Spring Twenty20 Challenge']) {
    const result = predictMatchWinner({ ...snapshot, competitionName: name });
    assert.equal(result.winner, snapshot.teamNames[0]);
    assert.equal(result.algorithmId, spring.algorithmId);
    assert.equal(result.tier, 'WOMENS_MATCH_LOWER_PREMATCH_PROVIDER_TOTAL');
    assert.equal(result.confidenceCalibrated, false);
    assert.equal(result.providerTotalEvidence.signalCount, 1);
  }
});

test('lower pre-match activity alone decides both sides, including zero; ties and malformed totals abstain', () => {
  const predict = totals => predictMatchWinner({ ...snapshot, preMatchTotalBets: totals });
  assert.equal(predict({ team1: 400, team2: 100 }).winnerIdx, 1);
  assert.equal(predict({ team1: 0, team2: 100 }).winnerIdx, 0);
  assert.equal(predict({ team1: '100', team2: '400' }).winnerIdx, 0);
  for (const totals of [{team1:100,team2:100},{team1:0,team2:0},{team1:100},
    {team1:null,team2:100},{team1:'',team2:100},{team1:-1,team2:100},{team1:NaN,team2:100},{team1:Infinity,team2:100}]) assert.equal(predict(totals), null);
});

test('missing pre-match totals cannot fall back to current totals, live activity or other signals', () => {
  const input = { ...snapshot, preMatchTotalBets: undefined, status: 'live',
    inPlayTotalBets: {team1:10,team2:500}, deepMetrics: { totals: {totalBetTeam1:10,totalBetTeam2:500} },
    preMatchVolume: { team1: {back:10,lay:10},team2:{back:50,lay:100} }, preMatchPnl:{team1:10,team2:-50} };
  for (const predict of [predictMatchWinner,predictNormalLeagueMatch]) assert.equal(predict(input), null);
});

test('trap, P/L, support, provider totals and outcomes never override pre-match activity; swapping slots preserves the winner', () => {
  const before = structuredClone(snapshot);
  const base = predictMatchWinner(snapshot);
  assert.deepEqual(predictMatchWinner({ ...snapshot, actualWinner:snapshot.teamNames[1],
    preMatchPnl:{team1:-99999,team2:99999},preMatchProviderTotals:{team1:99999,team2:0},
    preMatchVolume:{team1:{back:1,lay:0},team2:{back:99999,lay:99999}},
    marketSignals:{prediction:{pattern:'The Market Trap',prediction:snapshot.teamNames[1]}},
    syntheticSupport:{strongerTeam:snapshot.teamNames[1],supportRatio:999} }), base);
  const swapped = predictMatchWinner({...snapshot,teamNames:[...snapshot.teamNames].reverse(),preMatchTotalBets:{team1:400,team2:100}});
  assert.equal(swapped.winner,base.winner);
  assert.equal(swapped.winnerIdx,1);
  assert.deepEqual(snapshot,before);
});

test('frontend uses the same rule and invalidates old profile locks', async () => {
  const { predictMatchStart, lockMatchStartPrediction } = await import('../../frontend/src/utils/matchStartPredictor.js');
  const current = predictMatchStart(snapshot);
  assert.equal(current.winnerName,predictMatchWinner(snapshot).winner);
  assert.equal(current.signals.length,1);
  assert.equal(current.signals[0].label,'Pre-match provider total');
  const old = {...current,profileVersion:'spring-t20-trap-support-v2',winnerName:snapshot.teamNames[1]};
  assert.equal(lockMatchStartPrediction(current,old).winnerName,current.winnerName);
});
