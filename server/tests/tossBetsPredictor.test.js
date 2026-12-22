const test = require('node:test');
const assert = require('node:assert/strict');
const { leaguePnlRules } = require('../shared/leaguePnlRules.mjs');
const { getCricketOverviewPnl, getSelectionBackersPnl } = require('../utils/backersPnl.mjs');
const { predictTossByPl, getTossPlRuleDirection } = require('../utils/normalLeagueMatchPredictor.mjs');
const { predictTossWinner, predictTossByBets, getTossRuleDirection, getTossBetsRule } = require('../utils/tossBetsPredictor.mjs');

const snap = (competitionName, p1, p2, extra = {}) => ({
  competitionName,
  teamNames: ['Alpha', 'Beta'],
  teams: { Alpha: { pnlIfWins: p1 }, Beta: { pnlIfWins: p2 } },
  ...extra,
});

test('all other cricket tosses use positive overview P/L, including unknown leagues', () => {
  const defaults = leaguePnlRules.map(rule => rule.league)
    .filter(name => !['Twenty20 Big Bash', 'Womens One Day Internationals'].includes(name));
  const leagues = [...defaults, 'DP World ILT20', 'WBBL', 'T20I', 'Other', 'New league', ''];
  for (const league of leagues) {
    for (const [p1, p2, expected] of [[450, -322, 'Alpha'], [-91, 48, 'Beta']]) {
      const input = snap(league, p1, p2);
      assert.equal(getTossRuleDirection(input), 'profit', league);
      assert.equal(getTossPlRuleDirection(input), 'profit', league);
      assert.equal(getTossBetsRule(input).mode, 'pl', league);
      assert.equal(getTossBetsRule(input).key, 'PROFIT_PL', league);
      for (const predict of [predictTossWinner, predictTossByPl, predictTossByBets]) {
        const pick = predict(input);
        assert.equal(pick?.winnerName, expected, league);
        assert.equal(pick.winner, expected);
        assert.equal(input.teamNames[pick.winnerIdx], expected);
        assert.equal(pick.ruleDirection, 'profit');
        assert.equal(pick.ruleLabel, 'Positive Backers P/L');
        assert.equal(pick.totalPlEvidence.team1, p1);
        assert.equal(pick.totalPlEvidence.team2, p2);
      }
    }
  }
});

test('feed P/L wins over conflicting trades, load, matched amount, period values and result', () => {
  for (const league of ['ILT20', 'WBBL', 'International Twenty20 Matches', 'One Day Internationals']) {
    const input = snap(league, '14.32', '-0.12', {
      status: 'completed',
      actualWinner: 'Beta',
      deepMetrics: { totals: { team1: 50, team2: 5000 } },
      preMatchPnl: { team1: -5, team2: 60 },
      inPlayPnl: { team1: -50, team2: 70 },
      backersPnl: [{ runnerName: 'Beta', pnl: 200 }],
    });
    input.teams.Alpha.trades = [{ type: 'back', price: 2, size: 900 }];
    input.teams.Beta.trades = [{ type: 'back', price: 2, size: 100 }];
    assert.equal(predictTossWinner(input).winner, 'Alpha');
    const swapped = predictTossWinner({ ...input, teamNames: ['Beta', 'Alpha'] });
    assert.equal(swapped.winner, 'Alpha');
    assert.equal(swapped.winnerIdx, 1);
    assert.equal(swapped.totalPlEvidence.team2, 14.32);
  }
});

test('choose the larger positive P/L and abstain without a clear positive leader', () => {
  assert.equal(predictTossWinner(snap('WBBL', 2, 8)).winner, 'Beta');
  assert.equal(predictTossWinner(snap('WBBL', 7, 0)).winner, 'Alpha');
  for (const pair of [[0, 0], [5, 5], [-1, -20], [-5, 0], [0, -2], [5, null], ['', 8], [NaN, 9]]) {
    assert.equal(predictTossWinner(snap('WBBL', ...pair)), null);
  }
});

test('BBL picks higher and Women’s ODI defaults to lower matched volume across aliases and either team order', () => {
  for (const [direction, names] of [
    ['higher', ['Twenty20 Big Bash', 'BBL', 'Big Bash League', 'Twenty20 Big Bash 2026-27']],
    ['lower', ['Womens One Day Internationals', "Women's One Day Internationals", 'Womens ODI', 'WODI']],
  ]) {
    for (const league of names) {
      const higher = direction === 'higher';
      const input = snap(league, higher ? -30 : 30, higher ? 20 : -20, {
        deepMetrics: { totals: { team1: 10, team2: 9000 } },
      });
      input.teams.Alpha.trades = [{ type: 'back', size: 50, price: 2 }, { type: 'lay', size: 60, price: 2 }];
      input.teams.Beta.trades = [{ type: 'back', size: 100, price: 12 }];
      assert.equal(getTossBetsRule(input).mode, 'matched');
      assert.equal(getTossBetsRule(input).direction, direction);
      assert.equal(getTossPlRuleDirection(input), null);
      assert.equal(predictTossByPl(input), null);
      const expected = higher ? 'Alpha' : 'Beta';
      for (const teamNames of [['Alpha','Beta'], ['Beta','Alpha']]) {
        const pick = predictTossWinner({ ...input, teamNames });
        assert.equal(pick.winnerName, expected, league);
        assert.equal(teamNames[pick.winnerIdx], expected);
        assert.equal(pick.ruleLabel, higher ? 'Higher matched volume' : 'Lower matched volume');
        assert.equal(pick.ruleDirection, null);
        assert.equal(pick.matchedEvidence.team1, teamNames[0] === 'Alpha' ? 110 : 100);
      }
    }
  }
});

