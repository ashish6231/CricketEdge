const { providerTimestamp } = require('../utils/providerTotals.mjs');

const LIVE_REFRESH_MS = 3000;
// A request starting at 3s often sees a 2.5s-old snapshot because the
// previous provider response arrived part-way through the last interval.
const REFRESH_DUE_MS = LIVE_REFRESH_MS - 500;

function snapshotTime(value) {
  return providerTimestamp(value?.serverTime) ?? providerTimestamp(value?.observedAt);
}

function isOlder(next, current) {
  const stamp = snapshotTime(current);
  return stamp != null && (snapshotTime(next) ?? 0) < stamp;
}

// Older Redis bundles and ended-market archives can contain a retired forecast.
function cleanTossSnapshot(snapshot) {
  if (!snapshot || !Object.hasOwn(snapshot, 'tossFlow')) return snapshot;
  const { tossFlow, ...market } = snapshot;
  return market;
}

// One request per market even if several viewers hit a stale instance at once.
// A slow or failed upstream must leave the last known reading available.
function createLiveRefresh({ fetch, now = Date.now, maxWaitMs = 3500 }) {
  const pending = new Map();
  const retryAfter = new Map();
  return async function refresh(sport, id, info, cached) {
    if (now() - (snapshotTime(cached) || 0) < REFRESH_DUE_MS) return;
    const key = sport + ':' + id;
    let work = pending.get(key);
    if (!work) {
      if (now() < (retryAfter.get(key) || 0)) return;
      retryAfter.set(key, now() + REFRESH_DUE_MS);
      if (retryAfter.size > 1000) retryAfter.delete(retryAfter.keys().next().value);
      work = Promise.resolve().then(() => fetch(sport, id, info))
        .catch(() => null).finally(() => pending.delete(key));
      pending.set(key, work);
    }
    let timer;
    try {
      await Promise.race([work, new Promise(resolve => { timer = setTimeout(resolve, maxWaitMs); })]);
    } finally {
      clearTimeout(timer);
    }
  };
}

module.exports = { LIVE_REFRESH_MS, REFRESH_DUE_MS, snapshotTime, isOlder, createLiveRefresh, cleanTossSnapshot };
