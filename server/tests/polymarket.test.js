const { test } = require('node:test');
const assert = require('node:assert/strict');
const { groupFixtures, readTrades, readBook } = require('../lib/polymarketAnalysis');
const { createPolymarket } = require('../services/polymarket');

const condition = '0x' + 'a'.repeat(64);
const market = {
  id: '11', conditionId: condition, sportsMarketType: 'moneyline',
  outcomes: '["Alpha","Beta"]', outcomePrices: '["0.62","0.38"]',
  clobTokenIds: '["901","902"]', volumeNum: 300, acceptingOrders: true,
};
const fixture = {
  id: '88', slug: 'test-abc-xyz-2026-11-15', title: 'League: Alpha vs Beta',
  teams: [{ name: 'Alpha' }, { name: 'Beta' }], startTime: '2026-11-15T16:00:00Z',
  startDate: '2026-11-10T15:00:00Z', markets: [market], live: true, score: '0-25',
};
const toss = { ...market, id: '12', sportsMarketType: 'cricket_toss_winner', outcomePrices: [0.4, 0.6] };
const sample = { condition_id: condition, side: 'BUY', outcome_index: 0, timestamp: 1798230214, price: 0.3799999924, size: 5, proxy_wallet: 'private' };
const view = (...markets) => groupFixtures([{ ...fixture, markets }]).get('88');

test('combines real sibling markets, keeps toss and sessions separate, and deduplicates', () => {
  const extra = { ...fixture, id: '89', slug: fixture.slug + '-more-markets', markets: [
    toss, { ...market, id: '13', sportsMarketType: 'cricket_toss_match_double' },
  ] };
  const session = { ...fixture, id: '90', slug: fixture.slug + '-1st-innings-6ov', markets: [
    { ...market, id: '14', sportsMarketType: 'first_innings_totals', question: 'T20 1st Innings 6 Overs Line: O/U 59.5' },
  ] };
  const result = groupFixtures([session, fixture, extra, fixture]);
  assert.equal(result.size, 1);
  const { summary, markets } = result.get('88');
  assert.equal(markets.length, 4);
  assert.equal(summary.league, 'League');
  assert.equal(summary.start, fixture.startTime);
  assert.equal(summary.score, '0-25');
  assert.equal(summary.state, 'live');
  assert.equal(summary.analysis.pick, 'Alpha');
  assert.equal(summary.analysis.probability, 62);
  assert.equal(summary.outcomes[0].odds, 1 / 0.62);
  assert.equal(summary.matched, 300);
  assert.equal(summary.toss.analysis.pick, 'Beta');
  assert.deepEqual(summary.sessions, ['1st Innings 6 Overs Line: O/U 59.5']);
  assert.equal(summary.other.length, 1);
});

test('normalizes only the Yes leg of each contract including draw, and suppresses incomplete picks', () => {
  const legs = ['Alpha', 'Draw', 'Beta'].map((name, i) => ({
    ...market, id: String(i + 10), groupItemTitle: name, outcomes: ['Yes', 'No'],
    outcomePrices: [[.25, .75], [.44, .56], [.32, .68]][i],
  }));
  const { summary } = view(...legs);
  assert.equal(summary.analysis.pick, 'Draw');
  assert.equal(summary.analysis.probability.toFixed(2), '43.56');
  assert.equal(summary.matched, 900);
  assert.equal(summary.outcomes.length, 3);
  assert.equal(view(legs[0], legs[1]).summary.analysis.pick, undefined);
});

test('no predictions from non-winners, equal odds, partial prices or final scores', () => {
  for (const m of [
    toss, { ...market, sportsMarketType: 'tennis_first_set_winner' },
    { ...market, acceptingOrders: false }, { ...market, closed: true },
    ...[[0, 1], [.5, .5], [.509, .491], [null, .8], ['bad', .1]].map(outcomePrices => ({ ...market, outcomePrices })),
  ]) {
    assert.equal(view(m).summary.analysis.pick, undefined);
  }
  const { summary } = view({ ...market, closed: true, outcomePrices: [1, 0] });
  assert.equal(summary.analysis.winner, 'Alpha');
  assert.equal(summary.state, 'finished');
  assert.equal(view({ ...market, volumeNum: 0 }).summary.matched, 0);
});

