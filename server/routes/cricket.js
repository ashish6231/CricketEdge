const { paginateMatches } = require('../lib/pagination');
const fs = require('fs');
const path = require('path');
const express = require('express');
const router = express.Router();
const dataCache = require('../services/dataCache');
const { getDefaultProviderTotalStore } = require('../services/providerTotalStore');
const { getDefaultSavedTossStore } = require('../services/savedTossStore');
const { optionalAuth, requireFeatureSubscription, assertFeatureAccess, assertTelegramMembership } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/admin');
const prisma = require('../db/prisma');
const { getIo } = require('../socketInstance');
const { tossTeams, readPrediction, savePrediction } = require('../lib/tossPrediction');
const { filterMatchesForViewer, guestMayViewMatch, guestMayViewFromInfos, isEndedMatch } = require('../lib/guestMatchAccess');
const crexService = require('../services/crexService');
const matchPayloadService = require('../services/matchPayloadService');

// Persistent cache for completed/ended matches so their trades & amounts are served instantly (0ms)
const ENDED_MATCHES_CACHE_FILE = path.join(__dirname, '../data/ended_matches_cache.json');
const endedMatchesCache = new Map();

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
      const cachedDetail = dataCache.getCrexDetail(matched.crexMatchId || matched.slug);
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

function computeMatchLoad(snap, matchInfo) {
  if (!snap && !matchInfo) return null;
  const t1 = snap?.teamNames?.[0] || matchInfo?.team1 || matchInfo?.matchName?.split(' v ')?.[0] || 'Team 1';
  const t2 = snap?.teamNames?.[1] || matchInfo?.team2 || matchInfo?.matchName?.split(' v ')?.[1] || 'Team 2';

  const tr1 = snap?.teams?.[t1]?.trades || [];
  const tr2 = snap?.teams?.[t2]?.trades || [];

  // MatchDetail logic: trades.reduce((sum, t) => sum + (parseFloat(t.size) || 0), 0)
  const tradeVol1 = tr1.length > 0 ? tr1.reduce((sum, t) => sum + (parseFloat(t.size) || 0), 0) : 0;
  const tradeVol2 = tr2.length > 0 ? tr2.reduce((sum, t) => sum + (parseFloat(t.size) || 0), 0) : 0;

  const vol1 = tradeVol1 || snap?.teams?.[t1]?.totalBet || snap?.preMatchTotalBets?.team1 || snap?.preMatchVolume?.team1?.total || snap?.advancedMetrics?.team1?.totalVolume || matchInfo?.preMatchVolume?.team1?.total || 0;
  const vol2 = tradeVol2 || snap?.teams?.[t2]?.totalBet || snap?.preMatchTotalBets?.team2 || snap?.preMatchVolume?.team2?.total || snap?.advancedMetrics?.team2?.totalVolume || matchInfo?.preMatchVolume?.team2?.total || 0;
  let total = vol1 + vol2;

  let finalVol1 = vol1;
  let finalVol2 = vol2;
  if (finalVol1 === 0 && finalVol2 === 0 && (matchInfo?.totalMatched || 0) > 0) {
    finalVol1 = Math.round(matchInfo.totalMatched * 0.5);
    finalVol2 = Math.round(matchInfo.totalMatched * 0.5);
    total = matchInfo.totalMatched;
  }

  const pct1 = total > 0 ? Math.round((finalVol1 / total) * 100) : 50;
  const pct2 = total > 0 ? (100 - pct1) : 50;

  // MatchDetail logic: sortedTrades = [...trades].sort((a, b) => b.updatedAt - a.updatedAt); lastPrice = BACK price
  const sortedTrades1 = [...tr1].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const sortedTrades2 = [...tr2].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const backTrade1 = sortedTrades1.find(t => {
    const s = String(t.type || t.side || '').toLowerCase();
    return s === 'back' || s === 'b';
  });
  const backTrade2 = sortedTrades2.find(t => {
    const s = String(t.type || t.side || '').toLowerCase();
    return s === 'back' || s === 'b';
  });

  const getRunnerBack = (runnersList, teamName, idx) => {
    if (!Array.isArray(runnersList) || !runnersList.length) return null;
    if (teamName) {
      const tNorm = teamName.toLowerCase().replace(/[^a-z0-9]/g, '');
      const matched = runnersList.find(r => {
        const rNorm = String(r.runnerName || r.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        return rNorm && (tNorm.includes(rNorm) || rNorm.includes(tNorm));
      });
      if (matched) {
        return matched.back || matched.backPrice || matched.ex?.availableToBack?.[0]?.price || matched.price || null;
      }
    }
    const r = runnersList[idx];
    return r?.back || r?.backPrice || r?.ex?.availableToBack?.[0]?.price || r?.price || null;
  };

  const runnerBack1 = getRunnerBack(snap?.runners, t1, 0) || getRunnerBack(matchInfo?.runners, t1, 0);
  const runnerBack2 = getRunnerBack(snap?.runners, t2, 1) || getRunnerBack(matchInfo?.runners, t2, 1);

  const lastPrice1 = (backTrade1?.price && !isNaN(Number(backTrade1.price))) ? parseFloat(backTrade1.price) :
    (runnerBack1 && !isNaN(Number(runnerBack1))) ? parseFloat(runnerBack1) :
      (sortedTrades1[0]?.price && !isNaN(Number(sortedTrades1[0].price))) ? parseFloat(sortedTrades1[0].price) :
        (tr1[tr1.length - 1]?.price && !isNaN(Number(tr1[tr1.length - 1].price))) ? parseFloat(tr1[tr1.length - 1].price) :
          null;

  const lastPrice2 = (backTrade2?.price && !isNaN(Number(backTrade2.price))) ? parseFloat(backTrade2.price) :
    (runnerBack2 && !isNaN(Number(runnerBack2))) ? parseFloat(runnerBack2) :
      (sortedTrades2[0]?.price && !isNaN(Number(sortedTrades2[0].price))) ? parseFloat(sortedTrades2[0].price) :
        (tr2[tr2.length - 1]?.price && !isNaN(Number(tr2[tr2.length - 1].price))) ? parseFloat(tr2[tr2.length - 1].price) :
          null;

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

// ──── Cricket ────

function upstreamUnavailable(res, data) {
  const detail = String(data?.error || 'Live match data is temporarily unavailable. Please try again shortly.')
    .replace(/tennisliveload\.com/gi, 'live feed');
  return res.status(503).json({
    detail,
    code: 'SERVICE_UNAVAILABLE',
  });
}

function asMatchList(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.matches)) return data.matches;
  return [];
}

