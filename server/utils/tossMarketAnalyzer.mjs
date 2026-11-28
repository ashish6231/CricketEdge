import { finiteNumber, getSelectionStakes, timestamp as parseTimestamp, tradeSide, tradeTimestamp } from './bookiePl.mjs';

export const ANALYZER_VERSION = 'toss-market-analyzer-v3.0';
export const DEFAULT_MAX_AGE_SECONDS = 60;
export const DEFAULT_MIN_DIFF_PP = 2;
export const DEFAULT_MAX_SPREAD_PROB = 0.05;
export const DEFAULT_MAX_VOLATILITY_PP = 10;

const round2 = value => Math.round((value + Number.EPSILON) * 100) / 100;
const round4 = value => Math.round((value + Number.EPSILON) * 10000) / 10000;
const round6 = value => Math.round((value + Number.EPSILON) * 1000000) / 1000000;

function validOdds(value) {
  const num = finiteNumber(value);
  return num != null && num > 1 ? num : null;
}

function validNonNegative(value) {
  const num = finiteNumber(value);
  return num != null && num >= 0 ? num : null;
}

function isCrossedBook(bestBack, bestLay) {
  const back = validOdds(bestBack);
  const lay = validOdds(bestLay);
  return back != null && lay != null && lay < back;
}

function evaluateTeamQuote(team = {}) {
  const back = validOdds(team.bestBack ?? team.best_back_odds);
  const lay = validOdds(team.bestLay ?? team.best_lay_odds);
  const lastTraded = validOdds(team.lastTraded ?? team.last_traded_price);
  const crossed = isCrossedBook(back, lay);

  const midpoint = !crossed && back != null && lay != null
    ? {
      q: (1 / back + 1 / lay) / 2,
      source: 'BACK_LAY_MIDPOINT',
      spreadOdds: round4(lay - back),
      spreadProbability: round6(Math.abs(1 / back - 1 / lay)),
      bestBack: back,
      bestLay: lay,
    }
    : null;

  const ltp = lastTraded != null
    ? {
      q: 1 / lastTraded,
      source: 'LAST_TRADED_PRICE',
      spreadOdds: null,
      spreadProbability: null,
      lastTraded,
    }
    : null;

  return { crossed, midpoint, ltp };
}

function stdDev(values) {
  if (!Array.isArray(values) || values.length < 2) return null;
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return round4(Math.sqrt(variance));
}

function findRunner(runners, name, index) {
  if (!Array.isArray(runners)) return null;
  const norm = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return runners.find(r => norm(r?.runnerName || r?.name || r?.team) === norm(name))
    || (!runners[index]?.runnerName && !runners[index]?.name ? runners[index] : null);
}

function sumAvailableLevels(levels, fallbackTopSize) {
  if (Array.isArray(levels) && levels.length > 0) {
    let total = 0;
    let found = false;
    for (const level of levels) {
      const size = validNonNegative(level?.size);
      if (size != null) {
        total += size;
        found = true;
      }
    }
    return found ? round2(total) : null;
  }
  return validNonNegative(fallbackTopSize);
}

function normalizeTeamTrades(trades) {
  if (!Array.isArray(trades)) return [];
  const valid = [];
  for (const trade of trades) {
    const price = validOdds(trade?.price);
    const size = validNonNegative(trade?.size);
    const side = tradeSide(trade);
    const ts = tradeTimestamp(trade);
    if (price == null || size == null || !side) continue;
    valid.push({ price, size, side, ts });
  }
  return valid;
}

function computeVolumeConcentration(trades) {
  if (!trades.length) return null;
  const byPrice = new Map();
  let totalVolume = 0;
  for (const t of trades) {
    if (!(t.size > 0)) continue;
    totalVolume += t.size;
    byPrice.set(t.price, (byPrice.get(t.price) || 0) + t.size);
  }
  if (!(totalVolume > 0) || !byPrice.size) return null;
  let peakPrice = null;
  let largestVolume = 0;
  const distribution = [...byPrice.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([price, volume]) => ({
      price,
      volume: round2(volume),
      sharePct: round2((volume / totalVolume) * 100),
    }));
  peakPrice = distribution[0].price;
  largestVolume = distribution[0].volume;
  const ratio = largestVolume / totalVolume;
  return {
    total_volume: round2(totalVolume),
    largest_price_volume: round2(largestVolume),
    volume_concentration: round4(ratio),
    concentration_pct: round2(ratio * 100),
    peak_price: peakPrice,
    price_levels_count: distribution.length,
    top_levels: distribution.slice(0, 5),
  };
}

