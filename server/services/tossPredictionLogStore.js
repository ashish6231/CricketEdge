const fs = require('node:fs');
const path = require('node:path');
const { buildPredictionLogRecord, predictTossV4FromSnapshot } = require('../utils/tossPredictionV4.mjs');
const { isEndedMatch } = require('../shared/matchStatus');

const DEFAULT_LOG_FILE = path.join(__dirname, '../data/toss_prediction_logs.json');

function createTossPredictionLogStore({
  logFile = DEFAULT_LOG_FILE,
  persistDefaultInTests = false,
} = {}) {
  const records = new Map();
  let initialized = false;
  let writeChain = Promise.resolve();

  const shouldPersist = Boolean(
    logFile
    && (persistDefaultInTests || logFile !== DEFAULT_LOG_FILE || (!process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== 'test')),
  );

  function ensureLoaded() {
    if (initialized) return;
    initialized = true;
    if (!logFile || !fs.existsSync(logFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(logFile, 'utf8'));
      const list = Array.isArray(raw?.records) ? raw.records : Array.isArray(raw) ? raw : [];
      for (const row of list) {
        if (row?.match_id) records.set(String(row.match_id), row);
      }
    } catch (err) {
      console.warn('[TossPredictionLogStore] Failed to load logs:', err.message);
    }
  }

  function flush() {
    if (!shouldPersist) return Promise.resolve();
    const payload = { version: 'V4.0', records: Array.from(records.values()) };
    const work = writeChain.catch(() => {}).then(async () => {
      await fs.promises.mkdir(path.dirname(logFile), { recursive: true });
      const tmp = `${logFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');
      await fs.promises.rename(tmp, logFile);
    }).catch((err) => {
      console.warn('[TossPredictionLogStore] Failed to write logs:', err.message);
    });
    writeChain = work;
    return work;
  }

  function recordFromSnapshot(matchId, snapshot, matchInfo = {}) {
    ensureLoaded();
    const id = String(matchId || snapshot?.matchId || '').trim();
    if (!id || !snapshot || snapshot.error) return null;

    const v4 = predictTossV4FromSnapshot(snapshot, {
      competition: matchInfo?.competitionName || snapshot?.competitionName || '',
    });
    if (!v4 || !v4.availableFactors) return null;

    const existing = records.get(id);
    const actualWinner = snapshot.actualWinner || matchInfo?.actualWinner || existing?.actual_toss_winner || null;
    const isEnded = isEndedMatch(snapshot) || isEndedMatch(matchInfo) || Boolean(actualWinner);

    // Keep the earliest pre-result prediction immutable; only settle actual result once reported.
    if (existing && isEnded) {
      const updated = buildPredictionLogRecord({
        matchId: id,
        result: {
          prediction: existing.predicted_team,
          score: { A: existing.team_a_score, B: existing.team_b_score },
          confidence: existing.confidence,
        },
        actualTossWinner: actualWinner,
        predictionTimestamp: existing.prediction_timestamp || Date.now(),
        actualResultTimestamp: existing.actual_result_timestamp || (actualWinner ? Date.now() : null),
      });
      if (updated && JSON.stringify(updated) !== JSON.stringify(existing)) {
        records.set(id, updated);
        flush();
      }
      return records.get(id);
    }

    const next = buildPredictionLogRecord({
      matchId: id,
      result: v4,
      actualTossWinner: actualWinner,
      predictionTimestamp: existing?.prediction_timestamp || Date.now(),
      actualResultTimestamp: actualWinner ? (existing?.actual_result_timestamp || Date.now()) : null,
    });
    if (!next) return null;

    if (!existing || JSON.stringify(existing) !== JSON.stringify(next)) {
      records.set(id, next);
      flush();
    }
    return next;
  }

  function getRecord(matchId) {
    ensureLoaded();
    return records.get(String(matchId)) || null;
  }

  function listRecords() {
    ensureLoaded();
    return Array.from(records.values());
  }

  return {
    recordFromSnapshot,
    getRecord,
    listRecords,
    flush,
  };
}

let defaultStore = null;
function getDefaultTossPredictionLogStore() {
  if (!defaultStore) defaultStore = createTossPredictionLogStore();
  return defaultStore;
}

module.exports = {
  createTossPredictionLogStore,
  getDefaultTossPredictionLogStore,
};