function findMatchInfo(matchesData, matchId) {
  const matches = asMatchList(matchesData);
  const id = String(matchId);
  return matches.find(m => String(m.matchId) === id || String(m.marketId) === id) || null;
}

function attachMatchMeta(data, matchInfo, isToss = false, role) {
  const startTime = matchInfo?.startTime ?? matchInfo?.openDate ?? matchInfo?.marketStartTime ?? matchInfo?.eventDate;
  return matchPayloadService.attachMatchMeta(data, matchInfo && { ...matchInfo, startTime }, isToss, undefined, role);
}

router.get('/cricket/matches', optionalAuth, assertTelegramMembership, async (req, res) => {
  await dataCache.noteHttpView?.('cricket');
  const payload = await matchPayloadService.getCricketMatchesPayload(req.user);
  res.set('Cache-Control', 'private, no-store');
  res.vary('Authorization');
  res.vary('x-telegram-token');
  res.json(paginateMatches(payload, req.query));
});

const { createResearchStore } = require('../services/cricketResearch');
for (const sport of ['cricket', 'tennis', 'toss']) {
  const research = createResearchStore(prisma, sport);
  router.get(`/${sport}/match/:matchId/research`, requireAdmin, async (req,res) => {
    const { matchId } = req.params;
    try {
      const matches = sport === 'toss' ? dataCache.getTossMatches()
        : sport === 'tennis' ? await dataCache.getTennisMatches() : await dataCache.getCricketMatches();
      const info = findMatchInfo(matches, matchId) || (sport === 'toss' && getDefaultSavedTossStore().getSummary(matchId));
      const id = sport === 'toss' ? String(info?.matchId ?? matchId) : matchId;
      // Archived toss details can share an ID with a newly scheduled market.
      const start = sport === 'toss' && /^\d{13}$/.test(req.query?.startMs)
        ? Number(req.query.startMs) : info?.startTime;
      const history = await research.history(id, start);
      res.set('Cache-Control','private, no-store');
      res.json(history);
    } catch (err) {
      console.warn('[MarketResearch] Read failed', sport, err.code || err.name);
      res.status(503).json({message:'Snapshot history temporarily unavailable'});
    }
  });
}

