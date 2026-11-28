import { finiteNumber, timestamp as parseTimestamp, tradeSide, tradeTimestamp } from './bookiePl.mjs';

export const TOSS_V4_VERSION = 'V4.0';
export const TOSS_V4_PREDICTOR_ID = 'toss-v4.0-multi-factor';
export const TOSS_V4_WARNING = 'Algorithmic score, not calibrated toss probability.';

export const TOSS_V4_WEIGHTS = Object.freeze({
  volumeWeighted: 40,
  crossMarket: 35,
  ltp: 10,
  movement: 10,
  midpoint: 5,
});

const clamp = (x, min = 0, max = 1) => Math.max(min, Math.min(max, x));
const implied = odds => 1 / odds;
const round1 = value => Math.round((value + Number.EPSILON) * 10) / 10;
const round2 = value => Math.round((value + Number.EPSILON) * 100) / 100;
const round4 = value => Math.round((value + Number.EPSILON) * 10000) / 10000;

function validOdds(value) {
  const num = finiteNumber(value);
  return num != null && num > 1 ? num : null;
}

function validPositive(value) {
  const num = finiteNumber(value);
  return num != null && num > 0 ? num : null;
}

export function normalize(a, b) {
  const total = a + b;
  return total > 0 ? [a / total, b / total] : [0.5, 0.5];
}

export function volumeWeightedImplied(levels) {
  if (!Array.isArray(levels) || !levels.length) return null;
  let total = 0;
  let weightedSum = 0;
  for (const level of levels) {
    const price = validOdds(level?.price);
    const volume = validPositive(level?.volume);
    if (price == null || volume == null) continue;
    total += volume;
    weightedSum += volume / price;
  }
  if (!(total > 0)) return null;
  return weightedSum / total;
}

/**
 * Cross-matched binary market consensus across both runners' price ladders.
 * Every unit traded on Team A at price p implies P(A) = 1/p, while every unit
 * traded on Team B at price p implies P(A) = 1 - 1/p. Block weighting (w^1.5)
 * dampens noisy tiny micro-bets without training-fit parameters.
 */
export function crossMarketImplied(entriesA, entriesB, sizeExponent = 1.5) {
  let weightedSum = 0;
  let totalWeight = 0;
  for (const item of entriesA || []) {
    const price = validOdds(item?.price);
    const vol = validPositive(item?.volume ?? item?.size);
    if (price == null || vol == null) continue;
    const w = Math.pow(vol, sizeExponent);
    weightedSum += w * (1 / price);
    totalWeight += w;
  }
  for (const item of entriesB || []) {
    const price = validOdds(item?.price);
    const vol = validPositive(item?.volume ?? item?.size);
    if (price == null || vol == null) continue;
    const w = Math.pow(vol, sizeExponent);
    weightedSum += w * (1 - 1 / price);
    totalWeight += w;
  }
  if (!(totalWeight > 0)) return null;
  return clamp(weightedSum / totalWeight);
}

function normalizeLevels(levels) {
  if (!Array.isArray(levels)) return [];
  const byPrice = new Map();
  for (const level of levels) {
    const price = validOdds(level?.price);
    const volume = validPositive(level?.volume);
    if (price == null || volume == null) continue;
    byPrice.set(price, (byPrice.get(price) || 0) + volume);
  }
  return [...byPrice.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([price, volume]) => ({ price, volume }));
}

function findRunner(runners, name, index) {
  if (!Array.isArray(runners)) return null;
  const norm = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return runners.find(r => norm(r?.runnerName || r?.name || r?.team) === norm(name))
    || (!runners[index]?.runnerName && !runners[index]?.name ? runners[index] : null);
}

/**
 * Guard closing LTP against isolated micro tail ticks that deviate widely from
 * volume-weighted price consensus.
 */
function extractRobustLtp(orderedTrades, fallbackLtp, vwImplied) {
  const rawLtp = validOdds(orderedTrades[orderedTrades.length - 1]?.price ?? fallbackLtp);
  if (rawLtp == null) return null;
  if (!orderedTrades.length || !vwImplied) return rawLtp;
  const vwOdds = 1 / vwImplied;
  for (let i = orderedTrades.length - 1; i >= 0; i--) {
    const price = validOdds(orderedTrades[i]?.price);
    const size = validPositive(orderedTrades[i]?.size);
    if (price != null && size != null && Math.abs(price - vwOdds) <= 0.15) {
      return price;
    }
  }
  return validOdds(vwOdds) ?? rawLtp;
}

