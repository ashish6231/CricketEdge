const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  ANALYZER_VERSION,
  analyzeTossMarket,
  extractTossMarketInputs,
  analyzeTossMarketSnapshot,
} = require('../utils/tossMarketAnalyzer.mjs');

test('analyzeTossMarket rejects non-TOSS_WINNER market types (hard rule)', () => {
  for (const marketType of ['MATCH_WINNER', 'SESSION', '', null, undefined]) {
    const res = analyzeTossMarket({
      marketType,
      timestamp: Date.now(),
      teamA: { name: 'Australia', lastTraded: 2.0 },
      teamB: { name: 'England', lastTraded: 1.99 },
    });
    assert.equal(res.status, 'INVALID_MARKET');
  }
});

test('analyzeTossMarket computes exact Section 5 last-traded probabilities (Australia 2.00 vs England 1.99)', () => {
  const now = 1_790_000_000_000;
  const res = analyzeTossMarket({
    marketType: 'TOSS_WINNER',
    timestamp: now - 10_000,
    now,
    teamA: { name: 'Australia', lastTraded: 2.0 },
    teamB: { name: 'England', lastTraded: 1.99 },
  });
  assert.equal(res.status, 'NO_BET');
  assert.equal(res.marketLean, 'NEUTRAL');
  assert.equal(res.marketFavourite, 'England');
  assert.equal(res.probabilities.Australia, 49.87);
  assert.equal(res.probabilities.England, 50.13);
  assert.equal(res.probabilityDifference, 0.25);
  assert.equal(res.dataQuality.teamASource, 'LAST_TRADED_PRICE');
  assert.equal(res.dataQuality.teamBSource, 'LAST_TRADED_PRICE');
  assert.equal(res.dataQuality.mixedMethod, false);
});

test('analyzeTossMarket prefers BACK_LAY_MIDPOINT when valid for both teams and emits MARKET_LEAN when diff >= 2pp', () => {
  const now = 1_790_000_000_000;
  const res = analyzeTossMarket({
    marketType: 'TOSS_WINNER',
    timestamp: now - 5_000,
    now,
    teamA: { name: 'India', bestBack: 1.85, bestLay: 1.87, lastTraded: 1.86 },
    teamB: { name: 'New Zealand', bestBack: 2.12, bestLay: 2.16, lastTraded: 2.14 },
  });
  assert.equal(res.status, 'MARKET_LEAN');
  assert.equal(res.marketLean, 'India');
  assert.equal(res.marketFavourite, 'India');
  assert.ok(res.probabilityDifference >= 2);
  assert.equal(res.dataQuality.teamASource, 'BACK_LAY_MIDPOINT');
  assert.equal(res.dataQuality.teamBSource, 'BACK_LAY_MIDPOINT');
  assert.equal(res.dataQuality.spreadAvailable, true);
  assert.equal(res.probabilities.India + res.probabilities['New Zealand'], 100);
});

test('analyzeTossMarket rejects missing, invalid, crossed order books, and flags STALE_DATA', () => {
  const now = 1_790_000_000_000;

  // Crossed order book (bestLay < bestBack)
  assert.equal(analyzeTossMarket({
    marketType: 'TOSS_WINNER',
    timestamp: now,
    now,
    teamA: { name: 'A', bestBack: 2.1, bestLay: 2.0, lastTraded: 2.05 },
    teamB: { name: 'B', bestBack: 1.98, bestLay: 2.0, lastTraded: 1.99 },
  }).status, 'INSUFFICIENT_DATA');

  // Invalid odds (<= 1 or missing)
  assert.equal(analyzeTossMarket({
    marketType: 'TOSS_WINNER',
    timestamp: now,
    now,
    teamA: { name: 'A', lastTraded: 1.0 },
    teamB: { name: 'B', lastTraded: 2.0 },
  }).status, 'INSUFFICIENT_DATA');

  // Stale timestamp (> 60s) still calculates probabilities
  const stale = analyzeTossMarket({
    marketType: 'TOSS_WINNER',
    timestamp: now - 120_000,
    now,
    teamA: { name: 'Australia', lastTraded: 2.0 },
    teamB: { name: 'England', lastTraded: 1.99 },
  });
  assert.equal(stale.status, 'STALE_DATA');
  assert.equal(stale.probabilities.Australia, 49.87);
  assert.equal(stale.probabilities.England, 50.13);

  // Future timestamp (< 0 age)
  assert.equal(analyzeTossMarket({
    marketType: 'TOSS_WINNER',
    timestamp: now + 5_000,
    now,
    teamA: { name: 'A', lastTraded: 2.0 },
    teamB: { name: 'B', lastTraded: 2.0 },
  }).status, 'STALE_DATA');
});

