/**
 * matchPayloadService.js
 * Centralized formatting service for match feeds and bundles.
 * Used identically by both HTTP REST routes and WebSocket real-time broadcasters.
 */

const fs = require('fs');
const path = require('path');
const dataCache = require('./dataCache');
const { snapshotTime, cleanTossSnapshot } = require('./liveSnapshot');
const { providerStartTime } = require('../utils/providerTotals.mjs');
const { getDefaultProviderTotalStore } = require('./providerTotalStore');
const { getDefaultSavedTossStore } = require('./savedTossStore');
const crexService = require('./crexService');
const { isEndedMatch, guestMayViewMatch } = require('../lib/guestMatchAccess');
const { isEndedStatus, isLiveStatus } = require('../shared/matchStatus');
const { hasFeatureAccess } = require('../lib/subscriptionAccess');
const { getSiteModeSync } = require('../lib/siteSettings');
const { getTossMarketSummary } = require('../utils/tossMarketSummary.mjs');
const { predictMatchWinner } = require('../utils/matchWinnerPredictor');
const { evaluateLeaguePnl } = require('../shared/leaguePnlRules.mjs');
const { canViewMarketSignals } = require('../shared/cricketResearch.mjs');
const { hasCompleteCardOdds, repairCompletedCardOdds, savedBackOdds } = require('../utils/endedMatchOdds.mjs');

// Persistent cache for ended matches
const ENDED_MATCHES_CACHE_FILE = path.join(__dirname, '../data/ended_matches_cache.json');
const endedMatchesCache = new Map();
const endedOddsRepairAttempts = new Map();

function loadEndedMatchesCache() {
  try {
    if (fs.existsSync(ENDED_MATCHES_CACHE_FILE)) {
      const raw = fs.readFileSync(ENDED_MATCHES_CACHE_FILE, 'utf8');
      const obj = JSON.parse(raw);
      for (const [k, v] of Object.entries(obj)) {
        endedMatchesCache.set(String(k), v);
      }
    }
  } catch (e) {
    console.warn('Could not load ended matches cache:', e.message);
  }
}
loadEndedMatchesCache();