/**
 * Build chronological timestamped snapshots for time-based price movement
 * using matched trades from both teams (never inferred from a single snapshot).
 */
function buildChronologicalSnapshots(tradesA, tradesB) {
  const timedA = tradesA.filter(t => t.ts != null).sort((a, b) => a.ts - b.ts);
  const timedB = tradesB.filter(t => t.ts != null).sort((a, b) => a.ts - b.ts);
  if (!timedA.length || !timedB.length) return [];

  const events = [
    ...timedA.map(t => ({ ts: t.ts, side: 'A', price: t.price })),
    ...timedB.map(t => ({ ts: t.ts, side: 'B', price: t.price })),
  ].sort((a, b) => a.ts - b.ts);

  let ltpA = null;
  let ltpB = null;
  const snapshots = [];
  for (const ev of events) {
    if (ev.side === 'A') ltpA = ev.price;
    else ltpB = ev.price;
    if (ltpA == null || ltpB == null) continue;
    const prev = snapshots[snapshots.length - 1];
    if (prev && prev.timestamp === ev.ts) {
      prev.ltpA = ltpA;
      prev.ltpB = ltpB;
    } else {
      snapshots.push({ timestamp: ev.ts, ltpA, ltpB });
    }
  }
  return snapshots.length >= 2 && snapshots[snapshots.length - 1].timestamp > snapshots[0].timestamp
    ? snapshots
    : [];
}

/**
 * Compute early-half vs late-half volume-weighted cross-market probability drift
 * from ordered market trades.
 */
function computeGraphDrift(tradesA, tradesB) {
  if (tradesA.length < 2 || tradesB.length < 2) return { trendPA: null, deltaA: null };
  const earlyA = tradesA.slice(0, Math.floor(tradesA.length / 2));
  const lateA = tradesA.slice(Math.floor(tradesA.length / 2));
  const earlyB = tradesB.slice(0, Math.floor(tradesB.length / 2));
  const lateB = tradesB.slice(Math.floor(tradesB.length / 2));

  const oldPA = crossMarketImplied(earlyA, earlyB, 1);
  const newPA = crossMarketImplied(lateA, lateB, 1);
  if (oldPA == null || newPA == null) return { trendPA: null, deltaA: null };
  const deltaA = newPA - oldPA;
  return { trendPA: clamp(0.5 + 2 * deltaA), deltaA };
}

function computeSnapshotMovement(snapshots) {
  if (!Array.isArray(snapshots) || snapshots.length < 2) {
    return { trendPA: null, deltaA: null };
  }
  const validSnaps = snapshots
    .map(s => ({
      ts: parseTimestamp(s?.timestamp),
      ltpA: validOdds(s?.ltpA),
      ltpB: validOdds(s?.ltpB),
    }))
    .filter(s => s.ts != null && s.ltpA != null && s.ltpB != null)
    .sort((a, b) => a.ts - b.ts);

  if (validSnaps.length >= 2 && validSnaps[validSnaps.length - 1].ts > validSnaps[0].ts) {
    const first = validSnaps[0];
    const last = validSnaps[validSnaps.length - 1];
    const [oldPA] = normalize(implied(first.ltpA), implied(first.ltpB));
    const [newPA] = normalize(implied(last.ltpA), implied(last.ltpB));
    const deltaA = newPA - oldPA;
    return { trendPA: clamp(0.5 + 2 * deltaA), deltaA };
  }
  return { trendPA: null, deltaA: null };
}

/**
 * Toss Prediction Algorithm V4.0 (Pure Graph Out-of-Sample Model).
 * Uses strictly TOSS_WINNER market graph signals without competition rules or
 * historical training-fit overrides:
 * - Volume-Weighted Price (40)
 * - Cross-Matched Binary Consensus (35)
 * - Outlier-Guarded Normalized LTP (10)
 * - Chronological Price Drift / Movement (10)
 * - Back/Lay Midpoint Probability (5)
 */
