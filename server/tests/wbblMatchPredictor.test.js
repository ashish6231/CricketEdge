const test = require('node:test');
const assert = require('node:assert/strict');
const { predictNormalLeagueMatch } = require('../utils/normalLeagueMatchPredictor.mjs');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');

const wbblSnap = (overrides = {}) => ({
  teamNames: ['Brisbane Heat W', 'Perth Scorchers W'],
  competitionName: 'WBBL',
  inPlay: true,
  // Pre-match exposure opposes In-play P/L to ensure In-play tab P/L decides WBBL
  preMatchPnl: { team1: 50000, team2: -90000 },
  inPlayPnl: { team1: -168000, team2: 373000 },
  ...overrides,
});

test('WBBL selects winner strictly by lower In-play P/L (Loss rule)', async () => {
  const pred = predictNormalLeagueMatch(wbblSnap());
  assert.ok(pred);
  assert.equal(pred.winner, 'Brisbane Heat W');
  assert.equal(pred.winnerIdx, 0);
  assert.equal(pred.ruleDirection, 'loss');
  assert.equal(pred.tier, 'WBBL_GREATER_BOOKIE_LOSS');
  assert.equal(pred.inputTiming, 'in-play-pnl');

  const backendPred = predictMatchWinner(wbblSnap({ competitionName: "Women's Big Bash League" }));
  assert.equal(backendPred?.winner, 'Brisbane Heat W');
  assert.equal(backendPred?.ruleDirection, 'loss');

  const { predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  const startPred = predictMatchStart(wbblSnap({ competitionName: 'WBBL 2026' }));
  assert.equal(startPred?.winnerName, 'Brisbane Heat W');
  assert.equal(startPred?.ruleDirection, 'loss');
  assert.equal(startPred?.signals?.[0]?.label, 'In-play P/L');

  // Both losses -> larger negative (lower P/L) wins
  const bothLosses = predictNormalLeagueMatch(wbblSnap({
    inPlayPnl: { team1: -168000, team2: -389000 },
  }));
  assert.equal(bothLosses?.winner, 'Perth Scorchers W');
  assert.equal(bothLosses?.ruleDirection, 'loss');

  // Both profits -> lower profit wins
  const bothProfits = predictNormalLeagueMatch(wbblSnap({
    inPlayPnl: { team1: 320, team2: 115 },
  }));
  assert.equal(bothProfits?.winner, 'Perth Scorchers W');
  assert.equal(bothProfits?.ruleDirection, 'loss');

  // Works for generic 'Big Bash League' when women team names match
  const bblWomen = predictMatchStart(wbblSnap({
    competitionName: 'Big Bash League',
    teamNames: ['Adelaide Strikers W', 'Hobart Hurricanes W'],
    inPlayPnl: { team1: 38320, team2: -389000 },
  }));
  assert.equal(bblWomen?.winnerName, 'Hobart Hurricanes W');
});

test('WBBL abstains when In-play P/L is missing, zero/zero, tied, or cancelled', () => {
  assert.equal(predictNormalLeagueMatch(wbblSnap({ inPlayPnl: {} })), null);
  assert.equal(predictNormalLeagueMatch(wbblSnap({ inPlayPnl: { team1: 0, team2: 0 } })), null);
  assert.equal(predictNormalLeagueMatch(wbblSnap({ inPlayPnl: { team1: -500, team2: -500 } })), null);
  assert.equal(predictNormalLeagueMatch(wbblSnap({ status: 'abandoned' })), null);
});