/** Build chronological normalized market-implied probability series from both teams' timed trades. */
function buildImpliedSeries(tradesA, tradesB) {
  const timedA = tradesA.filter(t => t.ts != null).sort((a, b) => a.ts - b.ts);
  const timedB = tradesB.filter(t => t.ts != null).sort((a, b) => a.ts - b.ts);
  if (!timedA.length || !timedB.length) return [];

  const events = [
    ...timedA.map(t => ({ ts: t.ts, side: 'A', price: t.price })),
    ...timedB.map(t => ({ ts: t.ts, side: 'B', price: t.price })),
  ].sort((a, b) => a.ts - b.ts);

  let priceA = null;
  let priceB = null;
  const series = [];
  for (const ev of events) {
    if (ev.side === 'A') priceA = ev.price;
    else priceB = ev.price;
    if (priceA == null || priceB == null) continue;
    const qA = 1 / priceA;
    const qB = 1 / priceB;
    const total = qA + qB;
    const probA = (qA / total) * 100;
    const probB = (qB / total) * 100;
    const prev = series[series.length - 1];
    if (prev && prev.ts === ev.ts) {
      prev.probA = round2(probA);
      prev.probB = round2(probB);
      prev.priceA = priceA;
      prev.priceB = priceB;
    } else {
      series.push({
        ts: ev.ts,
        probA: round2(probA),
        probB: round2(probB),
        priceA,
        priceB,
      });
    }
  }
  return series;
}

function computeOddsMovement(series, teamAName, teamBName) {
  if (!Array.isArray(series) || series.length < 2) {
    return { status: 'NOT_AVAILABLE', points: null, [teamAName]: null, [teamBName]: null };
  }
  const latest = series[series.length - 1];
  const opening = series[0];
  const pickAtOffset = minutes => {
    const cutoff = latest.ts - minutes * 60 * 1000;
    let found = null;
    for (const point of series) {
      if (point.ts <= cutoff) found = point;
      else break;
    }
    return found;
  };
  const m15 = pickAtOffset(15);
  const m10 = pickAtOffset(10);
  const m5 = pickAtOffset(5);
  const baseline = m5 || m10 || m15 || opening;
  const diffFrom = (point, key) => point ? round2(latest[key] - point[key]) : null;

  return {
    status: 'AVAILABLE',
    sample_count: series.length,
    points: {
      opening: { ts: opening.ts, [teamAName]: opening.probA, [teamBName]: opening.probB },
      m15: m15 ? { ts: m15.ts, [teamAName]: m15.probA, [teamBName]: m15.probB } : null,
      m10: m10 ? { ts: m10.ts, [teamAName]: m10.probA, [teamBName]: m10.probB } : null,
      m5: m5 ? { ts: m5.ts, [teamAName]: m5.probA, [teamBName]: m5.probB } : null,
      current: { ts: latest.ts, [teamAName]: latest.probA, [teamBName]: latest.probB },
    },
    [teamAName]: {
      movement: diffFrom(baseline, 'probA'),
      since_opening: diffFrom(opening, 'probA'),
      since_15m: diffFrom(m15, 'probA'),
      since_10m: diffFrom(m10, 'probA'),
      since_5m: diffFrom(m5, 'probA'),
    },
    [teamBName]: {
      movement: diffFrom(baseline, 'probB'),
      since_opening: diffFrom(opening, 'probB'),
      since_15m: diffFrom(m15, 'probB'),
      since_10m: diffFrom(m10, 'probB'),
      since_5m: diffFrom(m5, 'probB'),
    },
  };
}

