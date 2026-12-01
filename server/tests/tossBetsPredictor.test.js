const test = require('node:test');
const assert = require('node:assert/strict');
const { predictTossWinner, getTossRuleDirection } = require('../utils/tossBetsPredictor.mjs');

const snap = (competitionName, p1, p2, extra = {}) => ({
  teamNames: ['Alpha', 'Beta'],
  competitionName,
  teams: {
    Alpha: { pnlIfWins: p1 },
    Beta: { pnlIfWins: p2 },
  },
  inPlayPnl: { team1: p1, team2: p2 },
  preMatchPnl: { team1: p1, team2: p2 },
  ...extra,
});

test('predictTossWinner picks higher Total PL with profit ruleDirection for ILT20, Unofficial Internationals, and One Day Internationals', () => {
  for (const comp of [
    'ILT20',
    'International League T20',
    'DP World ILT20',
    'Unofficial International Matches',
    'One Day Internationals',
    'ODI',
  ]) {
    assert.equal(getTossRuleDirection(snap(comp, 500, -200)), 'profit', comp);
    const pred1 = predictTossWinner(snap(comp, 500, -200));
    assert.equal(pred1?.winnerName, 'Alpha', comp);
    assert.equal(pred1?.ruleDirection, 'profit', comp);
    const pred2 = predictTossWinner(snap(comp, -200, 500));
    assert.equal(pred2?.winnerName, 'Beta', comp);
    assert.equal(pred2?.ruleDirection, 'profit', comp);
  }
});

test('predictTossWinner picks lower Total PL with loss ruleDirection for International Twenty20 Matches and all other Cricket leagues', () => {
  for (const comp of [
    'International Twenty20 Matches',
    'T20I',
    'WBBL',
    "Women's Big Bash League",
    'Caribbean Premier League',
    'European T20 Premier League',
    'Syed Mushtaq Ali Trophy',
    'Womens International Twenty20 Matches',
    'Womens One Day Internationals',
    'Test Matches',
    'Global T20 Canada',
    'Tamil Nadu Premier League',
  ]) {
    assert.equal(getTossRuleDirection(snap(comp, 500, -200)), 'loss', comp);
    const pred1 = predictTossWinner(snap(comp, 500, -200));
    assert.equal(pred1?.winnerName, 'Beta', comp);
    assert.equal(pred1?.ruleDirection, 'loss', comp);
    const pred2 = predictTossWinner(snap(comp, -200, 500));
    assert.equal(pred2?.winnerName, 'Alpha', comp);
    assert.equal(pred2?.ruleDirection, 'loss', comp);
  }
});

test('predictTossWinner falls back to inPlayPnl or preMatchPnl when pnlIfWins is absent and abstains on missing, zero, or cancelled', () => {
  assert.equal(predictTossWinner({
    teamNames: ['Alpha', 'Beta'],
    competitionName: 'ILT20',
    inPlayPnl: { team1: 120, team2: -40 },
  })?.winnerName, 'Alpha');

  assert.equal(predictTossWinner({
    teamNames: ['Alpha', 'Beta'],
    competitionName: 'WBBL',
    preMatchPnl: { team1: 120, team2: -40 },
  })?.winnerName, 'Beta');

  assert.equal(predictTossWinner(snap('WBBL', 300, 300)), null);
  assert.equal(predictTossWinner(snap('WBBL', 0, 0)), null);
  assert.equal(predictTossWinner({ teamNames: ['Alpha', 'Beta'], competitionName: 'WBBL' }), null);
  assert.equal(predictTossWinner(snap('ILT20', 500, -200, { status: 'cancelled' })), null);
  assert.equal(getTossRuleDirection({ competitionName: 'ILT20', status: 'abandoned' }), null);
});
