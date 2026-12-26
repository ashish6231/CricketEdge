/**
 * services/dataCache.js
 * Unified Facade for Layer 3 (Storage) and Layer 4 (API-Broadcast).
 * 
 * Replaces the old duplicate background pollers and raw scraper calls.
 * Lists use cached snapshots. Active detail reads can refresh stale markets.
 */

const normalizer = require('./normalizer/normalizer');

let _lastUpdatedAt = Date.now();

function start() {
  console.log('ℹ️  [dataCache] unified facade active — background ingestion handled by Layer 1 & 2 pipeline.');
}

function stop() {
  // No-op: Background ingestion workers are cleanly managed by server/index.js
}

function getCricketMatches() {
  return normalizer.getCricketMatches();
}

function getTossMatches() {
  return normalizer.getTossMatches();
}

function getSessionMatches() {
  return normalizer.getSessionMatches();
}

function getTennisMatches() {
  return normalizer.getTennisMatches();
}

function getCricketMatchesUpdatedAt() {
  return normalizer.getCricketMatchesUpdatedAt ? normalizer.getCricketMatchesUpdatedAt() : new Date().toISOString();
}

function getTossMatchesUpdatedAt() {
  return normalizer.getTossMatchesUpdatedAt ? normalizer.getTossMatchesUpdatedAt() : new Date().toISOString();
}

function getSessionMatchesUpdatedAt() {
  return normalizer.getSessionMatchesUpdatedAt ? normalizer.getSessionMatchesUpdatedAt() : new Date().toISOString();
}

function getTennisMatchesUpdatedAt() {
  return normalizer.getTennisMatchesUpdatedAt ? normalizer.getTennisMatchesUpdatedAt() : new Date().toISOString();
}

const { isEndedMatch } = require('../shared/matchStatus');
const { createLiveRefresh } = require('./liveSnapshot');
const refreshLive = createLiveRefresh({
  fetch(sport, id, fixture) {
    const worker = require('./scraper-tennisliveload');
    if (worker.session && !worker.session.isSingletonLeader()) return;
    if (sport === 'tennis') return worker.triggerImmediateTennisFetch(id, { fixture, includeOdds: true });
    if (sport === 'session') return worker.triggerImmediateSessionFetch(id);
    return worker.triggerImmediateMatchFetch(id, { skipToss: true, skipSession: true });
  },
});

function noteHttpView(sport, id) {
  if (process.env.INGESTION_ENABLED !== 'false') {
    return require('./scraper-tennisliveload').noteHttpView?.(sport, id);
  }
}

async function readMarket(sport, matchId, info) {
  const id = String(matchId);
  const field = sport === 'session' ? 'session' : 'cricket';
  const read = () => normalizer.getMatchBundle(id)?.[field] || null;
  const active = info && !isEndedMatch(info) && String(info.matchId || info.id) === id;
  if (!read() || active) await normalizer.syncCachedBundle(id);
  const cached = read();
  if (!active || process.env.INGESTION_ENABLED === 'false') return cached;
  noteHttpView(sport, id);
  // The existing cold-open path handles missing markets and completed fixtures.
  if (!cached || cached.error) return cached;
  await refreshLive(sport, id, info, cached);
  return read() || cached;
}

const { createCompletedRefresh, staleCompleted } = require('./completedCricket');
const refreshCompleted = createCompletedRefresh({
  fetchSnapshot: id => require('./scraper-tennisliveload').adapter.getSnapshot(id),
  async ingest(id, data) {
    await normalizer.processIngestJob({ data: { source:'tll', type:'cricket:snapshot', matchId:id, data } });
    return normalizer.getMatchBundle(id)?.cricket;
  },
});

async function getCricketSnapshot(matchId, detailInfo = null) {
  const cached = await readMarket('cricket', matchId, detailInfo);
  if (!detailInfo || !staleCompleted(detailInfo, cached)) return cached;
  await normalizer.syncCachedBundle(matchId, { force:true });
  const current = normalizer.getMatchBundle(matchId)?.cricket || cached;
  if (process.env.INGESTION_ENABLED === 'false') return current;
  return refreshCompleted(String(matchId), detailInfo, current);
}

