const test = require('node:test');
const assert = require('node:assert/strict');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');
const {
  getLeagueMatchAlgorithm,
  isSyedMushtaqAliTrophy,
  predictNormalLeagueMatch,
  PREDICTOR_VERSION,
} = require('../utils/normalLeagueMatchPredictor.mjs');

const smatUttarakhandMumbai = {
  competitionName: 'Syed Mushtaq Ali Trophy',
  teamNames: ['Uttarakhand', 'Mumbai'],
  status: 'live',
  inPlay: false,
  preMatchVolume: {
    team1: { back: 31.71, lay: 27.17, total: 449.25 },
    team2: { back: 1336.63, lay: 417.54, total: 1363.80 },
  },
  preMatchTotalBets: { team1: 568.121, team2: 166.335 },
  preMatchPnl: { team1: -1071.799, team2: 78.7398 },
  inPlayPnl: { team1: 614.673, team2: -19.4886 },
  deepMetrics: { totals: { totalBetTeam1: 24013.201, totalBetTeam2: 3224.9261 } },
};

const smatBengalRajasthan = {
  competitionName: 'Syed Mushtaq Ali Trophy',
  teamNames: ['Bengal', 'Rajasthan'],
  status: 'live',
  inPlay: true,
  useInPlayPnl: true,
  preMatchPnl: {team1:-1,team2:2},
  preMatchVolume: {
    team1: { back: 273217.66, lay: 7071.45, total: 275525.89 },
    team2: { back: 277123.82, lay: 2308.23, total: 284195.27 },
  },
  preMatchTotalBets: { team1: 275503.1168, team2: 284192.0606 },
  inPlayPnl: { team1: 8634.0109, team2: -8603.1355 },
};

test('Syed Mushtaq Ali Trophy abstains pre-match until In-play P/L values are available', () => {
  for (const name of ['Syed Mushtaq Ali Trophy', 'Syed Mustaq Ali Trophy', 'Syed Mushtaq Ali Trophy 2026', 'SMAT']) {
    assert.equal(isSyedMushtaqAliTrophy(name), true, name);
    assert.equal(predictMatchWinner({ ...smatUttarakhandMumbai, competitionName: name, inPlayPnl: {}, status: 'upcoming' }), null);
  }
});

test('SMAT picks the negative-to-positive team across all entry points and abstains without In-play P/L', () => {
  for (const predict of [predictMatchWinner, predictNormalLeagueMatch]) {
    const uttarakhandPick = predict(smatUttarakhandMumbai);
    assert.equal(uttarakhandPick.winner, 'Uttarakhand');
    assert.equal(uttarakhandPick.winnerIdx, 0);
    assert.equal(uttarakhandPick.ruleDirection, 'profit');
    assert.equal(uttarakhandPick.algorithmStrategy, 'pnl-negative-to-positive');
    assert.deepEqual(uttarakhandPick.pnlReversalEvidence.readings.map(r=>r.live), [614.673,-19.4886]);

    const liveProfitPick = predict({
      preMatchPnl: {team1:-100,team2:50},
      competitionName: 'Syed Mushtaq Ali Trophy',
      teamNames: ['Team A', 'Team B'],
      inPlay: true,
      useInPlayPnl: true,
      preMatchVolume: {
        team1: { back: 100, lay: 50, total: 900 },
        team2: { back: 10, lay: 5, total: 100 },
      },
      inPlayPnl: { team1: 500, team2: -250 },
    });
    assert.equal(liveProfitPick.winner, 'Team A');
    assert.equal(liveProfitPick.ruleDirection, 'profit');

    const bothNegativePick = predict({
      preMatchPnl: {team1:-100,team2:50},
      competitionName: 'Syed Mushtaq Ali Trophy',
      teamNames: ['Team A', 'Team B'],
      inPlay: true,
      inPlayPnl: { team1: -1200, team2: -300 },
    });
    assert.equal(bothNegativePick.winner, 'Team B');
    assert.equal(bothNegativePick.pnlSameSignEvidence.comparison, 'higher');

    const bengalPick = predict(smatBengalRajasthan);
    assert.equal(bengalPick.winner, 'Bengal');
    assert.equal(bengalPick.ruleDirection, 'profit');

    // Without live In-play P/L (pre-match), abstains until match starts
    const preMatchPending = predict({
      ...smatUttarakhandMumbai,
      status: 'upcoming',
      inPlay: false,
      useInPlayPnl: false,
      inPlayPnl: { team1: 0, team2: 0 },
    });
    assert.equal(preMatchPending, null);
  }
});

