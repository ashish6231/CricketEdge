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
  const prediction = predictMatchWinner(snapshot);
  assert.equal(DEFAULT_MATCH_MODE, 'rules');
  assert.equal(prediction.mode, 'rules');
  assert.equal(prediction.modelScope, 'rules');
  assert.throws(() => predictMatchWinner(snapshot, { mode: 'historical-fit' }), /Unknown match prediction mode/);
});

test('registered leagues have independent profiles and unregistered leagues disclose fallback', () => {
  assert.equal(LEAGUE_MATCH_ALGORITHMS.length, 43);
  assert.equal(new Set(LEAGUE_MATCH_ALGORITHMS.map(a => a.algorithmId)).size, 43);
  assert.equal(new Set(LEAGUE_MATCH_ALGORITHMS.map(a => a.parameters)).size, 43);
  for (const record of records) {
    const algorithm = getLeagueMatchAlgorithm(record.competitionName);
    const prediction = predictMatchWinner({...record.snapshot, competitionName: record.competitionName});
    if (!algorithm) {
      if (prediction) {
        assert.equal(prediction.leagueRegistered, false);
        assert.equal(prediction.algorithmId, 'match-unregistered-league-fallback');
      }
      continue;
    }
    if (prediction) {
      assert.equal(prediction.algorithmId, algorithm.algorithmId);
      assert.equal(prediction.algorithmLeague, algorithm.league);
      assert.equal(prediction.leagueRegistered, true);
      assert.equal(prediction.mode, 'rules');
    }
  }
});

test('explicit women league metadata takes priority over team nationality', () => {
  const international = predictMatchWinner({...snapshot, competitionName: 'Womens International Twenty20 Matches'});
  const asia = predictMatchWinner({...snapshot, competitionName: "Women's Asia Cup T20"});
  assert.equal(international.tier, 'WOMENS_MATCH_LOWER_PREMATCH_PROVIDER_TOTAL');
  assert.equal(international.winner,'India');
  assert.equal(asia.tier,'WOMENS_MATCH_LOWER_PREMATCH_PROVIDER_TOTAL');
  assert.notEqual(international.algorithmId, asia.algorithmId);
});

test('known aliases resolve to their league and unknown leagues disclose fallback', () => {
  assert.equal(getLeagueMatchAlgorithm('ACC Mens Premier Cup'), getLeagueMatchAlgorithm("ACC Men's Premier Cup"));
  assert.equal(getLeagueMatchAlgorithm('CPL').league, 'Caribbean Premier League');
  const prediction = predictMatchWinner({...snapshot, competitionName: 'New Unregistered League'});
  assert.equal(prediction.leagueRegistered, false);
  assert.equal(prediction.algorithmId, 'match-unregistered-league-fallback');
});
