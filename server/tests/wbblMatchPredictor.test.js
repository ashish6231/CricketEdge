const test = require('node:test');
const assert = require('node:assert/strict');
const { predictNormalLeagueMatch } = require('../utils/normalLeagueMatchPredictor.mjs');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');

const wbblSnap = (overrides = {}) => ({
  teamNames: ['Brisbane Heat W', 'Perth Scorchers W'],
  competitionName: 'WBBL',
  teams: {
    'Brisbane Heat W': {
      trades: [
        { type: 'back', price: 2.0, size: 168000 },
        { type: 'lay', price: 2.0, size: 0 },
      ],
    },
    'Perth Scorchers W': {
      trades: [
        { type: 'back', price: 2.0, size: 0 },
        { type: 'lay', price: 2.0, size: 373000 },
      ],
    },
  },
  ...overrides,
});

test('WBBL selects the team with greater Bookie Exposure loss (most negative outcome)', async () => {
  // Brisbane Heat W wins: Bookie = -168000 - 373000 = -541000 (loss)
  // Perth Scorchers W wins: Bookie = +168000 + 373000 = +541000 (profit)
  const pred = predictNormalLeagueMatch(wbblSnap());
  assert.ok(pred);
  assert.equal(pred.winner, 'Brisbane Heat W');
  assert.equal(pred.winnerIdx, 0);
  assert.equal(pred.tier, 'WBBL_GREATER_BOOKIE_LOSS');

  const backendPred = predictMatchWinner(wbblSnap({ competitionName: "Women's Big Bash League" }));
  assert.equal(backendPred?.winner, 'Brisbane Heat W');

  const { predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  const startPred = predictMatchStart(wbblSnap({ competitionName: 'WBBL 2026' }));
  assert.equal(startPred?.winnerName, 'Brisbane Heat W');
  assert.equal(startPred?.signals?.[0]?.label, 'Bookie Exposure odd wise');

  // When both outcomes are losses, pick the larger loss (more negative)
  const bothLosses = predictNormalLeagueMatch(wbblSnap({
    teams: {
      'Brisbane Heat W': { pnlIfWins: -200, trades: [] },
      'Perth Scorchers W': { pnlIfWins: -900, trades: [] },
    },
    deepMetrics: { simplePL: { team1_win: -200, team2_win: -900 } },
  }));
  assert.equal(bothLosses?.winner, 'Perth Scorchers W');

  // When both outcomes are profits, pick the team with lower profit
  const bothStrictProfit = predictNormalLeagueMatch(wbblSnap({
    teams: {
      'Brisbane Heat W': { pnlIfWins: 150, trades: [] },
      'Perth Scorchers W': { pnlIfWins: 400, trades: [] },
    },
    deepMetrics: { simplePL: { team1_win: 150, team2_win: 400 } },
  }));
  assert.equal(bothStrictProfit?.winner, 'Brisbane Heat W');
});

test('WBBL abstains only when outcomes tie or data is unavailable', () => {
  const zeroTie = predictNormalLeagueMatch(wbblSnap({
    teams: {
      'Brisbane Heat W': { trades: [{ type: 'lay', price: 2, size: 500 }] },
      'Perth Scorchers W': { trades: [{ type: 'lay', price: 2, size: 500 }] },
    },
  }));
  assert.equal(zeroTie, null);

  const tiedLoss = predictNormalLeagueMatch(wbblSnap({
    teams: {
      'Brisbane Heat W': { pnlIfWins: -250, trades: [] },
      'Perth Scorchers W': { pnlIfWins: -250, trades: [] },
    },
    deepMetrics: { simplePL: { team1_win: -250, team2_win: -250 } },
  }));
  assert.equal(tiedLoss, null);

  const tiedProfit = predictNormalLeagueMatch(wbblSnap({
    teams: {
      'Brisbane Heat W': { pnlIfWins: 300, trades: [] },
      'Perth Scorchers W': { pnlIfWins: 300, trades: [] },
    },
    deepMetrics: { simplePL: { team1_win: 300, team2_win: 300 } },
  }));
  assert.equal(tiedProfit, null);
});

test('WBBL prediction flips live when Bookie Exposure odd wise load flips (even through lockMatchStartPrediction)', async () => {
  const { predictMatchStart, lockMatchStartPrediction } = await import('../../frontend/src/utils/matchStartPredictor.js');

  const initialSnap = {
    teamNames: ['Adelaide Strikers W', 'Hobart Hurricanes W'],
    competitionName: 'WBBL',
    teams: {
      'Adelaide Strikers W': { trades: [{ type: 'back', price: 2, size: 100000 }] },
      'Hobart Hurricanes W': { trades: [{ type: 'back', price: 2, size: 10000 }] },
    },
  };
  const firstPred = predictMatchStart(initialSnap);
  assert.equal(firstPred?.winnerName, 'Adelaide Strikers W');
  let locked = lockMatchStartPrediction(firstPred, null, { inPlay: true });
  assert.equal(locked?.winnerName, 'Adelaide Strikers W');

  // Load flips: Adelaide Strikers W +€62.13k profit vs Hobart Hurricanes W −€1.09L loss
  const updatedSnap = {
    teamNames: ['Adelaide Strikers W', 'Hobart Hurricanes W'],
    competitionName: 'WBBL',
    teams: {
      'Adelaide Strikers W': { trades: [{ type: 'lay', price: 2, size: 85565 }] },
      'Hobart Hurricanes W': { trades: [{ type: 'back', price: 2, size: 85565 }, { type: 'back', price: 2, size: 23435 }, { type: 'lay', price: 2, size: 62130 }] },
    },
  };
  const updatedPred = predictMatchStart(updatedSnap);
  assert.equal(updatedPred?.winnerName, 'Hobart Hurricanes W');
  locked = lockMatchStartPrediction(updatedPred, locked, { inPlay: true });
  assert.equal(locked?.winnerName, 'Hobart Hurricanes W');
});
