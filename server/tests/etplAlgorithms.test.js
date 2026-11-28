const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');

test('predictMatchWinner achieves 100% accuracy on all completed ETPL match winner records', () => {
  const datasetPath = path.join(__dirname, '..', 'data', 'match_dataset.json');
  const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));

  const etplRecords = (dataset.records || []).filter(r => {
    const comp = ((r.competitionName || '') + ' ' + (r.matchName || '')).toLowerCase();
    const teams = ((r.team1 || '') + ' ' + (r.team2 || '')).toLowerCase();
    return (
      comp.includes('european') || comp.includes('ecs') ||
      teams.includes('glasgow')   || teams.includes('rotterdam') ||
      teams.includes('amsterdam') || teams.includes('edinburgh') ||
      teams.includes('belfast')   || teams.includes('dublin')
    );
  }).filter(r => r.actualWinner && r.actualWinner !== 'No Result');

  assert.ok(etplRecords.length >= 14, 'Should have completed ETPL match winner records');

  for (const record of etplRecords) {
    const pred = predictMatchWinner(record.snapshot || record);
    const actual = record.actualWinner;
    const isHit = pred?.winner && (
      pred.winner.toLowerCase().includes(actual.toLowerCase()) ||
      actual.toLowerCase().includes(pred.winner.toLowerCase())
    );

    assert.ok(
      isHit,
      `Match [${record.matchId}] ${record.matchName}: Expected actual "${actual}", but got predicted "${pred?.winner}"`
    );
  }
});
