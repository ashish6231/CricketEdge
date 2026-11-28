const test = require('node:test');
const assert = require('node:assert/strict');
const {
  bookieExposure,
  checkSnapshot,
  formatPnL,
  evaluateBookieExposure,
} = require('../utils/bookieExposure');

const renegadesBrisbane = [
  {
    name: 'Melbourne Renegades W',
    levels: [
      { price: 1.95, traded: 184.72 },
      { price: 1.96, traded: 88.63 },
      { price: 1.98, traded: 249.73 },
      { price: 1.99, traded: 236.69 },
      { price: 2.0, traded: 203.87 },
      { price: 2.02, traded: 14.23 },
      { price: 2.04, traded: 6.32 },
    ],
  },
  {
    name: 'Brisbane Heat W',
    levels: [
      { price: 1.95, traded: 283.6 },
      { price: 1.96, traded: 6.57 },
      { price: 1.97, traded: 19.93 },
      { price: 1.98, traded: 14.46 },
      { price: 1.99, traded: 288.66 },
      { price: 2.0, traded: 76.58 },
      { price: 2.02, traded: 8.15 },
      { price: 2.04, traded: 3.02 },
    ],
  },
];

test('bookieExposure reproduces Melbourne Renegades W vs Brisbane Heat W exposure', () => {
  assert.deepEqual(checkSnapshot(renegadesBrisbane, 1685.17), []);
  const rows = bookieExposure(renegadesBrisbane);
  assert.deepEqual(rows, [
    { winner: 'Melbourne Renegades W', label: 'Melbourne Renegades W jeete', pnl: -263.61 },
    { winner: 'Brisbane Heat W', label: 'Brisbane Heat W jeete', pnl: 301.15 },
  ]);
  assert.equal(formatPnL(rows[0].pnl), '-£263.61');
  assert.equal(formatPnL(rows[1].pnl), '+£301.15');

  const commRows = bookieExposure(renegadesBrisbane, 0.02);
  assert.equal(commRows[0].pnl, -263.61);
  assert.equal(commRows[1].pnl, 295.13);
});

test('evaluateBookieExposure uses only Traded volume, excludes To Back/To Lay, checks snapshot total, and flags large markets', () => {
  const halfLoaded = evaluateBookieExposure({
    teamNames: ['Melbourne Renegades W', 'Brisbane Heat W'],
    totalMatched: 5000,
    runners: [
      {
        runnerName: 'Melbourne Renegades W',
        ex: {
          availableToBack: [{ price: 1.95, size: 99999 }],
          availableToLay: [{ price: 1.97, size: 99999 }],
          tradedVolume: [{ price: 1.95, size: 100 }],
        },
      },
      {
        runnerName: 'Brisbane Heat W',
        ex: {
          availableToBack: [{ price: 2.01, size: 88888 }],
          tradedVolume: [{ price: 2.0, size: 100 }],
        },
      },
    ],
  });
  assert.equal(halfLoaded.status, 'incomplete');
  assert.equal(halfLoaded.rows.length, 0);
  assert.match(halfLoaded.issues[0], /levels add to 200\.00 but market total is 5000/);

  const hugeMarket = evaluateBookieExposure({
    teamNames: ['MI Emirates', 'Gulf Giants'],
    totalMatched: 1900000,
    runners: [
      {
        runnerName: 'MI Emirates',
        ex: {
          availableToBack: [{ price: 1.80, size: 500000 }],
          tradedVolume: [{ price: 2.0, size: 1000000 }, { price: 1.90, size: 200000 }],
        },
      },
      {
        runnerName: 'Gulf Giants',
        ex: {
          tradedVolume: [{ price: 2.0, size: 700000 }],
        },
      },
    ],
  });
  assert.equal(hugeMarket.status, 'ok');
  assert.equal(hugeMarket.flags.highVolumeMarket, true);
  assert.equal(hugeMarket.flags.extremeMarket, true);
  assert.equal(hugeMarket.rows[0].pnl, 1000000 * (-1) + 200000 * (-0.9) + 700000);
});
