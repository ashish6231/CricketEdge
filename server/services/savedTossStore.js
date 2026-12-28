const fs = require('node:fs');
const path = require('node:path');
const { getTossMarketSummary } = require('../utils/tossMarketSummary.mjs');
const { isEndedMatch } = require('../shared/matchStatus');
const { cleanTossSnapshot } = require('./liveSnapshot');

const DEFAULT_DATASET_FILE = path.join(__dirname, '../data/toss_dataset.json');
const DEFAULT_VERIFIED_FILE = path.join(__dirname, '../data/verified_toss_results.json');
const DEFAULT_ENDED_CACHE_FILE = path.join(__dirname, '../data/ended_toss_cache.json');

const validSnapshot = (snap) => Boolean(
  snap && typeof snap === 'object' && !snap.error
  && ((Array.isArray(snap.teamNames) && snap.teamNames.length >= 2) || (snap.teams && Object.keys(snap.teams).length >= 2)),
);

function parseTimestamp(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function createSavedTossStore({
  datasetFile = DEFAULT_DATASET_FILE,
  verifiedResultsFile = DEFAULT_VERIFIED_FILE,
  endedCacheFile = DEFAULT_ENDED_CACHE_FILE,
  persistDefaultInTests = false,
} = {}) {
  const entries = new Map();
  const endedEntries = new Map();
  const verifiedById = new Map();
  let initialized = false;
  let writeChain = Promise.resolve();

  const shouldPersistEndedCache = Boolean(
    endedCacheFile
    && (persistDefaultInTests || endedCacheFile !== DEFAULT_ENDED_CACHE_FILE || (!process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== 'test')),
  );

  function loadVerifiedResults() {
    if (!verifiedResultsFile || !fs.existsSync(verifiedResultsFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(verifiedResultsFile, 'utf8'));
      const list = Array.isArray(raw?.matches) ? raw.matches : Array.isArray(raw) ? raw : [];
      for (const row of list) {
        const id = String(row?.matchId || '').trim();
        if (!id || row.verification !== 'verified') continue;
        verifiedById.set(id, {
          actualWinner: row.actualWinner || row.publishedWinner || null,
          tossText: row.resultText || null,
        });
      }
    } catch (err) {
      console.warn('[SavedTossStore] Failed to load verified toss results:', err.message);
    }
  }

  // Only toss-market sources may supply actualWinner. A cricket fixture has a separate winner.
  function getTossResult(matchId, snapshot, tossInfo) {
    ensureInitialized();
    const verified = verifiedById.get(String(matchId));
    const actualWinner = verified?.actualWinner || snapshot?.actualWinner || tossInfo?.actualWinner;
    const tossText = verified?.tossText || snapshot?.tossText || tossInfo?.tossText;
    return { ...(actualWinner ? { actualWinner } : {}), ...(tossText ? { tossText } : {}) };
  }

  function buildEntry(record, source) {
    const id = String(record?.matchId || record?.id || '').trim();
    const snap = cleanTossSnapshot(record?.snapshot);
    if (!id || !validSnapshot(snap)) return null;

    const teamNames = Array.isArray(snap.teamNames) && snap.teamNames.length >= 2
      ? snap.teamNames
      : [record.team1, record.team2].filter(Boolean);
    const matchName = record.matchName || snap.matchName || (teamNames.length >= 2 ? `${teamNames[0]} v ${teamNames[1]}` : 'Unknown Match');
    const competitionName = record.competitionName || snap.competitionName || 'Other';
    const startTime = parseTimestamp(record.startTime) ?? parseTimestamp(snap.startTime) ?? parseTimestamp(snap.openDate);
    const { actualWinner = null, tossText = null } = getTossResult(id, record, snap);
    const runners = Array.isArray(record.runners) && record.runners.length
      ? record.runners
      : Array.isArray(snap.runners) ? snap.runners : [];

    const metaForLoad = {
      matchId: id,
      matchName,
      team1: teamNames[0],
      team2: teamNames[1],
      runners,
      totalMatched: record.totalMatched ?? snap.totalMatched,
    };
    const tossLoad = getTossMarketSummary(snap, metaForLoad);
    const summary = {
      matchId: id,
      marketId: record.marketId || snap.marketId || null,
      matchName,
      competitionName,
      status: 'ended',
      inPlay: false,
      startTime,
      totalMatched: tossLoad?.totalMatched ?? null,
      runners,
      matchLoad: tossLoad,
      tossLoad,
      ...(actualWinner ? { actualWinner } : {}),
      ...(tossText ? { tossText } : {}),
    };

    const normalizedSnapshot = {
      ...snap,
      matchId: id,
      ...(summary.marketId ? { marketId: summary.marketId } : {}),
      matchName,
      competitionName,
      ...(startTime != null ? { startTime } : {}),
      status: 'ended',
      inPlay: false,
      ...(actualWinner ? { actualWinner } : {}),
      ...(tossText ? { tossText } : {}),
    };

    return {
      id,
      source,
      summary,
      snapshot: normalizedSnapshot,
      rawRecord: {
        matchId: id,
        marketId: summary.marketId,
        matchName,
        competitionName,
        team1: teamNames[0] || null,
        team2: teamNames[1] || null,
        startTime,
        runners,
        actualWinner,
        tossText,
        status: 'ended',
        snapshot: snap,
      },
    };
  }

  function loadDataset() {
    if (!datasetFile || !fs.existsSync(datasetFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(datasetFile, 'utf8'));
      const records = Array.isArray(raw?.records) ? raw.records : Array.isArray(raw) ? raw : [];
      for (const record of records) {
        const entry = buildEntry(record, 'dataset');
        if (entry) entries.set(entry.id, entry);
      }
    } catch (err) {
      console.warn('[SavedTossStore] Failed to load toss dataset:', err.message);
    }
  }

  function loadEndedCache() {
    if (!endedCacheFile || !fs.existsSync(endedCacheFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(endedCacheFile, 'utf8'));
      const list = Array.isArray(raw) ? raw : Object.values(raw || {});
      for (const record of list) {
        const entry = buildEntry(record, 'ended-cache');
        if (entry) {
          endedEntries.set(entry.id, entry);
          entries.set(entry.id, entry);
        }
      }
    } catch (err) {
      console.warn('[SavedTossStore] Failed to load ended toss cache:', err.message);
    }
  }

  function ensureInitialized() {
    if (initialized) return;
    initialized = true;
    loadVerifiedResults();
    loadDataset();
    loadEndedCache();
  }

  function flushEndedCache() {
    if (!shouldPersistEndedCache) return Promise.resolve();
    const payload = Object.fromEntries(
      Array.from(endedEntries.entries()).map(([id, entry]) => [id, entry.rawRecord]),
    );
    const work = writeChain.catch(() => {}).then(async () => {
      await fs.promises.mkdir(path.dirname(endedCacheFile), { recursive: true });
      const tmp = `${endedCacheFile}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(payload), 'utf8');
      await fs.promises.rename(tmp, endedCacheFile);
    }).catch((err) => {
      console.warn('[SavedTossStore] Failed to save ended toss cache:', err.message);
    });
    writeChain = work;
    return work;
  }

  function saveEndedToss(matchInfo, snapshot) {
    ensureInitialized();
    const id = String(matchInfo?.matchId || matchInfo?.id || snapshot?.matchId || '').trim();
    if (!id || !isEndedMatch(matchInfo) || !validSnapshot(snapshot)) return false;

    const existing = entries.get(id);
    if (existing?.source === 'dataset' && !endedEntries.has(id)) {
      // Dataset already holds a complete archived snapshot; avoid duplicating unless new trades arrived.
      const prevTrades = Object.values(existing.snapshot.teams || {}).reduce((s, t) => s + (t?.trades?.length || 0), 0);
      const nextTrades = Object.values(snapshot.teams || {}).reduce((s, t) => s + (t?.trades?.length || 0), 0);
      if (nextTrades <= prevTrades) return false;
    }

    const entry = buildEntry({
      matchId: id,
      marketId: matchInfo?.marketId || snapshot.marketId || existing?.summary?.marketId,
      matchName: matchInfo?.matchName || snapshot.matchName || existing?.summary?.matchName,
      competitionName: matchInfo?.competitionName || snapshot.competitionName || existing?.summary?.competitionName,
      startTime: matchInfo?.startTime || matchInfo?.openDate || snapshot.startTime || existing?.summary?.startTime,
      runners: matchInfo?.runners || snapshot.runners || existing?.summary?.runners,
      actualWinner: matchInfo?.actualWinner || snapshot.actualWinner || existing?.summary?.actualWinner,
      tossText: matchInfo?.tossText || snapshot.tossText || existing?.summary?.tossText,
      snapshot,
    }, 'ended-cache');
    if (!entry) return false;

    const prevEnded = endedEntries.get(id);
    if (prevEnded && JSON.stringify(prevEnded.summary.tossLoad) === JSON.stringify(entry.summary.tossLoad)
      && prevEnded.summary.actualWinner === entry.summary.actualWinner
      && prevEnded.summary.tossText === entry.summary.tossText) {
      return false;
    }

    endedEntries.set(id, entry);
    entries.set(id, entry);
    flushEndedCache();
    return true;
  }

  function listSummaries() {
    ensureInitialized();
    return Array.from(entries.values(), entry => entry.summary);
  }

  function getSummary(matchId) {
    ensureInitialized();
    return entries.get(String(matchId))?.summary || null;
  }

  function getSnapshot(matchId) {
    ensureInitialized();
    const entry = entries.get(String(matchId));
    return entry ? { ...entry.snapshot } : null;
  }

  return {
    listSummaries,
    getSummary,
    getTossResult,
    getSnapshot,
    saveEndedToss,
    flushEndedCache,
  };
}

let defaultStore = null;
function getDefaultSavedTossStore() {
  if (!defaultStore) defaultStore = createSavedTossStore();
  return defaultStore;
}

module.exports = {
  createSavedTossStore,
  getDefaultSavedTossStore,
};
