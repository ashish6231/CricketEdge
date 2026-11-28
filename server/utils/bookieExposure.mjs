/**
 * bookieExposure.mjs  -  no dependencies, works in the browser (React/Vite) and in Node.
 *
 * FORMULA
 * -------
 * Every matched £ is treated as a backer and a layer of equal size ("traded").
 * "Bookie" = the layers. For each possible winner W:
 *
 *   layersPnL(W) =  - SUM over W's price levels      of  traded * (odd - 1)   // layers pay W's backers
 *                   + SUM over every OTHER selection's levels of  traded      // layers keep the stake
 *
 * Table row "W jeete" shows layersPnL(W): negative = bookie loses, positive = bookie gains.
 * (An odd of exactly 2.00 cancels out: pay traded*1, keep traded*1.)
 *
 * INPUT  selections: [{ name, levels: [{ price: 1.95, traded: 184.72 }, ...] }, ...]
 *        `traded` = the "Traded" column of each price row (matched money only, NOT To Back / To Lay).
 * OUTPUT [{ winner, label, pnl }]  e.g. { winner: "Brisbane Heat W", label: "Brisbane Heat W jeete", pnl: 301.15 }
 *
 * This is an exposure number, not a prediction of the toss.
 */

export function bookieExposure(selections, commission) {
  var c = commission || 0; // e.g. 0.02; applied only to a positive bookie P&L (rough approximation)
  return selections.map(function (winner) {
    var pnl = 0;
    selections.forEach(function (sel) {
      sel.levels.forEach(function (l) {
        if (sel.name === winner.name) pnl -= l.traded * (l.price - 1);
        else pnl += l.traded;
      });
    });
    if (pnl > 0) pnl *= 1 - c;
    return { winner: winner.name, label: winner.name + ' jeete', pnl: Math.round(pnl * 100) / 100 };
  });
}

// Optional: catches half-loaded scrapes. Selection volumes must add up to the market total.
export function checkSnapshot(selections, marketTotal, tol) {
  var t = tol || 0.05;
  var issues = [];
  var sum = selections.reduce(function (a, s) {
    return a + s.levels.reduce(function (b, l) { return b + l.traded; }, 0);
  }, 0);
  if (Math.abs(sum - marketTotal) > t) {
    issues.push('levels add to ' + sum.toFixed(2) + ' but market total is ' + marketTotal);
  }
  return issues;
}

