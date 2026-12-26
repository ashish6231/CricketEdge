// Browsers without a socket renew their interest on each visible HTTP read.
// Use wall-clock expiry so paused workers don't keep polling abandoned pages.
function createHttpMarketDemand(now = Date.now) {
  const feeds = new Map();
  const cricketDetails = new Map();
  const leaseMs = 35000;
  const watching = sport => (feeds.get(sport) || 0) > now();

  function record(sport, matchId) {
    const first = !watching(sport);
    const until = now() + leaseMs;
    feeds.set(sport, until);
    if (sport === 'cricket' && matchId != null) {
      cricketDetails.set(String(matchId), until);
      if (cricketDetails.size > 500) cricketDetails.delete(cricketDetails.keys().next().value);
    }
    return first;
  }

  function cricketIds() {
    const time = now();
    for (const [id, until] of cricketDetails) if (until <= time) cricketDetails.delete(id);
    return [...cricketDetails.keys()];
  }

  return { record, watching, cricketIds, active: () => [...feeds.keys()].some(watching) };
}

module.exports = { createHttpMarketDemand, httpDemand: createHttpMarketDemand() };
