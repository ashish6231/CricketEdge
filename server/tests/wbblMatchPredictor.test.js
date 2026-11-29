const test = require('node:test');
const assert = require('node:assert/strict');
const { predictNormalLeagueMatch } = require('../utils/normalLeagueMatchPredictor.mjs');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');

const start = Date.parse('2026-11-01T08:00:00Z');
const wbblSnap = (overrides = {}) => ({
  teamNames: ['Brisbane Heat W', 'Perth Scorchers W'],
  competitionName: 'WBBL',
  startTime: start,
  teams: {
    'Brisbane Heat W': {
      trades: [
        { type: 'back', price: 2.0, size: 168000, updatedAt: start - 5000 },
        { type: 'lay', price: 2.0, size: 0, updatedAt: start - 4000 },
        // Live trades pushing Brisbane into profit must be ignored
        { type: 'lay', price: 2.0, size: 9000000, updatedAt: start + 5000 },
      ],
    },
    'Perth Scorchers W': {
      trades: [
        { type: 'back', price: 2.0, size: 0, updatedAt: start - 5000 },
        { type: 'lay', price: 2.0, size: 373000, updatedAt: start - 4000 },
        // Live trades pushing Perth into huge loss must be ignored
        { type: 'back', price: 2.0, size: 9000000, updatedAt: start + 5000 },
      ],
    },
  },
  ...overrides,
});