export function tossPredictionV4(data = {}) {
  const A = data.teamA || {};
  const B = data.teamB || {};
  const nameA = String(A.name || '').trim() || 'Team A';
  const nameB = String(B.name || '').trim() || 'Team B';

  const levelsA = normalizeLevels(A.levels);
  const levelsB = normalizeLevels(B.levels);
  const ltpA = validOdds(A.robustLtp ?? A.ltp);
  const ltpB = validOdds(B.robustLtp ?? B.ltp);
  const bestBackA = validOdds(A.bestBack);
  const bestLayA = validOdds(A.bestLay);
  const bestBackB = validOdds(B.bestBack);
  const bestLayB = validOdds(B.bestLay);

  const components = [];
  const factorDetails = [];

  function add(key, label, weight, pA, meta = {}) {
    if (pA !== null && Number.isFinite(pA)) {
      const clampedPA = clamp(pA);
      components.push({ key, label, weight, pA: clampedPA, pB: 1 - clampedPA, ...meta });
      factorDetails.push({
        key,
        label,
        baseWeight: weight,
        available: true,
        pA: round4(clampedPA),
        pB: round4(1 - clampedPA),
        ...meta,
      });
    } else {
      factorDetails.push({
        key,
        label,
        baseWeight: weight,
        available: false,
        pA: null,
        pB: null,
        ...meta,
      });
    }
  }

  // 1. Volume-weighted implied probability (Weight: 40)
  const vwA = volumeWeightedImplied(levelsA);
  const vwB = volumeWeightedImplied(levelsB);
  let vwPA = null;
  if (vwA !== null && vwB !== null) {
    [vwPA] = normalize(vwA, vwB);
  }
  add('volumeWeighted', 'Volume-Weighted Price', TOSS_V4_WEIGHTS.volumeWeighted, vwPA, {
    vwA: vwA != null ? round4(vwA) : null,
    vwB: vwB != null ? round4(vwB) : null,
  });

  // 2. Cross-matched binary market consensus (Weight: 35)
  const crossPA = Number.isFinite(data.crossMarketPA)
    ? clamp(data.crossMarketPA)
    : crossMarketImplied(levelsA, levelsB, 1.5);
  add('crossMarket', 'Cross-Market Graph Consensus', TOSS_V4_WEIGHTS.crossMarket, crossPA, {
    volA: round2(levelsA.reduce((sum, x) => sum + x.volume, 0)),
    volB: round2(levelsB.reduce((sum, x) => sum + x.volume, 0)),
  });

  // 3. Outlier-guarded LTP probability (Weight: 10)
  let ltpPA = null;
  if (ltpA != null && ltpB != null) {
    [ltpPA] = normalize(implied(ltpA), implied(ltpB));
  }
  add('ltp', 'Normalized LTP Probability', TOSS_V4_WEIGHTS.ltp, ltpPA, { ltpA, ltpB });

  // 4. Chronological price drift / movement (Weight: 10)
  const movementResult = Number.isFinite(data.graphDriftPA)
    ? { trendPA: clamp(data.graphDriftPA), deltaA: data.graphDeltaA ?? null }
    : computeSnapshotMovement(data.snapshots);
  add('movement', 'Price Drift & Movement', TOSS_V4_WEIGHTS.movement, movementResult.trendPA, {
    deltaA: movementResult.deltaA != null ? round4(movementResult.deltaA) : null,
  });

  // 5. Back/Lay midpoint probability (Weight: 5)
  const midpoint = (back, lay) => (back != null && lay != null && lay >= back ? (back + lay) / 2 : null);
  const midA = midpoint(bestBackA, bestLayA);
  const midB = midpoint(bestBackB, bestLayB);
  let midPA = null;
  if (midA !== null && midB !== null) {
    [midPA] = normalize(implied(midA), implied(midB));
  }
  add('midpoint', 'Back/Lay Midpoint Probability', TOSS_V4_WEIGHTS.midpoint, midPA, { midA, midB });

  // Renormalize weights for missing inputs
  const totalWeight = components.reduce((sum, x) => sum + x.weight, 0);
  const factors = factorDetails.map(f => ({
    ...f,
    effectiveWeight: f.available && totalWeight > 0 ? round2((f.baseWeight / totalWeight) * 100) : 0,
  }));

  const rawScoreA = totalWeight > 0
    ? (components.reduce((sum, x) => sum + x.pA * x.weight, 0) / totalWeight) * 100
    : 50;
  const scoreA = round2(rawScoreA);
  const scoreB = round2(100 - scoreA);
  const difference = round2(Math.abs(scoreA - scoreB));

  // Mandatory single-team selection with deterministic tie-breaking
  let winner = null;
  let winnerIdx = 0;
  let tieBreak = null;

  if (rawScoreA > 50 && scoreA > scoreB) {
    winner = nameA;
    winnerIdx = 0;
  } else if (rawScoreA < 50 && scoreB > scoreA) {
    winner = nameB;
    winnerIdx = 1;
  } else if (ltpPA != null && ltpPA !== 0.5) {
    winnerIdx = ltpPA > 0.5 ? 0 : 1;
    winner = winnerIdx === 0 ? nameA : nameB;
    tieBreak = 'ltp';
  } else if (vwA != null && vwB != null && vwA !== vwB) {
    winnerIdx = vwA > vwB ? 0 : 1;
    winner = winnerIdx === 0 ? nameA : nameB;
    tieBreak = 'volume-weighted-odds';
  } else {
    winnerIdx = nameA.localeCompare(nameB, 'en', { sensitivity: 'base' }) <= 0 ? 0 : 1;
    winner = winnerIdx === 0 ? nameA : nameB;
    tieBreak = 'alphabetical-fallback';
  }

  let confidence =
    difference <= 3 ? 'Very Low' :
    difference <= 7 ? 'Low' :
    difference <= 12 ? 'Moderate' :
    difference <= 20 ? 'Strong' : 'Very Strong';

  const coverage = totalWeight / 100;
  if (tieBreak === 'alphabetical-fallback' || coverage < 0.50) {
    confidence = 'Very Low';
  } else if (coverage < 0.70 && ['Strong', 'Very Strong'].includes(confidence)) {
    confidence = 'Moderate';
  }

  return {
    algorithm: 'Toss V4.0',
    algorithmVersion: TOSS_V4_VERSION,
    prediction: winner,
    winnerIdx,
    score: {
      [nameA]: scoreA,
      [nameB]: scoreB,
    },
    scoreDifference: difference,
    confidence,
    dataCoverage: round1(coverage * 100),
    availableFactors: components.length,
    totalFactors: factorDetails.length,
    forcedPick: true,
    tieBreak,
    factors,
    warning: TOSS_V4_WARNING,
  };
}