test('restricts orders and fills to the selected market, rounds noise and strips identity fields', () => {
  const selected = view(market).markets[0];
  assert.deepEqual(readTrades([sample, { ...sample, condition_id: 'other' }, { ...sample, outcome_index: 2 },
    { ...sample, size: -5 }, { ...sample, price: null }], selected), [
    { at: 1798230214000, side: 'BUY', price: 0.38, index: 0, size: 5 },
  ]);
  const book = { asset_id: '901', bids: [{ price: '0.4', size: '5' }], asks: [] };
  assert.deepEqual(readBook(book, selected.runners[0]).bids, [{ price: 0.4, size: 5 }]);
  assert.equal(readBook(book, selected.runners[1]), null);
});

function provider(override = () => null) {
  const calls = [];
  const feed = createPolymarket({
    fetchImpl: async (url, options) => {
      const { pathname, searchParams: q, hostname } = new URL(url);
      assert.ok(['gamma-api.polymarket.com', 'clob.polymarket.com', 'data-api.polymarket.com'].includes(hostname));
      assert.equal(options.headers.Authorization, undefined);
      assert.equal(options.redirect, 'error');
      calls.push(pathname);
      const result = override(pathname, q);
      if (result) return result;
      if (pathname === '/events/keyset') {
        if (q.get('closed') === 'true') return Response.json({ events: [] });
        return Response.json(q.has('after_cursor') ? { events: [fixture] } : { events: [], next_cursor: 'next' });
      }
      if (pathname === '/markets/keyset') return Response.json({ markets: [] });
      if (pathname === '/v2/trades') {
        assert.equal(q.get('condition'), condition);
        assert.equal(q.get('taker_only'), 'true');
        return Response.json({ data: [sample], pagination: { next_cursor: q.has('cursor') ? null : 'page2' } });
      }
      if (pathname === '/book') return Response.json({ asset_id: q.get('token_id'), bids: [], asks: [{ price: '0.5', size: '4' }] });
      throw Error('Bad endpoint');
    },
  });
  return { feed, calls };
}

test('uses cursor pages and shared caches for boards, match detail, depth and trade history', async () => {
  const { feed, calls } = provider();
  const [board, detail] = await Promise.all([feed.getBoard('tennis'), feed.getBoard('tennis', '88')]);
  assert.equal(board.matches[0].id, detail.summary.id);
  assert.equal(board.matches[0].markets, undefined);
  assert.equal(calls.length, 3);
  const [data] = await Promise.all([feed.activity('tennis', '88', '11'), feed.activity('tennis', '88', '11')]);
  assert.equal(data.trades.length, 1);
  assert.equal(data.books.length, 2);
  assert.equal(data.cursor, 'page2');
  assert.doesNotMatch(JSON.stringify(data), /private|proxy_wallet/);
  const more = await feed.activity('tennis', '88', '11', data.cursor);
  assert.equal(more.cursor, null);
  assert.equal(more.books.length, 0);
  await assert.rejects(feed.getBoard('../invalid'), { status: 404 });
  await assert.rejects(feed.activity('tennis', '88', '12'), { status: 404 });
  assert.equal(calls.length, 7);
});

