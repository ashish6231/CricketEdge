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

test('Backers P/L uses raw prices and fractional sizes before the Betfair transform', () => {
  const book = {
    marketId: '1.1',
    numberOfRunners: 4,
    totalMatched: 400.2,
    runners: [
      runner(11, 300.1, [{ price: '1.5', size: '300' }, { price: 500, size: 0.1 }]),
      runner(22, 100.1, [{ price: 3, size: 100 }, { price: 1, size: 0.1 }]),
      runner(22, 0, [], { handicap: 1 }),
      runner(33, 0, undefined, { status: 'REMOVED' }),
    ],
  };
  const snapshot = transformMarketBook(book);
  assert.deepEqual(snapshot.backersPnl.map(row => [row.selectionId, row.handicap, row.pnl.toFixed(2)]), [
    [11, 0, '99.80'], [22, 0, '-100.10'], [22, 1, '-400.20'],
  ]);
});

test('Backers P/L requires all ladders and distinguishes confirmed empty ladders', () => {
  const a = runner(1, 300, [{ price: 1.5, size: 300 }]);
  const b = runner(2, 100, [{ price: 3, size: 100 }]);
  assert.deepEqual(calculateBackersPnl({ totalMatched: 400, runners: [a, b] }).map(row => row.pnl), [50, -100]);
  assert.equal(calculateBackersPnl({ runners: [a, runner(2, 0)] }), null);
  assert.equal(calculateBackersPnl({ runners: [a, runner(2, 100, [])] }), null);
  assert.equal(calculateBackersPnl({ totalMatched: 500, runners: [a, b] }), null);
  assert.equal(calculateBackersPnl({ teamNames: ['A', 'B', 'Draw'], runners: [a, b] }), null);
  assert.deepEqual(calculateBackersPnl({ runners: [runner(1, 0, []), runner(2, 0, [])] }).map(row => row.pnl), [0, 0]);
});
