function number(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function array(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return []; }
  }
  return Array.isArray(value) ? value : [];
}

// Gamma sometimes publishes the lines, toss and props as sibling events.
function fixtureSlug(slug) {
  return String(slug || '').replace(/-(?:more-markets|toss-match-double|toss-winner|most-sixes|team-top-batter|(?:1st|2nd)-innings-\d+ov)$/, '');
}

function marketKind(type) {
  if (type === 'moneyline') return 'match';
  if (type === 'cricket_toss_winner') return 'toss';
  if (/^(?:first|second)_innings_(?:totals|spreads)$/.test(type)) return 'session';
  return 'other';
}

function readMarket(raw, title) {
  const kind = marketKind(raw.sportsMarketType);
  const prices = array(raw.outcomePrices);
  const tokens = array(raw.clobTokenIds).length ? array(raw.clobTokenIds) : array(raw.positionIds);
  const runners = array(raw.outcomes).map((name, index) => {
    const p = number(prices[index]);
    const price = p != null && p <= 1 ? p : null;
    return { name: String(name).trim(), price, odds: price > 0 ? 1 / price : null, token: tokens[index] };
  });
  const status = raw.closed ? 'Closed' : raw.active === false || raw.acceptingOrders === false ? 'Paused' : 'Open';
  const question = String(raw.question || raw.groupItemTitle || raw.sportsMarketType || 'Market');
  const name = kind === 'match' ? 'Match winner' : kind === 'toss' ? 'Toss winner'
    : question.replace(title + ' - ', '').replace(title + ' ', '').replace(/^T20 (?=\d\w+ Innings)/i, '');
  return {
    id: String(raw.id), condition: raw.conditionId, name, kind, status, runners,
    contract: raw.groupItemTitle || question, updatedAt: raw.updatedAt,
    volume: number(raw.volumeNum ?? raw.volume), liquidity: number(raw.liquidityNum ?? raw.liquidity),
    spread: number(raw.spread), line: number(raw.line),
  };
}

function analyse(runners, markets, finished, binaryGroup) {
  const valid = runners.length >= 2 && (!binaryGroup || runners.length >= 3)
    && runners.every(r => r.price > 0 && r.price < 1 && r.name)
    && new Set(runners.map(r => r.name)).size === runners.length;
  const sum = runners.reduce((total, r) => total + r.price, 0);
  for (const r of runners) r.probability = valid ? 100 * r.price / sum : null;
  if (finished || markets.every(m => m.status === 'Closed')) {
    const wins = runners.filter(r => r.price === 1);
    const winner = wins.length === 1 && runners.every(r => r.price === 1 || r.price === 0) ? wins[0].name : null;
    return { winner, reason: winner ? 'Settled outcome on Polymarket.' : 'Market closed. No confirmed result.' };
  }
  if (markets.some(m => m.status !== 'Open')) return { reason: 'Trading is paused.' };
  if (!valid) return { reason: 'Waiting for all outcome prices.' };
  const [first, second] = [...runners].sort((a, b) => b.probability - a.probability);
  const gap = first.probability - second.probability;
  if (gap < 2 - 1e-8) return { reason: 'The leaders are less than 2 percentage points apart.' };
  return { pick: first.name, probability: first.probability, next: second.name, gap };
}

function winnerView(markets, finished) {
  if (!markets.length) return null;
  // A three-way game uses independent Yes/No contracts. Only Yes represents
  // the named team (or draw). No also includes every other possible winner.
  const binary = markets.every(m => m.runners.length === 2 && m.runners[0].name === 'Yes' && m.runners[1].name === 'No');
  const outcomes = binary
    ? markets.map(m => ({ ...m.runners[0], name: m.contract, marketId: m.id }))
    : markets[0].runners.map(r => ({ ...r, marketId: markets[0].id }));
  const analysis = analyse(outcomes, markets, finished, binary);
  const volumes = markets.map(m => m.volume).filter(v => v != null);
  return {
    outcomes: outcomes.map(({ name, odds, price, probability, marketId }) => ({ name, odds, price, probability, marketId })),
    analysis, matched: volumes.length ? volumes.reduce((s, n) => s + n, 0) : null,
    partial: volumes.length !== markets.length, binary,
  };
}

