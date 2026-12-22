const { captureCricketPick, recordedCricketPick, hasMatchInPlayState } = require('../shared/leaguePnlRules.mjs');
const { isScorecardFinal } = require('../shared/cricketResult.mjs');

const CATEGORY = 'cricket_prediction';
const PREFIX = CATEGORY + ':';

// The unique settings key makes creation insert-only across workers and restarts.
// Serialize observations per match so a slower first write cannot lose to a later tick.
function createFirstCricketPredictionStore(settings) {
  const cache = new Map();
  const pending = new Map();

  async function observe(input, now) {
    const key = PREFIX + input.matchId;
    const state = cache.get(key) || {};
    if (isScorecardFinal(input) || isScorecardFinal(input.crex)) state.ended = true;
    if (state.saved) return recordedCricketPick(input, state.saved);
    cache.set(key, state);
    if (cache.size > 2000) cache.delete(cache.keys().next().value);
    if (!state.ended && !hasMatchInPlayState(input)) return null;

    // A worker may join an ongoing match. A saved pick wins the unique-key
    // race, otherwise the first complete live P&L pair is eligible immediately.
    if (!state.ended && !state.candidate) state.candidate = captureCricketPick(input, now);
    if (now < state.retryAt) return recordedCricketPick(input, state.candidate || null);
    try {
      if (state.candidate) {
        const { count } = await settings.createMany({
          data: [{ key, category: CATEGORY, isPublic: false, value: state.candidate }],
          skipDuplicates: true,
        });
        if (count === 1) state.saved = state.candidate;
      }
      if (!state.saved && (state.candidate || !state.checked || state.ended)) {
        const row = await settings.findUnique({ where: { key }, select: { value: true } });
        state.saved = row?.value;
        state.checked = true;
        if (state.ended && !state.saved) state.retryAt = now + 60000;
      }
      state.candidate = null;
    } catch (error) {
      // Keep the original observation for retry, even if the next tick is final.
      state.retryAt = now + 10000;
      console.warn('[CricketPrediction] Storage unavailable', error.code || error.name);
    }
    return recordedCricketPick(input, state.saved || state.candidate || null);
  }

  async function attach(snapshot, { matchId, matchInfo, crex, raw, now = Date.now() }) {
    if (!snapshot || !matchId || snapshot.error) return snapshot;
    const competitionName = matchInfo?.competitionName || snapshot.competitionName;
    const mid = String(matchId);
    const input = {
      ...snapshot, matchId: mid,
      competitionName,
      status: matchInfo?.status || snapshot.status,
      inPlay: matchInfo?.inPlay ?? snapshot.inPlay,
      crex: crex || matchInfo?.crex || snapshot.crex,
    };
    // A final signal from any source overrides a stale live market.
    if ([snapshot, raw, matchInfo, matchInfo?.crex, snapshot.crex, crex].some(isScorecardFinal)) input.status = 'completed';
    const work = (pending.get(mid) || Promise.resolve()).then(() => observe(input, now));
    pending.set(mid, work);
    try {
      return { ...snapshot, matchId: mid, competitionName, firstCricketPrediction: await work };
    } finally {
      if (pending.get(mid) === work) pending.delete(mid);
    }
  }
  return { attach };
}

module.exports = { createFirstCricketPredictionStore, CATEGORY, PREFIX };
