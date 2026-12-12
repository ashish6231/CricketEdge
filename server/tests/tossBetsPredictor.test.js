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

test('predictTossWinner for ILT20 uses lesser Total matched and picks profit Backers P/L on same matched volume', () => {
  for (const comp of ['ILT20', 'International League T20', 'DP World ILT20']) {
    assert.equal(getTossRuleDirection(snap(comp, 500, -200)), null, comp);
    assert.equal(getTossBetsRule(snap(comp, 500, -200))?.mode, 'matched', comp);

    // 1) Normal / unequal matched: lesser Total matched always wins
    const lesserMatched = predictTossWinner(snap(comp, 717, -627, {
      alphaTrades: [trade(1190)],
      betaTrades: [trade(1406)],
    }));
    assert.equal(lesserMatched?.winnerName, 'Alpha', comp);
    assert.equal(lesserMatched?.tier, 'ILT20_TOSS_LESSER_MATCHED', comp);
    assert.equal(lesserMatched?.ruleDirection, null, comp);

    // 2) Same / 50%-50% matched volume (including UI-rounded 49.6% vs 50.4%): profit/higher Backers P/L wins
    const fiftyFifty = predictTossWinner(snap(comp, 50.55, 89.58, {
      alphaTrades: [trade(1822.16)],
      betaTrades: [trade(1853.14)],
    }));
    assert.equal(fiftyFifty?.winnerName, 'Alpha', comp);
    assert.equal(fiftyFifty?.tier, 'ILT20_TOSS_FIFTY_FIFTY_HIGHER_PL', comp);
    assert.equal(fiftyFifty?.ruleDirection, 'profit', comp);

    const exactFiftyFifty = predictTossWinner(snap(comp, 200, -150, {
      alphaTrades: [trade(1000, 'back', 2.4)],
      betaTrades: [trade(1000, 'back', 1.8)],
    }));
    assert.equal(exactFiftyFifty?.winnerName, 'Beta', comp);
    assert.equal(exactFiftyFifty?.tier, 'ILT20_TOSS_FIFTY_FIFTY_HIGHER_PL', comp);
    assert.equal(exactFiftyFifty?.ruleDirection, 'profit', comp);

    // 3) Even when one side has >85% matched & positive PL, lesser Total matched still wins
    const dominantStillLesser = predictTossWinner(snap(comp, 110.91, -93.55, {
      alphaTrades: [trade(944.53)],
      betaTrades: [trade(81.42)],
    }));
    assert.equal(dominantStillLesser?.winnerName, 'Beta', comp);
    assert.equal(dominantStillLesser?.tier, 'ILT20_TOSS_LESSER_MATCHED', comp);
    assert.equal(dominantStillLesser?.ruleDirection, null, comp);

    // 4) Tied matched with equal PL, missing matched data, or cancelled -> abstains
    assert.equal(predictTossWinner(snap(comp, 0, 0, {
      alphaTrades: [trade(1000, 'back', 2)],
      betaTrades: [trade(1000, 'back', 2)],
    })), null, comp);
    assert.equal(predictTossWinner(snap(comp, 500, -200)), null, comp);
    assert.equal(predictTossWinner(snap(comp, 110, -90, {
      alphaTrades: [trade(944.53)],
      betaTrades: [trade(81.42)],
      status: 'cancelled',
    })), null, comp);
  }
});

