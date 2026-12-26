const { fixtureSlug, groupFixtures, readTrades, readBook } = require('../lib/polymarketAnalysis');
const { setTimeout: wait } = require('node:timers/promises');

const GAMMA = 'https://gamma-api.polymarket.com/';
const TRADES = 'https://data-api.polymarket.com/v2/trades';
const BOOK = 'https://clob.polymarket.com/book';
const SPORTS = {
  cricket: 517, tennis: 864, football: 100350, basketball: 28, nba: 745, baseball: 678,
  mlb: 100381, ice_hockey: 100088, nhl: 899, nfl: 450, volleyball: 102883,
  rugby: 102193, table_tennis: 103767, handball: 102897, esports: 64, ufc: 279, boxing: 683,
};
const LINES = ['first_innings_totals', 'second_innings_totals', 'first_innings_spreads', 'second_innings_spreads'];
const TOSS = ['cricket_toss_winner'];

class FeedError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function createPolymarket({ fetchImpl = fetch, now = Date.now } = {}) {
  const cache = new Map();
  const lastActive = new Map();
  // Share concurrent reads. Bound retained fixture snapshots and trade pages.
  function cached(id, ttl, load) {
    const previous = cache.get(id);
    if (previous?.until > now()) return previous.promise;
    if (cache.size >= 160) {
      for (const [key, value] of cache) if (value.until <= now()) cache.delete(key);
      if (cache.size >= 160) cache.delete(cache.keys().next().value);
    }
    const entry = { until: Infinity };
    entry.promise = load().then(data => {
      entry.until = now() + ttl;
      return data;
    }).catch(error => {
      entry.until = now() + (error.status === 429 ? 60000 : 5000);
      throw error instanceof FeedError ? error : new FeedError(502, 'Polymarket is temporarily unavailable.');
    });
    cache.set(id, entry);
    return entry.promise;
  }

  async function request(url, params) {
    const query = new URLSearchParams();
    for (const [name, values] of Object.entries(params)) {
      for (const value of [].concat(values)) if (value != null) query.append(name, value);
    }
    for (let retry = 0; retry <= 2; retry++) {
      try {
        const res = await fetchImpl(url + '?' + query, {
          headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(7500),
        });
        if (res.status === 429) throw new FeedError(429, 'Polymarket is rate limited. Try again in a minute.');
        if (!res.ok) throw new FeedError(502, 'Polymarket could not load this market.');
        return await res.json();
      } catch (error) {
        if (error instanceof FeedError) throw error;
        if (retry === 2 || error.name === 'TimeoutError') throw new FeedError(502, 'Polymarket is temporarily unavailable.');
        await wait(150 * (retry + 1));
      }
    }
  }

  async function fixtures(sport, closed) {
    const events = [];
    const params = { tag_id: SPORTS[sport], closed, order: 'endDate', ascending: !closed, limit: closed ? 50 : 100 };
    // endDate is the resolution deadline, not kickoff. Exclude long-stale open events.
    if (!closed) params.end_date_min = new Date(now() - 86400000).toISOString();
    let warning;
    for (let page = 0; page < 6; page++) {
      let result;
      try { result = await request(GAMMA + 'events/keyset', params); }
      catch (error) {
        if (!events.length) throw error;
        warning = 'Some fixtures could not be loaded. ' + error.message;
        break;
      }
      if (!Array.isArray(result.events)) throw new FeedError(502, 'Unexpected Polymarket events response.');
      events.push(...result.events);
      if (closed || !result.next_cursor) break;
      params.after_cursor = result.next_cursor;
      if (page === 5) warning = 'Showing the first 600 active events in this sport.';
    }
    return { events, warning };
  }

  // The cricket event list can omit individual tosses and innings lines.
  // Look them up by type and join them to their parent fixtures.
  async function cricketExtras(types, closed) {
    const openToss = types === TOSS && !closed;
    const result = await request(GAMMA + 'markets/keyset', {
      sports_market_types: types, closed, limit: types === LINES ? 100 : closed ? 15 : 50,
      order: 'endDate', ascending: openToss,
      end_date_min: openToss ? new Date(now() - 86400000).toISOString() : undefined,
    });
    if (!Array.isArray(result.markets)) throw new FeedError(502, 'Unexpected Polymarket markets response.');
    const extras = [];
    const slugs = new Set();
    for (const market of result.markets) {
      const event = market.events?.[0];
      if (!types.includes(market.sportsMarketType) || !event?.slug) continue;
      const slug = fixtureSlug(event.slug);
      slugs.add(slug);
      if (types === TOSS) slugs.add(event.slug);
      extras.push({ ...event, markets: [market] });
    }
    if (!slugs.size) return { events: [] };
    // IPL props use separate events even when the main event has a toss.
    if (types === LINES && slugs.size <= 12) {
      for (const slug of [...slugs]) {
        for (const suffix of ['most-sixes', 'team-top-batter', 'toss-match-double', 'more-markets']) {
          slugs.add(slug + '-' + suffix);
        }
      }
    }
    try {
      const events = await request(GAMMA + 'events', { slug: [...slugs], limit: slugs.size });
      if (!Array.isArray(events)) throw new FeedError(502, 'Unexpected Polymarket event response.');
      // An event with the right slug may still omit the requested contract.
      // groupFixtures merges and deduplicates the individual market IDs.
      return { events: [...events, ...extras] };
    } catch (error) {
      return { events: extras, warning: 'Some cricket fixture details could not be loaded. ' + error.message };
    }
  }