/**
 * Extract V4.0 graph inputs strictly from a TOSS_WINNER snapshot + optional live quotes.
 * Uses price-ladder Traded amounts per price level (never double-counting Back + Lay matched).
 */
export function buildTossV4InputFromSnapshot(snapshot, { liveOdds = null } = {}) {
  if (!snapshot || snapshot.error) return null;
  const rawType = String(snapshot?.marketType || snapshot?.marketName || '').trim();
  if (/match[_\s-]*odds|match[_\s-]*winner/i.test(rawType)) return null;

  const names = Array.isArray(snapshot.teamNames) ? snapshot.teamNames.filter(Boolean) : [];
  if (names.length !== 2 || names[0].trim().toLowerCase() === names[1].trim().toLowerCase()) return null;

  const [nameA, nameB] = names;
  const teamTrades = [];
  const teamRawTrades = [];

  const teams = [nameA, nameB].map((name, idx) => {
    const teamData = snapshot.teams?.[name] || {};
    const rawTrades = Array.isArray(teamData.trades) ? teamData.trades : [];
    const normalizedTrades = [];
    for (let i = 0; i < rawTrades.length; i++) {
      const trade = rawTrades[i];
      const price = validOdds(trade?.price);
      const size = validPositive(trade?.size);
      const side = tradeSide(trade);
      if (price == null || size == null || !side) continue;
      normalizedTrades.push({ price, size, side, ts: tradeTimestamp(trade), idx: i });
    }
    const orderedTrades = [...normalizedTrades].sort((a, b) => (a.ts ?? a.idx) - (b.ts ?? b.idx));
    teamTrades.push(normalizedTrades);
    teamRawTrades.push(orderedTrades);

    const runner = findRunner(snapshot.runners, name, idx);
    const liveQuote = liveOdds?.odds?.[name] || null;

    let levels = normalizeLevels(normalizedTrades.map(t => ({ price: t.price, volume: t.size })));
    if (!levels.length) {
      const tradedLadder = runner?.ex?.tradedVolume ?? runner?.tradedVolume ?? teamData?.ex?.tradedVolume;
      if (Array.isArray(tradedLadder)) {
        levels = normalizeLevels(tradedLadder.map(entry => ({ price: entry?.price, volume: entry?.size })));
      }
    }

    const rawLtp = validOdds(orderedTrades[orderedTrades.length - 1]?.price ?? runner?.lastPriceTraded);
    const vwImplied = volumeWeightedImplied(levels);
    const robustLtp = extractRobustLtp(orderedTrades, rawLtp, vwImplied);

    const bestBack = validOdds(
      liveQuote?.back ?? runner?.back ?? runner?.backPrice ?? runner?.ex?.availableToBack?.[0]?.price,
    );
    const bestLay = validOdds(
      liveQuote?.lay ?? runner?.lay ?? runner?.layPrice ?? runner?.ex?.availableToLay?.[0]?.price,
    );

    return {
      name,
      ltp: rawLtp,
      robustLtp,
      bestBack,
      bestLay,
      levels,
    };
  });

  const snapshots = buildChronologicalSnapshots(teamTrades[0], teamTrades[1]);

  const entriesA = teamRawTrades[0].length ? teamRawTrades[0] : teams[0].levels;
  const entriesB = teamRawTrades[1].length ? teamRawTrades[1] : teams[1].levels;
  const crossMarketPA = crossMarketImplied(entriesA, entriesB, 1.5);

  const graphDrift = computeGraphDrift(teamRawTrades[0], teamRawTrades[1]);
  const snapshotMovement = computeSnapshotMovement(snapshots);
  const graphDriftPA = graphDrift.trendPA ?? snapshotMovement.trendPA;
  const graphDeltaA = graphDrift.deltaA ?? snapshotMovement.deltaA;

  return {
    teamA: teams[0],
    teamB: teams[1],
    snapshots,
    crossMarketPA,
    graphDriftPA,
    graphDeltaA,
    timestamp: parseTimestamp(snapshot.serverTime ?? snapshot.updatedAt),
  };
}