test('open toss listings enrich live matches even if the event omits the toss contract', async () => {
  const sibling = fixture.slug + '-more-markets';
  const { feed } = provider((path, q) => {
    if (path === '/markets/keyset' && q.get('closed') === 'false' && q.get('sports_market_types') === 'cricket_toss_winner') {
      return Response.json({ markets: [
        { ...toss, events: [{ id: '89', slug: sibling }] },
        { ...toss, id: '13', sportsMarketType: 'cricket_toss_match_double', events: [{ slug: sibling }] },
      ] });
    }
    if (path === '/events') return Response.json([
      { ...fixture, live: false, score: null },
      { id: '89', slug: sibling, markets: [] },
    ]);
  });
  const board = await feed.getBoard('cricket');
  assert.equal(board.matches.length, 1);
  assert.equal(board.matches[0].state, 'live');
  assert.equal(board.matches[0].score, fixture.score);
  assert.equal(board.matches[0].toss?.analysis.pick, 'Beta');
  const detail = await feed.getBoard('cricket', fixture.id);
  assert.deepEqual(detail.markets.map(m => m.id), ['11', '12']);
  assert.equal((await feed.activity('cricket', fixture.id, toss.id)).books.length, 2);
});

test('a standalone upcoming toss survives a failed parent lookup without inventing a match price', async () => {
  const { feed } = provider((path, q) => {
    if (path === '/events/keyset') return Response.json({ events: [] });
    if (path === '/markets/keyset' && q.get('closed') === 'false' && q.get('sports_market_types') === 'cricket_toss_winner') {
      const parent = { id: fixture.id, slug: fixture.slug, startTime: fixture.startTime };
      return Response.json({ markets: [{ ...toss, events: [parent] }] });
    }
    if (path === '/events') return new Response('', { status: 503 });
  });
  const { matches, warnings } = await feed.getBoard('cricket');
  assert.match(warnings[0], /fixture details/);
  assert.deepEqual(matches[0].teams, ['Alpha', 'Beta']);
  assert.equal(matches[0].state, 'upcoming');
  assert.equal(matches[0].toss.matched, 300);
  assert.deepEqual(matches[0].outcomes, []);
});

test('a settled toss remains available for a live match without changing the match status', async () => {
  const settled = { ...toss, closed: true, outcomePrices: [1, 0] };
  const { feed } = provider((path, q) => {
    if (path === '/markets/keyset' && q.get('closed') === 'true' && q.get('sports_market_types') === 'cricket_toss_winner') {
      return Response.json({ markets: [{ ...settled, events: [{ slug: fixture.slug }] }] });
    }
    if (path === '/events') return Response.json([fixture]);
  });
  const { matches } = await feed.getBoard('cricket');
  assert.equal(matches[0].state, 'live');
  assert.equal(matches[0].toss?.analysis.winner, 'Alpha');
  assert.equal(matches[0].toss.analysis.pick, undefined);
});

test('recent cricket tosses are discoverable even when the open board is empty', async () => {
  const { feed } = provider((path, q) => {
    if (path === '/events/keyset') return Response.json({ events: [] });
    if (path === '/markets/keyset' && q.get('closed') === 'true' && q.get('sports_market_types') === 'cricket_toss_winner') {
      return Response.json({ markets: [{ ...toss, events: [{ slug: fixture.slug }] }] });
    }
    if (path === '/events') return Response.json([{ ...fixture, closed: true, markets: [market, toss] }]);
  });
  const board = await feed.getBoard('cricket');
  assert.equal(board.matches[0].toss.matched, 300);
  assert.equal(board.matches[0].state, 'finished');
});