  function board(sport) {
    if (!Object.hasOwn(SPORTS, sport)) throw new FeedError(404, 'Sport not available.');
    return cached('board/' + sport, 20000, async () => {
      const sources = [
        ['Active fixtures', fixtures(sport, false)],
        ['Recent results', cached('recent/' + sport, 180000, () => fixtures(sport, true))],
      ];
      if (sport === 'cricket') {
        sources.push(
          ['Open tosses', cricketExtras(TOSS, false)],
          ['Innings lines', cached('lines', 60000, () => cricketExtras(LINES, false))],
          ['Past tosses', cached('past-toss', 60000, () => cricketExtras(TOSS, true))],
          ['Past sessions', cached('past-lines', 1800000, () => cricketExtras(LINES, true))],
        );
      }
      const results = await Promise.allSettled(sources.map(([, promise]) => promise));
      if (results.every(r => r.status === 'rejected')) throw results[0].reason;
      const warnings = [];
      const previous = lastActive.get(sport);
      const stale = results[0].status === 'rejected' && previous && now() - previous.at < 120000;
      const events = results.flatMap((result, index) => {
        if (result.status === 'rejected') {
          if (index === 0 && stale) {
            warnings.push('Showing cached active prices. Refresh to check for changes.');
            return [];
          }
          warnings.push(sources[index][0] + ' unavailable. ' + result.reason.message);
          return [];
        }
        if (result.value.warning) warnings.push(result.value.warning);
        return result.value.events;
      });
      const matches = groupFixtures(events);
      if (stale) {
        for (const [id, match] of previous.matches) if (!matches.has(id)) matches.set(id, match);
      } else if (results[0].status === 'fulfilled') {
        lastActive.set(sport, { at: now(), matches: [...matches].filter(([, match]) => match.summary.state !== 'finished') });
      }
      return { matches, checkedAt: stale ? previous.at : now(), warnings };
    });
  }

  async function getBoard(sport, id) {
    const { matches, checkedAt, warnings } = await board(sport);
    if (id) {
      const match = matches.get(id);
      if (!match) throw new FeedError(404, 'This fixture is no longer on the board.');
      return match;
    }
    return { checkedAt, warnings, matches: [...matches.values()].map(m => m.summary) };
  }

  async function activity(sport, id, marketId, cursor) {
    const { markets } = await getBoard(sport, id);
    const market = markets.find(m => m.id === marketId);
    if (!market || !/^0x[a-f0-9]{64}$/i.test(market.condition)) throw new FeedError(404, 'Market not available.');
    const open = market.status === 'Open';
    return cached(['activity', market.condition, market.status, cursor].join('/'), cursor || !open ? 300000 : 10000, async () => {
      const trades = request(TRADES, { condition: market.condition, taker_only: true, limit: 1000, cursor });
      const depth = !cursor && open ? market.runners.map(async runner => {
        if (!/^\d+$/.test(runner.token)) return null;
        try { return readBook(await request(BOOK, { token_id: runner.token }), runner); }
        catch { return null; }
      }) : [];
      const [response, books] = await Promise.all([trades.catch(e => e), Promise.all(depth)]);
      if (!Array.isArray(response?.data)) {
        const error = response instanceof FeedError ? response : new FeedError(502, 'Trade data unavailable.');
        if (!books.some(Boolean)) throw error;
        return { books, trades: [], tradeError: error.message, checkedAt: now() };
      }
      const rows = readTrades(response.data, market);
      if (response.data.length && !rows.length) throw new FeedError(502, 'Could not verify market trades.');
      return {
        books, trades: rows, cursor: response.pagination?.next_cursor || null,
        incomplete: rows.length !== response.data.length || Boolean(response.pagination?.has_more && !response.pagination.next_cursor),
        checkedAt: now(),
      };
    });
  }

  return { sports: () => ({ sports: Object.keys(SPORTS) }), getBoard, activity };
}

module.exports = { createPolymarket, FeedError };