router.get('/cricket/match/:matchId', optionalAuth, assertTelegramMembership, async (req, res) => {
  const matchId = req.params.matchId;

  const matches = await dataCache.getCricketMatches();
  const matchInfo = findMatchInfo(matches, matchId);
  if (!guestMayViewMatch(matchInfo, req.user)) {
    return res.status(401).json({ error: 'login_required', message: 'Live/upcoming match data requires login.', matchId });
  }
  const isEnded = isEndedMatch(matchInfo);
  if (!isEnded && !assertFeatureAccess(req, res, 'cricket')) return;
  let data = null;
  try {
    data = await dataCache.getCricketSnapshot(matchId, matchInfo);
  } catch (e) {
    data = null;
  }
  if (!data) return upstreamUnavailable(res, { error: 'No data returned from upstream' });
  if (data?.error) {
    return upstreamUnavailable(res, data);
  }
  const crex = await getCrexForMatch(matchInfo, matchId);
  const snapshot = { ...data, sport: 'cricket', ...(crex && { crex }) };
  const responseData = await getDefaultProviderTotalStore().attach(attachMatchMeta(snapshot, matchInfo, false, req.user?.role),
    { matchId, market: 'cricket', matchInfo });
  res.set('Cache-Control', 'private, no-store');
  res.json(matchPayloadService.filterFlowForViewer(responseData, req.user?.role));
});

/** One request for MatchDetail poll — cricket + toss + session (single auth). */
router.get('/cricket/match/:matchId/bundle', optionalAuth, assertTelegramMembership, async (req, res) => {
  const matchId = req.params.matchId;
  const payload = await matchPayloadService.getMatchBundlePayload(matchId, req.user, 'cricket', { http: true });
  if (!payload) {
    return res.status(404).json({ error: 'Match not found', matchId });
  }
  if (payload.error === 'login_required') {
    return res.status(401).json(payload);
  }
  if (payload.error === 'subscription_required') {
    return res.status(403).json(payload);
  }
  res.set('Cache-Control', 'private, no-store');
  res.json(payload);
});

router.get('/cricket/match/:matchId/crex', optionalAuth, assertTelegramMembership, async (req, res) => {
  const matchId = req.params.matchId;
  const cachedCrex = dataCache.getCrexDetail(matchId);
  const matches = dataCache.getCricketMatches();
  const matchInfo = findMatchInfo(matches, matchId);
  if (!guestMayViewMatch(matchInfo, req.user)) {
    return res.status(401).json({ error: 'login_required', message: 'Live/upcoming match data requires login.', matchId });
  }
  if (!isEndedMatch(matchInfo) && !assertFeatureAccess(req, res, 'cricket')) return;
  if (cachedCrex) return res.json({ matchId, crex: cachedCrex });
  const crex = await getCrexForMatch(matchInfo, matchId);
  res.json({ matchId, crex: crex || null });
});

