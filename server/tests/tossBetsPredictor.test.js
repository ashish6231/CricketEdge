const test = require('node:test');
const assert = require('node:assert/strict');
const { predictTossWinner, getTossRuleDirection, getTossBetsRule } = require('../utils/tossBetsPredictor.mjs');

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

test('predictTossWinner picks higher Toss Load for WBBL and International Twenty20 Matches regardless of P/L', () => {
  for (const comp of [
    'WBBL',
    "Women's Big Bash League",
    'Womens Big Bash League',
    'International Twenty20 Matches',
    'T20I',
  ]) {
    assert.equal(getTossRuleDirection(snap(comp, 500, -200)), null, comp);
    assert.equal(getTossBetsRule(snap(comp, 500, -200))?.mode, 'load', comp);

    // Higher load on Alpha even though Alpha has higher profit (and Beta has loss)
    const alphaLoad = predictTossWinner(snap(comp, 500, -200, {
      deepMetrics: { totals: { team1: 5000, team2: 1800 } },
    }));
    assert.equal(alphaLoad?.winnerName, 'Alpha', comp);
    assert.equal(alphaLoad?.tier, 'TOSS_HIGHER_LOAD', comp);
    assert.equal(alphaLoad?.ruleDirection, null, comp);

    // Higher load on Beta via preMatchTotalBets fallback even when P/L favors Alpha
    const betaLoad = predictTossWinner(snap(comp, -300, 400, {
      preMatchTotalBets: { team1: 1200, team2: 3400 },
    }));
    assert.equal(betaLoad?.winnerName, 'Beta', comp);
    assert.equal(betaLoad?.tier, 'TOSS_HIGHER_LOAD', comp);

    // Tied, zero, or missing load abstains without falling back to P/L
    assert.equal(predictTossWinner(snap(comp, 500, -200)), null, comp);
    assert.equal(predictTossWinner(snap(comp, 500, -200, { deepMetrics: { totals: { team1: 200, team2: 200 } } })), null, comp);
    assert.equal(predictTossWinner(snap(comp, 500, -200, { deepMetrics: { totals: { team1: 0, team2: 0 } } })), null, comp);
    assert.equal(predictTossWinner(snap(comp, 500, -200, { deepMetrics: { totals: { team1: 500, team2: 100 } }, status: 'cancelled' })), null, comp);
  }
});

test('predictTossWinner picks lower Total PL with loss ruleDirection for other Cricket leagues including Women T20I', () => {
  for (const comp of [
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
    competitionName: 'Caribbean Premier League',
    preMatchPnl: { team1: 120, team2: -40 },
  })?.winnerName, 'Beta');

  assert.equal(predictTossWinner(snap('Caribbean Premier League', 300, 300)), null);
  assert.equal(predictTossWinner(snap('Caribbean Premier League', 0, 0)), null);
  assert.equal(predictTossWinner({ teamNames: ['Alpha', 'Beta'], competitionName: 'Caribbean Premier League' }), null);
  assert.equal(predictTossWinner(snap('ILT20', 500, -200, { status: 'cancelled' })), null);
  assert.equal(getTossRuleDirection({ competitionName: 'ILT20', status: 'abandoned' }), null);
});