test('preserves real depth during a trade outage and surfaces partial provider failures', async () => {
  const { feed } = provider((path, q) => path === '/v2/trades' || q.get('closed') === 'true'
    ? new Response('private', { status: 429 }) : null);
  const result = await feed.getBoard('tennis');
  assert.match(result.warnings[0], /rate limited/);
  const page = await feed.activity('tennis', '88', '11');
  assert.match(page.tradeError, /rate limited/);
  assert.equal(page.books.length, 2);
  assert.doesNotMatch(JSON.stringify(page), /private/);
});
test('Polymarket routes guard login and tennis access before reading data', async () => {
  let reads = 0;
  const stub = (path, exports) => {
    const id = require.resolve(path);
    require.cache[id] = { id, filename: id, loaded: true, exports };
  };
  stub('../middleware/auth', {
    requireProSubscription: (req, res, next) => req.plan ? next() : res.status(401).json({}),
    assertFeatureAccess: (req, res, sport) => {
      if (sport === 'tennis' && req.plan === 'lite') { res.status(403).json({}); return false; }
      return true;
    },
    assertTelegramMembership: (req, res, next) => next(),
  });
  stub('../services/polymarket', { createPolymarket: () => ({
    getBoard(sport, id) { reads++; return { sport, id }; },
    activity(sport, id, marketId) { reads++; return { sport, id, marketId }; },
  }) });
  const router = require('../routes/polymarket');
  function get(url, plan) {
    return new Promise((resolve, reject) => {
      const res = {
        statusCode: 200, set(k, v) { this[k] = v; }, status(s) { this.statusCode = s; return this; },
        json(body) { resolve({ status: this.statusCode, cache: this['Cache-Control'], body }); },
      };
      router.handle({ method: 'GET', url, plan, query: {} }, res, reject);
    });
  }
  assert.equal((await get('/sports')).status, 401);
  assert.equal((await get('/tennis/matches/88', 'lite')).status, 403);
  assert.equal((await get('/tennis/matches/88/markets/11/activity', 'lite')).status, 403);
  assert.equal((await get('/cricket/matches/88/markets/bad/activity', 'pro')).status, 400);
  assert.equal((await get('/cricket/matches/invalid', 'pro')).status, 400);
  assert.equal(reads, 0);
  assert.deepEqual(await get('/tennis/matches/88', 'pro'), {
    status: 200, cache: 'private, no-store', body: { sport: 'tennis', id: '88' },
  });
  assert.deepEqual((await get('/tennis/matches/88/markets/11/activity', 'pro')).body,
    { sport: 'tennis', id: '88', marketId: '11' });
});

test('short active-feed outages keep the last known markets with a visible timestamp and warning', async () => {
  let time = 1000000, offline = false;
  const feed = createPolymarket({
    now: () => time,
    fetchImpl: async url => {
      if (new URL(url).searchParams.get('closed') === 'true') return Response.json({ events: [] });
      return offline ? new Response('', { status: 502 }) : Response.json({ events: [fixture] });
    },
  });
  const first = await feed.getBoard('tennis');
  offline = true;
  time += 30000;
  const last = await feed.getBoard('tennis');
  assert.deepEqual(first.matches, last.matches);
  assert.equal(last.checkedAt, first.checkedAt);
  assert.match(last.warnings[0], /cached/);
  time += 120000;
  const expired = await feed.getBoard('tennis');
  assert.equal(expired.matches.length, 0);
  assert.match(expired.warnings[0], /unavailable/);
});

const { preMatch, collectContracts, evaluate, cricketOpening, cricketCheckpoints, nextCricketRefresh } = require('../shared/polymarketPrematch.mjs');
const start = '2026-12-25T12:00:00Z';
const cutoff = Date.parse(start) - 300000;
const trades = Array.from({ length: 10 }, (_, i) => ({
  index: i % 2, at: cutoff - 60000 * (10 - i), size: 10, side: i % 2 ? 'BUY' : 'SELL',
  price: i < 5 ? (i % 2 ? .51 : .49) : (i % 2 ? .39 : .61),
}));
const contract = { names: ['Alpha', 'Beta'], complete: true, trades };
const simulate = (input = {}) => preMatch({ start, contracts: [contract], now: cutoff + 10000000, ...input });

test('pre-match replay ignores the winner, scores, closing quotes and every fill at or after cutoff', () => {
  const baseline = simulate();
  assert.equal(baseline.pick, 'Alpha');
  assert.equal(baseline.probability, 61);
  assert.equal(baseline.rows[0].change, 12);
  assert.equal(baseline.factors.buys, 'Beta');
  const late = [0, 1, 300000, 9000000].map(dt => ({ ...trades[0], at: cutoff + dt, price: .01, size: 90000 }));
  const result = simulate({ winner: 'Beta', score: '0-3', contracts: [{
    ...contract, outcomePrices: [0, 1], trades: late.concat([...trades].reverse()),
  }] });
  assert.deepEqual(result, baseline);
  const report = evaluate([{ replay: result, winner: 'Beta' }, { replay: baseline, winner: null }]);
  assert.equal(report.factors.favourite.n, 1);
  assert.equal(report.factors.favourite.hits, 0);
  assert.equal(report.factors.buys.hits, 1);
});