/**
 * Formula V3.0 Section 12 core function.
 * Calculates market-implied probabilities and market lean for TOSS_WINNER only.
 */
export function analyzeTossMarket({
  teamA,
  teamB,
  marketType,
  timestamp,
  now = Date.now(),
  maxAgeSeconds = DEFAULT_MAX_AGE_SECONDS,
  minProbabilityDiff = DEFAULT_MIN_DIFF_PP,
  maxSpreadProbability = DEFAULT_MAX_SPREAD_PROB,
  volatilityA = null,
  volatilityB = null,
  maxVolatilityPp = DEFAULT_MAX_VOLATILITY_PP,
} = {}) {
  if (marketType !== 'TOSS_WINNER') {
    return {
      status: 'INVALID_MARKET',
      market_type: marketType ?? null,
      message: 'Only Toss Winner market is allowed.',
    };
  }

  const nameA = String(teamA?.name || '').trim();
  const nameB = String(teamB?.name || '').trim();
  if (!nameA || !nameB || nameA.toLowerCase() === nameB.toLowerCase()) {
    return {
      status: 'INSUFFICIENT_DATA',
      market_type: 'TOSS_WINNER',
      decision_reason: 'Both distinct team selections are required.',
    };
  }

  const evalA = evaluateTeamQuote(teamA);
  const evalB = evaluateTeamQuote(teamB);

  if (evalA.crossed || evalB.crossed) {
    return {
      status: 'INSUFFICIENT_DATA',
      market_type: 'TOSS_WINNER',
      decision_reason: 'Crossed order book rejected (bestLay < bestBack).',
    };
  }

  // Policy: prefer Back/Lay midpoint for both teams; otherwise normalized last-traded price for both.
  let chosenA = null;
  let chosenB = null;
  let mixedMethod = false;
  if (evalA.midpoint && evalB.midpoint) {
    chosenA = evalA.midpoint;
    chosenB = evalB.midpoint;
  } else if (evalA.ltp && evalB.ltp) {
    chosenA = evalA.ltp;
    chosenB = evalB.ltp;
  } else if ((evalA.midpoint || evalA.ltp) && (evalB.midpoint || evalB.ltp)) {
    chosenA = evalA.midpoint || evalA.ltp;
    chosenB = evalB.midpoint || evalB.ltp;
    mixedMethod = chosenA.source !== chosenB.source;
  }

  if (!chosenA || !chosenB) {
    return {
      status: 'INSUFFICIENT_DATA',
      market_type: 'TOSS_WINNER',
      decision_reason: 'Required valid odds (> 1) are missing for one or both teams.',
    };
  }

  const total = chosenA.q + chosenB.q;
  const probabilityA = (chosenA.q / total) * 100;
  const probabilityB = (chosenB.q / total) * 100;
  const difference = Math.abs(probabilityA - probabilityB);
  const roundedA = round2(probabilityA);
  const roundedB = round2(probabilityB);
  const roundedDiff = round2(difference);
  const marketFavourite = roundedA === roundedB ? null : (probabilityA > probabilityB ? nameA : nameB);

  const tsMs = parseTimestamp(timestamp);
  const ageSeconds = tsMs == null ? Infinity : (now - tsMs) / 1000;

  const spreadA = chosenA.spreadProbability;
  const spreadB = chosenB.spreadProbability;
  const wideSpread = (spreadA != null && spreadA > maxSpreadProbability)
    || (spreadB != null && spreadB > maxSpreadProbability);
  const highVolatility = (volatilityA != null && volatilityA > maxVolatilityPp)
    || (volatilityB != null && volatilityB > maxVolatilityPp);

  const dataQuality = {
    teamASource: chosenA.source,
    teamBSource: chosenB.source,
    mixedMethod,
    ageSeconds: Number.isFinite(ageSeconds) ? round2(ageSeconds) : null,
    spreadAvailable: spreadA !== null && spreadB !== null,
    wideSpread,
    highVolatility,
  };

  if (!Number.isFinite(ageSeconds) || ageSeconds < 0 || ageSeconds > maxAgeSeconds) {
    return {
      status: 'STALE_DATA',
      market_type: 'TOSS_WINNER',
      marketLean: difference < minProbabilityDiff ? 'NEUTRAL' : (probabilityA > probabilityB ? nameA : nameB),
      marketFavourite,
      probabilities: {
        [nameA]: roundedA,
        [nameB]: roundedB,
      },
      probabilityDifference: roundedDiff,
      dataQuality,
      decision_reason: tsMs == null
        ? 'Snapshot timestamp missing or invalid.'
        : `Snapshot age (${Math.round(ageSeconds)}s) exceeds ${maxAgeSeconds}s freshness limit.`,
      warning: 'Market-implied probability is not a proven toss-winning probability.',
    };
  }

  if (wideSpread || highVolatility) {
    return {
      status: 'NO_BET',
      market_type: 'TOSS_WINNER',
      marketLean: 'NEUTRAL',
      marketFavourite,
      probabilities: {
        [nameA]: roundedA,
        [nameB]: roundedB,
      },
      probabilityDifference: roundedDiff,
      dataQuality,
      decision_reason: wideSpread
        ? 'Low reliability: Back/Lay probability spread exceeds threshold.'
        : 'Low reliability: implied probability volatility exceeds threshold.',
      warning: 'Market-implied probability is not a proven toss-winning probability.',
    };
  }

  const isNeutral = difference < minProbabilityDiff;
  const marketLean = isNeutral ? 'NEUTRAL' : (probabilityA > probabilityB ? nameA : nameB);

  return {
    status: isNeutral ? 'NO_BET' : 'MARKET_LEAN',
    market_type: 'TOSS_WINNER',
    marketLean,
    marketFavourite,
    probabilities: {
      [nameA]: roundedA,
      [nameB]: roundedB,
    },
    probabilityDifference: roundedDiff,
    dataQuality,
    decision_reason: isNeutral
      ? `Probability difference (${roundedDiff.toFixed(2)} pp) below configured ${minProbabilityDiff} pp threshold.`
      : `${marketLean} holds a ${roundedDiff.toFixed(2)} pp market-implied lean (${chosenA.source}).`,
    warning: 'Market-implied probability is not a proven toss-winning probability.',
  };
}

