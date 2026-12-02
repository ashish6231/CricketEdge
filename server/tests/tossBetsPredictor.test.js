const test = require('node:test');
const assert = require('node:assert/strict');
const { predictTossWinner, getTossRuleDirection, getTossBetsRule } = require('../utils/tossBetsPredictor.mjs');

const snap = (competitionName, p1, p2, extra = {}) => ({
  teamNames: ['Alpha', 'Beta'],
  competitionName,
  teams: {
    Alpha: { pnlIfWins: p1, ...(extra.alphaTrades ? { trades: extra.alphaTrades } : {}) },
    Beta: { pnlIfWins: p2, ...(extra.betaTrades ? { trades: extra.betaTrades } : {}) },
  },
  inPlayPnl: { team1: p1, team2: p2 },
  preMatchPnl: { team1: p1, team2: p2 },
  ...extra,
});

const trade = (size, type = 'back', price = 2) => ({ type, price, size, updatedAt: 1000 });

test('predictTossWinner for ILT20 uses lesser Total matched, 50-50 lesser PL, and >85% matched with positive PL', () => {
  for (const comp of ['ILT20', 'International League T20', 'DP World ILT20']) {
    assert.equal(getTossRuleDirection(snap(comp, 500, -200)), null, comp);
    assert.equal(getTossBetsRule(snap(comp, 500, -200))?.mode, 'matched', comp);

    // 1) Normal (<85%, not 50-50): lesser Total matched wins
    const lesserMatched = predictTossWinner(snap(comp, 717, -627, {
      alphaTrades: [trade(1190)],
      betaTrades: [trade(1406)],
    }));
    assert.equal(lesserMatched?.winnerName, 'Alpha', comp);
    assert.equal(lesserMatched?.tier, 'ILT20_TOSS_LESSER_MATCHED', comp);
    assert.equal(lesserMatched?.ruleDirection, null, comp);

    // 2) 50%-50% (including UI-rounded 49.6% vs 50.4%): lesser PL wins
    const fiftyFifty = predictTossWinner(snap(comp, 50.55, 89.58, {
      alphaTrades: [trade(1822.16)],
      betaTrades: [trade(1853.14)],
    }));
    assert.equal(fiftyFifty?.winnerName, 'Alpha', comp);
    assert.equal(fiftyFifty?.tier, 'ILT20_TOSS_FIFTY_FIFTY_LOWER_PL', comp);
    assert.equal(fiftyFifty?.ruleDirection, 'loss', comp);

    const exactFiftyFifty = predictTossWinner(snap(comp, 200, -150, {
      alphaTrades: [trade(1000)],
      betaTrades: [trade(1000)],
    }));
    assert.equal(exactFiftyFifty?.winnerName, 'Beta', comp);
    assert.equal(exactFiftyFifty?.ruleDirection, 'loss', comp);

    // 3) >85% Total matched AND positive PL: that team wins
    const over85Profit = predictTossWinner(snap(comp, 110.91, -93.55, {
      alphaTrades: [trade(944.53)],
      betaTrades: [trade(81.42)],
    }));
    assert.equal(over85Profit?.winnerName, 'Alpha', comp);
    assert.equal(over85Profit?.tier, 'ILT20_TOSS_DOMINANT_MATCHED_PROFIT', comp);
    assert.equal(over85Profit?.ruleDirection, 'profit', comp);

    // 4) >85% Total matched but PL is NOT positive -> falls back to lesser Total matched
    const over85NegativePl = predictTossWinner(snap(comp, -110, 95, {
      alphaTrades: [trade(944.53)],
      betaTrades: [trade(81.42)],
    }));
    assert.equal(over85NegativePl?.winnerName, 'Beta', comp);
    assert.equal(over85NegativePl?.tier, 'ILT20_TOSS_LESSER_MATCHED', comp);

    // 5) Missing matched data or cancelled -> abstains
    assert.equal(predictTossWinner(snap(comp, 500, -200)), null, comp);
    assert.equal(predictTossWinner(snap(comp, 110, -90, {
      alphaTrades: [trade(944.53)],
      betaTrades: [trade(81.42)],
      status: 'cancelled',
    })), null, comp);
  }
});

test('predictTossWinner picks higher Total PL with profit ruleDirection for Unofficial Internationals and One Day Internationals', () => {
  for (const comp of [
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
    competitionName: 'One Day Internationals',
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
  assert.equal(predictTossWinner(snap('One Day Internationals', 500, -200, { status: 'cancelled' })), null);
  assert.equal(getTossRuleDirection({ competitionName: 'One Day Internationals', status: 'abandoned' }), null);
});
