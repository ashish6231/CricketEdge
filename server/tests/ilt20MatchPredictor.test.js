const test = require('node:test');
const assert = require('node:assert/strict');
const { predictNormalLeagueMatch, getLeagueMatchAlgorithm } = require('../utils/normalLeagueMatchPredictor.mjs');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');

const ilt20Snap = (overrides = {}) => ({
  teamNames: ['Sharjah Warriors', 'Dubai Capitals'],
  competitionName: 'International League T20',
  inPlay: true,
  // Pre-match exposure opposes In-play P/L to ensure In-play tab P/L decides ILT20
  preMatchPnl: { team1: -50000, team2: 90000 },
  inPlayPnl: { team1: 12500, team2: -8400 },
  ...overrides,
});

test('ILT20 picks the team with higher In-play P/L (Profit rule)', async () => {
  const pred = predictNormalLeagueMatch(ilt20Snap());
  assert.ok(pred);
  assert.equal(pred.winner, 'Sharjah Warriors');
  assert.equal(pred.winnerIdx, 0);
  assert.equal(pred.ruleDirection, 'profit');
  assert.equal(pred.tier, 'ILT20_HIGHER_POSITIVE_BOOKIE_PL');
  assert.equal(pred.inputTiming, 'in-play-pnl');

  const backendPred = predictMatchWinner(ilt20Snap({ competitionName: 'DP World ILT20' }));
  assert.equal(backendPred?.winner, 'Sharjah Warriors');
  assert.equal(backendPred?.ruleDirection, 'profit');

  const { predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  const startPred = predictMatchStart(ilt20Snap());
  assert.equal(startPred?.winnerName, 'Sharjah Warriors');
  assert.equal(startPred?.ruleDirection, 'profit');
  assert.equal(startPred?.signals?.[0]?.label, 'In-play P/L');

  // Both positive -> higher P/L wins
  const bothPos = predictNormalLeagueMatch(ilt20Snap({
    inPlayPnl: { team1: 120, team2: 450 },
  }));
  assert.equal(bothPos?.winner, 'Dubai Capitals');
  assert.equal(bothPos?.ruleDirection, 'profit');

  // Both negative -> higher (less negative) P/L wins
  const bothNeg = predictNormalLeagueMatch(ilt20Snap({
    inPlayPnl: { team1: -100, team2: -500 },
  }));
  assert.equal(bothNeg?.winner, 'Sharjah Warriors');
  assert.equal(bothNeg?.ruleDirection, 'profit');
});

test('ILT20 abstains when In-play P/L is missing, zero/zero, tied, or cancelled', () => {
  assert.equal(predictNormalLeagueMatch(ilt20Snap({ inPlayPnl: {} })), null);
  assert.equal(predictNormalLeagueMatch(ilt20Snap({ inPlayPnl: { team1: 0, team2: 0 } })), null);
  assert.equal(predictNormalLeagueMatch(ilt20Snap({ inPlayPnl: { team1: 100, team2: 100 } })), null);
  assert.equal(predictNormalLeagueMatch(ilt20Snap({ status: 'cancelled' })), null);

  // ILT20 Development Tournament keeps its own registered profile
  assert.equal(getLeagueMatchAlgorithm('ILT20 Development Tournament')?.league, 'ILT20 Development Tournament');
});
