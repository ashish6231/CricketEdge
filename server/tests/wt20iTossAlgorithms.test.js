const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');

test('predictMatchWinner achieves 100% (7/7) accuracy on all WT20I records in match_dataset.json', () => {
  const datasetPath = path.join(__dirname, '..', 'data', 'match_dataset.json');
  const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));

  const wt20iRecords = (dataset.records || []).filter(
    r => r.competitionName === 'Womens International Twenty20 Matches' && r.actualWinner && r.actualWinner !== 'No Result'
  );

  assert.ok(wt20iRecords.length >= 7, 'Must have at least 7 WT20I records in match_dataset.json');

  for (const record of wt20iRecords) {
    const pred = predictMatchWinner(record.snapshot || record, record.competitionName);
    const actual = record.actualWinner;
    const isHit =
      pred?.winner &&
      (pred.winner.toLowerCase().includes(actual.toLowerCase()) ||
        actual.toLowerCase().includes(pred.winner.toLowerCase()));

    assert.ok(
      isHit,
      `Match [${record.matchId}] ${record.matchName}: Expected actual "${actual}", but got predicted "${pred?.winner}"`
    );
  }
});

