// All prices here come from timestamped taker trades. The settlement field,
// current quotes, final volumes and scores never enter the prediction.
const MINUTE = 60000;
// Seconds from the scheduled start. The 18-minute cutoff comes from the
// fixed-cohort timing study. Live matches never tune this from their result.
export const CRICKET_CHECKPOINTS = [300, 600, 1080];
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
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 1800) throw new RangeError('Invalid cricket cutoff');
  return readWindow(input, seconds);
}

export function cricketCheckpoints(input) {
  if (input.sport !== 'cricket' || input.kind !== 'match' || !Number.isFinite(Date.parse(input.start))) return null;
  return CRICKET_CHECKPOINTS.map(seconds => cricketOpening(input, seconds));
}

function readWindow({ start, kind = 'match', sport, contracts, now = Date.now(), minutes = kind === 'toss' ? 60 : 5 }, seconds) {
  if (!start || !/\d{2}:\d{2}/.test(start) || !Number.isFinite(Date.parse(start))) {
    return { reason: 'No reliable start time.' };
  }
  const startTime = Date.parse(start);
  const cutoff = startTime + (seconds == null ? -minutes * MINUTE : seconds * 1000);
  const asOf = Math.min(cutoff, now);
  const base = { cutoff, asOf, provisional: now < cutoff, ...(seconds == null ? { minutes } : { seconds }) };
  const reject = (reason, issue, totalTrades) => ({ ...base, reason, issue, totalTrades });
  if (seconds != null && now < cutoff) return reject('Waiting for the opening window to close.', 'pending');
  const grouped = contracts.length > 1;
  if (!contracts.length || contracts.some(c => !c.complete)) return reject('Incomplete trade history.');
  if (contracts.some(c => c.names.length !== 2) || (grouped
    ? contracts.length !== 3 || contracts.some(c => c.names[0] !== 'Yes' || c.names[1] !== 'No' || !c.label)
    : contracts[0].names[0] === 'Yes')) return reject('Incomplete outcome coverage.');
  const names = grouped ? contracts.map(c => c.label) : contracts[0].names;
  if (names.some(name => !name) || new Set(names).size !== names.length) return reject('Ambiguous outcome names.');
  const rows = names.map(name => ({ name, buy: 0, sell: 0, shares: 0, count: 0 }));
  const opening = [], closing = [];
  const classify = kind === 'match' && sport === 'cricket';
  let readings;
  let quietContract;
  let openingTrades = 0;
  for (const [i, contract] of contracts.entries()) {
    const history = contract.trades.filter(t => t.at < asOf && t.at > 0 && t.price > 0 && t.price < 1
      && (t.index === 0 || t.index === 1) && t.size > 0 && ['BUY', 'SELL'].includes(t.side))
      .sort((a, b) => a.at - b.at);
    const prefix = grouped ? contract.label + ' · ' : '';
    if (seconds > 0) {
      const liveCount = history.filter(t => t.at >= startTime).length;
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
    const prices = history.map(t => t.index === 0 ? t.price : 1 - t.price);
    closing.push(median(prices.slice(-5)));
    if (classify && !grouped) {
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
    for (const t of history) {
      const row = rows[grouped ? i : t.index];
      row.count++;
      row.shares += t.size;
      // Volume on a No token is not a trade in any one rival's name.
      if (!grouped) row[t.side === 'BUY' ? 'buy' : 'sell'] += t.size;
    }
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
  const signal = classify && pick ? signalFor(first, readings, grouped) : null;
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
    do {
      if (shouldStop()) throw new Error('Cancelled');
      const page = await read(market.id, cursor);
      if (!Array.isArray(page.trades) || page.tradeError || page.incomplete) break;
      trades.push(...page.trades);
      cursor = page.cursor;
      if (!cursor) complete = true;
      else if (seen.has(cursor) || seen.size >= 119) break;
      else seen.add(cursor);
    } while (cursor);
    return { label: market.contract, names: market.runners.map(r => r.name), trades, complete };
  }));
}