/**
 * Extract structured V3.0 inputs from a CricEdge Toss snapshot + optional live quotes.
 */
export function extractTossMarketInputs(snapshot, { liveOdds = null, marketType = null } = {}) {
  const rawType = String(marketType || snapshot?.marketType || snapshot?.marketName || 'TOSS_WINNER').trim();
  const isMatchWinner = /match[_\s-]*odds|match[_\s-]*winner/i.test(rawType);
  const resolvedMarketType = isMatchWinner
    ? 'MATCH_WINNER'
    : (/toss/i.test(rawType) ? 'TOSS_WINNER' : rawType);

  const names = Array.isArray(snapshot?.teamNames) ? snapshot.teamNames.filter(Boolean) : [];
  if (names.length !== 2) {
    return { marketType: resolvedMarketType, teamA: null, teamB: null, timestamp: null, extra: null };
  }

  const [nameA, nameB] = names;
  const teams = [nameA, nameB].map((name, idx) => {
    const teamData = snapshot?.teams?.[name] || {};
    const trades = normalizeTeamTrades(teamData.trades);
    const runner = findRunner(snapshot?.runners, name, idx);
    const liveQuote = liveOdds?.odds?.[name] || null;

    const bestBack = validOdds(
      liveQuote?.back ?? runner?.back ?? runner?.backPrice ?? runner?.ex?.availableToBack?.[0]?.price ?? runner?.price,
    );
    const bestLay = validOdds(
      liveQuote?.lay ?? runner?.lay ?? runner?.layPrice ?? runner?.ex?.availableToLay?.[0]?.price,
    );

    const timed = trades.filter(t => t.ts != null).sort((a, b) => a.ts - b.ts);
    const lastTimed = timed[timed.length - 1] || null;
    const lastTraded = validOdds(lastTimed?.price ?? trades[trades.length - 1]?.price ?? runner?.lastPriceTraded);
    const openingOdds = validOdds(timed[0]?.price ?? trades[0]?.price);

    const stakes = getSelectionStakes(snapshot, name);
    const backMatched = validNonNegative(stakes.back);
    const layMatched = validNonNegative(stakes.lay);
    const totalMatched = backMatched != null && layMatched != null ? round2(backMatched + layMatched) : null;

    const backAvailable = sumAvailableLevels(
      runner?.ex?.availableToBack ?? runner?.availableToBack ?? teamData?.ex?.availableToBack,
      runner?.backSize,
    );
    const layAvailable = sumAvailableLevels(
      runner?.ex?.availableToLay ?? runner?.availableToLay ?? teamData?.ex?.availableToLay,
      runner?.laySize,
    );

    return {
      name,
      bestBack,
      bestLay,
      lastTraded,
      openingOdds,
      backMatched,
      layMatched,
      totalMatched,
      backAvailable,
      layAvailable,
      trades,
    };
  });

  const latestTradeTs = [...teams[0].trades, ...teams[1].trades]
    .reduce((max, t) => (t.ts != null && t.ts > max ? t.ts : max), 0) || null;
  const snapshotTs = parseTimestamp(snapshot?.serverTime ?? snapshot?.updatedAt) ?? latestTradeTs;

  return {
    marketType: resolvedMarketType,
    timestamp: snapshotTs,
    teamA: teams[0],
    teamB: teams[1],
  };
}

