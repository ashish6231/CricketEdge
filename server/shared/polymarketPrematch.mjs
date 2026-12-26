// All prices here come from timestamped taker trades. The settlement field,
// current quotes, final volumes and scores never enter the prediction.
const MINUTE = 60000;
// Frozen cutoffs for the historical study and its stored miss reports only.
export const CRICKET_CHECKPOINTS = [300, 600, 1080];
const FIRST_READING = 5 * MINUTE;
const INTERVAL = 10 * MINUTE;
const round = n => Number(n.toFixed(4));
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const normalize = prices => {
  const total = prices.reduce((sum, p) => sum + p, 0);
  return prices.map(p => 100 * p / total);
};

function leader(rows, metric) {
  if (rows.some(r => r[metric] == null)) return null;
  const [a, b] = [...rows].sort((a, b) => b[metric] - a[metric]);
  return a[metric] > b[metric] ? a.name : null;
}

// A single trade can fill several orders in one second. Check the full
// pre-cutoff history as well as the closing five before calling a lead strong.
function signalFor(first, readings, grouped) {
  if (grouped) return { band: 'threeWay', prediction: null };
  const { history, latest, recent } = readings;
  // A contrary print is a warning, not sufficient evidence to switch teams.
  const conflict = latest < 50 || history < 50 || (recent != null && recent < 50);
  const band = first.probability < 60 || conflict ? 'close'
    : first.probability >= 70 && history >= 70 && first.change != null ? 'strong' : 'moderate';
  return { band, ...readings, prediction: band === 'strong' ? first.name : null };
}

function preMatch(input) {
  return readWindow(input, null);
}

// Time is measured from the provider's match start. The same pricing rule
// runs at each horizon, so differences are attributable to newer trades.
export function cricketOpening(input, seconds) {
  if (input.sport !== 'cricket' || input.kind !== 'match') return null;
  if (!Number.isInteger(seconds) || seconds < 0 || !Number.isSafeInteger(seconds * 1000)) throw new RangeError('Invalid cricket cutoff');
  return readWindow(input, seconds);
}

// Wake up at the next cutoff and once more after the 10s activity cache expires.
export function nextCricketRefresh(start, now) {
  const at = Date.parse(start);
  if (!Number.isFinite(at)) return null;
  const boundary = Math.max(1, Math.floor((now - at) / INTERVAL)) * INTERVAL;
  for (const offset of [-FIRST_READING, FIRST_READING, boundary, boundary + INTERVAL]) {
    const cutoff = at + offset;
    if (now < cutoff) return cutoff;
    if (now < cutoff + 12000) return cutoff + 12000;
  }
}

export function cricketCheckpoints(input) {
  const { sport, kind, contracts, start, state, finishedAt, now = Date.now() } = input;
  const at = Date.parse(start);
  if (sport !== 'cricket' || kind !== 'match' || !Number.isFinite(at) || !/\d{2}:\d{2}/.test(start)) return null;
  const through = Math.min(...contracts.map(c => c.historyThrough ?? Infinity));
  const finished = state === 'finished';
  let end = Math.min(now, through);
  if (finished) {
    // Resolution deadlines can be days after play. With no match end time
    // use the last observed trade, or the archive's explicit coverage limit.
    const finish = Date.parse(finishedAt);
    if (Number.isFinite(finish)) end = Math.min(end, finish);
    else if (!Number.isFinite(through)) {
      let last = at;
      for (const c of contracts) for (const t of c.trades) if (t.at <= now && t.at > last) last = t.at;
      end = last;
    }
  }
  if (!Number.isFinite(end)) return null;
  const readers = contracts.map(c => tradeReader(c, at, contracts.length > 1, end));
  const readings = [];
  const snapshot = { ...input, now };
  let elapsed = FIRST_READING;
  while (at + elapsed <= end) {
    readings.push(readWindow(snapshot, elapsed / 1000, readers));
    elapsed = elapsed === FIRST_READING ? INTERVAL : elapsed + INTERVAL;
  }
  if (!finished && at + elapsed <= through) readings.push(readWindow(snapshot, elapsed / 1000, readers));
  return readings;
}