function saveEndedMatchesCache() {
  try {
    const obj = Object.fromEntries(endedMatchesCache.entries());
    fs.mkdirSync(path.dirname(ENDED_MATCHES_CACHE_FILE), { recursive: true });
    fs.writeFileSync(ENDED_MATCHES_CACHE_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch (e) { }
}

function computeMatchLoad(snap, matchInfo) {
  if (!snap && !matchInfo) return null;
  const t1 = snap?.teamNames?.[0] || matchInfo?.team1 || matchInfo?.matchName?.split(' v ')?.[0] || 'Team 1';
  const t2 = snap?.teamNames?.[1] || matchInfo?.team2 || matchInfo?.matchName?.split(' v ')?.[1] || 'Team 2';

  const teamsObj = snap?.teams || {};
  const teamKeys = Object.keys(teamsObj);
  const teamObj1 = teamsObj[t1] || (teamKeys[0] ? teamsObj[teamKeys[0]] : null);
  const teamObj2 = teamsObj[t2] || (teamKeys[1] ? teamsObj[teamKeys[1]] : null);

  const tr1 = teamObj1?.trades || [];
  const tr2 = teamObj2?.trades || [];

  const tradeVol1 = tr1.length > 0 ? tr1.reduce((sum, t) => sum + (parseFloat(t.size) || 0), 0) : 0;
  const tradeVol2 = tr2.length > 0 ? tr2.reduce((sum, t) => sum + (parseFloat(t.size) || 0), 0) : 0;

  const vol1 = tradeVol1 ||
    teamObj1?.totalBet ||
    snap?.preMatchVolume?.team1?.total ||
    snap?.preMatchVolume?.team1?.back ||
    snap?.inPlayVolume?.team1?.total ||
    snap?.threeMinVolume?.team1?.total ||
    snap?.advancedMetricsV2?.team1?.totalBet ||
    snap?.advancedMetrics?.team1?.totalVolume ||
    snap?.trueMarketLoad?.team1?.totalSupport ||
    snap?.trueMarketLoad?.team1?.matchedVolume ||
    snap?.supportMetrics?.team1?.supportMoney ||
    matchInfo?.preMatchVolume?.team1?.total ||
    0;

  const vol2 = tradeVol2 ||
    teamObj2?.totalBet ||
    snap?.preMatchVolume?.team2?.total ||
    snap?.preMatchVolume?.team2?.back ||
    snap?.inPlayVolume?.team2?.total ||
    snap?.threeMinVolume?.team2?.total ||
    snap?.advancedMetricsV2?.team2?.totalBet ||
    snap?.advancedMetrics?.team2?.totalVolume ||
    snap?.trueMarketLoad?.team2?.totalSupport ||
    snap?.trueMarketLoad?.team2?.matchedVolume ||
    snap?.supportMetrics?.team2?.supportMoney ||
    matchInfo?.preMatchVolume?.team2?.total ||
    0;

  let total = vol1 + vol2;
  let finalVol1 = vol1;
  let finalVol2 = vol2;

  const sortedTrades1 = [...tr1].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const sortedTrades2 = [...tr2].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const lastPrice1 = savedBackOdds(snap, t1) ?? savedBackOdds(matchInfo, t1);
  const lastPrice2 = savedBackOdds(snap, t2) ?? savedBackOdds(matchInfo, t2);

  // Support percentage from trueMarketLoad, volume ratio, or odds-implied probability
  let pct1 = null;
  let pct2 = null;
  const tml1 = snap?.trueMarketLoad?.team1?.supportPercentage;
  const tml2 = snap?.trueMarketLoad?.team2?.supportPercentage;
  if (typeof tml1 === 'number' && typeof tml2 === 'number' && (tml1 > 0 || tml2 > 0)) {
    pct1 = Math.round(tml1);
    pct2 = 100 - pct1;
  } else if (total > 0 && finalVol1 !== finalVol2) {
    pct1 = Math.round((finalVol1 / total) * 100);
    pct2 = 100 - pct1;
  }

  // Fallback to implied probability from odds if percentages are not set or 50/50
  if ((pct1 === null || (pct1 === 50 && pct2 === 50)) && lastPrice1 && lastPrice2 && lastPrice1 > 1 && lastPrice2 > 1 && lastPrice1 !== lastPrice2) {
    const inv1 = 1 / lastPrice1;
    const inv2 = 1 / lastPrice2;
    pct1 = Math.round((inv1 / (inv1 + inv2)) * 100);
    pct2 = 100 - pct1;
  }

  if (pct1 === null) pct1 = 50;
  if (pct2 === null) pct2 = 100 - pct1;

  // If vol1 & vol2 are 0 but totalMatched > 0, split by pct1/pct2
  if (finalVol1 === 0 && finalVol2 === 0 && (matchInfo?.totalMatched || 0) > 0) {
    finalVol1 = Math.round(matchInfo.totalMatched * (pct1 / 100));
    finalVol2 = matchInfo.totalMatched - finalVol1;
    total = matchInfo.totalMatched;
  }

  let trend1 = 'up';
  const backTrades1 = sortedTrades1.filter(t => {
    const s = String(t.type || t.side || '').toLowerCase();
    return s === 'back' || s === 'b';
  });
  const tradesForTrend1 = backTrades1.length >= 2 ? backTrades1 : sortedTrades1;
  if (tradesForTrend1.length >= 2) {
    const last = parseFloat(tradesForTrend1[0].price) || 0;
    const prev = parseFloat(tradesForTrend1.find(t => t.price !== tradesForTrend1[0].price)?.price) || last;
    if (last < prev) trend1 = 'down';
  }

  let trend2 = 'up';
  const backTrades2 = sortedTrades2.filter(t => {
    const s = String(t.type || t.side || '').toLowerCase();
    return s === 'back' || s === 'b';
  });
  const tradesForTrend2 = backTrades2.length >= 2 ? backTrades2 : sortedTrades2;
  if (tradesForTrend2.length >= 2) {
    const last = parseFloat(tradesForTrend2[0].price) || 0;
    const prev = parseFloat(tradesForTrend2.find(t => t.price !== tradesForTrend2[0].price)?.price) || last;
    if (last < prev) trend2 = 'down';
  }

  return {
    team1: {
      name: t1,
      money: Math.round(finalVol1),
      percent: pct1,
      odds: lastPrice1,
      trend: trend1,
    },
    team2: {
      name: t2,
      money: Math.round(finalVol2),
      percent: pct2,
      odds: lastPrice2,
      trend: trend2,
    },
    totalMatched: Math.round(total || matchInfo?.totalMatched || 0),
  };
}

function computeTossLoad(snap, matchInfo) {
  return getTossMarketSummary(snap, matchInfo);
}

function findMatchInfo(matches, matchId) {
  if (!Array.isArray(matches) || !matchId) return null;
  return matches.find(m => String(m.matchId) === String(matchId)) || null;
}

function stripMarketSignals(snapshot) {
  delete snapshot.marketSignals;
  delete snapshot.trueMarketLoad;
  delete snapshot.syntheticSupport;
}

// Apply after provider totals are attached, since they can restore a saved
// forecast. Never remove fields from the shared admin/worker snapshot.
function filterFlowForViewer(snapshot, role) {
  if (!snapshot || canViewMarketSignals(role)) return snapshot;
  const { preMatchFlow, preMatchFlowClosed, ...visible } = snapshot;
  stripMarketSignals(visible);
  return visible;
}

function attachMatchMeta(snapshot, matchInfo, isToss = false, crex = snapshot?.crex || matchInfo?.crex, role) {
  if (!snapshot || typeof snapshot !== 'object') return snapshot;
  const result = { ...(isToss ? cleanTossSnapshot(snapshot) : snapshot) };
  if (matchInfo) {
    if ((!isToss || !result.competitionName) && matchInfo.competitionName) result.competitionName = matchInfo.competitionName;
    if ((!isToss || !result.startTime) && matchInfo.startTime) result.startTime = matchInfo.startTime;
    if ((!isToss || !result.status) && matchInfo.status) result.status = matchInfo.status;
    if ((!isToss || result.inPlay === undefined) && matchInfo.inPlay !== undefined) result.inPlay = matchInfo.inPlay;
    if (!result.matchName && matchInfo.matchName) result.matchName = matchInfo.matchName;
  }
  if (!isToss) {
    // Keep shared match metrics and the app's winner visible to every eligible viewer.
    if (!canViewMarketSignals(role)) stripMarketSignals(result);
    delete result.aiPrediction;
    require('./leagueRegistry').attachLeagueFormula(result);
    const input = { ...result, sport: result.sport || 'cricket', crex };
    const prediction = input.sport === 'cricket'
      ? evaluateLeaguePnl(input, { forCard: true }).prediction
      : predictMatchWinner(input);
    if (prediction) {
      result.aiPrediction = prediction;
      if (result.leagueFormula && prediction.lockedAt && result.firstCricketPrediction) {
        result.leagueFormula = { ...result.leagueFormula, locked: true, winner: prediction.winner };
      }
    }
  }
  return result;
}

function alignScorecardTeams(scorecard, matchName) {
  if (!scorecard || !scorecard.team1 || !scorecard.team2 || !matchName) return scorecard;
  const parts = matchName.split(/\s+v(?:s)?\.?\s+/i);
  const t1 = parts[0] || '';
  const t2 = parts[1] || '';
  if (!t1 || !t2) return scorecard;

  const team1MatchesT1 = crexService.teamTokensMatch(t1, scorecard.team1.name, scorecard.team1.shortName);
  const team1MatchesT2 = crexService.teamTokensMatch(t2, scorecard.team1.name, scorecard.team1.shortName);
  const team2MatchesT1 = crexService.teamTokensMatch(t1, scorecard.team2.name, scorecard.team2.shortName);
  const team2MatchesT2 = crexService.teamTokensMatch(t2, scorecard.team2.name, scorecard.team2.shortName);

  if (team1MatchesT2 && team2MatchesT1 && !team1MatchesT1) {
    return {
      ...scorecard,
      team1: scorecard.team2,
      team2: scorecard.team1,
    };
  }
  return scorecard;
}

function compactRunners(runnersList) {
  if (!Array.isArray(runnersList)) return [];
  return runnersList.map(r => ({
    runnerName: r.runnerName || r.name || '',
    back: r.back || r.backPrice || r.price || r.ex?.availableToBack?.[0]?.price || null,
    lay: r.lay || r.layPrice || r.ex?.availableToLay?.[0]?.price || null,
    price: r.price || r.back || null,
  }));
}

/**
 * Builds the complete cricket matches feed payload (for HTTP and WebSocket)
 */
async function getCricketMatchesPayload() {
  const matchesMap = new Map();
  const liveData = dataCache.getCricketMatches();

  if (Array.isArray(liveData) && liveData.length > 0) {
    const isMatchEnded = (m) => {
      const s = (m.status || '').toLowerCase();
      return s === 'ended' || s === 'verified' || s === 'pending' || s === 'completed' || s === 'closed';
    };

    const activeLive = liveData.filter(m => !isMatchEnded(m));
    const endedLive = liveData.filter(m => isMatchEnded(m));
    // One batched cache read on a cold replica, rather than one round trip per card.
    await dataCache.warmCricketSnapshots?.(liveData.map(match => match.matchId));

    // Active matches: get snapshot from in-memory cache instantly
    for (const m of activeLive) {
      let snap = null;
      try {
        snap = await dataCache.getCricketSnapshot(m.matchId);
        if (snap?.error) snap = null;
      } catch (e) { }

      if (!snap) {
        try {
          const tllWorker = require('./scraper-tennisliveload');
          if (process.env.INGESTION_ENABLED !== 'false' && typeof tllWorker.triggerImmediateMatchFetch === 'function') {
            tllWorker.triggerImmediateMatchFetch(m.matchId, { notifySubscribers: false });
          }
        } catch { }
      }

      const load = computeMatchLoad(snap, m);
      matchesMap.set(String(m.matchId), {
        matchId: String(m.matchId),
        marketId: m.marketId,
        matchName: m.matchName,
        competitionName: m.competitionName || 'Other',
        status: m.status || (m.inPlay ? 'in-play' : 'upcoming'),
        inPlay: Boolean(m.inPlay),
        startTime: m.startTime || m.openDate || null,
        snapshotAt: snapshotTime(snap),
        totalMatched: load?.totalMatched || m.totalMatched || 0,
        runners: compactRunners(snap?.runners || m.runners || []),
        matchLoad: load,
      });
    }

    // Ended matches
    const needsEndedRepair = endedLive.filter(m => {
      const id = String(m.matchId), cached = endedMatchesCache.get(id);
      return (!cached || !hasCompleteCardOdds(cached))
        && Date.now() - (endedOddsRepairAttempts.get(id) || 0) >= 30000;
    });
    if (needsEndedRepair.length > 0) {
      let hasNew = false;
      for (const m of needsEndedRepair) {
        const id = String(m.matchId);
        endedOddsRepairAttempts.set(id, Date.now());
        try {
          const snap = await dataCache.getCricketSnapshot(id).catch(() => null);
          const previous = endedMatchesCache.get(id);
          const load = previous?.matchLoad || computeMatchLoad(snap, m);
          const base = previous || { matchLoad: load, runners: compactRunners(snap?.runners || m.runners || []), totalMatched: load?.totalMatched || m.totalMatched || 0 };
          const repaired = repairCompletedCardOdds(base, snap, m);
          if (!previous || repaired !== previous) {
            endedMatchesCache.set(id, repaired);
            hasNew = true;
          }
        } catch (e) { }
      }
      if (hasNew) saveEndedMatchesCache();
    }

    for (const m of endedLive) {
      const cached = endedMatchesCache.get(String(m.matchId));
      const load = cached?.matchLoad || computeMatchLoad(null, m);
      matchesMap.set(String(m.matchId), {
        matchId: String(m.matchId),
        marketId: m.marketId,
        matchName: m.matchName,
        competitionName: m.competitionName || 'Other',
        status: 'ended',
        inPlay: false,
        startTime: m.startTime || m.openDate || null,
        totalMatched: cached?.totalMatched || load?.totalMatched || m.totalMatched || 0,
        runners: compactRunners(cached?.runners || m.runners || []),
        matchLoad: load,
      });
    }

    for (const m of liveData) {
      if (!matchesMap.has(String(m.matchId))) {
        const load = computeMatchLoad(null, m);
        matchesMap.set(String(m.matchId), {
          matchId: String(m.matchId),
          marketId: m.marketId,
          matchName: m.matchName,
          competitionName: m.competitionName || 'Other',
          status: m.status || (m.inPlay ? 'in-play' : 'upcoming'),
          inPlay: Boolean(m.inPlay),
          startTime: m.startTime || m.openDate || null,
          totalMatched: m.totalMatched || 0,
          runners: compactRunners(m.runners || []),
          matchLoad: load,
        });
      }
    }
  }

  const allMatches = Array.from(matchesMap.values()).map((m) => {
    const isEnded = isEndedMatch(m);
    if (isEnded) {
      m.status = 'ended';
      m.inPlay = false;
    }
    return m;
  });

  // Enrich with in-memory CREX live scores
  try {
    const crexOverview = dataCache.getCrexOverview();
    if (Array.isArray(crexOverview) && crexOverview.length > 0) {
      for (const m of allMatches) {
        const cm = crexService.findCrexMatch(m.matchName, crexOverview, {
          startTime: m.startTime || m.openDate || m.marketStartTime,
          status: m.status,
          inPlay: m.inPlay,
        });
        if (cm) {
          // Use live crex detail cache (has latest overs/score) over stale snapshot
          const liveDetail = dataCache.getCrexDetail(cm.crexMatchId || cm.slug || String(m.matchId));
          const rawScorecard = liveDetail?.scorecard || m.snapshot?.crex?.scorecard;
          const sc = alignScorecardTeams(rawScorecard, m.matchName);
          m.crex = {
            matched: true,
            isReversed: Boolean(cm.isReversed),
            crexMatchId: cm.crexMatchId,
            slug: cm.slug,
            url: cm.url,
            team1Name: cm.team1Name,
            team1Short: cm.team1Short,
            team1Flag: cm.team1Flag,
            team2Name: cm.team2Name,
            team2Short: cm.team2Short,
            team2Flag: cm.team2Flag,
            score1: sc?.team1?.score || liveDetail?.score1 || cm.score1,
            score2: sc?.team2?.score || liveDetail?.score2 || cm.score2,
            status: liveDetail?.status || cm.status,
            statusText: sc?.statusEquation || sc?.matchResult || liveDetail?.statusText || cm.statusText,
            venue: cm.venue,
            odds: liveDetail?.odds || m.snapshot?.crex?.odds || cm.odds,
            runningBall: sc?.runningBall || liveDetail?.runningBall || cm.runningBall || null,
          };
        }
      }
    }
  } catch (err) { }

  const compsSet = new Set();
  const tossMatches = dataCache.getTossMatches();
  const tossMatchIds = Array.isArray(tossMatches) ? tossMatches.map(m => String(m.matchId)) : [];
  const tossIdSet = new Set(tossMatchIds);

  allMatches.forEach(m => {
    if (m.competitionName) compsSet.add(m.competitionName);
    m.hasToss = tossIdSet.has(String(m.matchId));
  });

  return {
    // A cold worker has no fixtures yet, even if health is still "unknown".
    ...(!allMatches.length ? { feedUnavailable: true } : {}),
    total: allMatches.length,
    matches: allMatches,
    tossMatchIds,
    competitions: Array.from(compsSet).sort(),
    updatedAt: dataCache.getCricketMatchesUpdatedAt ? dataCache.getCricketMatchesUpdatedAt() : new Date().toISOString(),
  };
}

/**
 * Builds the toss matches feed payload
 */
async function getTossMatchesPayload() {
  const matchesMap = new Map();
  const savedTossStore = getDefaultSavedTossStore();

  const liveData = dataCache.getTossMatches();
  if (Array.isArray(liveData)) {
    await dataCache.warmCricketSnapshots?.(liveData.map(match => match.matchId));
    for (const m of liveData) {
      const id = String(m.matchId);
      const isEnded = isEndedMatch(m);
      let snap = null;
      try {
        snap = await dataCache.getTossSnapshot(m.matchId);
        if (snap?.error) snap = null;
      } catch (e) { }

      if (!snap && isEnded) {
        snap = savedTossStore.getSnapshot(id);
      } else if (snap && isEnded) {
        savedTossStore.saveEndedToss(m, snap);
      }

      const savedSummary = isEnded ? savedTossStore.getSummary(id) : null;
      const load = computeTossLoad(snap, m);
      const matchStatus = isEnded ? 'ended' : (m.status || (m.inPlay ? 'in-play' : 'upcoming'));
      let crexTossText = null;
      if (isEnded && !m.tossText && !snap?.tossText && !savedSummary?.tossText) {
        try {
          const crexDetail = dataCache.getCrexDetail?.(id);
          const crexOverview = !crexDetail ? dataCache.getCrexOverview?.() : null;
          const crexMatch = crexDetail || (Array.isArray(crexOverview)
            ? crexService.findCrexMatch?.(m.matchName, crexOverview, {
              startTime: m.startTime || m.openDate || snap?.startTime,
              status: matchStatus,
              inPlay: false,
            })
            : null);
          const candidateText = crexMatch?.scorecard?.tossText || crexMatch?.tossText
            || (crexMatch?.scorecard?.statusEquation && /opt|chose|elected|toss/i.test(crexMatch.scorecard.statusEquation)
              ? crexMatch.scorecard.statusEquation
              : null);
          if (candidateText) crexTossText = candidateText;
        } catch { }
      }
      const result = savedTossStore.getTossResult(id, snap, m);
      const actualWinner = result.actualWinner || savedSummary?.actualWinner;
      const tossText = result.tossText || savedSummary?.tossText || crexTossText;

      matchesMap.set(id, {
        matchId: id,
        marketId: m.marketId,
        matchName: m.matchName,
        competitionName: m.competitionName || snap?.competitionName || 'Other',
        status: matchStatus,
        inPlay: !isEnded && Boolean(m.inPlay || m.status === 'in-play'),
        startTime: m.startTime || m.openDate || snap?.startTime || null,
        snapshotAt: snapshotTime(snap),
        totalMatched: load?.totalMatched ?? null,
        runners: m.runners || [],
        matchLoad: load,
        tossLoad: load,
        ...(actualWinner ? { actualWinner } : {}),
        ...(tossText ? { tossText } : {}),
      });
    }
  }

  for (const savedMatch of savedTossStore.listSummaries()) {
    if (!matchesMap.has(savedMatch.matchId)) {
      matchesMap.set(savedMatch.matchId, savedMatch);
    }
  }

  const matches = Array.from(matchesMap.values());

  const getTossTier = (m) => {
    const s = (m.status || '').toLowerCase();
    if (isEndedMatch(m)) return 3;
    const isLive = m.inPlay || s === 'in-play' || s === 'live';
    if (isLive) return 1;
    return 2;
  };

  matches.sort((a, b) => {
    const tierA = getTossTier(a);
    const tierB = getTossTier(b);
    if (tierA !== tierB) return tierA - tierB;
    if (tierA === 2) {
      return (a.startTime || 0) - (b.startTime || 0);
    }
    return (b.startTime || 0) - (a.startTime || 0);
  });

  const compsSet = new Set();
  matches.forEach(m => {
    if (m.competitionName) compsSet.add(m.competitionName);
  });

  return {
    total: matches.length,
    matches,
    competitions: Array.from(compsSet).sort(),
    updatedAt: dataCache.getTossMatchesUpdatedAt ? dataCache.getTossMatchesUpdatedAt() : new Date().toISOString(),
  };
}

function normalizeSessionStatus(match = {}) {
  if (isEndedStatus(match.status)) {
    return { status: 'ended', inPlay: false };
  }
  if (match.inPlay || isLiveStatus(match.status)) {
    return { status: 'in-play', inPlay: true };
  }
  return { status: 'upcoming', inPlay: false };
}

function finitePositiveNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function summarizeSessionData(sessionData, match = {}) {
  const marketNames = new Set();
  const addMarketName = (value) => {
    const name = typeof value === 'string'
      ? value
      : value?.marketName || value?.team || value?.market || value?.name;
    const normalized = String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (normalized) marketNames.add(normalized);
  };

  const odds = Array.isArray(sessionData?.odds) ? sessionData.odds : [];
  const trades = Array.isArray(sessionData?.trades) ? sessionData.trades : [];
  const markets = Array.isArray(sessionData?.markets)
    ? sessionData.markets
    : (sessionData?.markets && typeof sessionData.markets === 'object'
      ? Object.values(sessionData.markets)
      : []);

  odds.forEach(addMarketName);
  markets.forEach(addMarketName);
  trades.forEach(addMarketName);

  const explicitSessionCount = finitePositiveNumber(
    match.sessionCount ?? match.marketCount ?? sessionData?.sessionCount ?? sessionData?.marketCount,
  );
  const sessionCount = marketNames.size || explicitSessionCount || 0;

  const tradeTotal = trades.reduce((sum, trade) => sum + finitePositiveNumber(trade?.size), 0);
  const marketTotal = markets.reduce((sum, market) => (
    sum + finitePositiveNumber(market?.totalMatched ?? market?.matched ?? market?.volume)
  ), 0);
  const explicitTotal = finitePositiveNumber(
    sessionData?.totalMatched ?? sessionData?.matched ?? sessionData?.volume ?? match.totalMatched,
  );
  const totalMatched = tradeTotal || marketTotal || explicitTotal || 0;

  return {
    sessionCount: Math.round(sessionCount),
    totalMatched,
    sessionDataReady: Boolean(sessionData && !sessionData.error),
  };
}

async function getSessionMatchesPayload() {
  const data = dataCache.getSessionMatches();
  const rawMatches = Array.isArray(data) ? data : [];
  await dataCache.warmCricketSnapshots?.(rawMatches.map(match => match.matchId || match.id).filter(Boolean));
  const matches = await Promise.all(rawMatches.map(async (match) => {
    const matchId = String(match.matchId || match.id || '');
    let sessionData = null;
    if (matchId) {
      try {
        sessionData = await dataCache.getSessionTrades(matchId);
        if (sessionData?.error) sessionData = null;
      } catch { }
    }

    const normalizedStatus = normalizeSessionStatus(match);
    const summary = summarizeSessionData(sessionData, match);
    return {
      ...match,
      matchId,
      ...normalizedStatus,
      snapshotAt: snapshotTime(sessionData),
      ...summary,
    };
  }));

  const statusTier = (match) => match.inPlay ? 1 : (match.status === 'upcoming' ? 2 : 3);
  matches.sort((a, b) => {
    const tierA = statusTier(a);
    const tierB = statusTier(b);
    if (tierA !== tierB) return tierA - tierB;
    const timeA = Number(a.startTime) || new Date(a.startTime || 0).getTime() || 0;
    const timeB = Number(b.startTime) || new Date(b.startTime || 0).getTime() || 0;
    return tierA === 2 ? timeA - timeB : timeB - timeA;
  });

  return {
    total: matches.length,
    matches,
    updatedAt: dataCache.getSessionMatchesUpdatedAt ? dataCache.getSessionMatchesUpdatedAt() : new Date().toISOString(),
  };
}


/**
 * Builds the tennis matches feed payload
 */
async function getTennisMatchesPayload() {
  const data = dataCache.getTennisMatches();
  // List broadcasts are shared across roles. Private signals travel only in match details.
  const matches = (Array.isArray(data) ? data : []).map(match => {
    const item = { ...match };
    stripMarketSignals(item);
    if (item.snapshot) {
      item.snapshot = { ...item.snapshot };
      stripMarketSignals(item.snapshot);
    }
    return item;
  });
  return {
    total: matches.length,
    matches,
    updatedAt: dataCache.getTennisMatchesUpdatedAt ? dataCache.getTennisMatchesUpdatedAt() : new Date().toISOString(),
  };
}

function marketUpdatedAt(snapshot) {
  const time = snapshotTime(snapshot);
  return time ? new Date(time).toISOString() : null;
}

/**
 * Builds a match bundle after checking access for each requested market.
 */
async function getMatchBundlePayload(matchId, user, sport = 'cricket', options = {}) {
  if (!matchId) return null;

  const mid = String(matchId);
  const isBroadcaster = Boolean(user?.isBroadcaster || options?.skipAuthCheck);

  if (sport === 'tennis') {
    const tennisMatches = dataCache.getTennisMatches();
    const tInfo = findMatchInfo(tennisMatches, mid);
    if (!isBroadcaster) {
      if (!guestMayViewMatch(tInfo, user)) {
        return { error: 'login_required', message: 'Live/upcoming match data requires login.', matchId: mid };
      }
      const isEnded = isEndedMatch(tInfo);
      const isFree = getSiteModeSync() === 'free';
      if (!isEnded && !isFree && !hasFeatureAccess(user, 'tennis')) {
        return { error: 'subscription_required', message: 'Tennis subscription required', code: 'SUBSCRIPTION_REQUIRED', requiredFeature: 'tennis', matchId: mid };
      }
    }
    let snap = await dataCache.getTennisSnapshot(mid, options.http && !isBroadcaster ? tInfo : null);
    if (!snap && process.env.INGESTION_ENABLED !== 'false') {
      try {
        const fetchWork = require('./scraper-tennisliveload').triggerImmediateTennisFetch?.(mid, {
          coldEnded: isEndedMatch(tInfo),
        });
        if (!isBroadcaster && fetchWork && typeof fetchWork.then === 'function') {
          await Promise.race([fetchWork, new Promise(resolve => setTimeout(resolve, 3500))]);
          const refetched = await dataCache.getTennisSnapshot(mid);
          if (refetched && !refetched.error) snap = refetched;
        }
      } catch { }
    }
    const attached = snap
      ? await getDefaultProviderTotalStore().attach(
        attachMatchMeta({ ...snap, sport: 'tennis' }, tInfo, false, undefined, user?.role),
        { matchId: mid, market: 'tennis', matchInfo: tInfo },
      )
      : null;
    return {
      matchId: mid,
      sport: 'tennis',
      cricket: attached,
      toss: null,
      session: null,
      crex: null,
      updatedAt: marketUpdatedAt(attached),
    };
  }

  const savedTossStore = getDefaultSavedTossStore();
  const cricketMatches = dataCache.getCricketMatches();
  const tossMatches = dataCache.getTossMatches();
  const matchInfo = findMatchInfo(cricketMatches, mid);
  const tossInfo = findMatchInfo(tossMatches, mid) || savedTossStore.getSummary(mid);
  // The public list can take a poll cycle to repopulate after restart. Return
  // only the archived list card here. Never infer entitlement to current
  // markets, toss or session data from the existence of a historical ID.
  const saved = sport === 'cricket' && (!matchInfo || isEndedMatch(matchInfo)) && endedMatchesCache.get(mid);
  const load = saved?.matchLoad;
  const marketSummary = load?.team1?.name && load?.team2?.name ? {
    matchId: mid, status: 'ended', inPlay: false,
    matchName: matchInfo?.matchName || `${load.team1.name} v ${load.team2.name}`,
    competitionName: matchInfo?.competitionName, startTime: matchInfo?.startTime,
    matchLoad: load, totalMatched: saved.totalMatched ?? load.totalMatched,
  } : null;
  if (!matchInfo && marketSummary && !cricketMatches?.length && !isBroadcaster) {
    return { matchId: mid, cricket: null, marketSummary, feedUnavailable: true };
  }

  // Access check
  if (!isBroadcaster) {
    const detailInfo = sport === 'toss' ? (tossInfo || matchInfo) : (matchInfo || tossInfo);
    if (!guestMayViewMatch(detailInfo, user)) {
      return { error: 'login_required', message: 'Live/upcoming match data requires login.', matchId: mid };
    }

    const isEnded = isEndedMatch(detailInfo);
    const isFree = getSiteModeSync() === 'free';
    const feature = sport === 'toss' ? 'toss' : sport === 'session' ? 'session' : 'cricket';
    if ((sport === 'session' || (!isEnded && !isFree)) && !hasFeatureAccess(user, feature)) {
      return { error: 'subscription_required', message: 'A subscription including this market is required', code: 'SUBSCRIPTION_REQUIRED', requiredFeature: feature, matchId: mid };
    }
  }

  // A toss detail subscription can arrive before the first background poll.
  const httpDetail = options.http && !isBroadcaster;
  const cricketDetail = !isBroadcaster && sport === 'cricket' && (httpDetail || isEndedMatch(matchInfo));
  const mayViewToss = isBroadcaster || getSiteModeSync() === 'free' || isEndedMatch(matchInfo) || isEndedMatch(tossInfo) || hasFeatureAccess(user, 'toss');
  const completedCricket = sport === 'cricket' && isEndedMatch(matchInfo);
  // The provider sometimes reuses a completed match ID for a next-day toss.
  // Don't wait for live auxiliary markets when opening the archived book.
  const openToss = !completedCricket && httpDetail && mayViewToss && tossInfo && !isEndedMatch(tossInfo);
  const tossDetail = !isBroadcaster && (sport === 'toss' || openToss) ? (tossInfo || matchInfo) : null;
  const sessionInfo = findMatchInfo(dataCache.getSessionMatches?.(), mid);
  let [cricketRaw, tossLiveRaw, sessionRaw] = await Promise.all([
    dataCache.getCricketSnapshot(mid, cricketDetail ? matchInfo : null),
    dataCache.getTossSnapshot(tossInfo?.matchId ?? mid, tossDetail).catch(() => null),
    dataCache.getSessionTrades(mid, httpDetail && !completedCricket ? sessionInfo : null).catch(() => null),
  ]);
  const start = providerStartTime(matchInfo);
  const differentFixture = value => {
    const other = providerStartTime(value);
    return completedCricket && start != null && other != null && other - start >= 12 * 3600000;
  };
  const savedToss = !tossLiveRaw || tossLiveRaw.error || differentFixture(tossLiveRaw) || differentFixture(tossInfo);
  const candidate = savedToss ? savedTossStore.getSnapshot(mid) : tossLiveRaw;
  const tossRaw = differentFixture(candidate) || (differentFixture(tossInfo) && !providerStartTime(candidate)) ? null : candidate;
  const relatedToss = differentFixture(tossInfo) ? null : tossInfo;
  const cachedCrex = dataCache.getCrexDetail(mid);

  let cricket = (!cricketRaw || cricketRaw.error)
    ? null
    : attachMatchMeta(cricketRaw, matchInfo, false, cachedCrex || matchInfo?.crex, user?.role);

  if (!cricket || (!sessionRaw || sessionRaw.error)) {
    const isEndedInfo = isEndedMatch(matchInfo);
    const needsPrimary = !cricket && Boolean(matchInfo) && !(sport === 'cricket' && isEndedInfo);
    const hasSessionListing = Boolean(sessionInfo);
    const needsSession = sport !== 'tennis' && (!sessionRaw || sessionRaw.error) && hasSessionListing;
    if (process.env.INGESTION_ENABLED !== 'false') {
      try {
        const tllWorker = require('./scraper-tennisliveload');
        let fetchWork = null;
        if (needsPrimary && sport === 'tennis' && typeof tllWorker.triggerImmediateTennisFetch === 'function') {
          fetchWork = tllWorker.triggerImmediateTennisFetch(mid, { coldEnded: isEndedInfo });
        } else if (needsPrimary && sport !== 'session' && typeof tllWorker.triggerImmediateMatchFetch === 'function') {
          fetchWork = tllWorker.triggerImmediateMatchFetch(mid, {
            notifySubscribers: true,
            skipOdds: isEndedInfo,
            skipToss: Boolean(tossDetail),
            coldEnded: isEndedInfo,
          });
        } else if (needsSession && typeof tllWorker.triggerImmediateSessionFetch === 'function') {
          fetchWork = tllWorker.triggerImmediateSessionFetch(mid, {
            notifySubscribers: true,
            coldEnded: isEndedInfo,
          });
        }
        // On direct/HTTP cold open (never block background socket broadcaster), wait up to 3.5s
        // for the missing snapshot so first load renders immediately without needing a refresh.
        if (!isBroadcaster && needsPrimary && fetchWork && typeof fetchWork.then === 'function') {
          await Promise.race([fetchWork, new Promise(resolve => setTimeout(resolve, 3500))]);
          const refetched = sport === 'tennis'
            ? await dataCache.getTennisSnapshot(mid)
            : await dataCache.getCricketSnapshot(mid);
          if (refetched && !refetched.error) {
            cricketRaw = refetched;
            cricket = attachMatchMeta(cricketRaw, matchInfo, false, cachedCrex || matchInfo?.crex, user?.role);
          }
        }
      } catch { }
    }
  }

  let toss = (!tossRaw || tossRaw.error)
    ? null
    : { ...attachMatchMeta(tossRaw, relatedToss || matchInfo, true), ...savedTossStore.getTossResult(mid, tossRaw, relatedToss) };

  [cricket, toss] = await Promise.all([
    getDefaultProviderTotalStore().attach(cricket, { matchId: mid, market: 'cricket', matchInfo }),
    getDefaultProviderTotalStore().attach(toss, { matchId: mid, market: 'toss', matchInfo: relatedToss || matchInfo }),
  ]);

  if (!mayViewToss) toss = null;
  let session = !sessionRaw || sessionRaw.error ? null : sessionRaw;
  let crex = cachedCrex || matchInfo?.crex || null;
  const mayViewCricket = isBroadcaster || (user && getSiteModeSync() === 'free') || isEndedMatch(matchInfo) || hasFeatureAccess(user, 'cricket');
  if (!mayViewCricket) { cricket = null; session = null; crex = null; }

  // Non-blocking: If detailed Crex scorecard is missing, fetch in background without delaying cricket odds/trades response
  if (mayViewCricket && (!crex || !crex.scorecard) && matchInfo) {
    triggerBackgroundCrexFetch(matchInfo, mid);
  }

  return {
    matchId: mid,
    cricket: filterFlowForViewer(cricket, user?.role),
    ...(!cricket && marketSummary && mayViewCricket ? { marketSummary } : {}),
    toss: filterFlowForViewer(toss, user?.role),
    session,
    crex,
    updatedAt: marketUpdatedAt(cricket || toss || session),
  };
}

const _pendingCrexBackgroundFetches = new Set();

function triggerBackgroundCrexFetch(matchInfo, matchId) {
  const mid = String(matchId);
  if (_pendingCrexBackgroundFetches.has(mid)) return;
  _pendingCrexBackgroundFetches.add(mid);

  setImmediate(async () => {
    try {
      const fullCrex = await getCrexForMatch(matchInfo, mid);
      if (fullCrex) {
        if (typeof dataCache.setCrexDetail === 'function') {
          dataCache.setCrexDetail(mid, fullCrex);
        }
        try {
          const socketService = require('./socketService');
          if (typeof socketService.broadcastCrexForMatch === 'function') {
            socketService.broadcastCrexForMatch(mid, fullCrex);
          }
        } catch { }
      }
    } catch (e) {
      // Quiet fail in background
    } finally {
      setTimeout(() => _pendingCrexBackgroundFetches.delete(mid), 3000);
    }
  });
}

async function getCrexForMatch(matchInfo, matchId = null) {
  try {
    let crexOverview = dataCache.getCrexOverview();
    if (!Array.isArray(crexOverview) || !crexOverview.length) {
      crexOverview = await crexService.getCrexOverview();
    }
    let matched = null;

    if (matchId && String(matchId).startsWith('crex-')) {
      const rawId = String(matchId).replace(/^crex-/, '');
      matched = crexOverview.find(cm => cm.crexMatchId === rawId || cm.slug === rawId);
    }

    if (!matched && matchInfo?.matchName) {
      matched = crexService.findCrexMatch(matchInfo.matchName, crexOverview, {
        startTime: matchInfo.startTime || matchInfo.openDate || matchInfo.marketStartTime,
        status: matchInfo.status,
        inPlay: matchInfo.inPlay,
      });
    }

    if (!matched) return null;
    if (matched.slug || matched.url) {
      const cachedDetail = dataCache.getCrexDetail(matched.crexMatchId || matched.slug || matchId);
      const detail = cachedDetail || await crexService.getCrexMatchDetail(matched.slug || matched.url);
      if (!detail) return matched;
      const scorecard = alignScorecardTeams(detail.scorecard, matchInfo?.matchName);
      return {
        ...matched,
        ...detail,
        scorecard: scorecard || detail.scorecard,
        tossText: detail.tossText || detail.scorecard?.tossText || null,
        isReversed: Boolean(matched.isReversed),
      };
    }
    return matched;
  } catch (e) {
    return null;
  }
}

module.exports = {
  getCricketMatchesPayload,
  getTossMatchesPayload,
  getTennisMatchesPayload,
  getSessionMatchesPayload,
  getMatchBundlePayload,
  getCrexForMatch,
  computeMatchLoad,
  computeTossLoad,
  normalizeSessionStatus,
  summarizeSessionData,
  alignScorecardTeams,
  findMatchInfo,
  attachMatchMeta,
  filterFlowForViewer,
};