function extractTossOdds(trades, fallback = null) {
  if (!Array.isArray(trades) || trades.length === 0) return fallback;
  // Coin toss odds are strictly 50-50 market odds (around 1.70 to 2.30).
  // Any trade outside this range (like 1.01, 1.10, 1.50, 100) is a match winner trade.
  const tossTrades = trades.filter(t => {
    const p = parseFloat(t.price);
    return !isNaN(p) && p >= 1.70 && p <= 2.30;
  });
  if (tossTrades.length > 0) {
    const sorted = [...tossTrades].sort((a, b) => b.updatedAt - a.updatedAt);
    return parseFloat(sorted[0].price);
  }
  const broader = trades.filter(t => {
    const p = parseFloat(t.price);
    return !isNaN(p) && p >= 1.60 && p <= 2.40;
  });
  if (broader.length > 0) {
    const sorted = [...broader].sort((a, b) => b.updatedAt - a.updatedAt);
    return parseFloat(sorted[0].price);
  }
  return fallback;
}

function computeTossLoad(snap, matchInfo) {
  if (!snap && !matchInfo) return null;
  const t1 = snap?.teamNames?.[0] || matchInfo?.team1 || matchInfo?.matchName?.split(' v ')?.[0] || 'Team 1';
  const t2 = snap?.teamNames?.[1] || matchInfo?.team2 || matchInfo?.matchName?.split(' v ')?.[1] || 'Team 2';

  const tr1 = snap?.teams?.[t1]?.trades || snap?.teams?.[snap?.teamNames?.[0]]?.trades || [];
  const tr2 = snap?.teams?.[t2]?.trades || snap?.teams?.[snap?.teamNames?.[1]]?.trades || [];

  // MatchDetail graph logic: trades.reduce((sum, t) => sum + (parseFloat(t.size) || 0), 0)
  const tradeVol1 = tr1.length > 0 ? tr1.reduce((sum, t) => sum + (parseFloat(t.size) || 0), 0) : 0;
  const tradeVol2 = tr2.length > 0 ? tr2.reduce((sum, t) => sum + (parseFloat(t.size) || 0), 0) : 0;

  const vol1 = tradeVol1 || snap?.teams?.[t1]?.totalBet || snap?.teams?.[snap?.teamNames?.[0]]?.totalBet || snap?.preMatchTotalBets?.team1 || snap?.preMatchVolume?.team1?.total || snap?.advancedMetrics?.team1?.totalVolume || matchInfo?.preMatchVolume?.team1?.total || 0;
  const vol2 = tradeVol2 || snap?.teams?.[t2]?.totalBet || snap?.teams?.[snap?.teamNames?.[1]]?.totalBet || snap?.preMatchTotalBets?.team2 || snap?.preMatchVolume?.team2?.total || snap?.advancedMetrics?.team2?.totalVolume || matchInfo?.preMatchVolume?.team2?.total || 0;
  const total = vol1 + vol2;

  const pct1 = total > 0 ? Math.round((vol1 / total) * 100) : 50;
  const pct2 = total > 0 ? (100 - pct1) : 50;

  // Filter strictly for true coin-toss trades (1.70 to 2.30)
  const tossTrades1 = tr1.filter(t => { const p = parseFloat(t.price); return !isNaN(p) && p >= 1.70 && p <= 2.30; });
  const tossTrades2 = tr2.filter(t => { const p = parseFloat(t.price); return !isNaN(p) && p >= 1.70 && p <= 2.30; });

  const sortedTrades1 = [...tossTrades1].sort((a, b) => b.updatedAt - a.updatedAt);
  const sortedTrades2 = [...tossTrades2].sort((a, b) => b.updatedAt - a.updatedAt);

  const fallbackOdds1 = snap?.syntheticSupport?.teamA?.averageOdds ? parseFloat(snap.syntheticSupport.teamA.averageOdds.toFixed(2)) : (snap?.runners?.[0]?.price && snap.runners[0].price >= 1.60 && snap.runners[0].price <= 2.40 ? snap.runners[0].price : null);
  const fallbackOdds2 = snap?.syntheticSupport?.teamB?.averageOdds ? parseFloat(snap.syntheticSupport.teamB.averageOdds.toFixed(2)) : (snap?.runners?.[1]?.price && snap.runners[1].price >= 1.60 && snap.runners[1].price <= 2.40 ? snap.runners[1].price : null);

  const lastPrice1 = extractTossOdds(tr1, fallbackOdds1);
  const lastPrice2 = extractTossOdds(tr2, fallbackOdds2);

  let trend1 = 'up';
  if (sortedTrades1.length >= 2) {
    const last = parseFloat(sortedTrades1[0].price) || 0;
    const prev = parseFloat(sortedTrades1.find(t => t.price !== sortedTrades1[0].price)?.price) || last;
    if (last < prev) trend1 = 'down';
  }
  let trend2 = 'up';
  if (sortedTrades2.length >= 2) {
    const last = parseFloat(sortedTrades2[0].price) || 0;
    const prev = parseFloat(sortedTrades2.find(t => t.price !== sortedTrades2[0].price)?.price) || last;
    if (last < prev) trend2 = 'down';
  }

  return {
    team1: {
      name: t1,
      money: vol1,
      percent: pct1,
      odds: lastPrice1,
      trend: trend1,
    },
    team2: {
      name: t2,
      money: vol2,
      percent: pct2,
      odds: lastPrice2,
      trend: trend2,
    },
    totalMatched: total,
  };
}