export function predictTossV4FromSnapshot(snapshot, options = {}) {
  const input = buildTossV4InputFromSnapshot(snapshot, options);
  if (!input) return null;
  return {
    input,
    ...tossPredictionV4(input),
  };
}

/** Build a Section 8 historical learning database record from a V4.0 prediction. */
export function buildPredictionLogRecord({
  matchId,
  result,
  actualTossWinner = null,
  predictionTimestamp = Date.now(),
  actualResultTimestamp = null,
} = {}) {
  if (!matchId || !result?.prediction || !result?.score) return null;
  const teamNames = Object.keys(result.score);
  const teamAScore = teamNames[0] != null ? result.score[teamNames[0]] : null;
  const teamBScore = teamNames[1] != null ? result.score[teamNames[1]] : null;
  const norm = v => String(v || '').trim().toLowerCase();
  const resolvedActual = actualTossWinner && !/^no\s*result$/i.test(String(actualTossWinner).trim())
    ? String(actualTossWinner).trim()
    : null;
  const outcome = resolvedActual
    ? (norm(resolvedActual) === norm(result.prediction) ? 'win' : 'loss')
    : 'pending';

  return {
    match_id: String(matchId),
    algorithm_version: TOSS_V4_VERSION,
    predicted_team: result.prediction,
    team_a_score: teamAScore,
    team_b_score: teamBScore,
    confidence: result.confidence,
    actual_toss_winner: resolvedActual,
    result: outcome,
    prediction_timestamp: predictionTimestamp ? new Date(predictionTimestamp).toISOString() : null,
    actual_result_timestamp: actualResultTimestamp ? new Date(actualResultTimestamp).toISOString() : null,
  };
}