// Checkpoints run in time order. Sort once and count each fill once, even
// for multi-day matches. Only the totals are copied into a saved reading.
function tradeReader(contract, startTime, grouped, until) {
  const trades = contract.trades.filter(t => t.at < until && t.at > 0 && t.price > 0 && t.price < 1
    && (t.index === 0 || t.index === 1) && t.size > 0 && ['BUY', 'SELL'].includes(t.side))
    .sort((a, b) => a.at - b.at);
  const totals = Array.from({ length: grouped ? 1 : 2 }, () => ({ buy: 0, sell: 0, shares: 0, count: 0 }));
  const history = [], prices = [];
  let liveCount = 0;
  return asOf => {
    while (history.length < trades.length && trades[history.length].at < asOf) {
      const t = trades[history.length];
      history.push(t);
      if (t.at >= startTime) liveCount++;
      prices.push(t.index === 0 ? t.price : 1 - t.price);
      const row = totals[grouped ? 0 : t.index];
      row.count++;
      row.shares += t.size;
      // Volume on a No token is not a trade in any one rival's name.
      if (!grouped) row[t.side === 'BUY' ? 'buy' : 'sell'] += t.size;
    }
    return { history, prices, liveCount, totals };
  };
}

function readWindow({ start, kind = 'match', sport, contracts, now = Date.now(), minutes = kind === 'toss' ? 60 : 5 }, seconds, readers) {
  if (!start || !/\d{2}:\d{2}/.test(start) || !Number.isFinite(Date.parse(start))) {
    return { reason: 'No reliable start time.' };
  }
  const startTime = Date.parse(start);
  const cutoff = startTime + (seconds == null ? -minutes * MINUTE : seconds * 1000);
  const asOf = Math.min(cutoff, now);
  const base = { cutoff, asOf, provisional: now < cutoff, ...(seconds == null ? { minutes } : { seconds }) };
  const reject = (reason, issue, totalTrades) => ({ ...base, reason, issue, totalTrades });
  if (seconds != null && now < cutoff) return reject('Waiting for the next cutoff.', 'pending');
  const grouped = contracts.length > 1;
  if (!contracts.length || contracts.some(c => !c.complete)) return reject('Incomplete trade history.');
  if (contracts.some(c => c.names.length !== 2) || (grouped
    ? contracts.length !== 3 || contracts.some(c => c.names[0] !== 'Yes' || c.names[1] !== 'No' || !c.label)
    : contracts[0].names[0] === 'Yes')) return reject('Incomplete outcome coverage.');
  const names = grouped ? contracts.map(c => c.label) : contracts[0].names;
  if (names.some(name => !name) || new Set(names).size !== names.length) return reject('Ambiguous outcome names.');
  const rows = [];
  const opening = [], closing = [];
  const classify = kind === 'match' && sport === 'cricket';
  let readings;
  let quietContract;
  let openingTrades = 0;
  for (const [i, contract] of contracts.entries()) {
    const read = readers?.[i] || tradeReader(contract, startTime, grouped, asOf);
    const { history, prices, liveCount, totals } = read(asOf);
    for (const row of totals) rows.push({ name: names[rows.length], ...row });
    const prefix = grouped ? contract.label + ' · ' : '';
    if (seconds > 0) {
      openingTrades += liveCount;
      // Only expose a total once all legs have been read.
      if (i === contracts.length - 1) base.openingTrades = openingTrades;
      if (!liveCount) quietContract ??= prefix;
    }
    if (history.length < 5) {
      if (!classify) return reject('Fewer than 5 trades before the cutoff.');
      const message = history.length ? history.length + ' of 5 required trades before cutoff.' : 'No trades before cutoff.';
      return reject(prefix + message, history.length ? 'thin' : 'empty', grouped ? undefined : history.length);
    }
    if (asOf - history.at(-1).at > 60 * MINUTE) return reject((classify ? prefix : '') +
      'Last trade more than an hour before cutoff.', 'stale', grouped ? undefined : history.length);
    // Either outcome of a two-sided contract gives one observation of A's
    // implied price. Using both avoids treating a quiet side as zero.
    closing.push(median(prices.slice(-5)));
    if (classify && seconds == null && !grouped) {
      const last = history.at(-1).at;
      const index = history.findIndex(t => t.at >= asOf - 30 * MINUTE);
      const forLeader = price => round(100 * (closing[0] >= .5 ? price : 1 - price));
      readings = {
        history: forLeader(median(prices)),
        latest: forLeader(median(prices.slice(history.findIndex(t => t.at === last)))),
        recent: index >= 0 && prices.length - index >= 5 ? forLeader(median(prices.slice(index))) : null,
      };
    }
    if (history.length >= 10 && history[4].at < history.at(-5).at) opening.push(median(prices.slice(0, 5)));
  }
  // A pre-start favourite alone is never a new in-play prediction.
  if (quietContract != null) return reject(quietContract + 'No trades in the opening window.', 'quiet');
  if (!grouped) {
    closing.push(1 - closing[0]);
    if (opening.length) opening.push(1 - opening[0]);
  }
  const p = normalize(closing);
  const open = opening.length === names.length ? normalize(opening) : null;
  const totalTrades = rows.reduce((sum, r) => sum + r.count, 0);
  for (const [i, row] of rows.entries()) {
    row.probability = round(p[i]);
    row.change = open ? round(p[i] - open[i]) : null;
    row.shares = round(row.shares);
    row.buy = grouped ? null : round(row.buy);
    row.sell = grouped ? null : round(row.sell);
    row.net = grouped ? null : round(row.buy - row.sell);
  }
  const [first, second] = [...rows].sort((a, b) => b.probability - a.probability);
  const gap = round(first.probability - second.probability);
  // Keep every original pick for coverage and miss tracking. The selective
  // cricket forecast is separate, so a lean always remains auditable.
  const pick = gap >= 2 ? first.name : null;
  const signal = classify && seconds == null && pick ? signalFor(first, readings, grouped) : null;
  return {
    ...base, pick, gap, totalTrades, rows, grouped, signal, probability: pick ? first.probability : null,
    issue: pick ? null : 'gap',
    reason: pick ? null : 'The top two prices are less than 2 points apart.',
    factors: {
      favourite: pick, strong: pick && first.probability >= 60 ? pick : null,
      rising: leader(rows, 'change'), shares: leader(rows, 'shares'),
      buys: leader(rows, 'buy'), net: leader(rows, 'net'),
    },
  };
}