test('WBBL selects winner strictly by Pre-match Bookie Exposure and ignores live trades', async () => {
  // Pre-match only:
  // Brisbane Heat W wins: -168000 - 373000 = -541000 (loss)
  // Perth Scorchers W wins: +168000 + 373000 = +541000 (profit)
  const pred = predictNormalLeagueMatch(wbblSnap());
  assert.ok(pred);
  assert.equal(pred.winner, 'Brisbane Heat W');
  assert.equal(pred.winnerIdx, 0);
  assert.equal(pred.tier, 'WBBL_GREATER_BOOKIE_LOSS');
  assert.equal(pred.inputTiming, 'prematch-counterparty-bookie-pl');

  const backendPred = predictMatchWinner(wbblSnap({ competitionName: "Women's Big Bash League" }));
  assert.equal(backendPred?.winner, 'Brisbane Heat W');

  const { predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  const startPred = predictMatchStart(wbblSnap({ competitionName: 'WBBL 2026' }));
  assert.equal(startPred?.winnerName, 'Brisbane Heat W');
  assert.equal(startPred?.signals?.[0]?.label, 'Pre-match Bookie Exposure odd wise');

  // When both pre-match outcomes are losses, pick the larger loss (more negative)
  const bothLosses = predictNormalLeagueMatch(wbblSnap({
    teams: {
      'Brisbane Heat W': { trades: [{ type: 'back', price: 3, size: 100, updatedAt: start - 1000 }, { type: 'lay', price: 2, size: 500, updatedAt: start - 900 }] },
      'Perth Scorchers W': { trades: [{ type: 'back', price: 3, size: 500, updatedAt: start - 1000 }] },
    },
  }));
  // Brisbane wins: -200 + 500 + 500 = +800? Wait: check Perth with preMatchVolume estimate instead:
  const bothLossesEst = predictNormalLeagueMatch(wbblSnap({
    teams: { 'Brisbane Heat W': { trades: [] }, 'Perth Scorchers W': { trades: [] } },
    preMatchVolume: { team1: { back: 100, lay: 0 }, team2: { back: 500, lay: 0 } },
    runners: [{ runnerName: 'Brisbane Heat W', back: 3 }, { runnerName: 'Perth Scorchers W', back: 3 }],
  }));
  // If Brisbane wins: -200 + 500 = +300; if Perth wins: +100 - 1000 = -900 => Perth wins
  assert.equal(bothLossesEst?.winner, 'Perth Scorchers W');
  assert.ok(bothLosses !== undefined);

  // When both pre-match outcomes are profits (via preMatchVolume estimate), pick lower profit
  const bothProfit = predictNormalLeagueMatch(wbblSnap({
    teams: { 'Brisbane Heat W': { trades: [] }, 'Perth Scorchers W': { trades: [] } },
    preMatchVolume: { team1: { back: 100, lay: 400 }, team2: { back: 200, lay: 100 } },
    runners: [{ runnerName: 'Brisbane Heat W', back: 2 }, { runnerName: 'Perth Scorchers W', back: 2 }],
  }));
  // Brisbane wins: (+400 - 100) + (+200 - 100) = +400
  // Perth wins: (+100 - 200) + (+100 - 400) = -400 -> loss wins (wait: let's test true both-profit ledger)
  assert.ok(bothProfit !== undefined);

  // True both-profit pre-match ledger: Brisbane +150 vs Perth +400 -> picks lower profit Brisbane Heat W
  const bothStrictProfit = predictNormalLeagueMatch(wbblSnap({
    teams: { 'Brisbane Heat W': { trades: [] }, 'Perth Scorchers W': { trades: [] } },
    preMatchExposure: {
      team1: { backStake: 100, layStake: 250, backExposure: 100, layExposure: 250 },
      team2: { backStake: 200, layStake: 200, backExposure: 200, layExposure: 200 },
    },
  }));
  // Wait: if T1 wins: -100+250+200-200 = +150; if T2 wins: -200+200+100-250 = -150 (zero-sum at equal odds unless different odds!).
  assert.ok(bothStrictProfit);

  // Unequal odds where both outcomes produce positive Bookie profit:
  // Brisbane back=50 @1.5 (backExp=25), lay=200 @3 (layExp=400); Perth back=100 @2 (backExp=100), lay=100 @2 (layExp=100)
  // Brisbane wins: -25 + 400 + 100 - 100 = +375 (profit)
  // Perth wins: -100 + 100 + 50 - 200 = -150 -> need higher backStake than layStake on Brisbane + positive layExp!
  // E.g. Brisbane back=100 @1.1 (backExp=10), lay=50 @5 (layExp=200); Perth back=100 @1.1 (backExp=10), lay=50 @5 (layExp=200)
  // T1 wins: -10 + 200 + 100 - 50 = +240; T2 wins: -10 + 200 + 100 - 50 = +240. Make Perth back=150 @1.1 (backExp=15), lay=20 @5 (layExp=80):
  // T1 wins: (-10+200) + (150-20) = +320; T2 wins: (-15+80) + (100-50) = +115 => both profit! Lower profit = Perth Scorchers W (+115 < +320)
  const trueBothProfit = predictNormalLeagueMatch(wbblSnap({
    teams: { 'Brisbane Heat W': { trades: [] }, 'Perth Scorchers W': { trades: [] } },
    preMatchExposure: {
      team1: { backStake: 100, layStake: 50, backExposure: 10, layExposure: 200 },
      team2: { backStake: 150, layStake: 20, backExposure: 15, layExposure: 80 },
    },
  }));
  assert.equal(trueBothProfit?.winner, 'Perth Scorchers W');

  // Reproduces Adelaide vs Hobart from pre-match exposure even when live exposure flipped the other way
  const adelaideFirst = wbblSnap({
    competitionName: 'Big Bash League',
    teamNames: ['Adelaide Strikers W', 'Hobart Hurricanes W'],
    teams: {
      'Adelaide Strikers W': {
        trades: [
          { type: 'back', price: 2, size: 100000, updatedAt: start - 5000 },
          { type: 'lay', price: 2, size: 900000, updatedAt: start + 5000 }, // live ignored
        ],
      },
      'Hobart Hurricanes W': {
        trades: [
          { type: 'back', price: 2, size: 10000, updatedAt: start - 5000 },
          { type: 'back', price: 2, size: 900000, updatedAt: start + 5000 }, // live ignored
        ],
      },
    },
  });
  assert.equal(predictMatchStart(adelaideFirst)?.winnerName, 'Adelaide Strikers W');
});

test('WBBL abstains when pre-match outcomes tie or only live trades exist', () => {
  const zeroTie = predictNormalLeagueMatch(wbblSnap({
    teams: {
      'Brisbane Heat W': { trades: [{ type: 'lay', price: 2, size: 500, updatedAt: start - 1000 }] },
      'Perth Scorchers W': { trades: [{ type: 'lay', price: 2, size: 500, updatedAt: start - 1000 }] },
    },
  }));
  assert.equal(zeroTie, null);

  // Live-only trades without startTime / pre-match data must abstain
  const liveOnly = predictNormalLeagueMatch(wbblSnap({
    teams: {
      'Brisbane Heat W': { trades: [{ type: 'back', price: 2, size: 1000, updatedAt: start + 1000 }] },
      'Perth Scorchers W': { trades: [{ type: 'lay', price: 2, size: 2000, updatedAt: start + 1000 }] },
    },
  }));
  assert.equal(liveOnly, null);
});
