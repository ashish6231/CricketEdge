const test = require('node:test');
const assert = require('node:assert/strict');
const { predictNormalLeagueMatch, getLeagueMatchAlgorithm } = require('../utils/normalLeagueMatchPredictor.mjs');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');

const start = Date.parse('2026-11-01T14:00:00Z');
const ilt20Snap = (overrides = {}) => ({
  teamNames: ['Sharjah Warriors', 'Dubai Capitals'],
  competitionName: 'International League T20',
  startTime: start,
  teams: {
    'Sharjah Warriors': {
      trades: [
        { type: 'back', price: 1.05, size: 1000, updatedAt: start - 5000 },
        { type: 'lay', price: 1.05, size: 650000, updatedAt: start - 4000 },
        // Live in-play trades that would flip Sharjah negative must be ignored
        { type: 'back', price: 2.0, size: 9000000, updatedAt: start + 5000 },
      ],
    },
    'Dubai Capitals': {
      trades: [
        { type: 'back', price: 2, size: 700000, updatedAt: start - 5000 },
        { type: 'lay', price: 2, size: 1000, updatedAt: start - 4000 },
        // Live in-play lay that would push Dubai positive must be ignored
        { type: 'lay', price: 2.0, size: 9000000, updatedAt: start + 5000 },
      ],
    },
  },
  ...overrides,
});

test('ILT20 picks the team with higher positive Pre-match Bookie Exposure and ignores live trades', async () => {
  const pred = predictNormalLeagueMatch(ilt20Snap());
  assert.ok(pred);
  assert.equal(pred.winner, 'Sharjah Warriors');
  assert.equal(pred.winnerIdx, 0);
  assert.equal(pred.tier, 'ILT20_HIGHER_POSITIVE_BOOKIE_PL');
  assert.equal(pred.inputTiming, 'prematch-counterparty-bookie-pl');

  const backendPred = predictMatchWinner(ilt20Snap());
  assert.equal(backendPred?.winner, 'Sharjah Warriors');

  const { predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  const startPred = predictMatchStart(ilt20Snap());
  assert.equal(startPred?.winnerName, 'Sharjah Warriors');
  assert.equal(startPred?.signals?.[0]?.label, 'Bookie P/L by result');

  // Pre-match ledger works when pre-match trades rolled off
  const bothPos = predictNormalLeagueMatch(ilt20Snap({
    competitionName: 'DP World ILT20',
    teams: {
      'Sharjah Warriors': { trades: [] },
      'Dubai Capitals': { trades: [] },
    },
    preMatchVolume: { team1: { back: 100, lay: 220 }, team2: { back: 200, lay: 650 } },
    preMatchPnl: { team1: 120, team2: 450 },
    preMatchTotalBets: { team1: 750, team2: 420 },
  }));
  assert.equal(bothPos?.winner, 'Dubai Capitals');
});

test('ILT20 abstains when neither team has positive Pre-match Bookie Exposure, live-only data exists, or values tie', () => {
  const bothNeg = predictNormalLeagueMatch(ilt20Snap({
    teams: {
      'Sharjah Warriors': { trades: [{ type: 'back', price: 3, size: 500, updatedAt: start - 1000 }] },
      'Dubai Capitals': { trades: [{ type: 'back', price: 3, size: 400, updatedAt: start - 1000 }] },
    },
  }));
  assert.equal(bothNeg, null);

  // Live-only trades without pre-match data must abstain
  const liveOnly = predictNormalLeagueMatch(ilt20Snap({
    teams: {
      'Sharjah Warriors': { trades: [{ type: 'lay', price: 2, size: 50000, updatedAt: start + 1000 }] },
      'Dubai Capitals': { trades: [{ type: 'back', price: 2, size: 50000, updatedAt: start + 1000 }] },
    },
    deepMetrics: { simplePL: { team1_win: 50000, team2_win: -50000 } },
  }));
  assert.equal(liveOnly, null);

  const tied = predictNormalLeagueMatch(ilt20Snap({
    teams: {
      'Sharjah Warriors': { trades: [{ type: 'lay', price: 2, size: 100, updatedAt: start - 1000 }] },
      'Dubai Capitals': { trades: [{ type: 'lay', price: 2, size: 100, updatedAt: start - 1000 }] },
    },
  }));
  assert.equal(tied, null);

  // ILT20 Development Tournament keeps its own registered profile
  assert.equal(getLeagueMatchAlgorithm('ILT20 Development Tournament')?.league, 'ILT20 Development Tournament');
});
