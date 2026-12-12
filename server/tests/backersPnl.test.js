const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const { listMarketBook, setCredentials, transformMarketBook } = require('../services/betfairApi');
const { calculateBackersPnl } = require('../utils/backersPnl.mjs');

const runner = (selectionId, totalMatched, tradedVolume, extra = {}) => ({
  selectionId,
  totalMatched,
  ex: { tradedVolume },
  ...extra,
});

test('Betfair market books request traded ladders within the API request limit', async (t) => {
  setCredentials('mock-app-key', 'mock-token');
  const ids = Array.from({ length: 11 }, (_, index) => `1.${index + 1}`);
  const post = t.mock.method(axios, 'post', async (_url, { params }) => ({
    data: { result: params.marketIds.map(marketId => ({ marketId })) },
  }));

  assert.deepEqual((await listMarketBook(ids)).map(book => book.marketId), ids);
  assert.deepEqual(post.mock.calls.map(call => call.arguments[1].params.marketIds.length), [10, 1]);
  for (const call of post.mock.calls) {
    assert.deepEqual(call.arguments[1].params.priceProjection.priceData, ['EX_BEST_OFFERS', 'EX_TRADED']);
  }
});

test('unsigned exchange turnover cannot supply directional P/L', () => {
  const snapshot = transformMarketBook({
    marketId: '1.1',
    totalMatched: 400,
    runners: [
      runner(1, 300, [{ price: 1.5, size: 300 }]),
      runner(2, 100, [{ price: 3, size: 100 }]),
    ],
  });
  assert.equal(snapshot.backersPnl, null);
});

test('per-odds Back and Lay settle with opposite signs and full fractional stakes', () => {
  const teams = {
    A: { trades: [
      { side: 'B', price: '1.50', size: '300' },
      { type: 'lay', price: 4, size: 40.25 },
    ] },
    B: { trades: [{ type: 'back', price: 3, size: 100 }] },
  };
  const values = () => calculateBackersPnl({ teams }).map(row => row.pnl);
  // A wins: bookie -150 + 120.75 + 100 = +70.75. B wins: bookie -200 + 300 - 40.25 = +59.75.
  assert.deepEqual(values(), [70.75, 59.75]);
  teams.A.trades[1].type = 'back';
  assert.deepEqual(values(), [-170.75, 140.25]);
});

test('a matched Back and Lay at the same price offset for every outcome', () => {
  const teams = {
    A: { trades: [{ type: 'back', price: 12.5, size: 18 }, { type: 'lay', price: 12.5, size: 18 }] },
    B: { trades: [] },
  };
  assert.deepEqual(calculateBackersPnl({ teams }).map(row => row.pnl), [0, 0]);
});

test('all declared outcomes need a valid trade ledger, including a draw', () => {
  const teams = { A: { trades: [{ type: 'lay', price: 3, size: 50 }] }, B: { trades: [] } };
  assert.equal(calculateBackersPnl({ teams, teamNames: ['A', 'B', 'Draw'] }), null);
  assert.equal(calculateBackersPnl({ teams, numberOfRunners: 3 }), null);
  assert.equal(calculateBackersPnl({ teams, _seeded: true }), null);
  teams['The Draw'] = { trades: [] };
  assert.deepEqual(calculateBackersPnl({ teams, teamNames: ['A', 'B', 'Draw'] }).map(row => row.pnl), [100, -50, -50]);
  teams.A.trades.push({ price: 2, size: 3 });
  assert.equal(calculateBackersPnl({ teams }), null);
  teams.A.trades = [];
  assert.equal(calculateBackersPnl({ teams }), null);
  assert.deepEqual(calculateBackersPnl({ teams, tradesComplete: true }).map(row => row.pnl), [0, 0, 0]);
});

test('All leagues swap positive and negative signs on Backers P/L permanently', () => {
  const teams = {
    'India A': { trades: [{ type: 'back', price: 2, size: 100 }] },
    'England A': { trades: [{ type: 'back', price: 2, size: 40 }] },
  };
  for (const competitionName of [
    'One Day Internationals',
    'Unofficial International Matches',
    'Twenty20 Big Bash',
    'Caribbean Premier League',
  ]) {
    assert.deepEqual(
      calculateBackersPnl({ competitionName, teams }).map(r => r.pnl),
      [-60, 60],
      competitionName,
    );
  }
});
