const test = require('node:test');
const assert = require('node:assert/strict');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');
const { attachLeagueFormula } = require('../services/leagueRegistry');

const base = {
  teamNames: ['Brisbane Heat W', 'Perth Scorchers W'],
  competitionName: 'WBBL', status: 'live',
  preMatchPnl: { team1: 50000, team2: -90000 },
  inPlayPnl: { team1: 168000, team2: -373000 },
};

test('WBBL selects positive to negative across backend, frontend and generic Big Bash feeds', async () => {
  const { predictMatchStart } = await import('../../frontend/src/utils/matchStartPredictor.js');
  for (const competitionName of ['WBBL', "Women's Big Bash League", 'WBBL 2026', 'Big Bash League', 'Womens Twenty20 Big Bash']) {
    const s = {...base, competitionName};
    attachLeagueFormula(s);
    assert.equal(s.leagueFormula.key,'womensbigbashleague');
    assert.equal(s.leagueFormula.id,'pnl-positive-to-negative');
    for (const [team1,team2,i] of [[50000,-90000,0], [-25,10,1]]) {
      const snap = {...s, preMatchPnl:{team1,team2},inPlayPnl:{team1:-team1,team2:-team2}};
      const pred = predictMatchWinner(snap);
      assert.equal(pred.winner,base.teamNames[i]);
      assert.equal(pred.inputTiming,'in-play-pnl');
      assert.equal(pred.formulaId,'pnl-positive-to-negative');
      assert.equal(predictMatchStart(snap).winnerName,pred.winner);
      assert.equal(predictMatchStart(snap).condition,'P&L + → − (11/13 historical wins)');
      assert.equal(predictMatchWinner({...snap, inPlayPnl:null}),null);
    }
  }
});

test('WBBL abstains on missing or tied pre-match P/L even with a live signal', () => {
  for (const preMatchPnl of [null,{}, {team1:1}, {team1:0,team2:0}, {team1:-50,team2:-50}]) {
    assert.equal(predictMatchWinner({...base,preMatchPnl}),null);
  }
  assert.equal(predictMatchWinner(base),null);
  assert.equal(predictMatchWinner({...base,status:'abandoned'}),null);
});
