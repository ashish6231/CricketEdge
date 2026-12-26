const { providerTimestamp } = require('../utils/providerTotals.mjs');

function snapshotTime(value) {
  return providerTimestamp(value?.serverTime) ?? providerTimestamp(value?.observedAt);
}

function isOlder(next, current) {
  const stamp = snapshotTime(current);
  return stamp != null && (snapshotTime(next) ?? 0) < stamp;
}

// One request per market even if several viewers hit a stale instance at once.
// A slow or failed upstream must leave the last known reading available.
function createLiveRefresh({ fetch, now = Date.now, maxWaitMs = 3500 }) {
  const pending = new Map();
  const retryAfter = new Map();
  return async function refresh(sport, id, info, cached) {
    if (now() - (snapshotTime(cached) || 0) < 8000) return;
    const key = sport + ':' + id;
    let work = pending.get(key);
    if (!work) {
      if (now() < (retryAfter.get(key) || 0)) return;
      retryAfter.set(key, now() + 8000);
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

module.exports = { snapshotTime, isOlder, createLiveRefresh };
