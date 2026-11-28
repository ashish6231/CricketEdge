const test = require('node:test');
const assert = require('node:assert/strict');
const { predictNormalLeagueMatch, getLeagueMatchAlgorithm } = require('../utils/normalLeagueMatchPredictor.mjs');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');

const ilt20Snap = (overrides = {}) => ({
  teamNames: ['Sharjah Warriors', 'Dubai Capitals'],
  competitionName: 'International League T20',
  teams: {
    'Sharjah Warriors': {
      trades: [
        { type: 'back', price: 1.05, size: 1000 },
        { type: 'lay', price: 1.05, size: 650000 },
      ],
    },
    'Dubai Capitals': {
      trades: [
        { type: 'back', price: 2, size: 700000 },
        { type: 'lay', price: 2, size: 1000 },
      ],
    },
  },
  ...overrides,
});

test('ILT20 picks the team with higher positive Bookie P/L by result', async () => {
  const pred = predictNormalLeagueMatch(ilt20Snap());
  assert.ok(pred);
  assert.equal(pred.winner, 'Sharjah Warriors');
  assert.equal(pred.winnerIdx, 0);
  assert.equal(pred.tier, 'ILT20_HIGHER_POSITIVE_BOOKIE_PL');

  const backendPred = predictMatchWinner(ilt20Snap());
  assert.equal(backendPred?.winner, 'Sharjah Warriors');

  const { predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  const startPred = predictMatchStart(ilt20Snap());
  assert.equal(startPred?.winnerName, 'Sharjah Warriors');
  assert.equal(startPred?.signals?.[0]?.label, 'Bookie P/L by result');

  // Also works with both positive: picks higher positive P/L
  const bothPos = predictNormalLeagueMatch(ilt20Snap({
    competitionName: 'DP World ILT20',
    teams: {
      'Sharjah Warriors': { pnlIfWins: 120, trades: [] },
      'Dubai Capitals': { pnlIfWins: 450, trades: [] },
    },
    deepMetrics: { simplePL: { team1_win: 120, team2_win: 450 } },
  }));
  assert.equal(bothPos?.winner, 'Dubai Capitals');
});

test('ILT20 abstains when neither team has positive Bookie P/L or values tie', () => {
  const bothNeg = predictNormalLeagueMatch(ilt20Snap({
    teams: {
      'Sharjah Warriors': { trades: [{ type: 'back', price: 3, size: 500 }] },
      'Dubai Capitals': { trades: [{ type: 'back', price: 3, size: 400 }] },
    },
  }));
  assert.equal(bothNeg, null);

  const tied = predictNormalLeagueMatch(ilt20Snap({
    teams: {
      'Sharjah Warriors': { pnlIfWins: 100, trades: [] },
      'Dubai Capitals': { pnlIfWins: 100, trades: [] },
    },
    deepMetrics: { simplePL: { team1_win: 100, team2_win: 100 } },
  }));
  assert.equal(tied, null);

  // ILT20 Development Tournament keeps its own registered profile
  assert.equal(getLeagueMatchAlgorithm('ILT20 Development Tournament')?.league, 'ILT20 Development Tournament');
});