test('predictTossWinner picks higher Backers P/L with profit ruleDirection for Unofficial Internationals and One Day Internationals', () => {
  for (const comp of ['One Day Internationals', 'ODI', 'Unofficial International Matches']) {
    assert.equal(getTossRuleDirection(snap(comp, 500, -200)), 'profit', comp);
    const pred1 = predictTossWinner(snap(comp, -200, 500, { alphaTrades: [trade(100)], betaTrades: [trade(50)] }));
    assert.equal(pred1?.winnerName, 'Beta', comp);
    assert.equal(pred1?.ruleDirection, 'profit', comp);
    const pred2 = predictTossWinner(snap(comp, 500, -200, { alphaTrades: [trade(25)], betaTrades: [trade(100)] }));
    assert.equal(pred2?.winnerName, 'Alpha', comp);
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

test('predictTossWinner picks lower Backers P/L with loss ruleDirection for other Cricket leagues including Women T20I', () => {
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
    const pred1 = predictTossWinner(snap(comp, -200, 500, { alphaTrades: [trade(100)], betaTrades: [trade(50)] }));
    assert.equal(pred1?.winnerName, 'Alpha', comp);
    assert.equal(pred1?.ruleDirection, 'loss', comp);
    const pred2 = predictTossWinner(snap(comp, 500, -200, { alphaTrades: [trade(25)], betaTrades: [trade(100)] }));
    assert.equal(pred2?.winnerName, 'Beta', comp);
    assert.equal(pred2?.ruleDirection, 'loss', comp);
  }
});

test('P/L rules abstain on provider-only, incomplete, equal, or cancelled toss snapshots', () => {
  assert.equal(predictTossWinner(snap('One Day Internationals', 120, -40)), null);
  assert.equal(predictTossWinner(snap('Caribbean Premier League', 120, -40, {
    alphaTrades: [trade(100)],
  })), null);
  assert.equal(predictTossWinner(snap('Caribbean Premier League', 120, -40, {
    alphaTrades: [trade(100)], betaTrades: [trade(100)],
  })), null);
  assert.equal(predictTossWinner(snap('One Day Internationals', 500, -200, {
    alphaTrades: [trade(100)], betaTrades: [trade(40)], status: 'cancelled',
  })), null);
  assert.equal(getTossRuleDirection({ competitionName: 'One Day Internationals', status: 'abandoned' }), null);
});

test('predictTossWinner for Twenty20 Big Bash requires higher matched volume, higher bets, and higher positive Backers P/L', () => {
  for (const comp of [
    'Twenty20 Big Bash',
    'Twenty20 Big Bash League',
    'Big Bash League',
    'BBL',
  ]) {
    assert.equal(getTossRuleDirection(snap(comp, 500, -200)), null, comp);
    assert.equal(getTossBetsRule(snap(comp, 500, -200))?.mode, 'bbl_confluence', comp);

    // 1) All 3 signals align on Alpha (higher matched, higher Total bets, higher positive Backers P/L)
    const alphaWin = predictTossWinner({
      teamNames: ['Perth Scorchers', 'Sydney Sixers'],
      competitionName: comp,
      deepMetrics: { totals: { team1: 5000, team2: 1800 } },
      teams: {
        'Perth Scorchers': { trades: [trade(1200, 'lay', 2)] },
        'Sydney Sixers': { trades: [trade(600, 'back', 2)] },
      },
    });
    assert.equal(alphaWin?.winnerName, 'Perth Scorchers', comp);
    assert.equal(alphaWin?.tier, 'BBL_TOSS_HIGHER_MATCHED_BETS_PROFIT', comp);
    assert.equal(alphaWin?.ruleDirection, 'profit', comp);

    // 2) All 3 signals align on team2
    const betaWin = predictTossWinner({
      teamNames: ['Perth Scorchers', 'Sydney Sixers'],
      competitionName: comp,
      deepMetrics: { totals: { team1: 1200, team2: 4200 } },
      teams: {
        'Perth Scorchers': { trades: [trade(400, 'back', 2)] },
        'Sydney Sixers': { trades: [trade(1500, 'lay', 2)] },
      },
    });
    assert.equal(betaWin?.winnerName, 'Sydney Sixers', comp);

    // 3) Signals split: higher matched + bets on team1, but Backers P/L favors team2 -> abstain
    assert.equal(predictTossWinner({
      teamNames: ['Perth Scorchers', 'Sydney Sixers'],
      competitionName: comp,
      deepMetrics: { totals: { team1: 5000, team2: 1800 } },
      teams: {
        'Perth Scorchers': { trades: [trade(1200, 'back', 2)] },
        'Sydney Sixers': { trades: [trade(600, 'back', 2)] },
      },
    }), null, comp);

    // 4) Signals split: higher matched + positive P/L on team1, but Total bets higher on team2 -> abstain
    assert.equal(predictTossWinner({
      teamNames: ['Perth Scorchers', 'Sydney Sixers'],
      competitionName: comp,
      deepMetrics: { totals: { team1: 1500, team2: 5000 } },
      teams: {
        'Perth Scorchers': { trades: [trade(1200, 'lay', 2)] },
        'Sydney Sixers': { trades: [trade(600, 'back', 2)] },
      },
    }), null, comp);

    // 5) Missing bets, non-positive leading P/L (both sides <= 0), or cancelled -> abstain
    assert.equal(predictTossWinner({
      teamNames: ['Perth Scorchers', 'Sydney Sixers'],
      competitionName: comp,
      teams: {
        'Perth Scorchers': { trades: [trade(1200, 'lay', 2)] },
        'Sydney Sixers': { trades: [trade(600, 'back', 2)] },
      },
    }), null, comp);
    assert.equal(predictTossWinner({
      teamNames: ['Perth Scorchers', 'Sydney Sixers'],
      competitionName: comp,
      deepMetrics: { totals: { team1: 5000, team2: 1800 } },
      teams: {
        'Perth Scorchers': { trades: [trade(100, 'back', 2), trade(100, 'lay', 2)] },
        'Sydney Sixers': { trades: [trade(50, 'back', 2), trade(50, 'lay', 2)] },
      },
    }), null, comp);
    assert.equal(predictTossWinner({
      teamNames: ['Perth Scorchers', 'Sydney Sixers'],
      competitionName: comp,
      status: 'cancelled',
      deepMetrics: { totals: { team1: 5000, team2: 1800 } },
      teams: {
        'Perth Scorchers': { trades: [trade(1200, 'lay', 2)] },
        'Sydney Sixers': { trades: [trade(600, 'back', 2)] },
      },
    }), null, comp);
  }

  // Women's teams under Big Bash League still retain WBBL Higher Load rule
  const wbblByTeam = predictTossWinner({
    teamNames: ['Perth Scorchers W', 'Sydney Sixers W'],
    competitionName: 'Big Bash League',
    deepMetrics: { totals: { team1: 5000, team2: 1800 } },
    teams: {
      'Perth Scorchers W': { trades: [trade(300, 'lay', 2)] },
      'Sydney Sixers W': { trades: [trade(900, 'back', 2)] },
    },
  });
  assert.equal(wbblByTeam?.winnerName, 'Perth Scorchers W');
  assert.equal(wbblByTeam?.tier, 'TOSS_HIGHER_LOAD');
});