router.get('/toss/matches', optionalAuth, assertTelegramMembership, async (req, res) => {
  await dataCache.noteHttpView?.('toss');
  const payload = await matchPayloadService.getTossMatchesPayload();
  const filtered = filterMatchesForViewer(payload.matches, req.user);
  res.set('Cache-Control', 'private, no-store');
  res.vary('Authorization');
  res.vary('x-telegram-token');
  res.json(paginateMatches({
    total: filtered.length,
    matches: filtered,
    competitions: payload.competitions,
    updatedAt: payload.updatedAt,
  }, req.query));
});

function tossContext(req, res, next) {
  const matchId = String(req.params.matchId);
  const savedTossStore = getDefaultSavedTossStore();
  const tossMatches = dataCache.getTossMatches();
  const cricketMatches = dataCache.getCricketMatches();
  const tossInfo = findMatchInfo(tossMatches, matchId) || savedTossStore.getSummary(matchId);
  const cricketInfo = findMatchInfo(cricketMatches, matchId);
  const isEnded = isEndedMatch(tossInfo) || isEndedMatch(cricketInfo);
  if (!guestMayViewFromInfos(req.user, [tossInfo, cricketInfo])) {
    return res.status(401).json({ error: 'login_required', message: 'Live/upcoming toss data requires login.', matchId });
  }
  if (!isEnded && !assertFeatureAccess(req, res, 'toss')) return;
  // The list also accepts marketId links, but provider snapshots use matchId.
  const canonicalId = String(tossInfo?.matchId ?? cricketInfo?.matchId ?? matchId);
  const coldStart = !asMatchList(tossMatches).length && /^\d{1,16}$/.test(canonicalId);
  res.locals.toss = { matchId: canonicalId, savedTossStore, tossInfo, cricketInfo, coldStart };
  next();
}

// Scorecard enrichment is optional. One slow lookup must not delay all
// clients waiting for the already available exchange data.
const pendingTossScores = new Map();
async function tossScorecard(info, id) {
  const cached = dataCache.getCrexDetail(id);
  if (cached) return cached;
  if (!pendingTossScores.has(id)) {
    pendingTossScores.set(id, getCrexForMatch(info, id).finally(() => pendingTossScores.delete(id)));
  }
  let timer;
  try {
    return await Promise.race([pendingTossScores.get(id), new Promise(resolve => {
      timer = setTimeout(() => resolve(null), 350);
    })]);
  } finally { clearTimeout(timer); }
}

