/**
 * bookieExposure.js  -  no dependencies, works in the browser (React/Vite) and in Node.
 *
 * FORMULA
 * -------
 * Every matched £ is treated as a backer and a layer of equal size ("traded").
 * "Bookie" = the layers. For each possible winner W:
 *
 *   layersPnL(W) =  - SUM over W's price levels      of  traded * (odd - 1)   // layers pay W's backers
 *                   + SUM over every OTHER selection's levels of  traded      // layers keep the stake
 *
 * Table row "W jeete" shows layersPnL(W):  negative = bookie loses, positive = bookie gains.
 * (An odd of exactly 2.00 cancels out: pay traded*1, keep traded*1.)
 *
 * INPUT  selections: [{ name, levels: [{ price: 1.95, traded: 184.72 }, ...] }, ...]
 *        `traded` = the "Traded" column of each price row (matched money only, NOT To Back / To Lay).
 * OUTPUT [{ winner, label, pnl }]  e.g. { winner: "Brisbane Heat W", label: "Brisbane Heat W jeete", pnl: 301.15 }
 *
 * This is an exposure number, not a prediction of the toss.
 */
const {
  bookieExposure,
  checkSnapshot,
  formatPnL,
  buildTradedSelections,
  evaluateBookieExposure,
} = require('./bookieExposure.mjs');

if (typeof module !== 'undefined') {
  module.exports = {
    bookieExposure: bookieExposure,
    checkSnapshot: checkSnapshot,
    formatPnL: formatPnL,
    buildTradedSelections: buildTradedSelections,
    evaluateBookieExposure: evaluateBookieExposure,
  };
}

// ---- Example: Melbourne Renegades W v Brisbane Heat W (reproduces -263.61 / +301.15) ----
if (typeof require !== 'undefined' && require.main === module) {
  var data = [
    { name: 'Melbourne Renegades W', levels: [
      { price: 1.95, traded: 184.72 }, { price: 1.96, traded: 88.63 }, { price: 1.98, traded: 249.73 },
      { price: 1.99, traded: 236.69 }, { price: 2.0, traded: 203.87 }, { price: 2.02, traded: 14.23 }, { price: 2.04, traded: 6.32 }] },
    { name: 'Brisbane Heat W', levels: [
      { price: 1.95, traded: 283.6 }, { price: 1.96, traded: 6.57 }, { price: 1.97, traded: 19.93 }, { price: 1.98, traded: 14.46 },
      { price: 1.99, traded: 288.66 }, { price: 2.0, traded: 76.58 }, { price: 2.02, traded: 8.15 }, { price: 2.04, traded: 3.02 }] },
  ];
  console.log(checkSnapshot(data, 1685.17));
  bookieExposure(data).forEach(function (r) { console.log(r.label, formatPnL(r.pnl)); });
}
