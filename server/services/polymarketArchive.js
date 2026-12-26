const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');

// A cold start can coincide with a provider outage. This is a dated capture
// of public cricket fixtures and time-limited trades, never a live quote.
function createCricketArchive() {
  let snapshot;
  function load() {
    if (snapshot === undefined) {
      try {
        const file = join(__dirname, '../data/polymarket-cricket.json.gz');
        const { checkedAt, details, history } = JSON.parse(gunzipSync(readFileSync(file)));
        snapshot = { checkedAt, matches: new Map(details.map(d => [d.summary.id, d])), history };
      } catch {
        snapshot = null;
      }
    }
    return snapshot;
  }

  function board(sport) {
    return sport === 'cricket' ? load() : null;
  }

  function activity(sport, summary, market) {
    const saved = board(sport);
    const original = saved?.matches.get(summary.id);
    const page = saved?.history[market.id];
    if (!page || summary.state !== 'finished' || original?.summary.start !== summary.start ||
        !original.markets.some(m => m.id === market.id && m.condition === market.condition &&
          m.runners.every((r, i) => r.name === market.runners[i]?.name))) return null;
    return { books: [], trades: page.trades, historyThrough: page.through, checkedAt: saved.checkedAt };
  }
  return { board, activity };
}

// Only the scheduled time and team names survive for future games. A
// scheduled game whose start has passed could already be live or settled.
function offlineBoard(snapshot, now) {
  if (!snapshot) return null;
  const matches = new Map();
  for (const [id, detail] of snapshot.matches) {
    const m = detail.summary;
    if (m.state === 'finished') {
      matches.set(id, detail);
    } else if (m.state === 'upcoming' && Date.parse(m.start) > now) {
      const { slug, start, teams, league, state, binary } = m;
      matches.set(id, { summary: {
        id, slug, start, teams, league, state, binary, scheduleOnly: true,
        outcomes: m.outcomes.map(({ marketId, name }) => ({ marketId, name })),
        analysis: {}, sessions: [], other: [],
      }, markets: [] });
    }
  }
  if (!matches.size) return null;
  return {
    matches, checkedAt: snapshot.checkedAt, offline: true,
    warnings: ['Live feed unavailable. Showing saved results and schedules. Retrying automatically.'],
  };
}

module.exports = { createCricketArchive, offlineBoard };
