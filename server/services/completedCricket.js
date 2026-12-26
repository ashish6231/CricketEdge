const { isEndedMatch } = require('../shared/matchStatus');
const { providerStartTime, providerTimestamp } = require('../utils/providerTotals.mjs');
const fields = ['preMatchPnl','inPlayPnl','preMatchTotalBets','inPlayTotalBets'];

function missingPeriods(s) {
  return fields.some(field => ['team1','team2'].some(key => s[field]?.[key] == null));
}

function staleCompleted(info, snapshot) {
  if (!isEndedMatch(info) || /cancelled|canceled|abandoned/i.test(info.status)) return false;
  if (!snapshot || snapshot.error) return true;
  const captured = providerTimestamp(snapshot.serverTime);
  const start = providerStartTime(info);
  return (start != null && captured != null && captured < start) ||
    (snapshot.status && !isEndedMatch(snapshot)) || missingPeriods(snapshot);
}

// A completed fixture can still have yesterday's upcoming snapshot. Never let
// the mere presence of a bundle suppress the first completed-market refresh.
function createCompletedRefresh({ fetchSnapshot, ingest, now = Date.now, ingestWaitMs = 400 }) {
  const attempts = new Map();
  return async (id, info, cached) => {
    if (!staleCompleted(info,cached)) return cached;
    const previous = attempts.get(id);
    if (previous?.pending) return previous.provisional || previous.pending;
    if (previous && now() < previous.retryAt) return cached;
    const entry = { retryAt: now() + (cached ? 60000 : 3000) };
    attempts.set(id,entry);
    if (attempts.size > 1000) attempts.delete(attempts.keys().next().value);
    entry.pending = (async () => {
      const fresh = await fetchSnapshot(id);
      if (!fresh || fresh.error || String(fresh.matchId)!==String(id) || !fresh.teamNames?.length) return cached;
      if (cached?.teamNames?.length && !cached.teamNames.every(name=>fresh.teamNames.includes(name))) return cached;
      const stamp = providerTimestamp(fresh.serverTime);
      if (stamp != null && (stamp < providerStartTime(info) || stamp < providerTimestamp(cached?.serverTime))) return cached;
      // Keep previously reported period values when a partial response omits them.
      // The provider can change the team order between requests.
      const merged = { ...fresh, status:info.status, inPlay:false };
      for (const field of fields) {
        merged[field] = { ...fresh[field] };
        fresh.teamNames.forEach((name,i)=>{
          const old = cached?.teamNames?.indexOf(name);
          const prior = old >= 0 ? cached[field]?.['team'+(old+1)] : null;
          if (prior != null) merged[field]['team'+(i+1)] ??= prior;
        });
      }
      // A saved prediction lookup can take longer than the browser timeout.
      // Serve the verified trades while the same ingest finishes in background.
      entry.retryAt = now() + 60000;
      let timer;
      const work = Promise.resolve().then(() => ingest(id, merged)).catch(() => null);
      try {
        const result = await Promise.race([work, new Promise(resolve => {
          timer = setTimeout(() => {
            entry.provisional = { ...merged, refreshPending: true };
            resolve(entry.provisional);
          }, ingestWaitMs);
        })]);
        if (entry.provisional) {
          work.finally(() => {
            entry.provisional = null;
            entry.pending = null;
            entry.retryAt = now() + 3000;
          });
        }
        return result || merged;
      } finally { clearTimeout(timer); }
    })().catch(err=>{
      console.warn('[Completed cricket] Refresh failed', id, err.code || err.name);
      return cached;
    }).finally(()=>{if (!entry.provisional) entry.pending=null;});
    return entry.pending;
  };
}
module.exports = { staleCompleted, createCompletedRefresh };