test('missing timestamps, thin or partial records, stale prices and a tight spread do not produce a pick', () => {
  for (const option of [
    { start: '2026-12-25' }, { contracts: [] }, { contracts: [{ ...contract, complete: false }] },
    { contracts: [{ ...contract, trades: trades.slice(0, 4) }] },
    { contracts: [{ ...contract, trades: trades.map(t => ({ ...t, at: t.at - 3600000 })) }] },
    { contracts: [{ ...contract, trades: trades.map(t => ({ ...t, price: .502 })) }] },
  ]) assert.ok(!simulate(option).pick && simulate(option).reason);
  assert.equal(simulate({ kind: 'toss' }).pick, undefined);
  assert.equal(simulate({ kind: 'toss' }).cutoff, Date.parse(start) - 3600000);
  const before = simulate({ now: cutoff - 270000 });
  assert.equal(before.provisional, true);
  assert.equal(before.pick, 'Beta');
});

test('three-way pre-match replays convert No prices and include draw without mixing contract volume', () => {
  const contracts = ['Alpha', 'Draw', 'Beta'].map((label, i) => ({
    names: ['Yes', 'No'], label, complete: true,
    trades: trades.map(t => ({ ...t, index: 1, price: [.77, .48, .75][i] })),
  }));
  const result = simulate({ contracts });
  assert.equal(result.pick, 'Draw');
  assert.equal(result.probability, 52);
  assert.equal(result.rows[1].shares, 100);
  assert.equal(result.factors.net, null);
  assert.deepEqual(simulate({ contracts, sport: 'cricket' }).signal, { band: 'threeWay', prediction: null });
  assert.equal(simulate({ contracts: contracts.slice(0, 2) }).pick, undefined);
});

test('cricket distinguishes sustained support from a late surge and keeps leans auditable', () => {
  const cricket = (prices, options) => simulate({
    sport: 'cricket', contracts: [{ ...contract, trades: prices.map((price, i) => ({
      ...trades[0], at: cutoff - (prices.length - i) * 60000, price,
    })) }], ...options,
  });
  const strong = cricket(Array(10).fill(.7));
  assert.deepEqual(strong.signal, { prediction: 'Alpha', band: 'strong', history: 70, latest: 70, recent: 70 });
  assert.equal(cricket(Array(10).fill(.24)).signal.prediction, 'Beta');
  const surge = cricket([...Array(5).fill(.54), ...Array(5).fill(.8)]);
  assert.equal(surge.signal.history, 67);
  assert.equal(surge.signal.band, 'moderate');
  assert.equal(surge.signal.prediction, null);
  assert.equal(surge.pick, 'Alpha');
  assert.equal(cricket(Array(9).fill(.84)).signal.prediction, null);
  const reversal = cricket([...Array(9).fill(.74), .45]);
  assert.equal(reversal.signal.band, 'close');
  assert.equal(reversal.pick, 'Alpha');
  assert.equal(reversal.signal.prediction, null);
  assert.equal(cricket(Array(10).fill(.59)).signal.band, 'close');
  assert.equal(cricket(Array(10).fill(.6)).signal.band, 'moderate');
  assert.equal(cricket(Array(10).fill(.5)).signal, null);
  assert.equal(cricket([]).issue, 'empty');
  assert.equal(cricket([.8,.8,.8]).issue, 'thin');
  assert.equal(cricket(Array(10).fill(.8), { sport: 'tennis' }).signal, null);
  assert.equal(cricket(Array(10).fill(.8), { kind: 'toss', minutes: 5 }).signal, null);
});

