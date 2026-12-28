const { REFRESH_DUE_MS } = require('./liveSnapshot');
const { isEndedMatch: ended, isLiveStatus } = require('../shared/matchStatus');
const { providerTimestamp } = require('../utils/providerTotals.mjs');
const { tossObservation } = require('./cricketResearch');

// HTTP detail views don't necessarily have a socket watching the toss feed.
// Refresh only the requested match, independently of the bulk list poller.
function createTossDetailRefresh({ fetchSnapshot, ingestSnapshot, readCached, now = Date.now, waitMs = 2500 }) {
  const pending = new Map();
  const attempts = new Map();
  const refreshMs = REFRESH_DUE_MS;
  const timestamp = snap => providerTimestamp(snap?.serverTime ?? snap?.observedAt ?? snap?.updatedAt) ?? 0;
  const unavailable = { error: 'Toss feed is temporarily unavailable. Please retry.' };
  async function waitFor(work, id, cached) {
    let timer;
    try {
      return await Promise.race([work, new Promise(resolve => {
        timer = setTimeout(() => {
          const latest = readCached(id);
          resolve(latest && !latest.error ? latest : cached || unavailable);
        }, cached ? Math.min(waitMs, 850) : waitMs);
      })]);
    } finally { clearTimeout(timer); }
  }
  return async function refresh(id, info, cached) {
    if (cached?.error) cached = null;
    if (cached && (ended(info) || now() - timestamp(cached) < refreshMs)) return cached;
    if (pending.has(id)) return waitFor(pending.get(id), id, cached);
    const last = attempts.get(id);
    if (last && now() < last.retryAt) return cached || last.failure || unavailable;
    const previous = () => {
      const current = readCached(id);
      return current && !current.error ? current : cached;
    };
    const startedAt = now();
    const work = (async () => {
      const fresh = await fetchSnapshot(id);
      const current = previous();
      if (!fresh || fresh.error || String(fresh.matchId) !== id || !Array.isArray(fresh.teamNames)
          || fresh.teamNames.length < 2) {
        if (fresh?.upstreamStatus === 404) return current || { error: 'No toss market found for this match.', notFound: true };
        return current || unavailable;
      }
      if (current && timestamp(fresh) && timestamp(current) > timestamp(fresh)) return current;
      // Await normalization here. Enqueuing alone can return before the worker runs.
      try {
        await ingestSnapshot(id, fresh);
      } catch {
        // A cache write failure should not discard a valid provider response.
        return fresh;
      }
      return readCached(id) || fresh;
    })().catch(() => previous() || unavailable).then(result => {
      // Do not retain large trade histories outside the normalizer's cache.
      attempts.set(id, { retryAt: result?.notFound ? now() + 10000 : startedAt + refreshMs, failure: result?.error ? result : null });
      if (attempts.size > 1000) attempts.delete(attempts.keys().next().value);
      return result;
    }).finally(() => {
      pending.delete(id);
    });
    pending.set(id, work);
    return waitFor(work, id, cached);
  };
}

/** Refresh list cards independently of cricket IDs and open match detail rooms. */
function createTossSnapshotRefresher({fetchSnapshot,ingestSnapshot,now=Date.now,activeRefreshMs=10000,
  upcomingRefreshMs=60000,endedRefreshMs=24*60*60*1000} = {}) {
  const attempts = new Map(), pending = new Map();
  async function refresh(matches, {subscribedIds=[],watchingFeed=false} = {}) {
    const subscribed = new Set([...subscribedIds].map(String));
    const targets = new Map(), scheduled = new Set();
    let nextCheck = Infinity;
    const at = now();
    for (const match of Array.isArray(matches) ? matches : []) {
      const id = String(match.matchId || match.id || '');
      const { stage, nextAt } = tossObservation(match, at);
      if (nextAt) nextCheck = Math.min(nextCheck, nextAt);
      if (stage) {
        scheduled.add(id);
        // Retry within the minute if the feed is late or storage is unavailable.
        nextCheck = Math.min(nextCheck, at + 15000);
      }
      if (stage || watchingFeed || subscribed.has(id)) targets.set(id, match);
    }
    for (const id of subscribed) if (!targets.has(id)) targets.set(id,{matchId:id});
    let backgroundCount = 0;
    const due = [...targets].filter(([id,match]) => {
      if (!id || pending.has(id)) return false;
      const interval = ended(match)
        ? endedRefreshMs
        : (subscribed.has(id) || match.inPlay || isLiveStatus(match.status) ? activeRefreshMs
          : scheduled.has(id) ? 15000 : upcomingRefreshMs);
      if (attempts.has(id) && now()-attempts.get(id) < interval) return false;
      if (ended(match) && !subscribed.has(id) && ++backgroundCount>2) return false;
      return true;
    });
    for (let offset=0; offset<due.length; offset+=3) {
      await Promise.all(due.slice(offset,offset+3).map(async ([id,match]) => {
        // Another refresh may have claimed this target while the previous batch awaited.
        if (pending.has(id) || (attempts.has(id) && now()-attempts.get(id)<activeRefreshMs)) return;
        attempts.set(id,now());
        const work = Promise.resolve().then(() => fetchSnapshot(id)).then(snapshot => {
          if (snapshot && !snapshot.error && (snapshot.matchId == null || String(snapshot.matchId) === id)) {
            return ingestSnapshot(id,snapshot,match);
          }
        }).catch(() => {});
        pending.set(id,work);
        try { await work; } finally { if (pending.get(id)===work) pending.delete(id); }
      }));
    }
    return nextCheck;
  }
  return {refresh};
}
module.exports = {createTossSnapshotRefresher, createTossDetailRefresh};