test('swapping team positions preserves SMAT predicted winner and abstains on missing/equal/invalid Total Vol without In-play P/L', () => {
  const swapped = {
    ...smatUttarakhandMumbai,
    teamNames: ['Mumbai', 'Uttarakhand'],
    preMatchPnl: { team1: 78.7398, team2: -1071.799 },
    preMatchVolume: {
      team1: smatUttarakhandMumbai.preMatchVolume.team2,
      team2: smatUttarakhandMumbai.preMatchVolume.team1,
    },
    preMatchTotalBets: {
      team1: smatUttarakhandMumbai.preMatchTotalBets.team2,
      team2: smatUttarakhandMumbai.preMatchTotalBets.team1,
    },
    inPlayPnl: {
      team1: smatUttarakhandMumbai.inPlayPnl.team2,
      team2: smatUttarakhandMumbai.inPlayPnl.team1,
    },
  };
  assert.equal(predictMatchWinner(swapped).winner, 'Uttarakhand');
  assert.equal(predictMatchWinner(swapped).winnerIdx, 1);
  assert.equal(predictMatchWinner(swapped).ruleDirection, 'profit');

  for (const vol of [
    undefined,
    { team1: { total: 100 }, team2: { total: 100 } },
    { team1: { total: 0 }, team2: { total: 0 } },
    { team1: { total: 100 }, team2: {} },
    { team1: { back: 500, lay: 100 }, team2: { back: 10, lay: 0 } },
    { team1: { total: -10 }, team2: { total: 50 } },
    { team1: { total: Number.NaN }, team2: { total: 50 } },
    { team1: { total: '' }, team2: { total: 50 } },
  ]) {
    assert.equal(predictMatchWinner({
      competitionName: 'Syed Mushtaq Ali Trophy',
      teamNames: ['Uttarakhand', 'Mumbai'],
      inPlay: false,
      useInPlayPnl: false,
      inPlayPnl: { team1: 0, team2: 0 },
      preMatchTotalBets: { team1: 500, team2: 10 },
      preMatchVolume: vol,
    }), null);
  }
});

test('frontend predictMatchStart agrees with backend for SMAT and invalidates older v14 locks', async () => {
  const { predictMatchStart, lockMatchStartPrediction } = await import('../../frontend/src/utils/matchStartPredictor.js');
  const frontend = predictMatchStart(smatBengalRajasthan);
  const backend = predictMatchWinner(smatBengalRajasthan);
  assert.equal(frontend.winnerName, backend.winner);
  assert.equal(frontend.ruleDirection, 'profit');
  assert.equal(frontend.algorithmId, backend.algorithmId);
  assert.equal(frontend.predictorVersion, PREDICTOR_VERSION);
  assert.equal(frontend.signals.length, 2);
  assert.equal(frontend.signals[1].label, 'In-play P&L');
  assert.match(frontend.signals[0].sublabel, /4\/5 historical wins/);

  const staleV14Lock = {
    winnerName: 'Rajasthan',
    algorithmId: 'match-inplay-higher-pnl-v1',
    predictorVersion: 'match-v14-inplay-pnl-priority',
  };
  assert.equal(lockMatchStartPrediction(frontend, staleV14Lock, { inPlay: true }).winnerName, 'Bengal');
});

test('Syed Mushtaq Ali league labels require a live double reversal for mixed signs', () => {
  const { getMatchRuleDirection, getTossPlRuleDirection } = require('../utils/normalLeagueMatchPredictor.mjs');
  for (const competitionName of [
    'Syed Mushtaq Ali Trophy',
    'Syed Mushtaq Ali Trophy Elite 2026',
    'Syed Mustak Ali League',
    'SMAT Elite',
  ]) {
    for (const predict of [predictMatchWinner, predictNormalLeagueMatch]) {
      const input = { ...smatUttarakhandMumbai, competitionName };
      assert.equal(predict(input).winner, 'Uttarakhand');
      assert.equal(predict({...input,status:'completed'}),null);
      assert.equal(predict(input).ruleDirection, 'profit');
      assert.equal(getMatchRuleDirection(input), 'profit');
      assert.equal(getTossPlRuleDirection(input), 'profit');
      assert.equal(predict({
        ...input, status: 'live', inPlay: true, preMatchPnl:{team1:50,team2:-20}, inPlayPnl: { team1: -40, team2: 80 },
      }).winner, 'Mumbai');
      assert.equal(predict({ ...input, inPlayPnl: { team1: 0, team2: 0 } }), null);
    }
  }
});