test('cricket confidence ignores settlement, later prices and ties in the latest timestamp order', () => {
  const input = trades.map(t => ({ ...t, price: t.index === 0 ? .75 : .25 }));
  const sameTime = { ...input.at(-1), index: 0, price: .35 };
  const read = (fills, result) => simulate({ sport: 'cricket', winner: result,
    contracts: [{ ...contract, trades: fills }] });
  const before = read([...input, sameTime], 'Alpha');
  assert.equal(before.signal.latest, 55);
  assert.equal(before.signal.prediction, 'Alpha');
  assert.deepEqual(read([{ ...sameTime, at: cutoff, price: .01 }, { ...sameTime, at: cutoff + 1 },
    sameTime, ...input.slice().reverse()], 'Beta'), before);
  const sparse = input.map((t, i) => i < 6 ? { ...t, at: t.at - 30 * 60000 } : t);
  assert.equal(read(sparse).signal.recent, null);
  const overlap = input.map(t => ({ ...t, at: cutoff - 1 }));
  assert.equal(read(overlap).signal.prediction, null);
});

test('cricket locks each update at its own cutoff and cannot read the outcome or future trades', () => {
  const startAt = Date.parse(start);
  const batch = (minute, price) => Array.from({ length: 5 }, (_, i) => ({
    ...trades[0], at: startAt + minute * 60000 + i * 1000, price,
  }));
  const updates = [...batch(0, .34), ...batch(5, .63), ...batch(10, .41)];
  const input = { sport: 'cricket', kind: 'match', start, now: startAt + 20 * 60000,
    contracts: [{ ...contract, trades: [...trades, ...updates] }] };
  const readings = cricketCheckpoints(input);
  assert.equal(preMatch(input).pick, 'Alpha');
  assert.deepEqual(readings.slice(0, -1).map(t => [t.seconds, t.pick, t.openingTrades, t.probability]),
    [[300, 'Beta', 5, 66], [600, 'Alpha', 10, 63], [1200, 'Beta', 15, 59]]);
  assert.equal(readings.at(-1).seconds, 1800);
  assert.equal(readings.at(-1).issue, 'pending');
  assert.deepEqual(cricketCheckpoints({ ...input, winner: 'Alpha', score: 'settled', contracts: [{
    ...contract, trades: [...trades, ...updates, ...batch(20, .99), ...batch(25, .95)].reverse(),
  }] }), readings);
  const early = cricketCheckpoints({ ...input, now: startAt + 300000 - 1 });
  assert.ok(early.every(t => t.issue === 'pending' && !t.pick && !t.rows));
  assert.equal(cricketOpening({ ...input, now: startAt + 300000 }, 300).pick, 'Beta');
  assert.equal(cricketOpening(input, 0).pick, 'Alpha');
  assert.equal(cricketCheckpoints({ ...input, sport: 'tennis' }), null);
  assert.equal(cricketCheckpoints({ ...input, kind: 'toss' }), null);
  assert.throws(() => cricketOpening(input, -1), RangeError);
});

test('ten-minute cutoffs continue for the whole match and stop at the known end or available history', async () => {
  const at = minute => Date.parse(start) + minute * 60000;
  const fills = Array.from({ length: 125 }, (_, i) => ({
    ...trades[0], at: at(i), price: i < 60 ? .75 : .35,
  }));
  const input = { sport: 'cricket', kind: 'match', start, state: 'live', now: at(124),
    contracts: [{ ...contract, trades: [...trades, ...fills].reverse() }] };
  const readings = cricketCheckpoints(input);
  assert.deepEqual(readings.map(t => t.seconds / 60), [5,10,20,30,40,50,60,70,80,90,100,110,120,130]);
  assert.equal(readings[6].pick, 'Alpha');
  assert.equal(readings[7].pick, 'Beta');
  for (const reading of readings) assert.deepEqual(reading, cricketOpening(input, reading.seconds));
  const finished = { ...input, state: 'finished', now: at(10000) };
  assert.equal(cricketCheckpoints(finished).at(-1).seconds, 120 * 60);
  const finishedAt = new Date(at(83)).toISOString();
  const summary = groupFixtures([{ ...fixture, ended: true, finishedTimestamp: finishedAt }]).get('88').summary;
  assert.equal(summary.finishedAt, finishedAt);
  const ended = cricketCheckpoints({ ...finished, finishedAt: summary.finishedAt });
  assert.equal(ended.at(-1).seconds, 80 * 60);
  assert.ok(ended.every(t => !t.provisional));
  const contracts = await collectContracts(view(market).markets, async () => ({ trades: fills.slice(0, 30), historyThrough: at(30) }));
  assert.equal(cricketCheckpoints({ ...finished, contracts, finishedAt }).at(-1).seconds, 1800);
});