// Keep the outcome comparison separate so settled prices cannot become picks.
function evaluate(samples) {
  const resolved = samples.filter(s => s.winner);
  const eligible = resolved.filter(s => s.replay.rows);
  const factors = {};
  for (const key of ['favourite', 'strong', 'rising', 'shares', 'buys', 'net']) {
    const cases = eligible.filter(s => s.replay.factors[key]);
    const paired = cases.filter(s => s.replay.pick);
    const wins = list => list.filter(s => s.winner === s.replay.factors[key]).length;
    factors[key] = {
      hits: wins(cases), n: cases.length, paired: paired.length, pairedHits: wins(paired),
      favouriteHits: paired.filter(s => s.replay.factors.favourite === s.winner).length,
    };
  }
  return { total: samples.length, resolved: resolved.length, eligible: eligible.length, factors };
}

export { preMatch, evaluate };

// A single response often contains only in-play trades. Never classify a
// partial page as the complete pre-match record.
export async function collectContracts(markets, read, shouldStop = () => false) {
  return Promise.all(markets.map(async market => {
    const trades = [];
    const seen = new Set();
    let cursor;
    let complete = false;
    let historyThrough;
    do {
      if (shouldStop()) throw new Error('Cancelled');
      const page = await read(market.id, cursor);
      if (!Array.isArray(page.trades) || page.tradeError || page.incomplete) break;
      if (Number.isFinite(page.historyThrough)) historyThrough = Math.min(historyThrough ?? Infinity, page.historyThrough);
      trades.push(...page.trades);
      cursor = page.cursor;
      if (!cursor) complete = true;
      else if (seen.has(cursor) || seen.size >= 119) break;
      else seen.add(cursor);
    } while (cursor);
    return { label: market.contract, names: market.runners.map(r => r.name), trades, complete, historyThrough };
  }));
}