// "+£301.15" / "-£263.61"
export function formatPnL(n) {
  return (n < 0 ? '-' : '+') + '£' + Math.abs(n).toLocaleString('en-GB', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function num(v) {
  if (v == null || v === '' || (typeof v !== 'number' && typeof v !== 'string')) return null;
  var n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function normName(v) {
  return String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findRunner(runners, name, index) {
  if (!Array.isArray(runners)) return null;
  var target = normName(name);
  var byName = runners.find(function (r) {
    return normName(r && (r.runnerName || r.name || r.team)) === target;
  });
  if (byName) return byName;
  var atIdx = runners[index];
  return atIdx && !atIdx.runnerName && !atIdx.name ? atIdx : null;
}

function groupTradedByPrice(entries, getPrice, getSize) {
  var byPrice = new Map();
  for (var i = 0; i < entries.length; i++) {
    var price = num(getPrice(entries[i]));
    var traded = num(getSize(entries[i]));
    if (price == null || price <= 1 || traded == null || traded < 0) continue;
    byPrice.set(price, (byPrice.get(price) || 0) + traded);
  }
  return Array.from(byPrice.entries())
    .map(function (entry) { return { price: entry[0], traded: entry[1] }; })
    .filter(function (row) { return row.traded > 0; })
    .sort(function (a, b) { return a.price - b.price; });
}

/**
 * Extract per-odd "Traded" levels ONLY (never availableToBack / availableToLay).
 */
export function buildTradedSelections(snapshot, outcomes) {
  if (!snapshot || snapshot.error || snapshot._seeded) return [];
  var names = Array.isArray(outcomes) && outcomes.length
    ? outcomes.filter(Boolean)
    : (Array.isArray(snapshot.teamNames) ? snapshot.teamNames.filter(Boolean) : []);
  if (names.length < 2) return [];

  return names.map(function (name, index) {
    var teamData = snapshot.teams && snapshot.teams[name];
    var runner = findRunner(snapshot.runners, name, index);
    var explicitTraded =
      (runner && runner.ex && Array.isArray(runner.ex.tradedVolume) && runner.ex.tradedVolume.length ? runner.ex.tradedVolume : null)
      || (runner && Array.isArray(runner.tradedVolume) && runner.tradedVolume.length ? runner.tradedVolume : null)
      || (teamData && teamData.ex && Array.isArray(teamData.ex.tradedVolume) && teamData.ex.tradedVolume.length ? teamData.ex.tradedVolume : null)
      || (teamData && Array.isArray(teamData.tradedVolume) && teamData.tradedVolume.length ? teamData.tradedVolume : null);

    var levels = explicitTraded
      ? groupTradedByPrice(explicitTraded, function (l) { return l && l.price; }, function (l) { return l && l.size; })
      : (Array.isArray(teamData && teamData.trades)
        ? groupTradedByPrice(teamData.trades, function (t) { return t && t.price; }, function (t) { return t && t.size; })
        : []);

    var totalTraded = levels.reduce(function (sum, l) { return sum + l.traded; }, 0);
    return { name: name, levels: levels, totalTraded: totalTraded };
  });
}

function resolveMarketTotal(snapshot) {
  if (!snapshot) return null;
  var explicit = num(snapshot.totalMatched);
  if (explicit != null && explicit > 0) return explicit;
  if (Array.isArray(snapshot.runners) && snapshot.runners.length >= 2) {
    var runnerTotals = snapshot.runners.map(function (r) { return num(r && r.totalMatched); });
    if (runnerTotals.every(function (v) { return v != null && v > 0; })) {
      return runnerTotals.reduce(function (a, b) { return a + b; }, 0);
    }
  }
  return null;
}

/**
 * Evaluate snapshot with Traded-only levels, checkSnapshot verification,
 * and large/skewed trade flagging.
 */
export function evaluateBookieExposure(snapshot, outcomes, options) {
  var opts = options || {};
  var commission = num(opts.commission);
  var validComm = commission != null && commission > 0 && commission < 1 ? commission : 0;
  var selections = buildTradedSelections(snapshot, outcomes);
  var hasLevels = selections.length >= 2 && selections.some(function (s) { return s.levels.length > 0; });

  if (!hasLevels) {
    return {
      status: 'unavailable',
      selections: selections,
      marketTotal: null,
      totalTraded: 0,
      issues: [],
      rows: [],
      flags: { highVolumeMarket: false, extremeMarket: false, largeSkewTrade: false, maxLevel: null, at200Share: 0 },
    };
  }

  var totalTraded = selections.reduce(function (sum, s) { return sum + s.totalTraded; }, 0);
  var at200Traded = 0;
  var maxLevel = null;
  selections.forEach(function (sel) {
    sel.levels.forEach(function (l) {
      if (Math.abs(l.price - 2) < 1e-6) at200Traded += l.traded;
      if (!maxLevel || l.traded > maxLevel.traded) {
        maxLevel = { selection: sel.name, price: l.price, traded: l.traded };
      }
    });
  });

  var at200Share = totalTraded > 0 ? at200Traded / totalTraded : 0;
  var extremeMarket = totalTraded >= 500000;
  var largeSkewTrade = Boolean(
    maxLevel
    && totalTraded >= 50000
    && maxLevel.traded >= 50000
    && (maxLevel.traded / totalTraded) >= 0.45
  );
  var highVolumeMarket = totalTraded >= 100000 || extremeMarket || largeSkewTrade;

  var marketTotal = resolveMarketTotal(snapshot);
  var issues = marketTotal != null ? checkSnapshot(selections, marketTotal, opts.tol) : [];
  if (issues.length > 0) {
    return {
      status: 'incomplete',
      selections: selections,
      marketTotal: marketTotal,
      totalTraded: Math.round(totalTraded * 100) / 100,
      issues: issues,
      rows: [],
      flags: {
        highVolumeMarket: highVolumeMarket,
        extremeMarket: extremeMarket,
        largeSkewTrade: largeSkewTrade,
        maxLevel: maxLevel,
        at200Share: at200Share,
      },
    };
  }

  return {
    status: marketTotal != null ? 'ok' : 'unchecked',
    selections: selections,
    marketTotal: marketTotal,
    totalTraded: Math.round(totalTraded * 100) / 100,
    issues: [],
    rows: bookieExposure(selections, validComm),
    flags: {
      highVolumeMarket: highVolumeMarket,
      extremeMarket: extremeMarket,
      largeSkewTrade: largeSkewTrade,
      maxLevel: maxLevel,
      at200Share: at200Share,
    },
  };
}