/**
 * Full Formula V3.0 analysis pipeline for CricEdge Toss snapshots.
 * Combines all 6 parameters (implied probability, odds movement, matched volume,
 * volume concentration, available liquidity, stability/spread) with strict
 * separation between market lean and historically validated predictions.
 */
export function analyzeTossMarketSnapshot(snapshot, {
  now = Date.now(),
  maxAgeSeconds = DEFAULT_MAX_AGE_SECONDS,
  minProbabilityDiff = DEFAULT_MIN_DIFF_PP,
  maxSpreadProbability = DEFAULT_MAX_SPREAD_PROB,
  maxVolatilityPp = DEFAULT_MAX_VOLATILITY_PP,
  liveOdds = null,
  marketType = null,
} = {}) {
  const extracted = extractTossMarketInputs(snapshot, { liveOdds, marketType });

  if (extracted.marketType !== 'TOSS_WINNER') {
    return {
      analyzerVersion: ANALYZER_VERSION,
      market_type: extracted.marketType,
      status: 'INVALID_MARKET',
      market_probabilities: null,
      market_favourite: null,
      market_lean: null,
      probability_difference: null,
      odds_movement: 'NOT_AVAILABLE',
      matched_volume_analysis: 'NOT_AVAILABLE',
      volume_concentration: 'NOT_AVAILABLE',
      available_liquidity: 'NOT_AVAILABLE',
      market_stability: 'NOT_AVAILABLE',
      validated_prediction: null,
      decision_reason: 'Only Toss Winner market is allowed.',
      warning: 'Market-implied probability is not a proven toss-winning probability.',
    };
  }

  if (!extracted.teamA || !extracted.teamB) {
    return {
      analyzerVersion: ANALYZER_VERSION,
      market_type: 'TOSS_WINNER',
      status: 'INSUFFICIENT_DATA',
      market_probabilities: null,
      market_favourite: null,
      market_lean: null,
      probability_difference: null,
      odds_movement: 'NOT_AVAILABLE',
      matched_volume_analysis: 'NOT_AVAILABLE',
      volume_concentration: 'NOT_AVAILABLE',
      available_liquidity: 'NOT_AVAILABLE',
      market_stability: 'NOT_AVAILABLE',
      validated_prediction: null,
      decision_reason: 'Two distinct toss team selections are required.',
      warning: 'Market-implied probability is not a proven toss-winning probability.',
    };
  }

  const { teamA, teamB, timestamp } = extracted;
  const series = buildImpliedSeries(teamA.trades, teamB.trades);
  const movement = computeOddsMovement(series, teamA.name, teamB.name);
  const volatilityA = stdDev(series.map(p => p.probA));
  const volatilityB = stdDev(series.map(p => p.probB));

  const core = analyzeTossMarket({
    teamA,
    teamB,
    marketType: 'TOSS_WINNER',
    timestamp,
    now,
    maxAgeSeconds,
    minProbabilityDiff,
    maxSpreadProbability,
    volatilityA,
    volatilityB,
    maxVolatilityPp,
  });

  // Parameter 3: Matched Back/Lay volume
  const matchedVolumeTeams = {};
  let hasMatchedVolume = false;
  for (const team of [teamA, teamB]) {
    if (team.backMatched != null && team.layMatched != null) {
      const total = team.backMatched + team.layMatched;
      hasMatchedVolume = true;
      matchedVolumeTeams[team.name] = {
        back_matched: round2(team.backMatched),
        lay_matched: round2(team.layMatched),
        matched_total: round2(total),
        back_share: total > 0 ? round2((team.backMatched / total) * 100) : null,
        lay_share: total > 0 ? round2((team.layMatched / total) * 100) : null,
      };
    } else {
      matchedVolumeTeams[team.name] = null;
    }
  }

  // Parameter 4: Volume concentration (price ladder)
  const concA = computeVolumeConcentration(teamA.trades);
  const concB = computeVolumeConcentration(teamB.trades);
  const hasConcentration = Boolean(concA || concB);

  // Parameter 5: Available unmatched liquidity (strictly separate from matched volume)
  const liquidityTeams = {};
  let hasLiquidity = false;
  for (const team of [teamA, teamB]) {
    if (team.backAvailable != null && team.layAvailable != null) {
      const totalAvail = team.backAvailable + team.layAvailable;
      hasLiquidity = true;
      liquidityTeams[team.name] = {
        back_available: team.backAvailable,
        lay_available: team.layAvailable,
        liquidity_imbalance: totalAvail > 0 ? round4((team.backAvailable - team.layAvailable) / totalAvail) : 0,
      };
    } else {
      liquidityTeams[team.name] = null;
    }
  }

  // Parameter 6: Market stability & spread
  const spreadFor = team => (team.bestBack != null && team.bestLay != null && team.bestLay >= team.bestBack)
    ? {
      spread_odds: round4(team.bestLay - team.bestBack),
      spread_probability: round6(Math.abs(1 / team.bestBack - 1 / team.bestLay)),
    }
    : { spread_odds: null, spread_probability: null };
  const spreadA = spreadFor(teamA);
  const spreadB = spreadFor(teamB);
  const hasStability = volatilityA != null || spreadA.spread_odds != null || spreadB.spread_odds != null;

  return {
    analyzerVersion: ANALYZER_VERSION,
    market_type: 'TOSS_WINNER',
    status: core.status,
    market_probabilities: core.probabilities || null,
    market_favourite: core.marketFavourite ?? null,
    market_lean: core.marketLean ?? null,
    probability_difference: core.probabilityDifference ?? null,
    data_quality: core.dataQuality || null,
    odds_movement: movement.status,
    odds_movement_detail: movement,
    matched_volume_analysis: hasMatchedVolume ? 'AVAILABLE' : 'NOT_AVAILABLE',
    matched_volume_detail: hasMatchedVolume ? matchedVolumeTeams : null,
    volume_concentration: hasConcentration ? 'AVAILABLE' : 'NOT_AVAILABLE',
    volume_concentration_detail: hasConcentration ? { [teamA.name]: concA, [teamB.name]: concB } : null,
    available_liquidity: hasLiquidity ? 'AVAILABLE' : 'NOT_AVAILABLE',
    available_liquidity_detail: hasLiquidity ? liquidityTeams : null,
    market_stability: hasStability ? 'AVAILABLE' : 'NOT_AVAILABLE',
    market_stability_detail: hasStability ? {
      [teamA.name]: { volatility_pp: volatilityA, ...spreadA },
      [teamB.name]: { volatility_pp: volatilityB, ...spreadB },
    } : null,
    validated_prediction: null,
    decision_reason: core.decision_reason,
    warning: core.warning || 'Market-implied probability is not a proven toss-winning probability.',
    teams: [teamA.name, teamB.name],
  };
}