async function tossSnapshot({ matchId, savedTossStore, tossInfo, cricketInfo, coldStart }, refresh = false) {
  let data = null;
  try {
    const info = tossInfo || cricketInfo || (coldStart ? { matchId } : null);
    data = await dataCache.getTossSnapshot(matchId, refresh ? info : null);
  } catch (e) {
    data = null;
  }
  if (!data || data.error) {
    data = savedTossStore.getSnapshot(matchId) || data;
  }
  return data;
}

// Keep picks separate from live market updates and historical results.
async function tossPrediction(req, res) {
  res.set('Cache-Control', 'private, no-store');
  const context = res.locals.toss;
  const { matchId } = context;
  if (!/^[\w.-]{1,128}$/.test(matchId)) return res.status(400).json({ message: 'Invalid toss ID' });
  try {
    const snapshot = await tossSnapshot(context);
    const teams = tossTeams(snapshot?.error ? null : snapshot, context.tossInfo);
    if (req.method !== 'PATCH') {
      return res.json(await readPrediction(prisma, matchId, teams));
    }
    if (teams.length !== 2) return res.status(409).json({ message: 'Waiting for both toss teams.' });
    const winnerName = req.body?.winnerName;
    if (winnerName !== null && !teams.includes(winnerName)) {
      return res.status(400).json({ message: 'Select one of the current toss teams.' });
    }
    const pick = await savePrediction(prisma, matchId, teams, winnerName, req.user, req.ip);
    // The socket carries only an invalidation. Reading the pick requires toss access.
    getIo()?.emit('toss:prediction-changed', { matchId });
    return res.json(pick);
  } catch {
    return res.status(503).json({ message: 'Could not sync the toss prediction. Please retry.' });
  }
}

router.get('/toss/match/:matchId/prediction', optionalAuth, assertTelegramMembership, tossContext, tossPrediction);
router.patch('/toss/match/:matchId/prediction', requireAdmin, tossContext, tossPrediction);

router.get('/toss/match/:matchId', optionalAuth, assertTelegramMembership, tossContext, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { matchId, savedTossStore, tossInfo, cricketInfo } = res.locals.toss;
  const data = await tossSnapshot(res.locals.toss, true);

  if (!data || data.error) {
    const status = (data?.upstreamStatus === 404 || data?.notFound || !data) ? 404 : 502;
    return res.status(status).json({ error: data?.error || 'No toss data available for this match', matchId });
  }

  const matchInfo = tossInfo || cricketInfo || { matchId, matchName: data.matchName || (data.teamNames ? data.teamNames.join(' v ') : null) };
  const meta = await getDefaultProviderTotalStore().attach(attachMatchMeta({ ...data }, matchInfo, true),
    { matchId, market: 'toss', matchInfo });
  if (tossInfo?.marketId != null) meta.marketId = tossInfo.marketId;
  Object.assign(meta, savedTossStore.getTossResult(matchId, data, tossInfo));
  try {
    const crex = await tossScorecard(matchInfo, matchId);
    if (crex) {
      meta.crex = crex;
      meta.tossText = meta.tossText || crex.scorecard?.tossText || crex.tossText || (crex.scorecard?.statusEquation && /opt|chose|elected|toss/i.test(crex.scorecard.statusEquation) ? crex.scorecard.statusEquation : null);
    }
  } catch (e) { }

  res.json(matchPayloadService.filterFlowForViewer(meta, req.user?.role));
});

router.get('/session/matches', optionalAuth, assertTelegramMembership, async (req, res) => {
  await dataCache.noteHttpView?.('session');
  const payload = await matchPayloadService.getSessionMatchesPayload();
  const filtered = filterMatchesForViewer(payload.matches, req.user);
  res.set('Cache-Control', 'private, no-store');
  res.vary('Authorization');
  res.vary('x-telegram-token');
  res.json(paginateMatches({ ...payload, total: filtered.length, matches: filtered }, req.query));
});

