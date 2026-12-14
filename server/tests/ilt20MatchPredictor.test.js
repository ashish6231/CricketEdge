const test = require('node:test');
const assert = require('node:assert/strict');
const { predictNormalLeagueMatch, getLeagueMatchAlgorithm } = require('../utils/normalLeagueMatchPredictor.mjs');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');

const ilt20Snap = (overrides = {}) => ({
  teamNames: ['Sharjah Warriors', 'Dubai Capitals'],
  competitionName: 'International League T20',
  inPlay: true,
  preMatchVolume: {team1:{back:80,lay:30},team2:{back:10,lay:60}},
  inPlayPnl: { team1: -450, team2: 90 },
  ...overrides,
});

test('ILT20 picks lower pre-match Lay across API and frontend, regardless of live P/L', async () => {
  const { predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  for (const competitionName of ['ILT20','DP World ILT20','International League T20']) {
    const s = ilt20Snap({competitionName});
    const result = predictNormalLeagueMatch(s);
    assert.equal(result.winner,'Sharjah Warriors');
    assert.equal(result.winnerIdx,0);
    assert.equal(result.formulaId,'low-lay');
    assert.deepEqual(predictMatchWinner(s),result);
    assert.equal(predictMatchStart(s).winnerName,result.winner);
    assert.equal(predictMatchStart(s).condition,'Lower pre-match Lay');
    assert.equal(predictMatchWinner({...s,inPlayPnl:null}).winner,result.winner);
    assert.equal(predictMatchWinner({...s,preMatchVolume:{team1:{lay:55},team2:{lay:10}}}).winner,'Dubai Capitals');
  }
});

test('ILT20 abstains for invalid or tied Lay and cancelled matches', () => {
  for (const preMatchVolume of [null,{}, {team1:{lay:10}}, {team1:{lay:0},team2:{lay:0}}, {team1:{lay:1},team2:{lay:1}}])
    assert.equal(predictNormalLeagueMatch(ilt20Snap({preMatchVolume})),null);
  assert.equal(predictNormalLeagueMatch(ilt20Snap({status:'cancelled'})),null);
  assert.equal(getLeagueMatchAlgorithm('ILT20 Development Tournament')?.league, 'ILT20 Development Tournament');
});
