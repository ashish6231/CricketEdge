const test = require('node:test');
const assert = require('node:assert/strict');
const { predictTossByBets, getTossBetsRule } = require('../utils/tossBetsPredictor.mjs');

const snap = (competitionName, b1, b2) => ({
  teamNames: ['Alpha', 'Beta'],
  competitionName,
  deepMetrics: { totals: { team1: b1, team2: b2 } },
});

test('predictTossByBets picks higher bets team for International Twenty20, WBBL, and ETPL', () => {
  for (const comp of [
    'International Twenty20 Matches',
    'Womens International Twenty20 Matches',
    'WBBL',
    "Women's Big Bash League",
    'European T20 Premier League',
    'ETPL',
  ]) {
    assert.equal(getTossBetsRule(snap(comp, 500, 200))?.direction, 'higher', comp);
    assert.equal(predictTossByBets(snap(comp, 500, 200))?.winnerName, 'Alpha', comp);
    assert.equal(predictTossByBets(snap(comp, 200, 500))?.winnerName, 'Beta', comp);
  }
});

test('predictTossByBets picks lower bets team for ILT20 and Caribbean Premier League', () => {
  for (const comp of [
    'ILT20',
    'International League T20',
    'Caribbean Premier League',
    "Women's Caribbean Premier League",
    'CPL',
  ]) {
    assert.equal(getTossBetsRule(snap(comp, 500, 200))?.direction, 'lower', comp);
    assert.equal(predictTossByBets(snap(comp, 500, 200))?.winnerName, 'Beta', comp);
    assert.equal(predictTossByBets(snap(comp, 200, 500))?.winnerName, 'Alpha', comp);
  }
});

test('predictTossByBets abstains on other leagues, equal bets, or missing bets', () => {
  assert.equal(predictTossByBets(snap('Global T20 Canada', 500, 200)), null);
  assert.equal(predictTossByBets(snap('Tamil Nadu Premier League', 500, 200)), null);
  assert.equal(predictTossByBets(snap('WBBL', 300, 300)), null);
  assert.equal(predictTossByBets({ teamNames: ['Alpha', 'Beta'], competitionName: 'WBBL' }), null);
  assert.equal(predictTossByBets(snap('ILT20', 500, null)), null);
});