test('Women’s ODI selects the larger matched volume only above 75% in either team order', () => {
  for (const [first, second, dominant] of [[74.99, 25.01, false], [75, 25, false], [75.01, 24.99, true], [80, 20, true], [100, 0, true]]) {
    const input = snap("Women's One Day Internationals", -20, 20, { totalMatched: 999999 });
    input.teams.Alpha.trades = [{ type: 'back', size: first - 10, price: 2 }, { type: 'lay', size: 10, price: 3 }];
    input.teams.Beta.totalMatched = second;
    for (const teamNames of [['Alpha', 'Beta'], ['Beta', 'Alpha']]) {
      const market = { ...input, teamNames };
      const pick = predictTossWinner(market);
      assert.equal(pick.winnerName, dominant ? 'Alpha' : 'Beta');
      assert.equal(pick.winnerIdx, teamNames.indexOf(pick.winnerName));
      assert.equal(pick.direction, dominant ? 'higher' : 'lower');
      assert.equal(pick.ruleLabel, dominant ? 'Over 75% of matched volume' : 'Lower matched volume');
      assert.equal(getTossBetsRule(market).description, pick.ruleLabel);
      assert.equal(predictTossWinner({ ...market, competitionName: 'BBL' }).ruleLabel, 'Higher matched volume');
      assert.equal(predictTossWinner({ ...market, competitionName: 'ODI' }).winnerName, 'Beta');
    }
  }
});

test('matched picks use actual stakes including zero, abstaining for tied or missing amounts', () => {
  const input = snap('Other', 100, -100, { advancedMetrics: {
    team1: { back: 0, lay: 0 }, team2: { back: 3, lay: 5 },
  } });
  assert.equal(predictTossWinner(input, 'BBL').winner, 'Beta');
  assert.equal(predictTossWinner(input, 'WODI').winner, 'Beta');
  input.advancedMetrics.team1 = { totalVolume: 7.99 };
  assert.equal(predictTossWinner(input, 'BBL').winner, 'Beta');
  for (const league of ['BBL', 'WODI']) {
    for (const change of [{ _seeded:true }, { error:true }, { status:'abandoned' }, { sport:'tennis' }]) {
      assert.equal(predictTossWinner({ ...input, ...change }, league), null);
    }
    for (const team1 of [{ totalVolume: 8 }, {}, { totalVolume: -1 }]) {
      assert.equal(predictTossWinner({ ...input, advancedMetrics: { ...input.advancedMetrics, team1 } }, league), null);
    }
    assert.equal(predictTossWinner(snap(league, 200, -100)), null);
  }
});

test('legacy trades and named rows use the same sign and outcome as the overview', () => {
  const input = snap('Other', null, null);
  input.teams.Alpha.trades = [{ type: 'back', price: 2, size: 110 }];
  assert.equal(predictTossWinner(input), null);
  input.teams.Beta.trades = [{ type: 'back', price: 2, size: 50 }];
  const pick = predictTossWinner(input, 'ILT20');
  assert.equal(pick.winner, 'Beta');
  assert.equal(getSelectionBackersPnl(getCricketOverviewPnl(input), pick.winner), 60);
  assert.equal(pick.totalPlEvidence.team2, 60);
  const rows = [{ runnerName: 'Beta', pnl: -40 }, { runnerName: 'Alpha', pnl: 20 }];
  assert.equal(predictTossWinner({ ...input, backersPnl: rows }).winner, 'Alpha');
});

test('invalid toss markets and unrelated metrics cannot trigger a prediction', () => {
  for (const extra of [
    { status: 'cancelled' }, { status: 'abandoned' }, { _seeded: true }, { error: true }, { sport: 'tennis' },
    { teamNames: ['Alpha'] }, { teamNames: ['Alpha', 'Alpha'] }, { teamNames: ['Alpha', 'Draw'] },
    { teams: {}, deepMetrics: { totals: { team1: 600, team2: 900 } }, inPlayPnl: { team1: 12, team2: -12 } },
  ]) assert.equal(predictTossWinner(snap('WBBL', 120, -40, extra)), null);
  assert.equal(getTossBetsRule({ status: 'cancelled' }), null);
  assert.equal(getTossRuleDirection({ status: 'abandoned' }), null);
});