test('analyzeTossMarket filters out wide spread and high volatility as NO_BET', () => {
  const now = 1_790_000_000_000;
  const wideSpread = analyzeTossMarket({
    marketType: 'TOSS_WINNER',
    timestamp: now,
    now,
    teamA: { name: 'A', bestBack: 1.5, bestLay: 2.5 },
    teamB: { name: 'B', bestBack: 1.9, bestLay: 2.0 },
  });
  assert.equal(wideSpread.status, 'NO_BET');
  assert.equal(wideSpread.marketLean, 'NEUTRAL');
  assert.equal(wideSpread.dataQuality.wideSpread, true);

  const volatile = analyzeTossMarket({
    marketType: 'TOSS_WINNER',
    timestamp: now,
    now,
    teamA: { name: 'A', lastTraded: 1.8 },
    teamB: { name: 'B', lastTraded: 2.2 },
    volatilityA: 12.5,
    volatilityB: 12.5,
  });
  assert.equal(volatile.status, 'NO_BET');
  assert.equal(volatile.dataQuality.highVolatility, true);
});

test('analyzeTossMarketSnapshot computes all 6 parameters, keeps liquidity separate, and returns validated_prediction: null', () => {
  const now = 1_790_000_000_000;
  const snap = {
    teamNames: ['India', 'New Zealand'],
    serverTime: now - 10_000,
    advancedMetrics: {
      team1: { back: 2400, lay: 78.81 },
      team2: { back: 1280, lay: 407.55 },
    },
    runners: [
      { runnerName: 'India', back: 1.9, lay: 1.92, backSize: 500, laySize: 200 },
      { runnerName: 'New Zealand', back: 2.08, lay: 2.1, backSize: 300, laySize: 600 },
    ],
    teams: {
      India: {
        trades: [
          { type: 'back', price: 2.0, size: 1000, updatedAt: now - 20 * 60_000 },
          { type: 'back', price: 1.95, size: 800, updatedAt: now - 10 * 60_000 },
          { type: 'back', price: 1.91, size: 600, updatedAt: now - 60_000 },
          { type: 'lay', price: 1.92, size: 78.81, updatedAt: now - 30_000 },
        ],
      },
      'New Zealand': {
        trades: [
          { type: 'back', price: 2.0, size: 800, updatedAt: now - 20 * 60_000 },
          { type: 'back', price: 2.05, size: 480, updatedAt: now - 10 * 60_000 },
          { type: 'lay', price: 2.09, size: 407.55, updatedAt: now - 30_000 },
        ],
      },
    },
  };

  const report = analyzeTossMarketSnapshot(snap, { now });
  assert.equal(report.analyzerVersion, ANALYZER_VERSION);
  assert.equal(report.market_type, 'TOSS_WINNER');
  assert.equal(report.status, 'MARKET_LEAN');
  assert.equal(report.market_lean, 'India');
  assert.equal(report.validated_prediction, null);
  assert.equal(report.odds_movement, 'AVAILABLE');
  assert.ok(report.odds_movement_detail.India.since_opening > 0);
  assert.equal(report.matched_volume_analysis, 'AVAILABLE');
  assert.equal(report.matched_volume_detail.India.matched_total, 2478.81);
  assert.equal(report.volume_concentration, 'AVAILABLE');
  assert.equal(report.volume_concentration_detail.India.peak_price, 2);
  assert.equal(report.available_liquidity, 'AVAILABLE');
  assert.equal(report.available_liquidity_detail.India.back_available, 500);
  assert.equal(report.available_liquidity_detail.India.lay_available, 200);
  assert.equal(report.market_stability, 'AVAILABLE');
  assert.ok(report.market_stability_detail.India.volatility_pp > 0);

  // Without runners/available liquidity -> available_liquidity must be NOT_AVAILABLE (never substituted with matched volume)
  const noOrderBook = { ...snap, runners: undefined };
  const noLiqReport = analyzeTossMarketSnapshot(noOrderBook, { now });
  assert.equal(noLiqReport.available_liquidity, 'NOT_AVAILABLE');
  assert.equal(noLiqReport.matched_volume_analysis, 'AVAILABLE');

  // Hard rule: MATCH_WINNER market is rejected
  const matchSnap = { ...snap, marketName: 'Match Odds', marketType: 'MATCH_WINNER' };
  assert.equal(analyzeTossMarketSnapshot(matchSnap, { now }).status, 'INVALID_MARKET');
  assert.equal(extractTossMarketInputs(matchSnap).marketType, 'MATCH_WINNER');
});

test('analyzeTossMarketSnapshot handles real saved records in toss_dataset.json', () => {
  const td = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/toss_dataset.json'), 'utf8'));
  const sample = td.records[0].snapshot;
  const report = analyzeTossMarketSnapshot(sample);
  assert.equal(report.market_type, 'TOSS_WINNER');
  assert.equal(report.status, 'STALE_DATA');
  assert.ok(report.market_probabilities);
  const sum = Object.values(report.market_probabilities).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 100) <= 0.05);
  assert.equal(report.matched_volume_analysis, 'AVAILABLE');
  assert.equal(report.volume_concentration, 'AVAILABLE');
  assert.equal(report.available_liquidity, 'NOT_AVAILABLE');
  assert.equal(report.validated_prediction, null);
});