router.get('/session/trades/:matchId', optionalAuth, assertTelegramMembership, async (req, res) => {
  const matchId = req.params.matchId;
  const [sessionMatches, cricketMatches] = await Promise.all([
    dataCache.getSessionMatches(),
    dataCache.getCricketMatches(),
  ]);
  const sessionInfo = findMatchInfo(sessionMatches, matchId);
  const cricketInfo = findMatchInfo(cricketMatches, matchId);

  if (!guestMayViewFromInfos(req.user, [sessionInfo, cricketInfo])) {
    return res.status(401).json({ error: 'login_required', message: 'Live/upcoming match data requires login.', matchId });
  }
  if (!assertFeatureAccess(req, res, 'session')) return;
  let data = await dataCache.getSessionTrades(matchId, sessionInfo || cricketInfo);
  if (process.env.INGESTION_ENABLED !== 'false' && sessionInfo && !data?.trades?.length && !data?.availableMarkets?.length && !data?.odds?.length && !data?.markets) {
    const fresh = await require('../services/scraper-tennisliveload').triggerImmediateSessionFetch(matchId);
    if (fresh) data = fresh;
  }
  if (!data || data.error) {
    const status = (data?.upstreamStatus === 404 || data?.notFound || !data) ? 404 : 502;
    return res.status(status).json({ error: data?.error || 'No session data', matchId });
  }
  res.set('Cache-Control', 'private, no-store');
  const fixture = sessionInfo || cricketInfo;
  res.json(fixture ? { ...data, status: fixture.status, inPlay: fixture.inPlay } : data);
});

router.get('/cricket/odds/:matchId', requireFeatureSubscription('cricket'), assertTelegramMembership, async (req, res) => {
  // This is an in-memory snapshot read. Keep it fresh on every 5-second client
  // request while returning only the tiny odds projection over the network.
  const data = await dataCache.getCricketSnapshot(req.params.matchId);
  if (data?.error) return res.json({ error: data.error });
  const parsed = _extractOddsFromSnapshot(data);
  if (!parsed) return res.json({ error: 'Odds unavailable' });
  res.set('Cache-Control', 'private, max-age=4, stale-while-revalidate=1');
  res.json({
    matchId: req.params.matchId,
    teamNames: parsed?.teamNames || [],
    odds: parsed?.odds || {},
    updatedAt: new Date().toISOString(),
  });
});
const _oddsCache = new Map();
const ODDS_FRESH_TTL = 2500;
const ODDS_SWR_TTL = 30 * 60 * 1000; // 30 minutes SWR

function _extractOddsFromSnapshot(data) {
  if (!data || data.error) return null;
  const teams = data.teams || {};
  const odds = {};
  for (const [teamName, teamData] of Object.entries(teams)) {
    const trades = teamData.trades || [];
    if (!trades.length) {
      odds[teamName] = { back: null, lay: null };
      continue;
    }
    let latestBack = null;
    let latestBackTs = -1;
    let latestLay = null;
    let latestLayTs = -1;
    for (let i = trades.length - 1; i >= 0; i--) {
      const t = trades[i];
      const ts = t.updatedAt || 0;
      if (t.type === 'back' && ts > latestBackTs) {
        latestBack = t.price;
        latestBackTs = ts;
      } else if (t.type === 'lay' && ts > latestLayTs) {
        latestLay = t.price;
        latestLayTs = ts;
      }
    }
    odds[teamName] = { back: latestBack, lay: latestLay };
  }
  return { teamNames: data.teamNames || [], odds };
}

async function _getOrFetchOdds(id) {
  const now = Date.now();
  const cached = _oddsCache.get(id);
  if (cached && (now - cached.ts) < ODDS_FRESH_TTL) {
    return cached.data;
  }
  if (cached && (now - cached.ts) < ODDS_SWR_TTL) {
    // SWR: return immediately and refresh in background
    if (!cached.refreshing) {
      cached.refreshing = true;
      dataCache.getCricketSnapshot(id).then(data => {
        const parsed = _extractOddsFromSnapshot(data);
        if (parsed) _oddsCache.set(id, { data: parsed, ts: Date.now(), refreshing: false });
        else _oddsCache.set(id, { ...cached, ts: Date.now(), refreshing: false });
      }).catch(() => {
        const c = _oddsCache.get(id);
        if (c) c.refreshing = false;
      });
    }
    return cached.data;
  }

  const data = await dataCache.getCricketSnapshot(id);
  const parsed = _extractOddsFromSnapshot(data);
  if (parsed) {
    _oddsCache.set(id, { data: parsed, ts: Date.now(), refreshing: false });
  }
  return parsed;
}

