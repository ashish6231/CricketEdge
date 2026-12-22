const test = require('node:test');
const assert = require('node:assert/strict');
const { predictNormalLeagueMatch, getLeagueMatchAlgorithm } = require('../utils/normalLeagueMatchPredictor.mjs');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');

const ilt20Snap = (overrides = {}) => ({
  teamNames: ['Sharjah Warriors', 'Dubai Capitals'],
  competitionName: 'International League T20',
  inPlay: true,
  preMatchPnl: {team1:40,team2:-10},
  preMatchVolume: {team1:{back:80,lay:30},team2:{back:10,lay:60}},
  inPlayPnl: { team1: -450, team2: 90 },
  ...overrides,
});

test('ILT20 selects negative to positive across API and frontend, regardless of Lay', async () => {
  const { predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  for (const competitionName of ['ILT20','DP World ILT20','International League T20']) {
    const s = ilt20Snap({competitionName});
    const result = predictNormalLeagueMatch(s);
    assert.equal(result.winner,'Dubai Capitals');
    assert.equal(result.winnerIdx,1);
    assert.equal(result.formulaId,'pnl-negative-to-positive');
    assert.deepEqual(predictMatchWinner(s),result);
    assert.equal(predictMatchStart(s).winnerName,result.winner);
    assert.equal(predictMatchStart(s).condition,'P&L − → + (2/3 historical wins)');
    assert.equal(predictMatchWinner({...s,inPlayPnl:null}),null);
    assert.equal(predictMatchWinner({...s,preMatchVolume:{team1:{lay:55},team2:{lay:10}}}).winner,'Dubai Capitals');
  }
});

test('ILT20 abstains on invalid data and cancellation while Development uses positive change', () => {
  for (const preMatchPnl of [null,{}, {team1:10}, {team1:0,team2:0}, {team1:1,team2:1}])
    assert.equal(predictNormalLeagueMatch(ilt20Snap({preMatchPnl})),null);
  assert.equal(predictNormalLeagueMatch(ilt20Snap({status:'cancelled'})),null);
  const development = predictMatchWinner(ilt20Snap({competitionName:'ILT20 Development Tournament'}));
  assert.equal(development.formulaId,'pnl-positive-difference');
  assert.equal(development.winner,'Dubai Capitals');
  assert.equal(getLeagueMatchAlgorithm('ILT20 Development Tournament')?.league, 'ILT20 Development Tournament');
});
