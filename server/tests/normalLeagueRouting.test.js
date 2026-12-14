const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { predictMatchWinner, DEFAULT_MATCH_MODE } = require('../utils/matchWinnerPredictor');
const { LEAGUE_MATCH_ALGORITHMS, getLeagueMatchAlgorithm } = require('../utils/normalLeagueMatchPredictor.mjs');
const records = JSON.parse(fs.readFileSync(require.resolve('../data/match_dataset.json'))).records;
const snapshot = {
  teamNames: ['India', 'Sri Lanka'],
  preMatchTotalBets: {team1:100,team2:300},
  preMatchVolume: { team1: {back: 100, lay: 30}, team2: {back: 20, lay: 5} },
  preMatchPnl: {team1: -40, team2: 40},
};

test('normal is the default and unknown prediction modes are rejected', () => {
  assert.equal(DEFAULT_MATCH_MODE, 'rules');
  // Cricket abstains pre-match without In-play P/L; with In-play P/L uses rules mode
  assert.equal(predictMatchWinner(snapshot), null);
  const prediction = predictMatchWinner({ ...snapshot, inPlay: true, inPlayPnl: { team1: 100, team2: -50 } });
  assert.equal(prediction.mode, 'rules');
  assert.equal(prediction.modelScope, 'rules');
  assert.throws(() => predictMatchWinner(snapshot, { mode: 'historical-fit' }), /Unknown match prediction mode/);
});

test('registered leagues have independent profiles and unregistered leagues disclose fallback', () => {
  assert.equal(LEAGUE_MATCH_ALGORITHMS.length, 47);
  assert.equal(new Set(LEAGUE_MATCH_ALGORITHMS.map(a => a.algorithmId)).size, LEAGUE_MATCH_ALGORITHMS.length);
  assert.equal(new Set(LEAGUE_MATCH_ALGORITHMS.map(a => a.parameters)).size, LEAGUE_MATCH_ALGORITHMS.length);
  for (const record of records) {
    const algorithm = getLeagueMatchAlgorithm(record.competitionName);
    const prediction = predictMatchWinner({...record.snapshot, competitionName: record.competitionName});
    if (!algorithm && prediction) {
      assert.equal(prediction.leagueRegistered, false);
    }
  }
});

test('Women’s T20I and tennis can use pre-match inputs', () => {
  assert.equal(predictMatchWinner({...snapshot, competitionName: 'Womens International Twenty20 Matches'}).winner, 'India');
  assert.equal(predictMatchWinner({...snapshot, competitionName: "Women's Asia Cup T20"}), null);
  const tennisMens = predictMatchWinner({...snapshot, sport: 'tennis', competitionName: 'ATP Tour'});
  assert.equal(tennisMens.winner, 'Sri Lanka');
  const tennisWomens = predictMatchWinner({...snapshot, sport: 'tennis', competitionName: 'WTA Tour'});
  assert.equal(tennisWomens.winner, 'India');
});

test('known aliases resolve and unknown leagues disclose fallback when In-play P/L is active', () => {
  assert.equal(getLeagueMatchAlgorithm('ACC Mens Premier Cup'), getLeagueMatchAlgorithm("ACC Men's Premier Cup"));
  assert.equal(getLeagueMatchAlgorithm('CPL').league, 'Caribbean Premier League');
  const prediction = predictMatchWinner({...snapshot, competitionName: 'New Unregistered League', inPlay: true, inPlayPnl: { team1: 100, team2: -50 }});
  assert.equal(prediction.leagueRegistered, false);
  assert.equal(prediction.winner, 'Sri Lanka');
  assert.equal(prediction.ruleDirection, 'loss');
});

test('International matches use their specific pre-match values, never live P/L', () => {
  for (const [name,id,winner] of [
    ['International Twenty20 Matches','high-stake','India'], ['T20I','high-stake','India'],
    ['Womens International Twenty20 Matches','low-bets','India'],
    ['One Day Internationals','low-lay','Sri Lanka'], ['ODI','low-lay','Sri Lanka'],
    ['Womens One Day Internationals','low-bets','India'],
  ]) {
    for (const status of ['upcoming','live','completed']) {
      const input = { ...snapshot, competitionName:name, status, inPlayPnl:{team1:-100,team2:200} };
      assert.equal(predictMatchWinner(input).winner, winner, name);
      assert.equal(predictMatchWinner(input).formulaId, id);
    }
  }
});

test('Oman D20 requires first 30 minutes of Lay while its toss retains the existing rule', () => {
  const { getMatchRuleDirection, getTossPlRuleDirection } = require('../utils/normalLeagueMatchPredictor.mjs');
  const input = { ...snapshot, competitionName: 'Oman D20 League 2026', status:'live',
    inPlayPnl: { team1:-150,team2:230 } };
  assert.equal(predictMatchWinner(input), null);
  assert.equal(getMatchRuleDirection(input), null);
  assert.equal(getTossPlRuleDirection(input), 'loss');
  assert.equal(predictMatchWinner({ ...input, competitionName: 'Emirates D20 League 2026' }).ruleDirection, 'loss');
});

test('Twenty20 Big Bash selects the higher In-play P/L for match predictions', () => {
  const { getMatchRuleDirection, getTossPlRuleDirection } = require('../utils/normalLeagueMatchPredictor.mjs');
  const input = {
    competitionName: 'Twenty20 Big Bash',
    teamNames: ['Perth Scorchers', 'Brisbane Heat'],
    status: 'live',
    inPlayPnl: { team1: -150, team2: -80 },
  };
  for (const competitionName of ['Twenty20 Big Bash', 'Twenty20 Big Bash 2026-27', 'Big Bash League', 'BBL']) {
    const snapshot = { ...input, competitionName };
    assert.equal(predictMatchWinner(snapshot).winner, 'Brisbane Heat', competitionName);
    assert.equal(getMatchRuleDirection(snapshot), 'profit');
    assert.equal(getTossPlRuleDirection(snapshot), 'loss');
  }
  assert.equal(predictMatchWinner({ ...input, inPlayPnl: { team1: -80, team2: -80 } }), null);
  assert.equal(predictMatchWinner({ ...input, inPlayPnl: { team1: -80 } }), null);
  assert.equal(predictMatchWinner({
    ...input,
    competitionName: "Women's Big Bash League",
    preMatchPnl: { team1: 25, team2: -40 },
    teamNames: ['Perth Scorchers W', 'Brisbane Heat W'],
  }).winner, 'Perth Scorchers W');
});

test('Unofficial International category applies Profit rule to completed women A-team matches', () => {
  const { getMatchRuleDirection } = require('../utils/normalLeagueMatchPredictor.mjs');
  const input = {
    competitionName: 'Unofficial International Matches',
    teamNames: ['India A W', 'England A W'],
    status: 'completed',
    inPlay: false,
    inPlayPnl: { team1: 2562.69, team2: -6658.01 },
  };
  assert.equal(predictMatchWinner(input).winner, 'India A W');
  assert.equal(predictMatchWinner(input).ruleDirection, 'profit');
  assert.equal(getMatchRuleDirection(input), 'profit');
});