test('cricket refreshes on the clock, including a second read after the activity cache expires', () => {
  const at = minute => Date.parse(start) + minute * 60000;
  for (const [now, next] of [[-6,-5],[-4,5],[4,5],[9,10],[18,20],[39,40],[229,230],[1649,1650]]) {
    assert.equal(nextCricketRefresh(start, at(now)), at(next));
    assert.equal(nextCricketRefresh(start, at(next)), at(next) + 12000);
  }
  assert.equal(nextCricketRefresh(start, at(40) + 12000), at(50));
  assert.equal(nextCricketRefresh('bad start', at(0)), null);
});

test('a pre-match price cannot pass as a new reading without opening fills on each contract', () => {
  const input = { sport: 'cricket', kind: 'match', start, now: Date.parse(start) + 300000, contracts: [contract] };
  assert.equal(cricketOpening(input, 300).issue, 'quiet');
  const last = { ...trades[0], at: Date.parse(start) + 1 };
  const partial = cricketOpening({ ...input, contracts: [{ ...contract, complete: false, trades: [...trades,last] }] }, 300);
  assert.equal(partial.pick, undefined);
  const legs = ['Alpha','Draw','Beta'].map((label, i) => ({
    names: ['Yes','No'], label, complete: true, trades: i ? [...trades,last] : trades,
  }));
  assert.equal(cricketOpening({ ...input, contracts: legs }, 300).issue, 'quiet');
  assert.equal(cricketOpening({ ...input, contracts: [{ ...contract, trades: [last] }] }, 300).issue, 'thin');
});

test('timing experiment retains pre-match picks on missing updates and chooses the earliest near-best time', () => {
  const { chooseTiming, scoreTiming, horizons } = require('../../reports/match-predictions/polymarket/cricketTiming.mjs');
  const row = (pick, winner, update) => ({ replay: { pick }, winner, series: Object.fromEntries(
    horizons.map(t => [t, { pick: update }])) });
  const report = scoreTiming([row('A','A',null), row('A','B','B'), row('A','A','B'), row(null,'B','B'), row('A',null,'B')]);
  assert.equal(report.n, 3);
  assert.equal(report.before, 2);
  const slot = report.slots[1];
  assert.deepEqual([slot.hits, slot.gained, slot.lost, slot.paired, slot.fresh], [2,1,1,2,3]);
  assert.deepEqual(chooseTiming({ n: 100, slots: [
    { seconds: 0, hits: 99, paired: 100 }, { seconds: 30, hits: 65, paired: 55 },
    { seconds: 60, hits: 66, paired: 68 }, { seconds: 120, hits: 67, paired: 78 },
  ] }), { best: 120, earliest: 60 });
});

test('replay follows cursors past in-play trades and refuses repeated cursors', async () => {
  const { markets } = view(market);
  const input = await collectContracts(markets, async (id, cursor) => {
    assert.equal(id, '11');
    return cursor ? { trades } : { trades: [{ ...trades[0], at: cutoff + 1 }], cursor: 'next' };
  });
  assert.equal(simulate({ contracts: input }).pick, 'Alpha');
  const partial = await collectContracts(markets, async () => ({ trades, cursor: 'loop' }));
  assert.equal(simulate({ contracts: partial }).pick, undefined);
});