function matchView(event, sources) {
  const markets = sources.filter(m => /^\d+$/.test(m.id)).map(m => readMarket(m, event.title)).filter(m => m.runners.length);
  const main = markets.filter(m => m.kind === 'match');
  const tossMarkets = markets.filter(m => m.kind === 'toss');
  const teams = array(event.teams).map(t => t?.name).filter(Boolean);
  // The parent embedded in a standalone toss listing can lack a teams array.
  const teamMarket = main.length === 1 ? main[0] : tossMarkets.length === 1 ? tossMarkets[0] : null;
  if (teams.length !== 2 && teamMarket && teamMarket.runners[0]?.name !== 'Yes') {
    teams.splice(0, teams.length, ...teamMarket.runners.map(r => r.name));
  }
  if (teams.length !== 2 || !markets.length || !event.id) return null;
  const finished = Boolean(event.ended || event.closed || (main.length && main.every(m => m.status === 'Closed')));
  const winner = winnerView(main, finished);
  const toss = winnerView(tossMarkets, finished);
  const start = event.startTime || sources[0]?.gameStartTime || event.eventDate;
  const league = event.eventMetadata?.league || (event.title?.includes(': ') && event.title.split(': ')[0])
    || event.series?.[0]?.title || event.sport?.name || 'Other leagues';
  const summary = {
    id: String(event.id), slug: event.slug, teams, league, start, score: event.score || null, period: event.period,
    state: finished ? 'finished' : event.live ? 'live' : 'upcoming',
    ...(finished && event.finishedTimestamp ? { finishedAt: event.finishedTimestamp } : {}),
    ...(winner || { outcomes: [], matched: null, analysis: { reason: 'No match winner market.' } }),
    toss, sessions: markets.filter(m => m.kind === 'session').map(m => m.name),
    other: markets.filter(m => m.kind === 'other').map(m => m.name),
  };
  return { summary, markets };
}

function groupFixtures(events) {
  const groups = new Map();
  for (const e of events) {
    if (!e?.slug || !Array.isArray(e.markets)) continue;
    const key = fixtureSlug(e.slug);
    if (!groups.has(key)) groups.set(key, { base: e, sources: new Map() });
    const group = groups.get(key);
    // Active fixtures arrive first. A cached or partial parent returned by a
    // prop lookup must not replace the live score, state or canonical event ID.
    if (e.slug === key && group.base.slug !== key) group.base = e;
    for (const m of e.markets) {
      if (m?.sportsMarketType && !group.sources.has(String(m.id))) group.sources.set(String(m.id), m);
    }
  }
  const matches = new Map();
  for (const { base, sources } of groups.values()) {
    const match = matchView(base, [...sources.values()]);
    if (match) matches.set(match.summary.id, match);
  }
  return matches;
}

// Return only public pricing data, never profiles, wallet addresses or hashes.
function readTrades(data, market) {
  return data.flatMap(t => {
    const index = t.outcome_index;
    const price = number(t.price), size = number(t.size), time = number(t.timestamp);
    if (t.condition_id !== market.condition || !Number.isInteger(index) || !market.runners[index]
      || !['BUY', 'SELL'].includes(t.side) || !(price > 0 && price <= 1) || !size || !time) return [];
    // Trade prices can contain tiny rounding residuals, e.g. 0.3799999924.
    return [{ index, price: Number(price.toFixed(4)), size, at: time * 1000, side: t.side }];
  });
}

function readBook(book, runner) {
  if (book.asset_id !== runner.token || !Array.isArray(book.bids) || !Array.isArray(book.asks)) return null;
  const levels = list => list.map(row => ({ price: number(row.price), size: number(row.size) }))
    .filter(row => row.price > 0 && row.price <= 1 && row.size > 0);
  return { bids: levels(book.bids), asks: levels(book.asks), at: number(book.timestamp) };
}

module.exports = { fixtureSlug, groupFixtures, readBook, readTrades };
