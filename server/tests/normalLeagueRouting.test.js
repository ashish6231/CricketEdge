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
  assert.equal(LEAGUE_MATCH_ALGORITHMS.length, 43);
  assert.equal(new Set(LEAGUE_MATCH_ALGORITHMS.map(a => a.algorithmId)).size, 43);
  assert.equal(new Set(LEAGUE_MATCH_ALGORITHMS.map(a => a.parameters)).size, 43);
  for (const record of records) {
    const algorithm = getLeagueMatchAlgorithm(record.competitionName);
    const prediction = predictMatchWinner({...record.snapshot, competitionName: record.competitionName});
    if (!algorithm && prediction) {
      assert.equal(prediction.leagueRegistered, false);
    }
  }
});

test('Cricket waits for In-play P/L while Tennis still uses pre-match provider totals', () => {
  assert.equal(predictMatchWinner({...snapshot, competitionName: 'Womens International Twenty20 Matches'}), null);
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

test('International Twenty20 Matches uses Profit (higher In-play P/L) while Womens T20I keeps Loss', () => {
  const t20i = predictMatchWinner({
    competitionName: 'International Twenty20 Matches',
    teamNames: ['India', 'Australia'],
    inPlay: true,
    inPlayPnl: { team1: 1500, team2: -1200 },
  });
  assert.equal(t20i.winner, 'India');
  assert.equal(t20i.ruleDirection, 'profit');
  assert.equal(t20i.tier, 'IN_PLAY_HIGHER_PNL');

  const t20iAlias = predictMatchWinner({
    competitionName: 'T20I',
    teamNames: ['India', 'Australia'],
    inPlay: true,
    inPlayPnl: { team1: -800, team2: 950 },
  });
  assert.equal(t20iAlias.winner, 'Australia');
  assert.equal(t20iAlias.ruleDirection, 'profit');

  const wt20i = predictMatchWinner({
    competitionName: 'Womens International Twenty20 Matches',
    teamNames: ['India Women', 'Australia Women'],
    inPlay: true,
    inPlayPnl: { team1: 1500, team2: -1200 },
  });
  assert.equal(wt20i.winner, 'Australia Women');
  assert.equal(wt20i.ruleDirection, 'loss');

  const unofficial = predictMatchWinner({
    competitionName: 'Unofficial International Matches',
    teamNames: ['India U19', 'Australia U19'],
    inPlay: true,
    inPlayPnl: { team1: 1500, team2: -1200 },
  });
  assert.equal(unofficial.winner, 'India U19');
  assert.equal(unofficial.ruleDirection, 'profit');
  assert.equal(unofficial.tier, 'IN_PLAY_HIGHER_PNL');

  const odi = predictMatchWinner({
    competitionName: 'One Day Internationals',
    teamNames: ['India', 'Australia'],
    inPlay: true,
    inPlayPnl: { team1: -800, team2: 1400 },
  });
  assert.equal(odi.winner, 'Australia');
  assert.equal(odi.ruleDirection, 'profit');
  assert.equal(odi.tier, 'IN_PLAY_HIGHER_PNL');

  const odiAlias = predictMatchWinner({
    competitionName: 'ODI',
    teamNames: ['India', 'Australia'],
    inPlay: true,
    inPlayPnl: { team1: 900, team2: -400 },
  });
  assert.equal(odiAlias.winner, 'India');
  assert.equal(odiAlias.ruleDirection, 'profit');

  const wodi = predictMatchWinner({
    competitionName: 'Womens One Day Internationals',
    teamNames: ['India Women', 'Australia Women'],
    inPlay: true,
    inPlayPnl: { team1: 1500, team2: -1200 },
  });
  assert.equal(wodi.winner, 'Australia Women');
  assert.equal(wodi.ruleDirection, 'loss');
});

test('Oman D20 match winner uses Profit rule while its toss retains the existing rule', () => {
  const { getMatchRuleDirection, getTossPlRuleDirection } = require('../utils/normalLeagueMatchPredictor.mjs');
  const input = {
    competitionName: 'Oman D20 League 2026',
    teamNames: ['Muscat Thunders', 'Yalla Shabab Giants'],
    status: 'live',
    inPlayPnl: { team1: -150, team2: 230 },
  };
  const prediction = predictMatchWinner(input);
  assert.equal(prediction.winner, 'Yalla Shabab Giants');
  assert.equal(prediction.ruleDirection, 'profit');
  assert.equal(getMatchRuleDirection(input), 'profit');
  assert.equal(getTossPlRuleDirection(input), 'loss');
  assert.equal(predictMatchWinner({ ...input, competitionName: 'Emirates D20 League 2026' }).ruleDirection, 'loss');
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

test('Mens Big Bash uses Profit (higher In-play P/L) while WBBL keeps Loss and BBL toss rule is unchanged', () => {
  const { getMatchRuleDirection, getTossPlRuleDirection } = require('../utils/normalLeagueMatchPredictor.mjs');
  for (const competitionName of ['Twenty20 Big Bash', 'Twenty20 Big Bash League', 'Big Bash League', 'BBL']) {
    const preMatch = {
      competitionName,
      teamNames: ['Perth Scorchers', 'Sydney Sixers'],
      status: 'upcoming',
      inPlay: false,
      inPlayPnl: { team1: 1200, team2: -850 },
    };
    assert.equal(predictMatchWinner(preMatch), null, competitionName);
    assert.equal(getMatchRuleDirection(preMatch), 'profit', competitionName);
    assert.equal(getTossPlRuleDirection(preMatch), null, competitionName);

    const live = predictMatchWinner({
      ...preMatch,
      status: 'live',
      inPlay: true,
    });
    assert.equal(live.winner, 'Perth Scorchers', competitionName);
    assert.equal(live.ruleDirection, 'profit', competitionName);
    assert.equal(live.tier, 'IN_PLAY_HIGHER_PNL', competitionName);

    const ended = predictMatchWinner({
      ...preMatch,
      status: 'completed',
      inPlayPnl: { team1: -400, team2: 950 },
    });
    assert.equal(ended.winner, 'Sydney Sixers', competitionName);
    assert.equal(ended.ruleDirection, 'profit', competitionName);
  }

  for (const competitionName of ['WBBL', 'BBL']) {
    const wbblInput = {
      competitionName,
      teamNames: ['Perth Scorchers W', 'Sydney Sixers W'],
      inPlay: true,
      inPlayPnl: { team1: 1200, team2: -850 },
    };
    const pred = predictMatchWinner(wbblInput);
    assert.equal(pred.winner, 'Sydney Sixers W', competitionName);
    assert.equal(pred.ruleDirection, 'loss', competitionName);
    assert.equal(getMatchRuleDirection(wbblInput), 'loss', competitionName);
  }
});
