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
      'Brisbane Heat W': { trades: [{ type: 'back', price: 3, size: 100 }] },
      'Perth Scorchers W': { trades: [{ type: 'back', price: 3, size: 500 }] },
    },
  }));
  // If Brisbane wins: -200 + 500 = +300; if Perth wins: +100 - 1000 = -900 => Perth wins
  assert.equal(bothLosses?.winner, 'Perth Scorchers W');
});

test('WBBL abstains when neither outcome is a loss or values tie', () => {
  const bothProfit = predictNormalLeagueMatch(wbblSnap({
    teams: {
      'Brisbane Heat W': { trades: [{ type: 'lay', price: 2, size: 500 }] },
      'Perth Scorchers W': { trades: [{ type: 'lay', price: 2, size: 500 }] },
    },
  }));
  // Both outcomes give 0 profit/loss (or if unequal lays with no backs, wait: lay@2=500 & lay@2=500 -> net 0 both)
  assert.equal(bothProfit, null);

  const bothStrictProfit = predictNormalLeagueMatch(wbblSnap({
    teams: {
      'Brisbane Heat W': { pnlIfWins: 150, trades: [] },
      'Perth Scorchers W': { pnlIfWins: 400, trades: [] },
    },
    deepMetrics: { simplePL: { team1_win: 150, team2_win: 400 } },
  }));
  assert.equal(bothStrictProfit, null);

  const tiedLoss = predictNormalLeagueMatch(wbblSnap({
    teams: {
      'Brisbane Heat W': { pnlIfWins: -250, trades: [] },
      'Perth Scorchers W': { pnlIfWins: -250, trades: [] },
    },
    deepMetrics: { simplePL: { team1_win: -250, team2_win: -250 } },
  }));
  assert.equal(tiedLoss, null);
});