router.get('/cricket/odds-bulk', requireFeatureSubscription('cricket'), assertTelegramMembership, async (req, res) => {
  const matchIds = req.query.ids ? String(req.query.ids).split(',').map(id => id.trim()).filter(Boolean) : [];
  if (!matchIds.length) return res.status(400).json({ error: 'No match IDs provided' });
  if (matchIds.length > 50) return res.status(400).json({ error: 'Maximum 50 match IDs allowed per request' });

  const results = {};
  await Promise.all(matchIds.map(async (id) => {
    const odds = await _getOrFetchOdds(id);
    if (odds) results[id] = odds;
  }));

  res.json(results);
});

// ──── Full Data Dump (Debug / Admin Only) ────

router.get(['/cricket/all-data', '/cricket/full'], requireAdmin, async (req, res) => {
  const includeSnapshots = req.query.snapshots !== 'false' && req.query.include_snapshots !== 'false';
  res.json(await dataCache.getCricketFullData(includeSnapshots));
});

// ──── Tennis ────

router.get('/tennis/matches', optionalAuth, assertTelegramMembership, async (req, res) => {
  await dataCache.noteHttpView?.('tennis');
  const payload = await matchPayloadService.getTennisMatchesPayload();
  const filtered = filterMatchesForViewer(payload.matches, req.user);
  res.set('Cache-Control', 'private, no-store');
  res.vary('Authorization');
  res.vary('x-telegram-token');
  res.json({
    total: filtered.length,
    matches: filtered,
    updatedAt: payload.updatedAt,
  });
});

router.get('/tennis/match/:matchId', optionalAuth, assertTelegramMembership, async (req, res) => {
  const matchId = req.params.matchId;
  const matches = await dataCache.getTennisMatches();
  const matchInfo = findMatchInfo(matches, matchId);
  if (!guestMayViewMatch(matchInfo, req.user)) {
    return res.status(401).json({ error: 'login_required', message: 'Live/upcoming match data requires login.', matchId });
  }
  const isEnded = isEndedMatch(matchInfo);
  if (!isEnded && !assertFeatureAccess(req, res, 'tennis')) return;
  let data = await dataCache.getTennisSnapshot(matchId, matchInfo);
  if (!data && process.env.INGESTION_ENABLED !== 'false') {
    try {
      const fetchWork = require('../services/scraper-tennisliveload').triggerImmediateTennisFetch?.(matchId, {
        coldEnded: isEnded,
      });
      if (fetchWork && typeof fetchWork.then === 'function') {
        await Promise.race([fetchWork, new Promise(resolve => setTimeout(resolve, 3500))]);
        data = await dataCache.getTennisSnapshot(matchId);
      }
    } catch { }
  }
  if (!data) return upstreamUnavailable(res, { error: 'No data returned from upstream' });
  if (data?.error) return upstreamUnavailable(res, data);

  const responseData = await getDefaultProviderTotalStore().attach(
    attachMatchMeta({ ...data, sport: 'tennis' }, matchInfo, false, req.user?.role),
    { matchId, market: 'tennis', matchInfo },
  );
  res.set('Cache-Control', 'private, no-store');
  res.json(responseData);
});

// ──── Live Odds ────

router.get('/live-odds/:matchId', requireFeatureSubscription('cricket'), assertTelegramMembership, async (req, res) => {
  res.json(await dataCache.getLiveOdds(req.params.matchId));
});

module.exports = router;