const { createTossDetailRefresh } = require('./tossSnapshotRefresher');
const cachedToss = id => normalizer.getMatchBundle(id)?.toss || null;
const refreshTossDetail = createTossDetailRefresh({
  readCached: cachedToss,
  fetchSnapshot: id => require('./scraper-tennisliveload').adapter.getTossSnapshot(id),
  ingestSnapshot: (matchId, data) => normalizer.processIngestJob({
    data: { source: 'tll', type: 'toss:snapshot', matchId, data, observedAt: Date.now() },
  }),
});

async function getTossSnapshot(matchId, detailInfo = null) {
  const id = String(matchId);
  if (detailInfo || !cachedToss(id)) await normalizer.syncCachedBundle(id);
  if (detailInfo && (!cachedToss(id) || cachedToss(id).error || !isEndedMatch(detailInfo))) {
    await normalizer.syncTossSnapshot(id);
  }
  const cached = cachedToss(id);
  // Listing every fixture and broadcasting updates must remain cache-only.
  if (!detailInfo || process.env.INGESTION_ENABLED === 'false') return cached;
  if (!cached || cached.error) {
    const saved = require('./savedTossStore').getDefaultSavedTossStore().getSnapshot(id);
    if (saved) return saved;
  }
  return refreshTossDetail(id, detailInfo, cached);
}

function getSessionTrades(matchId, detailInfo = null) {
  return readMarket('session', matchId, detailInfo);
}

function getTennisSnapshot(matchId, detailInfo = null) {
  return readMarket('tennis', matchId, detailInfo);
}

async function getLiveOdds(matchId) {
  const bundle = normalizer.getMatchBundle(matchId);
  return bundle?.cricket?.odds || null;
}

function getCrexOverview() {
  return normalizer.getCrexOverview();
}

function getCrexDetail(matchId) {
  const bundle = normalizer.getMatchBundle(matchId);
  return bundle?.crex || null;
}

function setCrexDetail(matchId, detail) {
  normalizer.setCrexDetail(matchId, detail);
}

function getLastUpdatedAt() {
  return _lastUpdatedAt;
}

function isWarmedUp() {
  return normalizer.getCricketMatches().length > 0 || normalizer.getCrexOverview().length > 0;
}

async function getCricketFullData(includeSnapshots = true) {
  const matches = getCricketMatches();
  const result = {
    total_matches: Array.isArray(matches) ? matches.length : 0,
    scraped_at: new Date().toISOString(),
    matches: [],
  };
  if (!Array.isArray(matches)) return result;
  result.matches = await Promise.all(matches.map(async match => {
    const matchData = { match_info: match };
    if (includeSnapshots) {
      const mid = match.id || match.matchId;
      const snapshot = await getCricketSnapshot(mid);
      if (snapshot && !snapshot.error) matchData.snapshot = snapshot;
      else if (snapshot?.error) matchData.snapshot_error = snapshot.error;
    }
    return matchData;
  }));
  return result;
}

module.exports = {
  noteHttpView,
  warmCricketSnapshots: ids => normalizer.syncCachedBundles(ids),
  start,
  stop,
  getCricketMatches,
  getTossMatches,
  getSessionMatches,
  getTennisMatches,
  getCricketSnapshot,
  getTossSnapshot,
  getSessionTrades,
  getTennisSnapshot,
  getLiveOdds,
  getCrexOverview,
  getCrexDetail,
  setCrexDetail,
  getCricketFullData,
  getLastUpdatedAt,
  isWarmedUp,
  getCricketMatchesUpdatedAt,
  getTossMatchesUpdatedAt,
  getSessionMatchesUpdatedAt,
  getTennisMatchesUpdatedAt,
};
